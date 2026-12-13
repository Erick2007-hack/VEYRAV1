import { useEffect, useMemo, useState } from 'react';
import {
  Timestamp,
  addDoc,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Award,
  BadgeCheck,
  Clock,
  Download,
  History,
  Lock,
  PauseCircle,
  PlayCircle,
  Plus,
  ShieldAlert,
  Trash2,
  Upload,
  Wallet,
  Zap,
} from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import type {
  CategoriaOferta,
  ConfiguracionGeneral,
  Juego,
  MetodoRetiro,
  Moneda,
  Oferta,
  Orden,
  Retiro,
  SolicitudKyc,
  Usuario,
} from '../types';
import { CATEGORIAS_OFERTA } from '../types';
import { setAuditLogInTransaction } from '../utils/auditLog';
import { formatMoney, fromUSD } from '../utils/currency';
import { DEFAULT_CONFIG } from '../utils/defaultCatalog';
import { compressImageToBase64, isImageFile } from '../utils/imageCompression';
import { getRealDeliveryLabel, getSellerTier, isOfferFeaturedActive } from '../utils/sellerTier';

interface SellerDashboardProps {
  usuario: Usuario | null;
  juegos: Juego[];
  ofertas: Oferta[];
  sellerOrders: Orden[];
  config: ConfiguracionGeneral;
  currency: Moneda;
  onOpenAuth: () => void;
}

export function SellerDashboard({
  usuario,
  juegos,
  ofertas,
  sellerOrders,
  config,
  currency,
  onOpenAuth,
}: SellerDashboardProps) {
  // KYC Form state
  const [nombreCompleto, setNombreCompleto] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [docFile, setDocFile] = useState<File | null>(null);
  const [kycRequest, setKycRequest] = useState<SolicitudKyc | null>(null);
  const [kycLoading, setKycLoading] = useState(false);
  const [kycError, setKycError] = useState('');
  const [kycSuccess, setKycSuccess] = useState('');

  // New Offer Form state
  const [juegoId, setJuegoId] = useState(juegos[0]?.id || '');
  const [categoria, setCategoria] = useState<CategoriaOferta>('Monedas');
  const [titulo, setTitulo] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [precioBase, setPrecioBase] = useState('10');
  const [monedaBase, setMonedaBase] = useState<Moneda>('USD');
  const [tiempoEntregaMin, setTiempoEntregaMin] = useState('15');
  const [stock, setStock] = useState('5');
  const [offerLoading, setOfferLoading] = useState(false);
  const [offerMsg, setOfferMsg] = useState('');
  const [boostingOfferId, setBoostingOfferId] = useState<string | null>(null);
  const [bulkPausing, setBulkPausing] = useState(false);
  const [sellerOwnOffers, setSellerOwnOffers] = useState<Oferta[] | null>(null);

  // Withdrawals
  const [retiros, setRetiros] = useState<Retiro[]>([]);
  const [retiroMontoUSD, setRetiroMontoUSD] = useState('');
  const [retiroMetodo, setRetiroMetodo] = useState<MetodoRetiro>('USDT_BSC');
  const [retiroCuenta, setRetiroCuenta] = useState('');
  const [retiroLoading, setRetiroLoading] = useState(false);
  const [retiroMsg, setRetiroMsg] = useState('');
  const [retiroIsError, setRetiroIsError] = useState(false);

  useEffect(() => {
    if (!juegoId && juegos.length > 0) {
      setJuegoId(juegos[0].id);
    }
  }, [juegos, juegoId]);

  useEffect(() => {
    if (!usuario) {
      setSellerOwnOffers(null);
      return;
    }
    const unsubKyc = onSnapshot(
      doc(db, 'solicitudes_kyc', usuario.uid),
      (snap) => {
        if (snap.exists()) {
          setKycRequest(snap.data() as SolicitudKyc);
        } else {
          setKycRequest(null);
        }
      },
      (err) => console.error('Error cargando KYC del vendedor:', err)
    );

    const retirosQ = query(
      collection(db, 'retiros'),
      where('vendedorId', '==', usuario.uid),
      orderBy('createdAt', 'desc'),
      limit(20)
    );
    const unsubRetiros = onSnapshot(
      retirosQ,
      (snap) => {
        setRetiros(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Retiro, 'id'>) })));
      },
      (err) => console.error('Error cargando retiros del vendedor:', err)
    );

    const ownOffersQ = query(
      collection(db, 'ofertas'),
      where('vendedorId', '==', usuario.uid),
      limit(60)
    );
    const unsubOwnOffers = onSnapshot(
      ownOffersQ,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Oferta, 'id'>) }))
          .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        setSellerOwnOffers(list);
      },
      (err) => console.error('Error cargando mis ofertas:', err)
    );

    return () => {
      unsubKyc();
      unsubRetiros();
      unsubOwnOffers();
    };
  }, [usuario?.uid]);

  const canSell = usuario ? usuario.verificado || usuario.rol === 'superadmin' : false;
  const myOffers = useMemo(() => {
    if (!usuario) return [];
    if (sellerOwnOffers !== null) return sellerOwnOffers;
    return ofertas.filter((o) => o.vendedorId === usuario.uid);
  }, [sellerOwnOffers, ofertas, usuario]);

  const walletTransactions = useMemo(() => {
    const safeSellerOrders = Array.isArray(sellerOrders) ? sellerOrders : [];
    const safeRetiros = Array.isArray(retiros) ? retiros : [];

    const saleItems = safeSellerOrders
      .filter((o) => o.estado !== 'pago_rechazado')
      .map((o) => {
        let estadoLabel = 'En garantía';
        let estadoColor = 'text-[#F0B90B]';
        if (o.estado === 'completado') {
          estadoLabel = 'Disponible';
          estadoColor = 'text-emerald-400';
        } else if (o.estado === 'reembolsado') {
          estadoLabel = 'Reembolsado';
          estadoColor = 'text-rose-400';
        }
        return {
          id: `sale-${o.id}`,
          tipo: 'venta' as const,
          titulo: o.ofertaTitulo || 'Venta',
          detalle: `Orden #${o.id.slice(-8)} · Comprador: ${o.compradorNombre || 'Comprador'}`,
          montoUSD: Number(o.montoNetoVendedorUSD ?? 0) || 0,
          signo: '+' as const,
          estadoLabel,
          estadoColor,
          timestampMs: o.createdAt?.toMillis?.() ?? 0,
        };
      });

    const withdrawalItems = safeRetiros.map((r) => {
      let estadoLabel = 'Procesando';
      let estadoColor = 'text-[#F0B90B]';
      if (r.estado === 'completado') {
        estadoLabel = 'Enviado (Auto)';
        estadoColor = 'text-emerald-400';
      } else if (r.estado === 'aprobado') {
        estadoLabel = 'Aprobado';
        estadoColor = 'text-emerald-400';
      } else if (r.estado === 'pendiente_revision') {
        estadoLabel = 'Revisión manual';
        estadoColor = 'text-amber-300';
      } else if (r.estado === 'rechazado') {
        estadoLabel = 'Rechazado';
        estadoColor = 'text-rose-400';
      }
      return {
        id: `ret-${r.id}`,
        tipo: 'retiro' as const,
        titulo: `Retiro · ${r.metodo === 'USDT_BSC' ? 'USDT (BEP20)' : r.metodo}`,
        detalle: `Destino: ${r.cuentaDestino || ''}${
          r.montoNetoRetiroUSD ? ` · Neto: ${Number(r.montoNetoRetiroUSD).toFixed(2)} USD` : ''
        }`,
        montoUSD: Number(r.montoUSD ?? 0) || 0,
        signo: '-' as const,
        estadoLabel,
        estadoColor,
        timestampMs: r.createdAt?.toMillis?.() ?? 0,
      };
    });

    return [...saleItems, ...withdrawalItems].sort((a, b) => b.timestampMs - a.timestampMs);
  }, [sellerOrders, retiros]);

  const safeTasaCOP = Number(config?.tasaCOP ?? DEFAULT_CONFIG.tasaCOP) || 4200;
  const retiroFeePct = Number(config?.retiroFeePct ?? DEFAULT_CONFIG.retiroFeePct);
  const retiroFeeFijoUSD = Number(config?.retiroFeeFijoUSD ?? DEFAULT_CONFIG.retiroFeeFijoUSD);
  const retiroFeeFijoCOP = Number(config?.retiroFeeFijoCOP ?? DEFAULT_CONFIG.retiroFeeFijoCOP);
  const featuredPriceUSD = Number(config?.destacadoPrecioUSD ?? DEFAULT_CONFIG.destacadoPrecioUSD) || 2;
  const featuredDays = Math.max(1, Math.floor(Number(config?.destacadoDias ?? DEFAULT_CONFIG.destacadoDias) || 7));

  const withdrawalPreview = useMemo(() => {
    const grossUSD = Number(retiroMontoUSD);
    if (!Number.isFinite(grossUSD) || grossUSD <= 0) return null;
    const isCrypto = retiroMetodo === 'USDT_BSC' || retiroMetodo === 'BINANCE_USDT';
    if (isCrypto) {
      const feeUSD = Number((grossUSD * (retiroFeePct / 100) + retiroFeeFijoUSD).toFixed(4));
      const netUSD = Number((grossUSD - feeUSD).toFixed(4));
      return {
        isCrypto: true,
        grossUSD,
        feeUSD,
        netUSD,
        grossLocal: grossUSD,
        feeLocal: feeUSD,
        netLocal: netUSD,
      };
    }
    const grossCOP = grossUSD * safeTasaCOP;
    const feeCOP = Math.round(grossCOP * (retiroFeePct / 100) + retiroFeeFijoCOP);
    const netCOP = Math.round(grossCOP - feeCOP);
    const feeUSD = Number((feeCOP / safeTasaCOP).toFixed(4));
    const netUSD = Number((grossUSD - feeUSD).toFixed(4));
    return {
      isCrypto: false,
      grossUSD,
      feeUSD,
      netUSD,
      grossLocal: Math.round(grossCOP),
      feeLocal: feeCOP,
      netLocal: netCOP,
    };
  }, [retiroMontoUSD, retiroMetodo, retiroFeePct, retiroFeeFijoUSD, retiroFeeFijoCOP, safeTasaCOP]);

  if (!usuario) {
    return (
      <section className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <BadgeCheck className="w-10 h-10 text-emerald-400 mx-auto" />
        <h1 className="text-2xl font-bold text-white">Conviértete en Vendedor Verificado</h1>
        <p className="text-sm text-slate-400 max-w-md mx-auto">
          Publica monedas, cuentas, ítems, recargas o servicios de boosting con respaldo Escrow y
          retiros en USDT o moneda local.
        </p>
        <button
          type="button"
          onClick={onOpenAuth}
          className="px-5 py-2.5 rounded-lg bg-emerald-500 text-slate-950 font-semibold text-sm hover:bg-emerald-400 transition-colors cursor-pointer"
        >
          Iniciar sesión para continuar
        </button>
      </section>
    );
  }

  const handleSubmitKyc = async (e: React.FormEvent) => {
    e.preventDefault();
    setKycError('');
    setKycSuccess('');
    if (!docFile) {
      setKycError('Debes subir una foto clara de tu documento de identidad.');
      return;
    }

    setKycLoading(true);
    try {
      const documentoUrl = await compressImageToBase64(docFile);

      const batch = writeBatch(db);
      const kycRef = doc(db, 'solicitudes_kyc', usuario.uid);
      const userRef = doc(db, 'usuarios', usuario.uid);

      if (kycRequest && kycRequest.estado === 'rechazado') {
        batch.update(kycRef, {
          nombreCompleto: nombreCompleto.trim(),
          whatsapp: whatsapp.trim(),
          documentoUrl,
          estado: 'pendiente',
          notaAdmin: '',
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(kycRef, {
          uid: usuario.uid,
          email: usuario.email,
          nombreCompleto: nombreCompleto.trim(),
          whatsapp: whatsapp.trim(),
          documentoUrl,
          estado: 'pendiente',
          notaAdmin: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      batch.update(userRef, {
        kycEstado: 'pendiente',
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      setKycSuccess('Solicitud KYC enviada. El SuperAdmin la revisará pronto.');
    } catch (err) {
      setKycError(err instanceof Error ? err.message : 'Error enviando solicitud KYC.');
    } finally {
      setKycLoading(false);
    }
  };

  const handleCreateOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    setOfferMsg('');
    const selectedGame = juegos.find((j) => j.id === juegoId);
    if (!selectedGame) {
      setOfferMsg('Selecciona un juego válido.');
      return;
    }

    const numericPrice = Number(precioBase);
    const numericEta = Math.max(1, Math.floor(Number(tiempoEntregaMin) || 15));
    const numericStock = Math.max(1, Math.floor(Number(stock) || 1));
    if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
      setOfferMsg('Ingresa un precio válido mayor a cero.');
      return;
    }

    setOfferLoading(true);
    try {
      await addDoc(collection(db, 'ofertas'), {
        vendedorId: usuario.uid,
        vendedorNombre: usuario.displayName,
        vendedorVerificado: true,
        vendedorRating: usuario.calificacionPromedio || 0,
        juegoId: selectedGame.id,
        juegoNombre: selectedGame.nombre,
        categoria,
        titulo: titulo.trim(),
        descripcion: descripcion.trim(),
        precioBase: numericPrice,
        monedaBase,
        tiempoEntregaMin: numericEta,
        stock: numericStock,
        destacada: false,
        activa: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setTitulo('');
      setDescripcion('');
      setOfferMsg('Oferta publicada en el catálogo.');
    } catch (err) {
      setOfferMsg(err instanceof Error ? err.message : 'Error publicando la oferta.');
    } finally {
      setOfferLoading(false);
    }
  };

  const handleBoostOffer = async (oferta: Oferta) => {
    if (safeSaldoDisponible < featuredPriceUSD) {
      setOfferMsg(
        `Necesitas $${featuredPriceUSD.toFixed(2)} USD en Saldo Disponible para destacar esta oferta.`
      );
      return;
    }
    setOfferMsg('');
    setBoostingOfferId(oferta.id);
    const boostId = `boost_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const untilTs = Timestamp.fromMillis(Date.now() + featuredDays * 86400000);
    try {
      await runTransaction(db, async (tx) => {
        const userRef = doc(db, 'usuarios', usuario.uid);
        const offerRef = doc(db, 'ofertas', oferta.id);
        const ingresoRef = doc(db, 'ingresos_admin', boostId);

        const [userSnap, offerSnap] = await Promise.all([tx.get(userRef), tx.get(offerRef)]);
        if (!userSnap.exists() || !offerSnap.exists()) {
          throw new Error('Usuario u oferta no encontrados.');
        }
        const avail = Number(userSnap.data().saldoDisponible || 0);
        if (avail < featuredPriceUSD) {
          throw new Error('Saldo disponible insuficiente para destacar la oferta.');
        }

        tx.update(userRef, {
          saldoDisponible: Number((avail - featuredPriceUSD).toFixed(4)),
          lastOrderId: boostId,
          updatedAt: serverTimestamp(),
        });

        tx.update(offerRef, {
          destacada: true,
          destacadaHasta: untilTs,
          lastOrderId: boostId,
          updatedAt: serverTimestamp(),
        });

        tx.set(ingresoRef, {
          ordenId: boostId,
          tipo: 'oferta_destacada',
          vendedorId: usuario.uid,
          compradorId: usuario.uid,
          comisionCompradorUSD: 0,
          comisionVendedorUSD: featuredPriceUSD,
          bonoReferidoUSD: 0,
          totalGananciaUSD: featuredPriceUSD,
          createdAt: serverTimestamp(),
        });

        setAuditLogInTransaction(
          tx,
          {
            tipo: 'OFERTA_DESTACADA',
            referenciaId: oferta.id,
            actorUid: usuario.uid,
            actorNombre: usuario.displayName,
            targetUid: oferta.id,
            montoUSD: featuredPriceUSD,
            detalle: `Oferta "${oferta.titulo}" destacada por ${featuredDays} días.`,
          },
          `log_${boostId}`
        );
      });
      setOfferMsg(
        `¡Oferta "${oferta.titulo}" destacada por ${featuredDays} días! Ahora aparece arriba en el catálogo.`
      );
    } catch (err) {
      setOfferMsg(err instanceof Error ? err.message : 'No se pudo destacar la oferta.');
    } finally {
      setBoostingOfferId(null);
    }
  };

  const handleUpdateStock = async (oferta: Oferta, delta: number) => {
    const nextStock = Math.max(0, oferta.stock + delta);
    try {
      await updateDoc(doc(db, 'ofertas', oferta.id), {
        stock: nextStock,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `ofertas/${oferta.id}`);
    }
  };

  const handleToggleOfferActive = async (oferta: Oferta) => {
    try {
      await updateDoc(doc(db, 'ofertas', oferta.id), {
        activa: !oferta.activa,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `ofertas/${oferta.id}`);
    }
  };

  const handleToggleAllOffers = async (nextActive: boolean) => {
    const targets = myOffers.filter((o) => o.activa !== nextActive);
    if (targets.length === 0) return;
    setBulkPausing(true);
    setOfferMsg('');
    try {
      const batch = writeBatch(db);
      for (const of of targets) {
        batch.update(doc(db, 'ofertas', of.id), {
          activa: nextActive,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      setOfferMsg(
        nextActive
          ? `Se reactivaron ${targets.length} ofertas en el catálogo público.`
          : `Modo Ausente activado: ${targets.length} ofertas pausadas temporalmente.`
      );
    } catch (err) {
      setOfferMsg(err instanceof Error ? err.message : 'No se pudieron actualizar las ofertas.');
    } finally {
      setBulkPausing(false);
    }
  };

  const handleDeleteOffer = async (ofertaId: string) => {
    try {
      await deleteDoc(doc(db, 'ofertas', ofertaId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `ofertas/${ofertaId}`);
    }
  };

  const minWithdrawUSD = Math.max(1, Number(config?.minWithdrawUSD ?? 5) || 5);
  const maxAutoWithdrawUSD = Math.max(1, Number(config?.maxAutoWithdrawUSD ?? 50) || 50);
  const autoWithdrawActive = config?.autoWithdrawEnabled ?? true;
  const safeSaldoDisponible = Math.max(0, Number(usuario?.saldoDisponible ?? 0) || 0);
  const safeSaldoRetenido = Math.max(0, Number(usuario?.saldoRetenido ?? 0) || 0);
  const safeVentasCompletadas = Number(usuario?.ventasCompletadas ?? 0) || 0;
  const safeCalificacion = Number(usuario?.calificacionPromedio ?? 0) || 0;
  const safeTotalResenas = Number(usuario?.totalResenas ?? 0) || 0;
  const sellerTier = getSellerTier(safeVentasCompletadas, safeCalificacion);
  const sellerDelivery = getRealDeliveryLabel(usuario);

  const handleExportWalletCsv = () => {
    const rows: string[][] = [
      ['Tipo', 'Concepto', 'Detalle', 'Monto (USDT)', 'Estado'],
      ...walletTransactions.map((tx) => [
        tx.tipo,
        tx.titulo,
        tx.detalle,
        `${tx.signo}${tx.montoUSD.toFixed(2)}`,
        tx.estadoLabel,
      ]),
    ];
    const csv = rows
      .map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `veyra_billetera_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleRequestWithdrawal = async (e: React.FormEvent) => {
    e.preventDefault();
    setRetiroMsg('');
    setRetiroIsError(false);

    const montoUSD = Number(retiroMontoUSD);
    const destino = retiroCuenta.trim();

    if (!Number.isFinite(montoUSD) || montoUSD < minWithdrawUSD) {
      setRetiroIsError(true);
      setRetiroMsg(`El monto mínimo de retiro es ${minWithdrawUSD.toFixed(2)} USD.`);
      return;
    }
    if (montoUSD > safeSaldoDisponible) {
      setRetiroIsError(true);
      setRetiroMsg('Saldo disponible insuficiente.');
      return;
    }
    if (!withdrawalPreview || withdrawalPreview.netUSD <= 0 || withdrawalPreview.netLocal <= 0) {
      setRetiroIsError(true);
      setRetiroMsg('El monto neto tras la tarifa de retiro debe ser mayor a cero.');
      return;
    }
    if (retiroMetodo === 'USDT_BSC' && !/^0x[a-fA-F0-9]{40}$/.test(destino)) {
      setRetiroIsError(true);
      setRetiroMsg(
        'Ingresa una dirección USDT BEP20 válida (debe iniciar con 0x y tener 42 caracteres).'
      );
      return;
    }
    if (destino.length < 4) {
      setRetiroIsError(true);
      setRetiroMsg('Ingresa una cuenta o dirección destino válida.');
      return;
    }

    const shouldAutoPayout =
      retiroMetodo === 'USDT_BSC' && autoWithdrawActive && montoUSD <= maxAutoWithdrawUSD;

    setRetiroLoading(true);
    const retiroId = `ret_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    try {
      await runTransaction(db, async (tx) => {
        const userRef = doc(db, 'usuarios', usuario.uid);
        const retiroRef = doc(db, 'retiros', retiroId);
        const userSnap = await tx.get(userRef);
        if (!userSnap.exists()) throw new Error('Usuario no encontrado.');
        const currentAvail = Number(userSnap.data().saldoDisponible || 0);
        if (currentAvail < montoUSD) throw new Error('Saldo disponible insuficiente.');

        tx.set(retiroRef, {
          vendedorId: usuario.uid,
          vendedorNombre: usuario.displayName,
          montoUSD: Number(montoUSD.toFixed(2)),
          comisionRetiroUSD: withdrawalPreview.feeUSD,
          montoNetoRetiroUSD: Number(withdrawalPreview.netUSD.toFixed(2)),
          metodo: retiroMetodo,
          cuentaDestino: destino,
          tasaCOPSnapshot: safeTasaCOP,
          montoLocalEstimado: withdrawalPreview.grossLocal,
          montoNetoLocalEstimado: withdrawalPreview.netLocal,
          estado: shouldAutoPayout ? 'pendiente' : 'pendiente_revision',
          notaAdmin: shouldAutoPayout
            ? 'Iniciando transferencia automática vía NOWPayments...'
            : 'En cola para aprobación manual del SuperAdmin.',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        tx.update(userRef, {
          saldoDisponible: Number((currentAvail - montoUSD).toFixed(4)),
          lastOrderId: retiroId,
          updatedAt: serverTimestamp(),
        });

        setAuditLogInTransaction(
          tx,
          {
            tipo: 'RETIRO_SOLICITADO',
            referenciaId: retiroId,
            actorUid: usuario.uid,
            actorNombre: usuario.displayName,
            targetUid: usuario.uid,
            montoUSD: Number(montoUSD.toFixed(2)),
            detalle: `Solicitud de retiro ${retiroMetodo} a ${destino}. Neto a enviar: ${
              withdrawalPreview.isCrypto
                ? `${withdrawalPreview.netUSD.toFixed(2)} USDT`
                : `${formatMoney(withdrawalPreview.netLocal, 'COP')}`
            }.`,
          },
          `log_${retiroId}`
        );
      });

      if (shouldAutoPayout) {
        try {
          const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
          const payoutRes = await fetch('/api/payout', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
            },
            body: JSON.stringify({
              address: destino,
              amount: Number(withdrawalPreview.netUSD.toFixed(2)),
              currency: config.preferredNetwork || 'usdtbsc',
              retiroId,
            }),
          });
          const payoutData = (await payoutRes.json().catch(() => ({}))) as {
            ok?: boolean;
            payoutId?: string;
            error?: string;
          };

          if (payoutRes.ok && payoutData.ok) {
            await updateDoc(doc(db, 'retiros', retiroId), {
              estado: 'completado',
              payoutBatchId: String(payoutData.payoutId || '').slice(0, 128),
              notaAdmin: 'Retiro automático enviado vía NOWPayments (USDT BEP20).',
              updatedAt: serverTimestamp(),
            });
            setRetiroMsg(
              `¡Retiro automático completado! Se enviaron ${withdrawalPreview.netUSD.toFixed(
                2
              )} USDT netos a tu billetera BEP20.`
            );
          } else {
            await updateDoc(doc(db, 'retiros', retiroId), {
              estado: 'pendiente_revision',
              notaAdmin: String(
                payoutData.error ||
                  'No se pudo completar el envío automático; pendiente de revisión manual.'
              ).slice(0, 400),
              updatedAt: serverTimestamp(),
            });
            setRetiroMsg(
              'El envío automático requiere verificación adicional; tu retiro quedó en cola de revisión manual del SuperAdmin.'
            );
          }
        } catch {
          await updateDoc(doc(db, 'retiros', retiroId), {
            estado: 'pendiente_revision',
            notaAdmin: 'Error de conexión con la pasarela; marcado para revisión manual.',
            updatedAt: serverTimestamp(),
          });
          setRetiroMsg(
            'Tu retiro quedó registrado para revisión manual del SuperAdmin (tu saldo está protegido).'
          );
        }
      } else {
        setRetiroMsg('Solicitud de retiro enviada para aprobación del SuperAdmin.');
      }

      setRetiroMontoUSD('');
      setRetiroCuenta('');
    } catch (err) {
      setRetiroIsError(true);
      setRetiroMsg(err instanceof Error ? err.message : 'Error solicitando retiro.');
    } finally {
      setRetiroLoading(false);
    }
  };

  if (!canSell) {
    return (
      <section className="max-w-2xl mx-auto px-4 py-10 space-y-6">
        <div className="bg-[#111722] border border-white/10 rounded-xl p-6 space-y-5">
          <div className="space-y-1">
            <h1 className="text-xl font-bold text-white">Verificación KYC para Vendedores</h1>
            <p className="text-xs text-slate-400">
              Para proteger a los compradores, verificamos la identidad de cada vendedor antes de
              habilitar publicaciones. Tu documento se almacena de forma privada.
            </p>
          </div>

          {usuario.kycEstado === 'pendiente' && (
            <div className="p-4 rounded-lg bg-[#F0B90B]/10 border border-[#F0B90B]/30 flex items-start gap-3">
              <Clock className="w-5 h-5 text-[#F0B90B] shrink-0 mt-0.5" />
              <div className="text-xs text-slate-200 space-y-1">
                <div className="font-semibold text-[#F0B90B]">Solicitud en revisión</div>
                <p>
                  El SuperAdmin está revisando tu documento. Una vez aprobado, podrás publicar
                  ofertas y recibir pagos.
                </p>
              </div>
            </div>
          )}

          {usuario.kycEstado === 'rechazado' && (
            <div className="p-4 rounded-lg bg-rose-500/10 border border-rose-500/30 flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div className="text-xs text-slate-200 space-y-1">
                <div className="font-semibold text-rose-300">Solicitud rechazada</div>
                <p>
                  {kycRequest?.notaAdmin || 'Documento ilegible o datos incompletos. Puedes reenviar.'}
                </p>
              </div>
            </div>
          )}

          {(usuario.kycEstado === 'ninguno' || usuario.kycEstado === 'rechazado') && (
            <form onSubmit={handleSubmitKyc} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Nombre completo (igual al documento)
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={120}
                  value={nombreCompleto}
                  onChange={(e) => setNombreCompleto(e.target.value)}
                  placeholder="Ej. Carlos Andrés Ramírez"
                  className="w-full px-3 py-2.5 rounded-lg bg-[#090D12] border border-white/10 text-sm text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  WhatsApp de contacto (solo visible para administración)
                </label>
                <input
                  type="tel"
                  required
                  minLength={7}
                  maxLength={30}
                  value={whatsapp}
                  onChange={(e) => setWhatsapp(e.target.value)}
                  placeholder="+57 300 123 4567"
                  className="w-full px-3 py-2.5 rounded-lg bg-[#090D12] border border-white/10 text-sm text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Foto de documento de identidad (Cédula / Pasaporte)
                </label>
                <label className="flex items-center gap-3 p-4 rounded-lg bg-[#090D12] border border-dashed border-white/20 hover:border-emerald-500/50 cursor-pointer text-xs text-slate-300">
                  <Upload className="w-5 h-5 text-emerald-400 shrink-0" />
                  <span className="truncate">
                    {docFile ? docFile.name : 'Seleccionar imagen PNG, JPG o WEBP'}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => {
                      const file = e.target.files?.[0] || null;
                      if (file && !isImageFile(file)) {
                        e.target.value = '';
                        setDocFile(null);
                        setKycError(
                          'Archivo no válido: sube una imagen (PNG, JPG o WEBP) de tu documento.'
                        );
                        return;
                      }
                      setKycError('');
                      setDocFile(file);
                    }}
                    className="hidden"
                  />
                </label>
              </div>

              {kycError && (
                <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
                  {kycError}
                </div>
              )}
              {kycSuccess && (
                <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
                  {kycSuccess}
                </div>
              )}

              <button
                type="submit"
                disabled={kycLoading}
                className="w-full py-2.5 px-4 rounded-lg bg-emerald-500 text-slate-950 font-semibold text-sm hover:bg-emerald-400 transition-colors disabled:opacity-60 cursor-pointer"
              >
                {kycLoading ? 'Procesando documento...' : 'Enviar Solicitud de Verificación'}
              </button>
            </form>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      {/* Wallet summary row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-[#111722] border border-white/10 rounded-xl p-5 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Saldo Disponible (Retirable)</span>
            <Wallet className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-bold text-white font-mono-tabular">
            {safeSaldoDisponible.toFixed(2)} USDT
          </div>
          <div className="text-xs text-slate-400 font-mono-tabular">
            ≈ {formatMoney(fromUSD(safeSaldoDisponible, currency, safeTasaCOP), currency)}
          </div>
        </div>

        <div className="bg-[#111722] border border-white/10 rounded-xl p-5 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Saldo Retenido en Escrow</span>
            <Lock className="w-4 h-4 text-[#F0B90B]" />
          </div>
          <div className="text-2xl font-bold text-[#F0B90B] font-mono-tabular">
            {safeSaldoRetenido.toFixed(2)} USDT
          </div>
          <div className="text-xs text-slate-400 font-mono-tabular">
            ≈ {formatMoney(fromUSD(safeSaldoRetenido, currency, safeTasaCOP), currency)}
          </div>
        </div>

        <div className="bg-[#111722] border border-white/10 rounded-xl p-5 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Rango y Desempeño</span>
            <Award className="w-4 h-4 text-[#F0B90B]" />
          </div>
          <div className={`text-xl font-bold ${sellerTier.accentClass}`}>{sellerTier.label}</div>
          <div className="text-xs text-slate-400 font-mono-tabular">
            {safeVentasCompletadas} ventas · {safeCalificacion.toFixed(1)}/5 ({safeTotalResenas}) ·{' '}
            {sellerDelivery.text}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Publish new offer */}
        <div className="lg:col-span-5 bg-[#111722] border border-white/10 rounded-xl p-6 space-y-4 self-start">
          <h2 className="text-lg font-bold text-white">Publicar Nueva Oferta</h2>
          <form onSubmit={handleCreateOffer} className="space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Juego</label>
                <select
                  value={juegoId}
                  onChange={(e) => setJuegoId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white focus:outline-none focus:border-emerald-500"
                >
                  {juegos.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.nombre}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Categoría</label>
                <select
                  value={categoria}
                  onChange={(e) => setCategoria(e.target.value as CategoriaOferta)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white focus:outline-none focus:border-emerald-500"
                >
                  {CATEGORIAS_OFERTA.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Título de la oferta</label>
              <input
                type="text"
                required
                minLength={4}
                maxLength={120}
                value={titulo}
                onChange={(e) => setTitulo(e.target.value)}
                placeholder="Ej. 1,000 Robux entrega inmediata"
                className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Descripción e instrucciones</label>
              <textarea
                rows={3}
                required
                minLength={10}
                maxLength={1200}
                value={descripcion}
                onChange={(e) => setDescripcion(e.target.value)}
                placeholder="Detalla servidor, requisitos y método de entrega..."
                className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="col-span-1 sm:col-span-2">
                <label className="block text-xs text-slate-400 mb-1">Precio Base</label>
                <input
                  type="number"
                  step="any"
                  min="0.1"
                  required
                  value={precioBase}
                  onChange={(e) => setPrecioBase(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white font-mono-tabular focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Moneda</label>
                <select
                  value={monedaBase}
                  onChange={(e) => setMonedaBase(e.target.value as Moneda)}
                  className="w-full px-2.5 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white focus:outline-none"
                >
                  <option value="USD">USD</option>
                  <option value="COP">COP</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Stock</label>
                <input
                  type="number"
                  min="1"
                  max="10000"
                  required
                  value={stock}
                  onChange={(e) => setStock(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white font-mono-tabular focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Entrega estimada (minutos)</label>
              <input
                type="number"
                min="1"
                max="10080"
                required
                value={tiempoEntregaMin}
                onChange={(e) => setTiempoEntregaMin(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white font-mono-tabular focus:outline-none"
              />
            </div>

            {offerMsg && (
              <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 p-2.5 rounded-lg">
                {offerMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={offerLoading || juegos.length === 0}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-emerald-500 text-slate-950 font-semibold text-xs hover:bg-emerald-400 transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {offerLoading ? 'Publicando...' : 'Publicar Oferta'}
            </button>
          </form>
        </div>

        {/* My Offers + Featured Monetization + Withdrawals */}
        <div className="lg:col-span-7 space-y-6">
          <div className="bg-[#111722] border border-white/10 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold text-white">Mis Ofertas ({myOffers.length})</h2>
                <span className="text-[11px] text-slate-400">
                  Destacar {featuredDays} días: ${featuredPriceUSD.toFixed(2)} USD de saldo disponible
                </span>
              </div>
              {myOffers.length > 0 && (
                <div className="flex items-center gap-2">
                  {myOffers.some((o) => o.activa) ? (
                    <button
                      type="button"
                      disabled={bulkPausing}
                      onClick={() => void handleToggleAllOffers(false)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[11px] font-semibold hover:bg-amber-500/20 disabled:opacity-50 cursor-pointer"
                    >
                      <PauseCircle className="w-3.5 h-3.5" />
                      Modo Ausente (Pausar)
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={bulkPausing}
                      onClick={() => void handleToggleAllOffers(true)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[11px] font-semibold hover:bg-emerald-500/25 disabled:opacity-50 cursor-pointer"
                    >
                      <PlayCircle className="w-3.5 h-3.5" />
                      Reactivar Todas
                    </button>
                  )}
                </div>
              )}
            </div>
            {myOffers.length === 0 ? (
              <p className="text-xs text-slate-400">Aún no has publicado ofertas.</p>
            ) : (
              <div className="divide-y divide-white/5">
                {myOffers.map((of) => {
                  const isFeat = isOfferFeaturedActive(of);
                  const untilDate = of.destacadaHasta?.toDate?.();
                  return (
                    <div
                      key={of.id}
                      className={`py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        !of.activa ? 'opacity-70' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <div className="text-sm font-medium text-white truncate">{of.titulo}</div>
                          {!of.activa && (
                            <span className="text-[11px] text-amber-300 font-semibold shrink-0">
                              · Pausada
                            </span>
                          )}
                          {isFeat && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-[#F0B90B] font-semibold shrink-0">
                              <Zap className="w-3 h-3" />
                              Destacada{untilDate ? ` hasta ${untilDate.toLocaleDateString()}` : ''}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-400 font-mono-tabular">
                          {of.juegoNombre} · {of.precioBase} {of.monedaBase} · Stock: {of.stock}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {!isFeat && of.activa && (
                          <button
                            type="button"
                            disabled={
                              boostingOfferId === of.id || safeSaldoDisponible < featuredPriceUSD
                            }
                            onClick={() => void handleBoostOffer(of)}
                            title={
                              safeSaldoDisponible < featuredPriceUSD
                                ? `Necesitas $${featuredPriceUSD.toFixed(2)} USD disponibles`
                                : `Destacar por ${featuredDays} días`
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#F0B90B]/15 border border-[#F0B90B]/35 text-[#F0B90B] text-[11px] font-semibold hover:bg-[#F0B90B]/25 disabled:opacity-40 cursor-pointer"
                          >
                            <Zap className="w-3 h-3" />
                            {boostingOfferId === of.id
                              ? 'Activando...'
                              : `Destacar (${featuredDays}d)`}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleToggleOfferActive(of)}
                          title={of.activa ? 'Pausar oferta' : 'Reactivar oferta'}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border cursor-pointer ${
                            of.activa
                              ? 'bg-[#090D12] border-white/10 text-slate-300 hover:border-amber-500/40 hover:text-amber-300'
                              : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/25'
                          }`}
                        >
                          {of.activa ? (
                            <>
                              <PauseCircle className="w-3 h-3" />
                              Pausar
                            </>
                          ) : (
                            <>
                              <PlayCircle className="w-3 h-3" />
                              Activar
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleUpdateStock(of, -1)}
                          className="w-7 h-7 rounded bg-[#090D12] border border-white/10 text-xs text-slate-200 hover:border-white/30 cursor-pointer"
                        >
                          -
                        </button>
                        <button
                          type="button"
                          onClick={() => handleUpdateStock(of, 1)}
                          className="w-7 h-7 rounded bg-[#090D12] border border-white/10 text-xs text-slate-200 hover:border-white/30 cursor-pointer"
                        >
                          +
                        </button>
                        <button
                          type="button"
                          onClick={() => handleUpdateStock(of, 5)}
                          title="Reabastecer +5 unidades"
                          className="px-2 h-7 rounded bg-[#090D12] border border-white/10 text-[11px] font-mono-tabular text-emerald-400 hover:border-emerald-500/40 cursor-pointer"
                        >
                          +5
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteOffer(of.id)}
                          aria-label="Eliminar oferta"
                          className="p-1.5 rounded text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Withdrawal request */}
          <div className="bg-[#111722] border border-white/10 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold text-white">Retirar Fondos</h2>
                <p className="text-[11px] text-slate-400">
                  Tarifa de retiro: {retiroFeePct}% +{' '}
                  {retiroMetodo === 'USDT_BSC' || retiroMetodo === 'BINANCE_USDT'
                    ? `${retiroFeeFijoUSD} USDT`
                    : `${formatMoney(retiroFeeFijoCOP, 'COP')}`}
                </p>
              </div>
              <span className="text-xs text-slate-400 font-mono-tabular">
                Mínimo: ${minWithdrawUSD.toFixed(2)} USD
              </span>
            </div>

            {safeSaldoDisponible < minWithdrawUSD && (
              <div className="p-3 rounded-lg bg-[#090D12] border border-white/10 text-xs text-slate-400">
                Necesitas al menos{' '}
                <span className="font-mono-tabular font-semibold text-white">
                  ${minWithdrawUSD.toFixed(2)} USDT
                </span>{' '}
                disponibles para habilitar los retiros.
              </div>
            )}

            <form onSubmit={handleRequestWithdrawal} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="number"
                step="0.01"
                min={minWithdrawUSD}
                required
                value={retiroMontoUSD}
                onChange={(e) => setRetiroMontoUSD(e.target.value)}
                placeholder={`Monto USD (mín. ${minWithdrawUSD})`}
                className="px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white font-mono-tabular focus:outline-none focus:border-emerald-500"
              />
              <select
                value={retiroMetodo}
                onChange={(e) => setRetiroMetodo(e.target.value as MetodoRetiro)}
                className="px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white focus:outline-none"
              >
                <option value="USDT_BSC">USDT (BEP20 · Automático)</option>
                <option value="BINANCE_USDT">Binance Pay (USDT Manual)</option>
                <option value="NEQUI_COP">Nequi (COP)</option>
                <option value="BANCOLOMBIA_COP">Bancolombia (COP)</option>
              </select>
              <input
                type="text"
                required
                minLength={4}
                maxLength={140}
                value={retiroCuenta}
                onChange={(e) => setRetiroCuenta(e.target.value)}
                placeholder={
                  retiroMetodo === 'USDT_BSC'
                    ? 'Billetera BEP20 (0x...)'
                    : 'ID Binance / Número de cuenta'
                }
                className="px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white font-mono-tabular focus:outline-none focus:border-emerald-500"
              />

              {withdrawalPreview && (
                <div className="sm:col-span-3 p-3 rounded-lg bg-[#090D12] border border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-400">
                    Descuento red ({retiroFeePct}% +{' '}
                    {withdrawalPreview.isCrypto
                      ? `${retiroFeeFijoUSD} USDT`
                      : formatMoney(retiroFeeFijoCOP, 'COP')}
                    ):{' '}
                    <span className="font-mono-tabular text-slate-200">
                      {withdrawalPreview.isCrypto
                        ? `-${withdrawalPreview.feeUSD.toFixed(2)} USDT`
                        : `-${formatMoney(withdrawalPreview.feeLocal, 'COP')}`}
                    </span>
                  </span>
                  <span className="font-semibold text-emerald-400 font-mono-tabular">
                    Recibirás neto:{' '}
                    {withdrawalPreview.isCrypto
                      ? `${Math.max(0, withdrawalPreview.netUSD).toFixed(2)} USDT`
                      : formatMoney(Math.max(0, withdrawalPreview.netLocal), 'COP')}
                  </span>
                </div>
              )}

              <button
                type="submit"
                disabled={retiroLoading || safeSaldoDisponible < minWithdrawUSD}
                className="sm:col-span-3 flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#F0B90B] text-slate-950 font-bold text-xs hover:bg-[#f5c531] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                <ArrowUpRight className="w-4 h-4" />
                {retiroLoading
                  ? 'Procesando retiro...'
                  : retiroMetodo === 'USDT_BSC'
                  ? 'Retirar USDT (BEP20)'
                  : 'Solicitar Retiro'}
              </button>
            </form>
            {retiroMsg && (
              <div
                className={`text-xs ${retiroIsError ? 'text-rose-300' : 'text-emerald-300'}`}
              >
                {retiroMsg}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Wallet Transaction History */}
      <div className="bg-[#111722] border border-white/10 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="w-5 h-5 text-emerald-400" />
            <h2 className="text-lg font-bold text-white">Historial de Transacciones de Billetera</h2>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs text-slate-400 font-mono-tabular">
              {walletTransactions.length} movimientos
            </span>
            {walletTransactions.length > 0 && (
              <button
                type="button"
                onClick={handleExportWalletCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs text-slate-200 hover:border-emerald-500/40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-emerald-400" />
                Exportar CSV
              </button>
            )}
          </div>
        </div>

        {walletTransactions.length === 0 ? (
          <p className="text-xs text-slate-400 py-4">
            Aún no registras ventas ni solicitudes de retiro en tu billetera.
          </p>
        ) : (
          <div className="divide-y divide-white/5">
            {walletTransactions.map((tx) => (
              <div
                key={tx.id}
                className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                      tx.tipo === 'venta'
                        ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                        : 'bg-[#F0B90B]/10 border-[#F0B90B]/20 text-[#F0B90B]'
                    }`}
                  >
                    {tx.tipo === 'venta' ? (
                      <ArrowDownLeft className="w-4 h-4" />
                    ) : (
                      <ArrowUpRight className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-white truncate">{tx.titulo}</div>
                    <div className="text-xs text-slate-400 truncate">{tx.detalle}</div>
                  </div>
                </div>

                <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 pl-11 sm:pl-0 shrink-0">
                  <div
                    className={`text-sm font-bold font-mono-tabular ${
                      tx.signo === '+' ? 'text-emerald-400' : 'text-white'
                    }`}
                  >
                    {tx.signo}
                    {tx.montoUSD.toFixed(2)} USDT
                    {currency === 'COP' && (
                      <span className="ml-1.5 text-[11px] font-normal text-slate-400">
                        ({formatMoney(fromUSD(tx.montoUSD, 'COP', safeTasaCOP), 'COP')})
                      </span>
                    )}
                  </div>
                  <span className={`text-xs font-medium ${tx.estadoColor}`}>{tx.estadoLabel}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
