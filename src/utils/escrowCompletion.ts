import { doc, increment, runTransaction, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';
import type { ConfiguracionGeneral, Orden, TipoLogAuditoria } from '../types';
import { createAuditLogId, setAuditLogInTransaction } from './auditLog';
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
    const isBuyerActor = actorUid === orden.compradorId;

    // Only read documents the acting user is authorized to read under Zero-Trust PII isolation:
    // - ordenes/{id}: readable by buyer, seller, and SuperAdmin
    // - perfiles_publicos/{vendedorId}: public reputation & delivery metrics
    // - usuarios/{compradorId}: only read when the buyer themselves is confirming
    const [ordSnap, pubSnap, buyerSnap] = await Promise.all([
      tx.get(ordenRef),
      tx.get(sellerPublicRef),
      isBuyerActor ? tx.get(buyerRef) : Promise.resolve(null),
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

    const buyerData = buyerSnap && buyerSnap.exists() ? buyerSnap.data() : null;
    const pubData = pubSnap.exists() ? pubSnap.data() : null;

    // Determine referral eligibility (first completed order of referred buyer)
    const referrerUid =
      isBuyerActor &&
      buyerData &&
      typeof buyerData.referidoPor === 'string' &&
      buyerData.referidoPor.length > 0
        ? buyerData.referidoPor
        : '';
    const alreadyGranted = Boolean(buyerData?.bonoReferidoOtorgado);
    const referidosActivos = config?.referidosActivos ?? DEFAULT_CONFIG.referidosActivos;

    const referrerRef = referrerUid ? doc(db, 'usuarios', referrerUid) : null;
    const referralRecordRef = referrerUid ? doc(db, 'referidos', orden.compradorId) : null;
    let referralRecordExistsAndPending = false;

    if (
      isBuyerActor &&
      referidosActivos &&
      referrerRef &&
      referralRecordRef &&
      referrerUid !== orden.compradorId &&
      referrerUid !== orden.vendedorId &&
      !alreadyGranted
    ) {
      const recSnap = await tx.get(referralRecordRef);
      if (recSnap.exists() && recSnap.data().completado === false) {
        referralRecordExistsAndPending = true;
      }
    }

    const grossProfitUSD = Number(
      (Number(ordData.comisionCompradorUSD || 0) + Number(ordData.comisionVendedorUSD || 0)).toFixed(4)
    );

    if (referrerUid && !alreadyGranted && referidosActivos && grossProfitUSD > 0) {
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
    const prevDeliveries = Number(pubData?.entregasMedidas || 0);
    const prevAvgDelivery = Number(pubData?.tiempoEntregaPromedioMin || 0);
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

    // Atomic FieldValue.increment avoids reading another user's private PII document
    const sellerUpdate: Record<string, unknown> = {
      saldoRetenido: increment(-netoSeller),
      saldoDisponible: increment(netoSeller),
      ventasCompletadas: increment(1),
      lastOrderId: orden.id,
      updatedAt: serverTimestamp(),
    };
    if (deliveryMinutes !== null) {
      sellerUpdate.tiempoEntregaPromedioMin = nextAvgDelivery;
      sellerUpdate.entregasMedidas = nextDeliveries;
    }
    tx.update(sellerRef, sellerUpdate);

    if (pubSnap.exists()) {
      const pubUpdate: Record<string, unknown> = {
        ventasCompletadas: increment(1),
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

    if (referrerRef && bonusGrantedUSD > 0) {
      tx.update(referrerRef, {
        saldoDisponible: increment(bonusGrantedUSD),
        referidosCompletados: increment(1),
        gananciasReferidosUSD: increment(bonusGrantedUSD),
        lastOrderId: orden.id,
        updatedAt: serverTimestamp(),
      });

      tx.update(buyerRef, {
        bonoReferidoOtorgado: true,
        lastOrderId: orden.id,
        updatedAt: serverTimestamp(),
      });

      if (referralRecordRef && referralRecordExistsAndPending) {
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
        createAuditLogId(`ref_${orden.id.slice(-8)}`)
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
      createAuditLogId(`rel_${orden.id.slice(-8)}`)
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
        createAuditLogId(`disp_${orden.id.slice(-8)}`)
      );
    }
  });

  return { bonusGrantedUSD, deliveryMinutes };
}
