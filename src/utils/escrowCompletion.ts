import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';
import type { ConfiguracionGeneral, Orden, TipoLogAuditoria } from '../types';
import { setAuditLogInTransaction } from './auditLog';
import { DEFAULT_CONFIG } from './defaultCatalog';

export interface CompleteEscrowParams {
  orden: Orden;
  actorUid: string;
  actorNombre: string;
  config: ConfiguracionGeneral;
  reasonLabel: string;
  resolucionAdmin?: string;
  secondaryAudit?: {
    tipo: TipoLogAuditoria;
    detalle: string;
  };
}

export async function completeOrderEscrowTransaction({
  orden,
  actorUid,
  actorNombre,
  config,
  reasonLabel,
  resolucionAdmin,
  secondaryAudit,
}: CompleteEscrowParams): Promise<{ bonusGrantedUSD: number; deliveryMinutes: number | null }> {
  const ordenRef = doc(db, 'ordenes', orden.id);
  const sellerRef = doc(db, 'usuarios', orden.vendedorId);
  const sellerPublicRef = doc(db, 'perfiles_publicos', orden.vendedorId);
  const buyerRef = doc(db, 'usuarios', orden.compradorId);
  const ingresoRef = doc(db, 'ingresos_admin', orden.id);

  let bonusGrantedUSD = 0;
  let deliveryMinutes: number | null = null;

  await runTransaction(db, async (tx) => {
    const [ordSnap, sellerSnap, pubSnap, buyerSnap] = await Promise.all([
      tx.get(ordenRef),
      tx.get(sellerRef),
      tx.get(sellerPublicRef),
      tx.get(buyerRef),
    ]);

    if (!ordSnap.exists()) {
      throw new Error('La orden no existe.');
    }
    const ordData = ordSnap.data();
    const currentEstado = String(ordData.estado || '');
    if (
      currentEstado !== 'entregado_por_vendedor' &&
      currentEstado !== 'pagado_retenido' &&
      currentEstado !== 'en_disputa'
    ) {
      throw new Error('La orden ya fue finalizada o no admite liberación.');
    }
    if (!sellerSnap.exists()) {
      throw new Error('Cuenta de vendedor no encontrada.');
    }

    const sellerData = sellerSnap.data();
    const buyerData = buyerSnap.exists() ? buyerSnap.data() : null;

    // Determine referral eligibility (first completed order of referred buyer)
    const referrerUid =
      buyerData && typeof buyerData.referidoPor === 'string' && buyerData.referidoPor.length > 0
        ? buyerData.referidoPor
        : '';
    const alreadyGranted = Boolean(buyerData?.bonoReferidoOtorgado);
    const referidosActivos = config?.referidosActivos ?? DEFAULT_CONFIG.referidosActivos;

    let referrerSnapData: Record<string, unknown> | null = null;
    const referrerRef = referrerUid ? doc(db, 'usuarios', referrerUid) : null;
    const referralRecordRef = referrerUid ? doc(db, 'referidos', orden.compradorId) : null;
    let referralRecordExists = false;

    if (
      referidosActivos &&
      referrerRef &&
      referralRecordRef &&
      referrerUid !== orden.compradorId &&
      referrerUid !== orden.vendedorId &&
      !alreadyGranted
    ) {
      const [rSnap, recSnap] = await Promise.all([tx.get(referrerRef), tx.get(referralRecordRef)]);
      if (rSnap.exists()) {
        referrerSnapData = rSnap.data() as Record<string, unknown>;
        referralRecordExists = recSnap.exists();
      }
    }

    const grossProfitUSD = Number(
      (Number(ordData.comisionCompradorUSD || 0) + Number(ordData.comisionVendedorUSD || 0)).toFixed(4)
    );

    if (referrerSnapData) {
      const refType = config?.referidoTipo || DEFAULT_CONFIG.referidoTipo;
      const rawBonus =
        refType === 'porcentaje'
          ? grossProfitUSD * (Math.max(0, Number(config?.referidoPorcentajeComision ?? 0.5)) / 100)
          : Math.max(0, Number(config?.referidoBonoUSD ?? DEFAULT_CONFIG.referidoBonoUSD));
      bonusGrantedUSD = Number(Math.min(grossProfitUSD, Math.max(0, rawBonus)).toFixed(4));
    }

    // Compute real delivery duration if paid & delivered timestamps exist
    const pagadoMs =
      ordData.pagadoAt?.toMillis?.() ?? ordData.createdAt?.toMillis?.() ?? null;
    const entregadoMs = ordData.entregadoAt?.toMillis?.() ?? null;
    if (typeof pagadoMs === 'number' && typeof entregadoMs === 'number' && entregadoMs >= pagadoMs) {
      deliveryMinutes = Math.max(1, Math.min(10080, Math.round((entregadoMs - pagadoMs) / 60000)));
    }

    const netoSeller = Number(ordData.montoNetoVendedorUSD || 0);
    const newRetenido = Math.max(
      0,
      Number((Number(sellerData.saldoRetenido || 0) - netoSeller).toFixed(4))
    );
    const newDisponible = Number((Number(sellerData.saldoDisponible || 0) + netoSeller).toFixed(4));
    const nextSales = Number(sellerData.ventasCompletadas || 0) + 1;

    const prevDeliveries = Number(sellerData.entregasMedidas || 0);
    const prevAvgDelivery = Number(sellerData.tiempoEntregaPromedioMin || 0);
    const nextDeliveries = deliveryMinutes !== null ? prevDeliveries + 1 : prevDeliveries;
    const nextAvgDelivery =
      deliveryMinutes !== null
        ? Math.round((prevAvgDelivery * prevDeliveries + deliveryMinutes) / nextDeliveries)
        : prevAvgDelivery;

    const orderPatch: Record<string, unknown> = {
      estado: 'completado',
      completadoAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (deliveryMinutes !== null) {
      orderPatch.tiempoEntregaRealMin = deliveryMinutes;
    }
    if (resolucionAdmin) {
      orderPatch.resolucionAdmin = resolucionAdmin;
    }

    tx.update(ordenRef, orderPatch);

    const sellerUpdate: Record<string, unknown> = {
      saldoRetenido: newRetenido,
      saldoDisponible: newDisponible,
      ventasCompletadas: nextSales,
      lastOrderId: orden.id,
      updatedAt: serverTimestamp(),
    };
    if (deliveryMinutes !== null) {
      sellerUpdate.tiempoEntregaPromedioMin = nextAvgDelivery;
      sellerUpdate.entregasMedidas = nextDeliveries;
    }
    tx.update(sellerRef, sellerUpdate);

    if (pubSnap.exists()) {
      const pubData = pubSnap.data();
      const pubUpdate: Record<string, unknown> = {
        ventasCompletadas: Number(pubData.ventasCompletadas || 0) + 1,
        lastOrderId: orden.id,
        updatedAt: serverTimestamp(),
      };
      if (deliveryMinutes !== null) {
        pubUpdate.tiempoEntregaPromedioMin = nextAvgDelivery;
        pubUpdate.entregasMedidas = nextDeliveries;
      }
      tx.update(sellerPublicRef, pubUpdate);
    }

    tx.set(ingresoRef, {
      ordenId: orden.id,
      tipo: 'comision_orden',
      vendedorId: orden.vendedorId,
      compradorId: orden.compradorId,
      comisionCompradorUSD: Number(ordData.comisionCompradorUSD || 0),
      comisionVendedorUSD: Number(ordData.comisionVendedorUSD || 0),
      bonoReferidoUSD: bonusGrantedUSD,
      totalGananciaUSD: Number(Math.max(0, grossProfitUSD - bonusGrantedUSD).toFixed(4)),
      createdAt: serverTimestamp(),
    });

    if (referrerSnapData && referrerRef && bonusGrantedUSD > 0) {
      const refAvail = Number(referrerSnapData.saldoDisponible || 0);
      const refCount = Number(referrerSnapData.referidosCompletados || 0);
      const refEarn = Number(referrerSnapData.gananciasReferidosUSD || 0);

      tx.update(referrerRef, {
        saldoDisponible: Number((refAvail + bonusGrantedUSD).toFixed(4)),
        referidosCompletados: refCount + 1,
        gananciasReferidosUSD: Number((refEarn + bonusGrantedUSD).toFixed(4)),
        lastOrderId: orden.id,
        updatedAt: serverTimestamp(),
      });

      tx.update(buyerRef, {
        bonoReferidoOtorgado: true,
        lastOrderId: orden.id,
        updatedAt: serverTimestamp(),
      });

      if (referralRecordRef && referralRecordExists) {
        tx.update(referralRecordRef, {
          completado: true,
          bonoUSD: bonusGrantedUSD,
          updatedAt: serverTimestamp(),
        });
      }

      setAuditLogInTransaction(
        tx,
        {
          tipo: 'BONO_REFERIDO',
          referenciaId: orden.id,
          actorUid,
          actorNombre,
          targetUid: referrerUid,
          montoUSD: bonusGrantedUSD,
          detalle: `Bono de referido acreditado por primera compra completada de ${orden.compradorNombre}.`,
        },
        `ref_${orden.id}`
      );
    }

    setAuditLogInTransaction(
      tx,
      {
        tipo: 'LIBERACION_ESCROW',
        referenciaId: orden.id,
        actorUid,
        actorNombre,
        targetUid: orden.vendedorId,
        montoUSD: netoSeller,
        detalle: `${reasonLabel}${deliveryMinutes !== null ? ` · Entrega real: ${deliveryMinutes} min` : ''}`,
      },
      `rel_${orden.id}`
    );

    if (secondaryAudit) {
      setAuditLogInTransaction(
        tx,
        {
          tipo: secondaryAudit.tipo,
          referenciaId: orden.id,
          actorUid,
          actorNombre,
          targetUid: orden.vendedorId,
          montoUSD: netoSeller,
          detalle: secondaryAudit.detalle,
        },
        `disp_${orden.id}`
      );
    }
  });

  return { bonusGrantedUSD, deliveryMinutes };
}
