import { useEffect, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowUpRight,
  CheckCircle2,
  Clock,
  DollarSign,
  ExternalLink,
  Gamepad2,
  QrCode,
  Scale,
  Settings,
  ShieldCheck,
  Sparkles,
  Upload,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  ConfiguracionGeneral,
  ConfiguracionPagos,
  IngresoAdmin,
  Juego,
  Moneda,
  Oferta,
  Orden,
  Retiro,
  SolicitudKyc,
  Usuario,
} from '../types';
import { formatMoney, fromUSD } from '../utils/currency';
import { DEFAULT_CONFIG, DEFAULT_GAMES, DEFAULT_PAYMENT_CONFIG } from '../utils/defaultCatalog';
import { compressImageToBase64, isImageFile } from '../utils/imageCompression';
import { playNotificationSound } from '../utils/sound';

interface AdminDashboardProps {
  usuario: Usuario;
  config: ConfiguracionGeneral;
  paymentConfig: ConfiguracionPagos;
  currency: Moneda;
  juegos: Juego[];
  ofertas: Oferta[];
  onInspectOrder: (ordenId: string) => void;
}

type AdminSection = 'pagos' | 'retiros' | 'resumen' | 'juegos' | 'kyc' | 'disputas' | 'config';

export function AdminDashboard({
  usuario,
  config,
  paymentConfig,
  currency,
  juegos,
  ofertas,
  onInspectOrder,
}: AdminDashboardProps) {
  const [section, setSection] = useState<AdminSection>('pagos');
  const [kycList, setKycList] = useState<SolicitudKyc[]>([]);
  const [allOrders, setAllOrders] = useState<Orden[]>([]);
  const [ingresos, setIngresos] = useState<IngresoAdmin[]>([]);
  const [retiros, setRetiros] = useState<Retiro[]>([]);
  const [processingOrderId, setProcessingOrderId] = useState<string | null>(null);

  // Config general form
  const [tasaCOP, setTasaCOP] = useState(String(config.tasaCOP));
  const [comisionCompradorPct, setComisionCompradorPct] = useState(String(config.comisionCompradorPct));
  const [comisionVendedorPct, setComisionVendedorPct] = useState(String(config.comisionVendedorPct));
  const [sandboxMode, setSandboxMode] = useState(config.sandboxMode);
  const [nowpaymentsApiKey, setNowpaymentsApiKey] = useState(
    config.nowpaymentsApiKey || DEFAULT_CONFIG.nowpaymentsApiKey
  );
  const [preferredNetwork, setPreferredNetwork] = useState(
    config.preferredNetwork || DEFAULT_CONFIG.preferredNetwork
  );
  const [paymentMode, setPaymentMode] = useState<'automatic' | 'manual'>(
    config.paymentMode || 'automatic'
  );
  const [autoWithdrawEnabled, setAutoWithdrawEnabled] = useState(
    config.autoWithdrawEnabled ?? true
  );
  const [maxAutoWithdrawUSD, setMaxAutoWithdrawUSD] = useState(
    String(config.maxAutoWithdrawUSD ?? 50)
  );
  const [minWithdrawUSD, setMinWithdrawUSD] = useState(String(config.minWithdrawUSD ?? 5));

  // Config pagos form
  const [binancePayId, setBinancePayId] = useState(paymentConfig.binancePayId);
  const [imagenQrUrl, setImagenQrUrl] = useState(paymentConfig.imagenQrUrl);
  const [nequiNumero, setNequiNumero] = useState(paymentConfig.nequiNumero);
  const [nequiTitular, setNequiTitular] = useState(paymentConfig.nequiTitular);
  const [instruccionesPago, setInstruccionesPago] = useState(paymentConfig.instrucciones);
  const [soporteWhatsapp, setSoporteWhatsapp] = useState(paymentConfig.soporteWhatsapp);
  const [soporteTelegram, setSoporteTelegram] = useState(paymentConfig.soporteTelegram);
  const [uploadingQr, setUploadingQr] = useState(false);
  const [previewImage, setPreviewImage] = useState<string | null>(null);

  const [adminMsg, setAdminMsg] = useState('');

  // New game form
  const [gameNombre, setGameNombre] = useState('');
  const [gameImagen, setGameImagen] = useState('');
  const [gameCategorias, setGameCategorias] = useState('Monedas, Cuentas, Ítems, Recargas, Boosting');

  // Sound notification tracking for newly submitted payment receipts
  const ordersInitializedRef = useRef(false);
  const knownPendingIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setTasaCOP(String(config.tasaCOP));
    setComisionCompradorPct(String(config.comisionCompradorPct));
    setComisionVendedorPct(String(config.comisionVendedorPct));
    setSandboxMode(config.sandboxMode);
    setNowpaymentsApiKey(config.nowpaymentsApiKey || DEFAULT_CONFIG.nowpaymentsApiKey);
    setPreferredNetwork(config.preferredNetwork || DEFAULT_CONFIG.preferredNetwork);
    setPaymentMode(config.paymentMode || 'automatic');
    setAutoWithdrawEnabled(config.autoWithdrawEnabled ?? true);
    setMaxAutoWithdrawUSD(String(config.maxAutoWithdrawUSD ?? 50));
    setMinWithdrawUSD(String(config.minWithdrawUSD ?? 5));
  }, [config]);

  useEffect(() => {
    setBinancePayId(paymentConfig.binancePayId);
    setImagenQrUrl(paymentConfig.imagenQrUrl);
    setNequiNumero(paymentConfig.nequiNumero);
    setNequiTitular(paymentConfig.nequiTitular);
    setInstruccionesPago(paymentConfig.instrucciones);
    setSoporteWhatsapp(paymentConfig.soporteWhatsapp);
    setSoporteTelegram(paymentConfig.soporteTelegram);
  }, [paymentConfig]);

  useEffect(() => {
    const unsubKyc = onSnapshot(
      query(collection(db, 'solicitudes_kyc'), orderBy('createdAt', 'desc'), limit(50)),
      (snap) => setKycList(snap.docs.map((d) => d.data() as SolicitudKyc)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'solicitudes_kyc')
    );

    const unsubOrders = onSnapshot(
      query(collection(db, 'ordenes'), orderBy('createdAt', 'desc'), limit(60)),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Orden, 'id'>) }));
        const pendingIds = list.filter((o) => o.estado === 'verificando_pago').map((o) => o.id);

        if (ordersInitializedRef.current) {
          const hasNewPending = pendingIds.some((id) => !knownPendingIdsRef.current.has(id));
          if (hasNewPending) {
            playNotificationSound('order');
          }
        } else {
          ordersInitializedRef.current = true;
        }
        knownPendingIdsRef.current = new Set(pendingIds);
        setAllOrders(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'ordenes')
    );

    const unsubIngresos = onSnapshot(
      query(collection(db, 'ingresos_admin'), orderBy('createdAt', 'desc'), limit(50)),
      (snap) =>
        setIngresos(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<IngresoAdmin, 'id'>) }))),
      (err) => handleFirestoreError(err, OperationType.LIST, 'ingresos_admin')
    );

    const unsubRetiros = onSnapshot(
      query(collection(db, 'retiros'), orderBy('createdAt', 'desc'), limit(50)),
      (snap) => setRetiros(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Retiro, 'id'>) }))),
      (err) => handleFirestoreError(err, OperationType.LIST, 'retiros')
    );

    return () => {
      unsubKyc();
      unsubOrders();
      unsubIngresos();
      unsubRetiros();
    };
  }, []);

  const totalRevenueUSD = ingresos.reduce((acc, item) => acc + item.totalGananciaUSD, 0);
  const pendingPayments = allOrders.filter((o) => o.estado === 'verificando_pago');
  const disputes = allOrders.filter((o) => o.estado === 'en_disputa');
  const activeDisputesOrOrders = allOrders.filter(
    (o) =>
      o.estado === 'en_disputa' ||
      o.estado === 'pagado_retenido' ||
      o.estado === 'entregado_por_vendedor'
  );
  const pendingKyc = kycList.filter((k) => k.estado === 'pendiente');
  const pendingRetiros = retiros.filter(
    (r) => r.estado === 'pendiente' || r.estado === 'pendiente_revision'
  );

  const handleSeedBaseGames = async () => {
    setAdminMsg('');
    try {
      const existingSnap = await getDocs(query(collection(db, 'juegos'), limit(50)));
      const existingCreatedAtMap = new Map<string, unknown>();
      existingSnap.docs.forEach((d) => {
        existingCreatedAtMap.set(d.id, d.data().createdAt);
      });

      const batch = writeBatch(db);
      for (const g of DEFAULT_GAMES) {
        const prevCreatedAt = existingCreatedAtMap.get(g.id);
        batch.set(
          doc(db, 'juegos', g.id),
          {
            ...g,
            createdAt: prevCreatedAt || serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
      batch.set(
        doc(db, 'configuracion', 'general'),
        {
          tasaCOP: Number(tasaCOP) || 4200,
          comisionCompradorPct: Number(comisionCompradorPct) || 2,
          comisionVendedorPct: Number(comisionVendedorPct) || 3,
          sandboxMode,
          nowpaymentsApiKey: nowpaymentsApiKey.trim() || DEFAULT_CONFIG.nowpaymentsApiKey,
          preferredNetwork: preferredNetwork.trim().toLowerCase() || 'usdtbsc',
          paymentMode,
          autoWithdrawEnabled,
          maxAutoWithdrawUSD: Math.max(1, Number(maxAutoWithdrawUSD) || 50),
          minWithdrawUSD: Math.max(1, Number(minWithdrawUSD) || 5),
          updatedAt: serverTimestamp(),
          updatedBy: usuario.uid,
        },
        { merge: true }
      );
      batch.set(
        doc(db, 'configuracion', 'pagos'),
        {
          binancePayId: binancePayId.trim() || DEFAULT_PAYMENT_CONFIG.binancePayId,
          imagenQrUrl: imagenQrUrl.trim(),
          nequiNumero: nequiNumero.trim(),
          nequiTitular: nequiTitular.trim(),
          instrucciones: instruccionesPago.trim() || DEFAULT_PAYMENT_CONFIG.instrucciones,
          soporteWhatsapp: soporteWhatsapp.trim() || DEFAULT_PAYMENT_CONFIG.soporteWhatsapp,
          soporteTelegram: soporteTelegram.trim() || DEFAULT_PAYMENT_CONFIG.soporteTelegram,
          updatedAt: serverTimestamp(),
          updatedBy: usuario.uid,
        },
        { merge: true }
      );
      await batch.commit();
      setAdminMsg('Catálogo base, pasarela NOWPayments y datos de pago sincronizados.');
    } catch (err) {
      setAdminMsg(err instanceof Error ? err.message : 'Error inicializando catálogo.');
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminMsg('');
    try {
      await setDoc(doc(db, 'configuracion', 'general'), {
        tasaCOP: Number(tasaCOP),
        comisionCompradorPct: Number(comisionCompradorPct),
        comisionVendedorPct: Number(comisionVendedorPct),
        sandboxMode,
        nowpaymentsApiKey: nowpaymentsApiKey.trim() || DEFAULT_CONFIG.nowpaymentsApiKey,
        preferredNetwork: preferredNetwork.trim().toLowerCase() || 'usdtbsc',
        paymentMode,
        autoWithdrawEnabled,
        maxAutoWithdrawUSD: Math.max(1, Number(maxAutoWithdrawUSD) || 50),
        minWithdrawUSD: Math.max(1, Number(minWithdrawUSD) || 5),
        updatedAt: serverTimestamp(),
        updatedBy: usuario.uid,
      });
      setAdminMsg('Configuración de pasarela NOWPayments, retiros y tarifas guardada.');
    } catch (err) {
      setAdminMsg(err instanceof Error ? err.message : 'Error guardando configuración.');
    }
  };

  const handleUploadQrImage = async (file: File) => {
    if (!isImageFile(file)) {
      setAdminMsg('Archivo no válido: el código QR debe ser una imagen (PNG, JPG o WEBP).');
      return;
    }
    setUploadingQr(true);
    setAdminMsg('');
    try {
      const base64Url = await compressImageToBase64(file);
      setImagenQrUrl(base64Url);
      setAdminMsg('Imagen QR comprimida y lista. Pulsa "Guardar Datos de Pago y Soporte" para publicar.');
    } catch (err) {
      setAdminMsg(err instanceof Error ? err.message : 'Error procesando imagen QR.');
    } finally {
      setUploadingQr(false);
    }
  };

  const handleSavePaymentConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminMsg('');
    if (binancePayId.trim().length < 2) {
      setAdminMsg('El Binance Pay ID debe tener al menos 2 caracteres.');
      return;
    }
    try {
      await setDoc(doc(db, 'configuracion', 'pagos'), {
        binancePayId: binancePayId.trim(),
        imagenQrUrl: imagenQrUrl.trim(),
        nequiNumero: nequiNumero.trim(),
        nequiTitular: nequiTitular.trim(),
        instrucciones: instruccionesPago.trim(),
        soporteWhatsapp: soporteWhatsapp.trim(),
        soporteTelegram: soporteTelegram.trim(),
        updatedAt: serverTimestamp(),
        updatedBy: usuario.uid,
      });
      setAdminMsg('Datos de Binance Pay, QR, Nequi y Soporte actualizados en vivo.');
    } catch (err) {
      setAdminMsg(err instanceof Error ? err.message : 'Error guardando datos de pago.');
    }
  };

  const handleApprovePayment = async (orden: Orden) => {
    setAdminMsg('');
    setProcessingOrderId(orden.id);
    try {
      await runTransaction(db, async (tx) => {
        const ordRef = doc(db, 'ordenes', orden.id);
        const sellerRef = doc(db, 'usuarios', orden.vendedorId);

        const [ordSnap, sellerSnap] = await Promise.all([tx.get(ordRef), tx.get(sellerRef)]);
        if (!ordSnap.exists()) throw new Error('La orden no existe.');
        if (ordSnap.data().estado !== 'verificando_pago') {
          throw new Error('Esta orden ya no está pendiente de verificación.');
        }
        if (!sellerSnap.exists()) throw new Error('Perfil del vendedor no encontrado.');

        const currentRetenido = Number(sellerSnap.data().saldoRetenido || 0);
        tx.update(ordRef, {
          estado: 'pagado_retenido',
          resolucionAdmin: 'Comprobante verificado. Saldo retenido en custodia Escrow.',
          updatedAt: serverTimestamp(),
        });
        tx.update(sellerRef, {
          saldoRetenido: Number((currentRetenido + orden.montoNetoVendedorUSD).toFixed(4)),
          lastOrderId: orden.id,
          updatedAt: serverTimestamp(),
        });
      });
      setAdminMsg(
        `Pago de orden #${orden.id.slice(-8)} aprobado. ${orden.montoNetoVendedorUSD.toFixed(2)} USDT acreditados al Escrow del vendedor.`
      );
    } catch (err) {
      setAdminMsg(err instanceof Error ? err.message : 'Error aprobando pago.');
    } finally {
      setProcessingOrderId(null);
    }
  };

  const handleRejectPayment = async (orden: Orden) => {
    setAdminMsg('');
    setProcessingOrderId(orden.id);
    try {
      await runTransaction(db, async (tx) => {
        const ordRef = doc(db, 'ordenes', orden.id);
        const ofertaRef = doc(db, 'ofertas', orden.ofertaId);

        const [ordSnap, ofertaSnap] = await Promise.all([tx.get(ordRef), tx.get(ofertaRef)]);
        if (!ordSnap.exists()) throw new Error('La orden no existe.');
        if (ordSnap.data().estado !== 'verificando_pago') {
          throw new Error('Esta orden ya fue procesada.');
        }

        tx.update(ordRef, {
          estado: 'pago_rechazado',
          resolucionAdmin: 'Comprobante rechazado por SuperAdmin (referencia no válida o no recibida).',
          updatedAt: serverTimestamp(),
        });

        if (ofertaSnap.exists()) {
          tx.update(ofertaRef, {
            stock: Number(ofertaSnap.data().stock || 0) + orden.cantidad,
            updatedAt: serverTimestamp(),
          });
        }
      });
      setAdminMsg(`Pago de orden #${orden.id.slice(-8)} rechazado y stock devuelto al catálogo.`);
    } catch (err) {
      setAdminMsg(err instanceof Error ? err.message : 'Error rechazando pago.');
    } finally {
      setProcessingOrderId(null);
    }
  };

  const handleAddGame = async (e: React.FormEvent) => {
    e.preventDefault();
    const slug = gameNombre
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    if (!slug || gameNombre.trim().length < 2) return;
    const cats = gameCategorias
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 10);

    try {
      const gameRef = doc(db, 'juegos', slug);
      const existingSnap = await getDoc(gameRef);
      await setDoc(gameRef, {
        id: slug,
        nombre: gameNombre.trim(),
        slug,
        imagenUrl: gameImagen.trim(),
        categorias: cats.length > 0 ? cats : ['Monedas', 'Cuentas'],
        activo: true,
        orden: existingSnap.exists() ? Number(existingSnap.data().orden || juegos.length + 1) : juegos.length + 1,
        createdAt: existingSnap.exists() ? existingSnap.data().createdAt : serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setGameNombre('');
      setGameImagen('');
      setAdminMsg(`Juego "${gameNombre.trim()}" guardado.`);
    } catch (err) {
      setAdminMsg(err instanceof Error ? err.message : 'Error creando juego.');
    }
  };

  const handleToggleFeatured = async (oferta: Oferta) => {
    await updateDoc(doc(db, 'ofertas', oferta.id), {
      destacada: !oferta.destacada,
      updatedAt: serverTimestamp(),
    });
  };

  const handleKycDecision = async (req: SolicitudKyc, approved: boolean) => {
    setAdminMsg('');
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'solicitudes_kyc', req.uid), {
        estado: approved ? 'aprobado' : 'rechazado',
        notaAdmin: approved ? 'Identidad verificada por SuperAdmin.' : 'Documento no válido.',
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'usuarios', req.uid), {
        rol: approved ? 'vendedor' : 'comprador',
        verificado: approved,
        kycEstado: approved ? 'aprobado' : 'rechazado',
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'perfiles_publicos', req.uid), {
        verificado: approved,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setAdminMsg(`KYC de ${req.nombreCompleto} ${approved ? 'aprobado' : 'rechazado'}.`);
    } catch (err) {
      setAdminMsg(err instanceof Error ? err.message : 'Error procesando KYC.');
    }
  };

  const handleResolveDispute = async (orden: Orden, decision: 'release_seller' | 'refund_buyer') => {
    setAdminMsg('');
    try {
      await runTransaction(db, async (tx) => {
        const ordRef = doc(db, 'ordenes', orden.id);
        const sellerRef = doc(db, 'usuarios', orden.vendedorId);
        const pubRef = doc(db, 'perfiles_publicos', orden.vendedorId);

        const [ordSnap, sellerSnap, pubSnap] = await Promise.all([
          tx.get(ordRef),
          tx.get(sellerRef),
          tx.get(pubRef),
        ]);
        if (!ordSnap.exists()) throw new Error('Orden no encontrada.');
        if (!sellerSnap.exists()) throw new Error('Vendedor no encontrado.');

        const sellerData = sellerSnap.data();
        const nextRetenido = Math.max(
          0,
          Number((Number(sellerData.saldoRetenido || 0) - orden.montoNetoVendedorUSD).toFixed(4))
        );

        if (decision === 'release_seller') {
          tx.update(ordRef, {
            estado: 'completado',
            resolucionAdmin: 'Disputa resuelta a favor del vendedor. Fondos Escrow liberados.',
            updatedAt: serverTimestamp(),
          });
          tx.update(sellerRef, {
            saldoRetenido: nextRetenido,
            saldoDisponible: Number(
              (Number(sellerData.saldoDisponible || 0) + orden.montoNetoVendedorUSD).toFixed(4)
            ),
            ventasCompletadas: Number(sellerData.ventasCompletadas || 0) + 1,
            updatedAt: serverTimestamp(),
          });
          if (pubSnap.exists()) {
            tx.update(pubRef, {
              ventasCompletadas: Number(pubSnap.data().ventasCompletadas || 0) + 1,
              updatedAt: serverTimestamp(),
            });
          }
          tx.set(doc(db, 'ingresos_admin', orden.id), {
            ordenId: orden.id,
            vendedorId: orden.vendedorId,
            compradorId: orden.compradorId,
            comisionCompradorUSD: orden.comisionCompradorUSD,
            comisionVendedorUSD: orden.comisionVendedorUSD,
            totalGananciaUSD: Number(
              (orden.comisionCompradorUSD + orden.comisionVendedorUSD).toFixed(4)
            ),
            createdAt: serverTimestamp(),
          });
        } else {
          tx.update(ordRef, {
            estado: 'reembolsado',
            resolucionAdmin: 'Disputa resuelta a favor del comprador. Saldo Escrow reembolsado.',
            updatedAt: serverTimestamp(),
          });
          tx.update(sellerRef, {
            saldoRetenido: nextRetenido,
            updatedAt: serverTimestamp(),
          });
        }
      });
      setAdminMsg(`Disputa de orden #${orden.id.slice(-6)} resuelta.`);
    } catch (err) {
      setAdminMsg(err instanceof Error ? err.message : 'Error resolviendo disputa.');
    }
  };

  const handleWithdrawalDecision = async (retiro: Retiro, approved: boolean) => {
    setAdminMsg('');
    try {
      await runTransaction(db, async (tx) => {
        const retRef = doc(db, 'retiros', retiro.id);
        const sellerRef = doc(db, 'usuarios', retiro.vendedorId);
        const [retSnap, sellerSnap] = await Promise.all([tx.get(retRef), tx.get(sellerRef)]);
        if (!retSnap.exists()) {
          throw new Error('Solicitud de retiro no encontrada.');
        }
        const estadoActual = retSnap.data().estado;
        if (estadoActual !== 'pendiente' && estadoActual !== 'pendiente_revision') {
          throw new Error('Este retiro ya fue procesado.');
        }

        tx.update(retRef, {
          estado: approved ? 'aprobado' : 'rechazado',
          notaAdmin: approved
            ? 'Pago ejecutado manualmente por SuperAdmin.'
            : 'Retiro rechazado y devuelto al saldo disponible del vendedor.',
          updatedAt: serverTimestamp(),
        });

        if (!approved && sellerSnap.exists()) {
          tx.update(sellerRef, {
            saldoDisponible: Number(
              (Number(sellerSnap.data().saldoDisponible || 0) + retiro.montoUSD).toFixed(4)
            ),
            updatedAt: serverTimestamp(),
          });
        }
      });
      setAdminMsg(
        `Retiro ${approved ? 'aprobado manualmente' : 'rechazado y devuelto al saldo'}.`
      );
    } catch (err) {
      setAdminMsg(err instanceof Error ? err.message : 'Error procesando retiro.');
    }
  };

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Panel Global SuperAdmin</h1>
          <p className="text-xs text-slate-400 mt-1">
            Control maestro: {usuario.email} · Tasa actual: 1 USD = {config.tasaCOP} COP · Modo:{' '}
            {paymentMode === 'automatic' ? 'NOWPayments Automático' : 'Manual'}
          </p>
        </div>

        <div className="flex flex-wrap gap-1 p-1 bg-[#111722] border border-white/10 rounded-lg">
          {(
            [
              { id: 'pagos', label: `Pagos (${pendingPayments.length})`, icon: Clock },
              { id: 'retiros', label: `Solicitudes de Retiro (${pendingRetiros.length})`, icon: ArrowUpRight },
              { id: 'resumen', label: 'Ingresos', icon: DollarSign },
              { id: 'juegos', label: `Juegos (${juegos.length})`, icon: Gamepad2 },
              { id: 'kyc', label: `KYC (${pendingKyc.length})`, icon: Users },
              { id: 'disputas', label: `Disputas (${disputes.length})`, icon: Scale },
              { id: 'config', label: 'Configuración', icon: Settings },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const highlightPending =
              ((t.id === 'pagos' && pendingPayments.length > 0) ||
                (t.id === 'retiros' && pendingRetiros.length > 0)) &&
              section !== t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSection(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  section === t.id
                    ? 'bg-emerald-500 text-slate-950 font-semibold'
                    : highlightPending
                    ? 'bg-[#F0B90B]/15 text-[#F0B90B] border border-[#F0B90B]/30 hover:bg-[#F0B90B]/25'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {adminMsg && (
        <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
          {adminMsg}
        </div>
      )}

      {section === 'pagos' && (
        <div className="space-y-5">
          <div className="bg-[#111722] border border-[#F0B90B]/35 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs font-semibold text-[#F0B90B]">
                Cola de Verificación Manual Binance Pay / Nequi
              </div>
              <h2 className="text-lg font-bold text-white">
                Pagos Pendientes ({pendingPayments.length})
              </h2>
              <p className="text-xs text-slate-400">
                Revisa la captura de transferencia y el ID de transacción. Al aprobar, el monto neto se
                acredita al Escrow (saldoRetenido) del vendedor y se habilita la entrega.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSection('config')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/5 border border-white/10 text-xs font-medium text-white hover:border-[#F0B90B]/40 shrink-0 cursor-pointer"
            >
              <QrCode className="w-4 h-4 text-[#F0B90B]" />
              Editar Binance Pay ID / QR
            </button>
          </div>

          {pendingPayments.length === 0 ? (
            <div className="bg-[#111722] border border-white/10 rounded-xl p-10 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" />
              <div className="text-sm font-semibold text-white">No hay pagos pendientes por verificar</div>
              <p className="text-xs text-slate-400">
                Cuando un comprador envíe un comprobante, aparecerá aquí con alerta sonora automática.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {pendingPayments.map((ord) => {
                const isBusy = processingOrderId === ord.id;
                return (
                  <div
                    key={ord.id}
                    className="bg-[#111722] border border-[#F0B90B]/30 rounded-xl p-5 space-y-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-xs font-mono-tabular text-[#F0B90B] font-semibold">
                          #{ord.id.slice(-8)} ·{' '}
                          {ord.metodoPago === 'NOWPAYMENTS_AUTO'
                            ? 'NOWPayments (USDT Auto)'
                            : ord.metodoPago === 'NEQUI_MANUAL'
                            ? 'Nequi (COP)'
                            : 'Binance Pay (USDT)'}
                        </div>
                        <h3 className="text-sm font-bold text-white mt-0.5">{ord.ofertaTitulo}</h3>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Comprador: {ord.compradorNombre} → Vendedor: {ord.vendedorNombre}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-base font-bold text-white font-mono-tabular">
                          {ord.totalPagadoUSD.toFixed(2)} USDT
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono-tabular">
                          {formatMoney(fromUSD(ord.totalPagadoUSD, 'COP', ord.tasaCOPSnapshot), 'COP')}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3 p-3 rounded-lg bg-[#090D12] border border-white/10 text-xs">
                      <div>
                        <div className="text-[11px] text-slate-400">ID Transacción Reportado</div>
                        <div className="font-mono-tabular font-bold text-white break-all mt-0.5">
                          {ord.referenciaPago}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-400">Neto a retener (Vendedor)</div>
                        <div className="font-mono-tabular font-semibold text-emerald-400 mt-0.5">
                          {ord.montoNetoVendedorUSD.toFixed(2)} USDT
                        </div>
                      </div>
                    </div>

                    {ord.comprobantePagoUrl && ord.comprobantePagoUrl !== 'nowpayments_auto' && (
                      <button
                        type="button"
                        onClick={() => setPreviewImage(ord.comprobantePagoUrl)}
                        className="group relative block w-full rounded-lg overflow-hidden border border-white/10 bg-[#090D12] cursor-pointer"
                      >
                        <img
                          src={ord.comprobantePagoUrl}
                          alt={`Comprobante de pago orden ${ord.id}`}
                          referrerPolicy="no-referrer"
                          className="w-full h-56 object-contain bg-[#090D12]"
                        />
                        <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 px-2.5 py-1 rounded bg-black/80 text-[11px] text-white border border-white/15">
                          <ExternalLink className="w-3 h-3" />
                          Ver tamaño completo
                        </span>
                      </button>
                    )}

                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleApprovePayment(ord)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-lg bg-emerald-500 text-slate-950 font-bold text-xs hover:bg-emerald-400 disabled:opacity-60 cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        {isBusy ? 'Procesando...' : 'Aprobar Pago'}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleRejectPayment(ord)}
                        className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-lg border border-rose-500/40 text-rose-300 font-semibold text-xs hover:bg-rose-500/10 disabled:opacity-60 cursor-pointer"
                      >
                        <XCircle className="w-4 h-4" />
                        Rechazar
                      </button>
                      <button
                        type="button"
                        onClick={() => onInspectOrder(ord.id)}
                        className="px-3 py-2.5 rounded-lg bg-white/5 border border-white/10 text-xs text-slate-200 hover:border-white/25 cursor-pointer"
                      >
                        Ver Orden
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {section === 'retiros' && (
        <div className="bg-[#111722] border border-white/10 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-white">
                Solicitudes de Retiro ({retiros.length})
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Aprueba retiros manuales o en revisión, o rechaza solicitudes para devolver el saldo
                disponible al vendedor.
              </p>
            </div>
            <span className="text-xs font-mono-tabular text-[#F0B90B]">
              Pendientes: {pendingRetiros.length}
            </span>
          </div>

          {retiros.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">
              No hay solicitudes de retiro registradas.
            </p>
          ) : (
            <div className="space-y-3">
              {retiros.map((r) => {
                const isPending = r.estado === 'pendiente' || r.estado === 'pendiente_revision';
                return (
                  <div
                    key={r.id}
                    className="p-4 rounded-lg bg-[#090D12] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="text-xs space-y-1 min-w-0">
                      <div className="font-semibold text-white">
                        {r.vendedorNombre} ·{' '}
                        <span className="font-mono-tabular text-[#F0B90B]">
                          {r.montoUSD.toFixed(2)} USDT
                        </span>{' '}
                        <span className="text-slate-400 font-normal">
                          (≈ {formatMoney(fromUSD(r.montoUSD, 'COP', r.tasaCOPSnapshot), 'COP')})
                        </span>
                      </div>
                      <div className="text-slate-300 font-mono-tabular break-all">
                        {r.metodo === 'USDT_BSC' ? 'USDT BEP20' : r.metodo} · Destino:{' '}
                        {r.cuentaDestino}
                      </div>
                      {r.payoutBatchId && (
                        <div className="text-[11px] text-emerald-400 font-mono-tabular">
                          NOWPayments Payout ID: {r.payoutBatchId}
                        </div>
                      )}
                      {r.notaAdmin && (
                        <div className="text-[11px] text-slate-400">{r.notaAdmin}</div>
                      )}
                    </div>

                    {isPending ? (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleWithdrawalDecision(r, true)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-emerald-500 text-slate-950 font-semibold text-xs hover:bg-emerald-400 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Aprobar Manualmente
                        </button>
                        <button
                          type="button"
                          onClick={() => handleWithdrawalDecision(r, false)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-rose-500/40 text-rose-300 font-semibold text-xs hover:bg-rose-500/10 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Rechazar y Devolver
                        </button>
                      </div>
                    ) : (
                      <span
                        className={`text-xs font-semibold shrink-0 ${
                          r.estado === 'completado' || r.estado === 'aprobado'
                            ? 'text-emerald-400'
                            : 'text-rose-400'
                        }`}
                      >
                        {r.estado === 'completado'
                          ? 'Completado (Auto)'
                          : r.estado === 'aprobado'
                          ? 'Aprobado'
                          : 'Rechazado'}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {section === 'resumen' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-4">
            <div className="bg-[#111722] border border-[#F0B90B]/30 rounded-xl p-5">
              <div className="text-xs text-slate-400">Pagos por Verificar</div>
              <div className="text-2xl font-bold text-[#F0B90B] font-mono-tabular mt-1">
                {pendingPayments.length}
              </div>
            </div>
            <div className="bg-[#111722] border border-white/10 rounded-xl p-5">
              <div className="text-xs text-slate-400">Ganancia Total Plataforma</div>
              <div className="text-2xl font-bold text-emerald-400 font-mono-tabular mt-1">
                {totalRevenueUSD.toFixed(2)} USDT
              </div>
              <div className="text-xs text-slate-400 font-mono-tabular">
                {formatMoney(fromUSD(totalRevenueUSD, currency, config.tasaCOP), currency)}
              </div>
            </div>
            <div className="bg-[#111722] border border-white/10 rounded-xl p-5">
              <div className="text-xs text-slate-400">KYC Pendientes</div>
              <div className="text-2xl font-bold text-[#F0B90B] font-mono-tabular mt-1">
                {pendingKyc.length}
              </div>
            </div>
            <div className="bg-[#111722] border border-white/10 rounded-xl p-5">
              <div className="text-xs text-slate-400">Disputas Activas</div>
              <div className="text-2xl font-bold text-rose-400 font-mono-tabular mt-1">
                {disputes.length}
              </div>
            </div>
            <div className="bg-[#111722] border border-white/10 rounded-xl p-5">
              <div className="text-xs text-slate-400">Retiros Pendientes</div>
              <div className="text-2xl font-bold text-white font-mono-tabular mt-1">
                {pendingRetiros.length}
              </div>
            </div>
          </div>

          <div className="bg-[#111722] border border-white/10 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-white">Catálogo Inicial de Juegos y Pagos</h2>
              <p className="text-xs text-slate-400">
                Sincroniza Roblox, Free Fire, Valorant, Fortnite, EA Sports FC, World of Warcraft y
                configuración de pagos en Firestore.
              </p>
            </div>
            <button
              type="button"
              onClick={handleSeedBaseGames}
              className="px-4 py-2 rounded-lg bg-[#F0B90B] text-slate-950 font-bold text-xs hover:bg-[#f5c531] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Inicializar / Sincronizar Juegos Base
            </button>
          </div>

          <div className="bg-[#111722] border border-white/10 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-white/10 text-sm font-semibold text-white">
              Libro Mayor de Comisiones (ingresos_admin)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/10 text-slate-400">
                    <th className="py-3 px-4">Orden</th>
                    <th className="py-3 px-4 text-right">Fee Comprador</th>
                    <th className="py-3 px-4 text-right">Fee Vendedor</th>
                    <th className="py-3 px-4 text-right">Ganancia Neta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 font-mono-tabular">
                  {ingresos.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-slate-500">
                        Sin comisiones registradas aún.
                      </td>
                    </tr>
                  )}
                  {ingresos.map((ing) => (
                    <tr key={ing.id}>
                      <td className="py-3 px-4 text-slate-200">{ing.ordenId}</td>
                      <td className="py-3 px-4 text-right text-slate-300">
                        {ing.comisionCompradorUSD.toFixed(2)} USD
                      </td>
                      <td className="py-3 px-4 text-right text-slate-300">
                        {ing.comisionVendedorUSD.toFixed(2)} USD
                      </td>
                      <td className="py-3 px-4 text-right text-emerald-400 font-bold">
                        +{ing.totalGananciaUSD.toFixed(2)} USD
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {section === 'juegos' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleAddGame}
            className="lg:col-span-5 bg-[#111722] border border-white/10 rounded-xl p-6 space-y-4 self-start"
          >
            <h2 className="text-base font-bold text-white">Crear o Actualizar Juego</h2>
            <input
              type="text"
              required
              minLength={2}
              value={gameNombre}
              onChange={(e) => setGameNombre(e.target.value)}
              placeholder="Nombre del juego (ej. League of Legends)"
              className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white focus:outline-none focus:border-emerald-500"
            />
            <input
              type="text"
              value={gameImagen}
              onChange={(e) => setGameImagen(e.target.value)}
              placeholder="URL de portada (opcional)"
              className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white focus:outline-none focus:border-emerald-500"
            />
            <input
              type="text"
              required
              value={gameCategorias}
              onChange={(e) => setGameCategorias(e.target.value)}
              placeholder="Categorías separadas por coma"
              className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white focus:outline-none focus:border-emerald-500"
            />
            <button
              type="submit"
              className="w-full py-2.5 rounded-lg bg-emerald-500 text-slate-950 font-semibold text-xs hover:bg-emerald-400 cursor-pointer"
            >
              Guardar Juego
            </button>
          </form>

          <div className="lg:col-span-7 space-y-6">
            <div className="bg-[#111722] border border-white/10 rounded-xl p-6 space-y-3">
              <h2 className="text-base font-bold text-white">Juegos Activos</h2>
              {juegos.map((j) => (
                <div key={j.id} className="flex items-center justify-between py-2 border-b border-white/5 text-xs">
                  <div>
                    <div className="font-semibold text-white">{j.nombre}</div>
                    <div className="text-slate-400">{j.categorias.join(' · ')}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteDoc(doc(db, 'juegos', j.id))}
                    className="text-rose-400 hover:underline cursor-pointer"
                  >
                    Eliminar
                  </button>
                </div>
              ))}
            </div>

            <div className="bg-[#111722] border border-white/10 rounded-xl p-6 space-y-3">
              <h2 className="text-base font-bold text-white">Prioridad Visual (Ofertas Destacadas)</h2>
              {ofertas.slice(0, 15).map((of) => (
                <div key={of.id} className="flex items-center justify-between py-2 border-b border-white/5 text-xs">
                  <div className="truncate pr-3">
                    <span className="text-white font-medium">{of.titulo}</span>
                    <span className="text-slate-400"> · {of.vendedorNombre}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleFeatured(of)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                      of.destacada
                        ? 'bg-[#F0B90B] text-slate-950'
                        : 'bg-white/5 text-slate-300 border border-white/10'
                    }`}
                  >
                    <Sparkles className="w-3 h-3" />
                    {of.destacada ? 'Destacada' : 'Destacar'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {section === 'kyc' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {kycList.length === 0 && (
            <div className="col-span-2 bg-[#111722] border border-white/10 rounded-xl p-8 text-center text-xs text-slate-400">
              No hay solicitudes KYC registradas.
            </div>
          )}
          {kycList.map((k) => (
            <div key={k.uid} className="bg-[#111722] border border-white/10 rounded-xl p-5 space-y-3">
              <div className="flex items-start justify-between">
                <div>
                  <div className="font-semibold text-white text-sm">{k.nombreCompleto}</div>
                  <div className="text-xs text-slate-400">
                    {k.email} · WhatsApp: {k.whatsapp}
                  </div>
                </div>
                <span
                  className={`text-xs font-semibold ${
                    k.estado === 'aprobado'
                      ? 'text-emerald-400'
                      : k.estado === 'rechazado'
                      ? 'text-rose-400'
                      : 'text-[#F0B90B]'
                  }`}
                >
                  {k.estado}
                </span>
              </div>

              <button
                type="button"
                onClick={() => setPreviewImage(k.documentoUrl)}
                className="block w-full rounded-lg overflow-hidden border border-white/10 bg-[#090D12] cursor-pointer"
              >
                <img
                  src={k.documentoUrl}
                  alt={`Documento KYC de ${k.nombreCompleto}`}
                  referrerPolicy="no-referrer"
                  className="w-full h-44 object-cover"
                />
              </button>

              {k.estado === 'pendiente' && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleKycDecision(k, true)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-emerald-500 text-slate-950 font-semibold text-xs hover:bg-emerald-400 cursor-pointer"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    Aprobar Vendedor
                  </button>
                  <button
                    type="button"
                    onClick={() => handleKycDecision(k, false)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-rose-500/40 text-rose-300 font-semibold text-xs hover:bg-rose-500/10 cursor-pointer"
                  >
                    <XCircle className="w-4 h-4" />
                    Rechazar
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {section === 'disputas' && (
        <div className="space-y-4">
          {activeDisputesOrOrders.length === 0 ? (
            <div className="bg-[#111722] border border-white/10 rounded-xl p-8 text-center text-xs text-slate-400">
              No hay órdenes Escrow activas ni disputas pendientes.
            </div>
          ) : (
            activeDisputesOrOrders.map((ord) => (
              <div
                key={ord.id}
                className="bg-[#111722] border border-white/10 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-mono-tabular text-slate-400">#{ord.id}</span>
                    <span
                      className={
                        ord.estado === 'en_disputa' ? 'text-rose-400 font-semibold' : 'text-[#F0B90B]'
                      }
                    >
                      {ord.estado}
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-white">{ord.ofertaTitulo}</div>
                  <div className="text-xs text-slate-400">
                    Comprador: {ord.compradorNombre} · Vendedor: {ord.vendedorNombre} · Neto:{' '}
                    <span className="font-mono-tabular text-white">
                      {ord.montoNetoVendedorUSD.toFixed(2)} USD
                    </span>
                  </div>
                  {ord.motivoDisputa && (
                    <div className="text-xs text-rose-300 pt-1">Motivo: {ord.motivoDisputa}</div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onInspectOrder(ord.id)}
                    className="px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-xs text-white hover:border-white/30 cursor-pointer"
                  >
                    Ver Chat
                  </button>
                  <button
                    type="button"
                    onClick={() => handleResolveDispute(ord, 'release_seller')}
                    className="px-3 py-2 rounded-lg bg-emerald-500 text-slate-950 font-semibold text-xs hover:bg-emerald-400 cursor-pointer"
                  >
                    Liberar a Vendedor
                  </button>
                  <button
                    type="button"
                    onClick={() => handleResolveDispute(ord, 'refund_buyer')}
                    className="px-3 py-2 rounded-lg bg-rose-500/20 border border-rose-500/40 text-rose-300 font-semibold text-xs hover:bg-rose-500/30 cursor-pointer"
                  >
                    Reembolsar Comprador
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {section === 'config' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 space-y-6">
            {/* Manual Payment Settings (configuracion/pagos) */}
            <form
              onSubmit={handleSavePaymentConfig}
              className="bg-[#111722] border border-[#F0B90B]/30 rounded-xl p-6 space-y-4"
            >
              <div>
                <h2 className="text-base font-bold text-white">Cuentas de Pago (configuracion/pagos)</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Datos mostrados al comprador en el checkout manual y enlaces de soporte.
                </p>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Binance Pay ID</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={120}
                  value={binancePayId}
                  onChange={(e) => setBinancePayId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-[#F0B90B] font-mono-tabular"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Imagen QR Binance Pay (Subir imagen o pegar URL)
                </label>
                <div className="space-y-2">
                  {imagenQrUrl.startsWith('data:image/') ? (
                    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#090D12] border border-emerald-500/30 text-xs text-emerald-300">
                      <span>Imagen QR comprimida en Base64 lista para guardar</span>
                      <button
                        type="button"
                        onClick={() => setImagenQrUrl('')}
                        className="text-rose-300 hover:underline shrink-0 cursor-pointer"
                      >
                        Quitar
                      </button>
                    </div>
                  ) : (
                    <input
                      type="text"
                      value={imagenQrUrl}
                      onChange={(e) => setImagenQrUrl(e.target.value)}
                      placeholder="https://... (opcional si subes imagen)"
                      className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white"
                    />
                  )}
                  <label className="flex items-center gap-2 p-2.5 rounded-lg bg-[#090D12] border border-dashed border-white/20 hover:border-[#F0B90B]/50 cursor-pointer text-xs text-slate-300">
                    <Upload className="w-3.5 h-3.5 text-[#F0B90B]" />
                    <span>
                      {uploadingQr ? 'Comprimiendo QR...' : 'Subir imagen QR (PNG, JPG o WEBP)'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (f) handleUploadQrImage(f);
                      }}
                      className="hidden"
                    />
                  </label>
                  {imagenQrUrl && (
                    <img
                      src={imagenQrUrl}
                      alt="Vista previa QR"
                      referrerPolicy="no-referrer"
                      className="w-24 h-24 rounded bg-white p-1 object-contain"
                    />
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Nequi (Opcional)</label>
                  <input
                    type="text"
                    maxLength={40}
                    value={nequiNumero}
                    onChange={(e) => setNequiNumero(e.target.value)}
                    placeholder="3000000000"
                    className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Titular Nequi</label>
                  <input
                    type="text"
                    maxLength={100}
                    value={nequiTitular}
                    onChange={(e) => setNequiTitular(e.target.value)}
                    placeholder="Veyra Escrow"
                    className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Instrucciones de pago</label>
                <textarea
                  rows={2}
                  maxLength={600}
                  value={instruccionesPago}
                  onChange={(e) => setInstruccionesPago(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">WhatsApp Soporte (con código)</label>
                  <input
                    type="text"
                    maxLength={60}
                    value={soporteWhatsapp}
                    onChange={(e) => setSoporteWhatsapp(e.target.value)}
                    placeholder="573001234567"
                    className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Telegram Soporte (usuario)</label>
                  <input
                    type="text"
                    maxLength={60}
                    value={soporteTelegram}
                    onChange={(e) => setSoporteTelegram(e.target.value)}
                    placeholder="Veyra_Soporte"
                    className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white"
                  />
                </div>
              </div>

              <button
                type="submit"
                className="w-full py-2.5 rounded-lg bg-[#F0B90B] text-slate-950 font-bold text-xs hover:bg-[#f5c531] cursor-pointer"
              >
                Guardar Datos de Pago y Soporte
              </button>
            </form>

            {/* General & NOWPayments Config (configuracion/general) */}
            <form
              onSubmit={handleSaveConfig}
              className="bg-[#111722] border border-white/10 rounded-xl p-6 space-y-4 lg:col-span-7 self-start"
            >
              <div>
                <h2 className="text-base font-bold text-white">
                  Pasarela NOWPayments, Retiros y Parámetros Globales
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Configuración privada de pagos automáticos, retiros BEP20 y comisiones internas.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Modo de Cobro</label>
                  <select
                    value={paymentMode}
                    onChange={(e) => setPaymentMode(e.target.value as 'automatic' | 'manual')}
                    className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="automatic">Modo Automático (NOWPayments USDT)</option>
                    <option value="manual">Modo Manual (Binance Pay ID / QR + Nequi)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Red Preferida</label>
                  <select
                    value={preferredNetwork}
                    onChange={(e) => setPreferredNetwork(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white font-mono-tabular focus:outline-none focus:border-emerald-500"
                  >
                    <option value="usdtbsc">usdtbsc (USDT BEP20)</option>
                    <option value="usdttrc20">usdttrc20 (USDT TRC20)</option>
                    <option value="usdtsol">usdtsol (USDT Solana)</option>
                    <option value="usdtmatic">usdtmatic (USDT Polygon)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  NOWPayments API Key (x-api-key)
                </label>
                <input
                  type="text"
                  required
                  maxLength={160}
                  value={nowpaymentsApiKey}
                  onChange={(e) => setNowpaymentsApiKey(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-[#F0B90B] font-mono-tabular focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="p-4 rounded-lg bg-[#090D12] border border-white/10 space-y-3">
                <label className="flex items-center justify-between gap-2 text-xs text-slate-200 cursor-pointer">
                  <span className="font-semibold">
                    Habilitar Retiros Automáticos USDT BEP20 (/api/payout)
                  </span>
                  <input
                    type="checkbox"
                    checked={autoWithdrawEnabled}
                    onChange={(e) => setAutoWithdrawEnabled(e.target.checked)}
                    className="rounded border-white/20 bg-[#111722]"
                  />
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Límite Máximo Automático (USD)
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="100000"
                      step="1"
                      required
                      value={maxAutoWithdrawUSD}
                      onChange={(e) => setMaxAutoWithdrawUSD(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#111722] border border-white/10 text-xs text-white font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Retiro Mínimo Permitido (USD)
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="10000"
                      step="1"
                      required
                      value={minWithdrawUSD}
                      onChange={(e) => setMinWithdrawUSD(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#111722] border border-white/10 text-xs text-white font-mono-tabular"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Tasa de Cambio (1 USD a COP)
                  </label>
                  <input
                    type="number"
                    min="100"
                    max="100000"
                    required
                    value={tasaCOP}
                    onChange={(e) => setTasaCOP(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Tarifa Comprador (%)</label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="25"
                    required
                    value={comisionCompradorPct}
                    onChange={(e) => setComisionCompradorPct(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Comisión Vendedor (%)</label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="25"
                    required
                    value={comisionVendedorPct}
                    onChange={(e) => setComisionVendedorPct(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white font-mono-tabular"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sandboxMode}
                  onChange={(e) => setSandboxMode(e.target.checked)}
                  className="rounded border-white/20 bg-[#090D12]"
                />
                <span>Modo de pruebas activo (Solo referencia)</span>
              </label>

              <button
                type="submit"
                className="w-full py-2.5 rounded-lg bg-emerald-500 text-slate-950 font-semibold text-xs hover:bg-emerald-400 cursor-pointer"
              >
                Guardar Configuración Global
              </button>
            </form>
          </div>
        </div>
      )}

      {previewImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4"
          onClick={() => setPreviewImage(null)}
        >
          <div
            className="relative max-w-3xl w-full bg-[#111722] border border-white/15 rounded-xl p-3"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setPreviewImage(null)}
              aria-label="Cerrar vista previa"
              className="absolute top-3 right-3 p-1.5 rounded-lg bg-black/70 text-white hover:bg-black cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <img
              src={previewImage}
              alt="Vista previa ampliada"
              className="w-full max-h-[80vh] object-contain rounded-lg"
            />
          </div>
        </div>
      )}
    </section>
  );
}
