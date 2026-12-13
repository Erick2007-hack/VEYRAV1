import { useEffect, useMemo, useRef, useState } from 'react';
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
  Download,
  ExternalLink,
  FileText,
  Gamepad2,
  PauseCircle,
  PlayCircle,
  QrCode,
  Scale,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Upload,
  UserCog,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { db } from '../firebase';
import { ALL_ADMIN_PERMISSIONS, SUPERADMIN_EMAIL } from '../types';
import type {
  AdminRegistry,
  ConfiguracionGeneral,
  ConfiguracionPagos,
  IngresoAdmin,
  Juego,
  LogAuditoria,
  Moneda,
  Oferta,
  Orden,
  PermisoAdmin,
  Retiro,
  SolicitudKyc,
  TipoLogAuditoria,
  Usuario,
} from '../types';
import { setAuditLogInTransaction } from '../utils/auditLog';
import { formatMoney, fromUSD } from '../utils/currency';
import { DEFAULT_CONFIG, DEFAULT_GAMES, DEFAULT_PAYMENT_CONFIG } from '../utils/defaultCatalog';
import { completeOrderEscrowTransaction } from '../utils/escrowCompletion';
import { compressImageToBase64, isImageFile } from '../utils/imageCompression';
import { playNotificationSound } from '../utils/sound';

interface AdminDashboardProps {
  usuario: Usuario;
  isPrincipalAdmin?: boolean;
  adminRecord?: AdminRegistry | null;
  config: ConfiguracionGeneral;
  paymentConfig: ConfiguracionPagos;
  currency: Moneda;
  juegos: Juego[];
  ofertas: Oferta[];
  onInspectOrder: (ordenId: string) => void;
}

type AdminSection =
  | 'pagos'
  | 'retiros'
  | 'resumen'
  | 'juegos'
  | 'kyc'
  | 'disputas'
  | 'auditoria'
  | 'equipo'
  | 'config';

function safeNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function downloadCsv(filename: string, rows: string[][]) {
  const csv = rows
    .map((row) =>
      row
        .map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`)
        .join(',')
    )
    .join('\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function AdminDashboard({
  usuario,
  isPrincipalAdmin = false,
  adminRecord = null,
  config,
  paymentConfig,
  currency,
  juegos,
  ofertas,
  onInspectOrder,
}: AdminDashboardProps) {
  const canAccess = (perm: PermisoAdmin): boolean => {
    if (isPrincipalAdmin || usuario.email === SUPERADMIN_EMAIL) return true;
    const perms = adminRecord?.permisos;
    if (!perms || perms.length === 0) return true;
    return perms.includes(perm);
  };

  const [section, setSection] = useState<AdminSection>('pagos');
  const [kycList, setKycList] = useState<SolicitudKyc[]>([]);
  const [allOrders, setAllOrders] = useState<Orden[]>([]);
  const [ingresos, setIngresos] = useState<IngresoAdmin[]>([]);
  const [retiros, setRetiros] = useState<Retiro[]>([]);
  const [adminOffers, setAdminOffers] = useState<Oferta[]>(ofertas);
  const [adminsList, setAdminsList] = useState<AdminRegistry[]>([]);
  const [usersList, setUsersList] = useState<Usuario[]>([]);
  const [auditLogs, setAuditLogs] = useState<LogAuditoria[]>([]);
  const [processingOrderId, setProcessingOrderId] = useState<string | null>(null);

  // Filters
  const [paymentSearch, setPaymentSearch] = useState('');
  const [retiroSearch, setRetiroSearch] = useState('');
  const [retiroFilter, setRetiroFilter] = useState<'todos' | 'pendientes' | 'completados' | 'rechazados'>('todos');
  const [disputeSearch, setDisputeSearch] = useState('');
  const [disputeFilter, setDisputeFilter] = useState<'activas' | 'disputas' | 'todas'>('activas');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditTypeFilter, setAuditTypeFilter] = useState<'todos' | TipoLogAuditoria>('todos');
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<'todos' | 'superadmin' | 'vendedor' | 'comprador'>('todos');

  // Team / permissions editor state
  const [editingAdminUid, setEditingAdminUid] = useState<string | null>(null);
  const [draftPermisos, setDraftPermisos] = useState<PermisoAdmin[]>(
    ALL_ADMIN_PERMISSIONS.map((p) => p.id)
  );
  const [teamBusyUid, setTeamBusyUid] = useState<string | null>(null);

  // Config general form
  const [tasaCOP, setTasaCOP] = useState(String(config?.tasaCOP ?? DEFAULT_CONFIG.tasaCOP));
  const [comisionCompradorPct, setComisionCompradorPct] = useState(
    String(config?.comisionCompradorPct ?? DEFAULT_CONFIG.comisionCompradorPct)
  );
  const [comisionVendedorPct, setComisionVendedorPct] = useState(
    String(config?.comisionVendedorPct ?? DEFAULT_CONFIG.comisionVendedorPct)
  );
  const [sandboxMode, setSandboxMode] = useState(Boolean(config?.sandboxMode));
  const [nowpaymentsApiKey, setNowpaymentsApiKey] = useState(
    config?.nowpaymentsApiKey || DEFAULT_CONFIG.nowpaymentsApiKey
  );
  const [preferredNetwork, setPreferredNetwork] = useState(
    config?.preferredNetwork || DEFAULT_CONFIG.preferredNetwork
  );
  const [paymentMode, setPaymentMode] = useState<'automatic' | 'manual'>(
    config?.paymentMode || 'automatic'
  );
  const [autoWithdrawEnabled, setAutoWithdrawEnabled] = useState(
    config?.autoWithdrawEnabled ?? true
  );
  const [maxAutoWithdrawUSD, setMaxAutoWithdrawUSD] = useState(
    String(config?.maxAutoWithdrawUSD ?? 50)
  );
  const [minWithdrawUSD, setMinWithdrawUSD] = useState(String(config?.minWithdrawUSD ?? 5));
  const [tiempoLiberacionEscrowHoras, setTiempoLiberacionEscrowHoras] = useState(
    String(config?.tiempoLiberacionEscrowHoras ?? DEFAULT_CONFIG.tiempoLiberacionEscrowHoras)
  );
  const [retiroFeePct, setRetiroFeePct] = useState(
    String(config?.retiroFeePct ?? DEFAULT_CONFIG.retiroFeePct)
  );
  const [retiroFeeFijoUSD, setRetiroFeeFijoUSD] = useState(
    String(config?.retiroFeeFijoUSD ?? DEFAULT_CONFIG.retiroFeeFijoUSD)
  );
  const [retiroFeeFijoCOP, setRetiroFeeFijoCOP] = useState(
    String(config?.retiroFeeFijoCOP ?? DEFAULT_CONFIG.retiroFeeFijoCOP)
  );
  const [referidosActivos, setReferidosActivos] = useState(
    config?.referidosActivos ?? DEFAULT_CONFIG.referidosActivos
  );
  const [referidoTipo, setReferidoTipo] = useState<'fijo' | 'porcentaje'>(
    config?.referidoTipo || DEFAULT_CONFIG.referidoTipo
  );
  const [referidoBonoUSD, setReferidoBonoUSD] = useState(
    String(config?.referidoBonoUSD ?? DEFAULT_CONFIG.referidoBonoUSD)
  );
  const [referidoPorcentajeComision, setReferidoPorcentajeComision] = useState(
    String(config?.referidoPorcentajeComision ?? DEFAULT_CONFIG.referidoPorcentajeComision)
  );
  const [destacadoPrecioUSD, setDestacadoPrecioUSD] = useState(
    String(config?.destacadoPrecioUSD ?? DEFAULT_CONFIG.destacadoPrecioUSD)
  );
  const [destacadoDias, setDestacadoDias] = useState(
    String(config?.destacadoDias ?? DEFAULT_CONFIG.destacadoDias)
  );

  // Config pagos form
  const [binancePayId, setBinancePayId] = useState(
    paymentConfig?.binancePayId || DEFAULT_PAYMENT_CONFIG.binancePayId
  );
  const [imagenQrUrl, setImagenQrUrl] = useState(paymentConfig?.imagenQrUrl || '');
  const [nequiNumero, setNequiNumero] = useState(paymentConfig?.nequiNumero || '');
  const [nequiTitular, setNequiTitular] = useState(paymentConfig?.nequiTitular || '');
  const [instruccionesPago, setInstruccionesPago] = useState(
    paymentConfig?.instrucciones || DEFAULT_PAYMENT_CONFIG.instrucciones
  );
  const [soporteWhatsapp, setSoporteWhatsapp] = useState(
    paymentConfig?.soporteWhatsapp || DEFAULT_PAYMENT_CONFIG.soporteWhatsapp
  );
  const [soporteTelegram, setSoporteTelegram] = useState(
    paymentConfig?.soporteTelegram || DEFAULT_PAYMENT_CONFIG.soporteTelegram
  );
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
    setTasaCOP(String(config?.tasaCOP ?? DEFAULT_CONFIG.tasaCOP));
    setComisionCompradorPct(
      String(config?.comisionCompradorPct ?? DEFAULT_CONFIG.comisionCompradorPct)
    );
    setComisionVendedorPct(
      String(config?.comisionVendedorPct ?? DEFAULT_CONFIG.comisionVendedorPct)
    );
    setSandboxMode(Boolean(config?.sandboxMode));
    setNowpaymentsApiKey(config?.nowpaymentsApiKey || DEFAULT_CONFIG.nowpaymentsApiKey);
    setPreferredNetwork(config?.preferredNetwork || DEFAULT_CONFIG.preferredNetwork);
    setPaymentMode(config?.paymentMode || 'automatic');
    setAutoWithdrawEnabled(config?.autoWithdrawEnabled ?? true);
    setMaxAutoWithdrawUSD(String(config?.maxAutoWithdrawUSD ?? 50));
    setMinWithdrawUSD(String(config?.minWithdrawUSD ?? 5));
    setTiempoLiberacionEscrowHoras(
      String(config?.tiempoLiberacionEscrowHoras ?? DEFAULT_CONFIG.tiempoLiberacionEscrowHoras)
    );
    setRetiroFeePct(String(config?.retiroFeePct ?? DEFAULT_CONFIG.retiroFeePct));
    setRetiroFeeFijoUSD(String(config?.retiroFeeFijoUSD ?? DEFAULT_CONFIG.retiroFeeFijoUSD));
    setRetiroFeeFijoCOP(String(config?.retiroFeeFijoCOP ?? DEFAULT_CONFIG.retiroFeeFijoCOP));
    setReferidosActivos(config?.referidosActivos ?? DEFAULT_CONFIG.referidosActivos);
    setReferidoTipo(config?.referidoTipo || DEFAULT_CONFIG.referidoTipo);
    setReferidoBonoUSD(String(config?.referidoBonoUSD ?? DEFAULT_CONFIG.referidoBonoUSD));
    setReferidoPorcentajeComision(
      String(config?.referidoPorcentajeComision ?? DEFAULT_CONFIG.referidoPorcentajeComision)
    );
    setDestacadoPrecioUSD(
      String(config?.destacadoPrecioUSD ?? DEFAULT_CONFIG.destacadoPrecioUSD)
    );
    setDestacadoDias(String(config?.destacadoDias ?? DEFAULT_CONFIG.destacadoDias));
  }, [config]);

  useEffect(() => {
    setBinancePayId(paymentConfig?.binancePayId || DEFAULT_PAYMENT_CONFIG.binancePayId);
    setImagenQrUrl(paymentConfig?.imagenQrUrl || '');
    setNequiNumero(paymentConfig?.nequiNumero || '');
    setNequiTitular(paymentConfig?.nequiTitular || '');
    setInstruccionesPago(paymentConfig?.instrucciones || DEFAULT_PAYMENT_CONFIG.instrucciones);
    setSoporteWhatsapp(paymentConfig?.soporteWhatsapp || DEFAULT_PAYMENT_CONFIG.soporteWhatsapp);
    setSoporteTelegram(paymentConfig?.soporteTelegram || DEFAULT_PAYMENT_CONFIG.soporteTelegram);
  }, [paymentConfig]);

  useEffect(() => {
    const unsubKyc = onSnapshot(
      query(collection(db, 'solicitudes_kyc'), orderBy('createdAt', 'desc'), limit(50)),
      (snap) => setKycList(snap.docs.map((d) => d.data() as SolicitudKyc)),
      (err) => console.error('Error cargando KYC:', err)
    );

    const unsubOrders = onSnapshot(
      query(collection(db, 'ordenes'), orderBy('createdAt', 'desc'), limit(80)),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Orden, 'id'>),
        }));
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
      (err) => console.error('Error cargando órdenes admin:', err)
    );

    const unsubIngresos = onSnapshot(
      query(collection(db, 'ingresos_admin'), orderBy('createdAt', 'desc'), limit(60)),
      (snap) =>
        setIngresos(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<IngresoAdmin, 'id'>) }))
        ),
      (err) => console.error('Error cargando ingresos_admin:', err)
    );

    const unsubRetiros = onSnapshot(
      query(collection(db, 'retiros'), orderBy('createdAt', 'desc'), limit(60)),
      (snap) =>
        setRetiros(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Retiro, 'id'>) }))),
      (err) => console.error('Error cargando retiros admin:', err)
    );

    const unsubOffers = onSnapshot(
      query(collection(db, 'ofertas'), orderBy('createdAt', 'desc'), limit(40)),
      (snap) =>
        setAdminOffers(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Oferta, 'id'>) }))),
      (err) => console.error('Error cargando ofertas admin:', err)
    );

    const unsubAdmins = onSnapshot(
      query(collection(db, 'admins'), limit(50)),
      (snap) => setAdminsList(snap.docs.map((d) => d.data() as AdminRegistry)),
      (err) => console.error('Error cargando admins:', err)
    );

    const unsubUsers = onSnapshot(
      query(collection(db, 'usuarios'), orderBy('createdAt', 'desc'), limit(80)),
      (snap) => setUsersList(snap.docs.map((d) => d.data() as Usuario)),
      (err) => console.error('Error cargando usuarios:', err)
    );

    const unsubAudit = onSnapshot(
      query(collection(db, 'logs_auditoria'), orderBy('createdAt', 'desc'), limit(80)),
      (snap) =>
        setAuditLogs(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<LogAuditoria, 'id'>) }))
        ),
      (err) => console.error('Error cargando logs_auditoria:', err)
    );

    return () => {
      unsubKyc();
      unsubOrders();
      unsubIngresos();
      unsubRetiros();
      unsubOffers();
      unsubAdmins();
      unsubUsers();
      unsubAudit();
    };
  }, []);

  const totalRevenueUSD = ingresos.reduce(
    (acc, item) => acc + safeNum(item?.totalGananciaUSD, 0),
    0
  );
  const pendingPayments = allOrders.filter((o) => o.estado === 'verificando_pago');
  const disputes = allOrders.filter((o) => o.estado === 'en_disputa');
  const pendingKyc = kycList.filter((k) => k.estado === 'pendiente');
  const pendingRetiros = retiros.filter(
    (r) => r.estado === 'pendiente' || r.estado === 'pendiente_revision'
  );

  const visibleTabs = useMemo(() => {
    const defs = [
      {
        id: 'pagos' as const,
        label: `Pagos (${pendingPayments.length})`,
        icon: Clock,
        allowed: canAccess('pagos'),
      },
      {
        id: 'retiros' as const,
        label: `Retiros (${pendingRetiros.length})`,
        icon: ArrowUpRight,
        allowed: canAccess('retiros'),
      },
      {
        id: 'resumen' as const,
        label: 'Ingresos',
        icon: DollarSign,
        allowed: isPrincipalAdmin || canAccess('config') || canAccess('pagos'),
      },
      {
        id: 'juegos' as const,
        label: `Juegos (${juegos.length})`,
        icon: Gamepad2,
        allowed: canAccess('juegos'),
      },
      {
        id: 'kyc' as const,
        label: `KYC (${pendingKyc.length})`,
        icon: Users,
        allowed: canAccess('kyc'),
      },
      {
        id: 'disputas' as const,
        label: `Disputas (${disputes.length})`,
        icon: Scale,
        allowed: canAccess('disputas'),
      },
      {
        id: 'auditoria' as const,
        label: `Auditoría (${auditLogs.length})`,
        icon: FileText,
        allowed: canAccess('auditoria') || canAccess('config'),
      },
      {
        id: 'equipo' as const,
        label: `Equipo (${adminsList.length + 1})`,
        icon: UserCog,
        allowed: canAccess('equipo'),
      },
      {
        id: 'config' as const,
        label: 'Configuración',
        icon: Settings,
        allowed: canAccess('config'),
      },
    ];
    return defs.filter((t) => t.allowed);
  }, [
    pendingPayments.length,
    pendingRetiros.length,
    juegos.length,
    pendingKyc.length,
    disputes.length,
    auditLogs.length,
    adminsList.length,
    isPrincipalAdmin,
    adminRecord,
    usuario.email,
  ]);

  useEffect(() => {
    if (visibleTabs.length > 0 && !visibleTabs.some((t) => t.id === section)) {
      setSection(visibleTabs[0].id);
    }
  }, [visibleTabs, section]);

  const filteredPendingPayments = useMemo(() => {
    const q = paymentSearch.trim().toLowerCase();
    if (!q) return pendingPayments;
    return pendingPayments.filter((o) =>
      `${o.id} ${o.compradorNombre || ''} ${o.vendedorNombre || ''} ${o.referenciaPago || ''} ${o.ofertaTitulo || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [pendingPayments, paymentSearch]);

  const filteredRetiros = useMemo(() => {
    const q = retiroSearch.trim().toLowerCase();
    return retiros.filter((r) => {
      const isPend = r.estado === 'pendiente' || r.estado === 'pendiente_revision';
      const isDone = r.estado === 'completado' || r.estado === 'aprobado';
      if (retiroFilter === 'pendientes' && !isPend) return false;
      if (retiroFilter === 'completados' && !isDone) return false;
      if (retiroFilter === 'rechazados' && r.estado !== 'rechazado') return false;
      if (!q) return true;
      return `${r.id} ${r.vendedorNombre || ''} ${r.cuentaDestino || ''} ${r.metodo || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [retiros, retiroSearch, retiroFilter]);

  const filteredDisputeOrders = useMemo(() => {
    const q = disputeSearch.trim().toLowerCase();
    return allOrders.filter((o) => {
      if (disputeFilter === 'disputas' && o.estado !== 'en_disputa') return false;
      if (
        disputeFilter === 'activas' &&
        o.estado !== 'en_disputa' &&
        o.estado !== 'pagado_retenido' &&
        o.estado !== 'entregado_por_vendedor'
      ) {
        return false;
      }
      if (!q) return true;
      return `${o.id} ${o.ofertaTitulo || ''} ${o.compradorNombre || ''} ${o.vendedorNombre || ''} ${o.motivoDisputa || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [allOrders, disputeSearch, disputeFilter]);

  const adminsMap = useMemo(() => {
    const m = new Map<string, AdminRegistry>();
    for (const a of adminsList) {
      if (a?.uid) m.set(a.uid, a);
    }
    return m;
  }, [adminsList]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return usersList.filter((u) => {
      if (userRoleFilter !== 'todos' && u.rol !== userRoleFilter) return false;
      if (!q) return true;
      return `${u.displayName || ''} ${u.email || ''} ${u.uid || ''}`.toLowerCase().includes(q);
    });
  }, [usersList, userSearch, userRoleFilter]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((log) => {
      if (auditTypeFilter !== 'todos' && log.tipo !== auditTypeFilter) return false;
      if (!q) return true;
      return `${log.tipo} ${log.referenciaId} ${log.actorNombre} ${log.targetUid} ${log.detalle}`
        .toLowerCase()
        .includes(q);
    });
  }, [auditLogs, auditSearch, auditTypeFilter]);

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
          tiempoLiberacionEscrowHoras: Math.min(
            168,
            Math.max(1, Math.round(Number(tiempoLiberacionEscrowHoras) || 12))
          ),
          retiroFeePct: Math.min(10, Math.max(0, Number(retiroFeePct) || 0)),
          retiroFeeFijoUSD: Math.min(50, Math.max(0, Number(retiroFeeFijoUSD) || 0)),
          retiroFeeFijoCOP: Math.min(100000, Math.max(0, Number(retiroFeeFijoCOP) || 0)),
          referidosActivos,
          referidoTipo,
          referidoBonoUSD: Math.min(50, Math.max(0, Number(referidoBonoUSD) || 0)),
          referidoPorcentajeComision: Math.min(
            50,
            Math.max(0, Number(referidoPorcentajeComision) || 0)
          ),
          destacadoPrecioUSD: Math.min(100, Math.max(0.5, Number(destacadoPrecioUSD) || 2)),
          destacadoDias: Math.min(90, Math.max(1, Math.round(Number(destacadoDias) || 7))),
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
        tasaCOP: Number(tasaCOP) || 4200,
        comisionCompradorPct: Number(comisionCompradorPct) || 0,
        comisionVendedorPct: Number(comisionVendedorPct) || 0,
        sandboxMode,
        nowpaymentsApiKey: nowpaymentsApiKey.trim() || DEFAULT_CONFIG.nowpaymentsApiKey,
        preferredNetwork: preferredNetwork.trim().toLowerCase() || 'usdtbsc',
        paymentMode,
        autoWithdrawEnabled,
        maxAutoWithdrawUSD: Math.max(1, Number(maxAutoWithdrawUSD) || 50),
        minWithdrawUSD: Math.max(1, Number(minWithdrawUSD) || 5),
        tiempoLiberacionEscrowHoras: Math.min(
          168,
          Math.max(1, Math.round(Number(tiempoLiberacionEscrowHoras) || 12))
        ),
        retiroFeePct: Math.min(10, Math.max(0, Number(retiroFeePct) || 0)),
        retiroFeeFijoUSD: Math.min(50, Math.max(0, Number(retiroFeeFijoUSD) || 0)),
        retiroFeeFijoCOP: Math.min(100000, Math.max(0, Number(retiroFeeFijoCOP) || 0)),
        referidosActivos,
        referidoTipo,
        referidoBonoUSD: Math.min(50, Math.max(0, Number(referidoBonoUSD) || 0)),
        referidoPorcentajeComision: Math.min(
          50,
          Math.max(0, Number(referidoPorcentajeComision) || 0)
        ),
        destacadoPrecioUSD: Math.min(100, Math.max(0.5, Number(destacadoPrecioUSD) || 2)),
        destacadoDias: Math.min(90, Math.max(1, Math.round(Number(destacadoDias) || 7))),
        updatedAt: serverTimestamp(),
        updatedBy: usuario.uid,
      });
      setAdminMsg(
        'Configuración global (NOWPayments, Escrow, Retiros, Referidos y Destacadas) guardada.'
      );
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
        const neto = safeNum(orden.montoNetoVendedorUSD, 0);
        tx.update(ordRef, {
          estado: 'pagado_retenido',
          pagadoAt: serverTimestamp(),
          resolucionAdmin: 'Comprobante verificado. Saldo retenido en custodia Escrow.',
          updatedAt: serverTimestamp(),
        });
        tx.update(sellerRef, {
          saldoRetenido: Number((currentRetenido + neto).toFixed(4)),
          lastOrderId: orden.id,
          updatedAt: serverTimestamp(),
        });
        setAuditLogInTransaction(
          tx,
          {
            tipo: 'PAGO_APROBADO',
            referenciaId: orden.id,
            actorUid: usuario.uid,
            actorNombre: usuario.displayName,
            targetUid: orden.vendedorId,
            montoUSD: neto,
            detalle: `Pago manual verificado (${orden.metodoPago} · Ref: ${orden.referenciaPago}). Retenido en Escrow para ${orden.vendedorNombre}.`,
          },
          `pay_${orden.id}`
        );
      });
      setAdminMsg(
        `Pago de orden #${orden.id.slice(-8)} aprobado. ${safeNum(orden.montoNetoVendedorUSD).toFixed(2)} USDT acreditados al Escrow del vendedor.`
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
            stock: Number(ofertaSnap.data().stock || 0) + safeNum(orden.cantidad, 1),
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
    try {
      await updateDoc(doc(db, 'ofertas', oferta.id), {
        destacada: !oferta.destacada,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setAdminMsg(err instanceof Error ? err.message : 'Error actualizando oferta.');
    }
  };

  const handleToggleOfferActive = async (oferta: Oferta) => {
    try {
      await updateDoc(doc(db, 'ofertas', oferta.id), {
        activa: !oferta.activa,
        updatedAt: serverTimestamp(),
      });
      setAdminMsg(`Oferta "${oferta.titulo}" ${!oferta.activa ? 'activada' : 'pausada'}.`);
    } catch (err) {
      setAdminMsg(err instanceof Error ? err.message : 'Error cambiando estado de oferta.');
    }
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
      if (decision === 'release_seller') {
        const res = await completeOrderEscrowTransaction({
          orden,
          actorUid: usuario.uid,
          actorNombre: usuario.displayName,
          config,
          reasonLabel: 'Liberación ejecutada por SuperAdmin',
          resolucionAdmin: 'Disputa resuelta a favor del vendedor. Fondos Escrow liberados.',
          ...(orden.estado === 'en_disputa'
            ? {
                secondaryAudit: {
                  tipo: 'DISPUTA_RESUELTA',
                  detalle: `Disputa #${orden.id.slice(-8)} resuelta a favor del vendedor (${orden.vendedorNombre}).`,
                },
              }
            : {}),
        });
        setAdminMsg(
          `Orden #${orden.id.slice(-6)} liberada al vendedor.${
            res.bonusGrantedUSD > 0
              ? ` Bono de referido acreditado: $${res.bonusGrantedUSD.toFixed(2)} USD.`
              : ''
          }`
        );
        return;
      }

      await runTransaction(db, async (tx) => {
        const ordRef = doc(db, 'ordenes', orden.id);
        const sellerRef = doc(db, 'usuarios', orden.vendedorId);

        const [ordSnap, sellerSnap] = await Promise.all([tx.get(ordRef), tx.get(sellerRef)]);
        if (!ordSnap.exists()) throw new Error('Orden no encontrada.');
        if (!sellerSnap.exists()) throw new Error('Vendedor no encontrado.');

        const sellerData = sellerSnap.data();
        const neto = safeNum(orden.montoNetoVendedorUSD, 0);
        const nextRetenido = Math.max(
          0,
          Number((Number(sellerData.saldoRetenido || 0) - neto).toFixed(4))
        );

        tx.update(ordRef, {
          estado: 'reembolsado',
          resolucionAdmin: 'Disputa resuelta a favor del comprador. Saldo Escrow reembolsado.',
          updatedAt: serverTimestamp(),
        });
        tx.update(sellerRef, {
          saldoRetenido: nextRetenido,
          updatedAt: serverTimestamp(),
        });
        setAuditLogInTransaction(
          tx,
          {
            tipo: 'DISPUTA_RESUELTA',
            referenciaId: orden.id,
            actorUid: usuario.uid,
            actorNombre: usuario.displayName,
            targetUid: orden.compradorId,
            montoUSD: safeNum(orden.totalPagadoUSD, 0),
            detalle: `Disputa resuelta a favor del comprador (${orden.compradorNombre}). Saldo Escrow reembolsado.`,
          },
          `disp_${orden.id}`
        );
      });
      setAdminMsg(`Disputa de orden #${orden.id.slice(-6)} resuelta a favor del comprador.`);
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
              (Number(sellerSnap.data().saldoDisponible || 0) + safeNum(retiro.montoUSD, 0)).toFixed(4)
            ),
            updatedAt: serverTimestamp(),
          });
        }

        setAuditLogInTransaction(
          tx,
          {
            tipo: approved ? 'RETIRO_PAGADO' : 'RETIRO_RECHAZADO',
            referenciaId: retiro.id,
            actorUid: usuario.uid,
            actorNombre: usuario.displayName,
            targetUid: retiro.vendedorId,
            montoUSD: safeNum(retiro.montoUSD, 0),
            detalle: approved
              ? `Retiro aprobado manualmente (${retiro.metodo} → ${retiro.cuentaDestino}).`
              : `Retiro rechazado y devuelto al saldo disponible de ${retiro.vendedorNombre}.`,
          },
          `ret_adm_${retiro.id}`
        );
      });
      setAdminMsg(
        `Retiro ${approved ? 'aprobado manualmente' : 'rechazado y devuelto al saldo'}.`
      );
    } catch (err) {
      setAdminMsg(err instanceof Error ? err.message : 'Error procesando retiro.');
    }
  };

  // Team & Permissions Handlers
  const openPermEditor = (targetUser: Usuario) => {
    const existingAdmin = adminsMap.get(targetUser.uid);
    setEditingAdminUid(targetUser.uid);
    if (existingAdmin?.permisos && existingAdmin.permisos.length > 0) {
      setDraftPermisos(existingAdmin.permisos);
    } else {
      setDraftPermisos(ALL_ADMIN_PERMISSIONS.map((p) => p.id));
    }
  };

  const toggleDraftPerm = (perm: PermisoAdmin) => {
    setDraftPermisos((prev) =>
      prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]
    );
  };

  const handleSaveAdminPermissions = async (targetUser: Usuario) => {
    if (targetUser.email === SUPERADMIN_EMAIL) return;
    if (draftPermisos.length === 0) {
      setAdminMsg('Selecciona al menos un permiso para el administrador.');
      return;
    }
    setAdminMsg('');
    setTeamBusyUid(targetUser.uid);
    try {
      const adminRef = doc(db, 'admins', targetUser.uid);
      const userRef = doc(db, 'usuarios', targetUser.uid);
      const pubRef = doc(db, 'perfiles_publicos', targetUser.uid);
      const [adminSnap, pubSnap] = await Promise.all([getDoc(adminRef), getDoc(pubRef)]);

      const batch = writeBatch(db);
      if (adminSnap.exists()) {
        batch.update(adminRef, {
          email: targetUser.email,
          nombre: (targetUser.displayName || 'Admin').slice(0, 80),
          permisos: draftPermisos,
          addedBy: usuario.uid,
        });
      } else {
        batch.set(adminRef, {
          uid: targetUser.uid,
          email: targetUser.email,
          nombre: (targetUser.displayName || 'Admin').slice(0, 80),
          permisos: draftPermisos,
          addedBy: usuario.uid,
          createdAt: serverTimestamp(),
        });
      }

      batch.update(userRef, {
        rol: 'superadmin',
        verificado: true,
        kycEstado: 'aprobado',
        updatedAt: serverTimestamp(),
      });

      if (pubSnap.exists()) {
        batch.update(pubRef, {
          verificado: true,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(pubRef, {
          uid: targetUser.uid,
          displayName: (targetUser.displayName || 'Admin').slice(0, 80),
          photoURL: (targetUser.photoURL || '').slice(0, 500),
          verificado: false,
          calificacionPromedio: 0,
          totalResenas: 0,
          ventasCompletadas: 0,
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
      setEditingAdminUid(null);
      setAdminMsg(
        `Permisos administrativos actualizados para ${targetUser.displayName || targetUser.email}.`
      );
    } catch (err) {
      setAdminMsg(err instanceof Error ? err.message : 'Error guardando permisos de admin.');
    } finally {
      setTeamBusyUid(null);
    }
  };

  const handleRevokeAdmin = async (targetUser: Usuario) => {
    if (targetUser.email === SUPERADMIN_EMAIL) return;
    if (targetUser.uid === usuario.uid && !isPrincipalAdmin) {
      setAdminMsg('No puedes revocar tu propio acceso desde aquí.');
      return;
    }
    setAdminMsg('');
    setTeamBusyUid(targetUser.uid);
    try {
      const adminRef = doc(db, 'admins', targetUser.uid);
      const adminSnap = await getDoc(adminRef);
      const batch = writeBatch(db);
      if (adminSnap.exists()) {
        batch.delete(adminRef);
      }
      batch.update(doc(db, 'usuarios', targetUser.uid), {
        rol: targetUser.verificado ? 'vendedor' : 'comprador',
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setEditingAdminUid(null);
      setAdminMsg(`Acceso administrativo revocado a ${targetUser.displayName || targetUser.email}.`);
    } catch (err) {
      setAdminMsg(err instanceof Error ? err.message : 'Error revocando permisos de admin.');
    } finally {
      setTeamBusyUid(null);
    }
  };

  const handleToggleDirectSellerVerify = async (targetUser: Usuario) => {
    if (targetUser.email === SUPERADMIN_EMAIL || targetUser.rol === 'superadmin') return;
    setAdminMsg('');
    setTeamBusyUid(targetUser.uid);
    const nextVerified = !targetUser.verificado;
    try {
      const userRef = doc(db, 'usuarios', targetUser.uid);
      const pubRef = doc(db, 'perfiles_publicos', targetUser.uid);
      const pubSnap = await getDoc(pubRef);
      const batch = writeBatch(db);

      batch.update(userRef, {
        rol: nextVerified ? 'vendedor' : 'comprador',
        verificado: nextVerified,
        kycEstado: nextVerified ? 'aprobado' : 'ninguno',
        updatedAt: serverTimestamp(),
      });

      if (pubSnap.exists()) {
        batch.update(pubRef, {
          verificado: nextVerified,
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
      setAdminMsg(
        `${targetUser.displayName || targetUser.email} ${
          nextVerified ? 'verificado como Vendedor' : 'devuelto a rol Comprador'
        }.`
      );
    } catch (err) {
      setAdminMsg(err instanceof Error ? err.message : 'Error actualizando verificación.');
    } finally {
      setTeamBusyUid(null);
    }
  };

  const handleExportIngresosCsv = () => {
    const rows: string[][] = [
      ['Orden ID', 'Vendedor ID', 'Comprador ID', 'Fee Comprador (USD)', 'Fee Vendedor (USD)', 'Bono Referido (USD)', 'Ganancia Neta (USD)'],
      ...ingresos.map((ing) => [
        ing.ordenId,
        ing.vendedorId,
        ing.compradorId,
        safeNum(ing.comisionCompradorUSD).toFixed(4),
        safeNum(ing.comisionVendedorUSD).toFixed(4),
        safeNum(ing.bonoReferidoUSD).toFixed(4),
        safeNum(ing.totalGananciaUSD).toFixed(4),
      ]),
    ];
    downloadCsv(`veyra_ingresos_${new Date().toISOString().slice(0, 10)}.csv`, rows);
  };

  const handleExportAuditCsv = () => {
    const rows: string[][] = [
      ['Fecha', 'Tipo', 'Referencia', 'Actor', 'Destino UID', 'Monto USD', 'Detalle'],
      ...filteredAuditLogs.map((log) => [
        log.createdAt?.toDate ? log.createdAt.toDate().toISOString() : '',
        log.tipo,
        log.referenciaId,
        `${log.actorNombre} (${log.actorUid})`,
        log.targetUid,
        safeNum(log.montoUSD).toFixed(4),
        log.detalle,
      ]),
    ];
    downloadCsv(`veyra_auditoria_${new Date().toISOString().slice(0, 10)}.csv`, rows);
  };

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Panel Global SuperAdmin</h1>
          <p className="text-xs text-slate-400 mt-1">
            Control maestro: {usuario.email} · Tasa actual: 1 USD = {safeNum(config?.tasaCOP, 4200)} COP · Modo:{' '}
            {paymentMode === 'automatic' ? 'NOWPayments Automático' : 'Manual'}
          </p>
        </div>

        <div className="flex flex-wrap gap-1 p-1 bg-[#111722] border border-white/10 rounded-lg">
          {visibleTabs.map((t) => {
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
        <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-center justify-between gap-3">
          <span>{adminMsg}</span>
          <button
            type="button"
            onClick={() => setAdminMsg('')}
            aria-label="Cerrar aviso"
            className="text-emerald-200 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {section === 'pagos' && canAccess('pagos') && (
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
            {canAccess('config') && (
              <button
                type="button"
                onClick={() => setSection('config')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/5 border border-white/10 text-xs font-medium text-white hover:border-[#F0B90B]/40 shrink-0 cursor-pointer"
              >
                <QrCode className="w-4 h-4 text-[#F0B90B]" />
                Editar Binance Pay ID / QR
              </button>
            )}
          </div>

          {pendingPayments.length > 0 && (
            <div className="relative max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={paymentSearch}
                onChange={(e) => setPaymentSearch(e.target.value)}
                placeholder="Buscar por ID de orden, referencia, comprador o vendedor..."
                className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#111722] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>
          )}

          {filteredPendingPayments.length === 0 ? (
            <div className="bg-[#111722] border border-white/10 rounded-xl p-10 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" />
              <div className="text-sm font-semibold text-white">
                {pendingPayments.length === 0
                  ? 'No hay pagos pendientes por verificar'
                  : 'Ningún pago coincide con la búsqueda'}
              </div>
              <p className="text-xs text-slate-400">
                Cuando un comprador envíe un comprobante, aparecerá aquí con alerta sonora automática.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {filteredPendingPayments.map((ord) => {
                const isBusy = processingOrderId === ord.id;
                const totalPay = safeNum(ord.totalPagadoUSD, 0);
                const netSeller = safeNum(ord.montoNetoVendedorUSD, 0);
                const rateSnap = safeNum(ord.tasaCOPSnapshot, 4200) || 4200;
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
                          {totalPay.toFixed(2)} USDT
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono-tabular">
                          {formatMoney(fromUSD(totalPay, 'COP', rateSnap), 'COP')}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3 p-3 rounded-lg bg-[#090D12] border border-white/10 text-xs">
                      <div>
                        <div className="text-[11px] text-slate-400">ID Transacción Reportado</div>
                        <div className="font-mono-tabular font-bold text-white break-all mt-0.5">
                          {ord.referenciaPago || 'Sin referencia'}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-400">Neto a retener (Vendedor)</div>
                        <div className="font-mono-tabular font-semibold text-emerald-400 mt-0.5">
                          {netSeller.toFixed(2)} USDT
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

      {section === 'retiros' && canAccess('retiros') && (
        <div className="bg-[#111722] border border-white/10 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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

          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={retiroSearch}
                onChange={(e) => setRetiroSearch(e.target.value)}
                placeholder="Buscar vendedor, billetera o método..."
                className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div className="flex items-center gap-1 p-1 bg-[#090D12] border border-white/10 rounded-lg self-start">
              {(
                [
                  { id: 'todos', label: 'Todos' },
                  { id: 'pendientes', label: 'Pendientes' },
                  { id: 'completados', label: 'Aprobados' },
                  { id: 'rechazados', label: 'Rechazados' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setRetiroFilter(tab.id)}
                  className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer ${
                    retiroFilter === tab.id
                      ? 'bg-emerald-500 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filteredRetiros.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">
              No hay solicitudes de retiro registradas para este filtro.
            </p>
          ) : (
            <div className="space-y-3">
              {filteredRetiros.map((r) => {
                const isPending = r.estado === 'pendiente' || r.estado === 'pendiente_revision';
                const monto = safeNum(r.montoUSD, 0);
                const rateSnap = safeNum(r.tasaCOPSnapshot, 4200) || 4200;
                return (
                  <div
                    key={r.id}
                    className="p-4 rounded-lg bg-[#090D12] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="text-xs space-y-1 min-w-0">
                      <div className="font-semibold text-white">
                        {r.vendedorNombre || 'Vendedor'} ·{' '}
                        <span className="font-mono-tabular text-[#F0B90B]">
                          {monto.toFixed(2)} USDT
                        </span>{' '}
                        <span className="text-slate-400 font-normal">
                          (≈ {formatMoney(fromUSD(monto, 'COP', rateSnap), 'COP')})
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
                {formatMoney(fromUSD(totalRevenueUSD, currency, config?.tasaCOP ?? 4200), currency)}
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

          {canAccess('config') && (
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
          )}

          <div className="bg-[#111722] border border-white/10 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm font-semibold text-white">
                Libro Mayor de Comisiones (ingresos_admin)
              </span>
              {ingresos.length > 0 && (
                <button
                  type="button"
                  onClick={handleExportIngresosCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs text-slate-200 hover:border-emerald-500/40 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-400" />
                  Exportar CSV
                </button>
              )}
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
                        {safeNum(ing.comisionCompradorUSD).toFixed(2)} USD
                      </td>
                      <td className="py-3 px-4 text-right text-slate-300">
                        {safeNum(ing.comisionVendedorUSD).toFixed(2)} USD
                      </td>
                      <td className="py-3 px-4 text-right text-emerald-400 font-bold">
                        +{safeNum(ing.totalGananciaUSD).toFixed(2)} USD
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {section === 'juegos' && canAccess('juegos') && (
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
                    <div className="text-slate-400">
                      {(Array.isArray(j.categorias) ? j.categorias : []).join(' · ')}
                    </div>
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
              <h2 className="text-base font-bold text-white">
                Moderación y Prioridad Visual de Ofertas
              </h2>
              {adminOffers.length === 0 && (
                <p className="text-xs text-slate-400">No hay ofertas publicadas aún.</p>
              )}
              {adminOffers.slice(0, 25).map((of) => (
                <div key={of.id} className="flex items-center justify-between gap-3 py-2 border-b border-white/5 text-xs">
                  <div className="truncate pr-2">
                    <span className={`font-medium ${of.activa ? 'text-white' : 'text-slate-500 line-through'}`}>
                      {of.titulo}
                    </span>
                    <span className="text-slate-400">
                      {' '}
                      · {of.vendedorNombre} · Stock {safeNum(of.stock)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleOfferActive(of)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                        of.activa
                          ? 'bg-white/5 text-slate-300 border border-white/10 hover:text-rose-300'
                          : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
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
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {section === 'kyc' && canAccess('kyc') && (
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

              {k.documentoUrl && (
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
              )}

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

      {section === 'disputas' && canAccess('disputas') && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={disputeSearch}
                onChange={(e) => setDisputeSearch(e.target.value)}
                placeholder="Buscar por #orden, comprador, vendedor o motivo..."
                className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#111722] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div className="flex items-center gap-1 p-1 bg-[#111722] border border-white/10 rounded-lg self-start">
              {(
                [
                  { id: 'activas', label: 'Escrow Activas' },
                  { id: 'disputas', label: `Solo Disputas (${disputes.length})` },
                  { id: 'todas', label: `Todas (${allOrders.length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDisputeFilter(tab.id)}
                  className={`px-3 py-1.5 rounded text-xs font-medium cursor-pointer ${
                    disputeFilter === tab.id
                      ? 'bg-emerald-500 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filteredDisputeOrders.length === 0 ? (
            <div className="bg-[#111722] border border-white/10 rounded-xl p-8 text-center text-xs text-slate-400">
              No hay órdenes o disputas para este filtro.
            </div>
          ) : (
            filteredDisputeOrders.map((ord) => {
              const canResolve =
                ord.estado === 'en_disputa' ||
                ord.estado === 'pagado_retenido' ||
                ord.estado === 'entregado_por_vendedor';
              return (
                <div
                  key={ord.id}
                  className="bg-[#111722] border border-white/10 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-mono-tabular text-slate-400">#{ord.id}</span>
                      <span
                        className={
                          ord.estado === 'en_disputa'
                            ? 'text-rose-400 font-semibold'
                            : ord.estado === 'completado'
                            ? 'text-emerald-400 font-semibold'
                            : 'text-[#F0B90B]'
                        }
                      >
                        {ord.estado}
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-white">{ord.ofertaTitulo}</div>
                    <div className="text-xs text-slate-400">
                      Comprador: {ord.compradorNombre} · Vendedor: {ord.vendedorNombre} · Neto:{' '}
                      <span className="font-mono-tabular text-white">
                        {safeNum(ord.montoNetoVendedorUSD).toFixed(2)} USD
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
                    {canResolve && (
                      <>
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
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {section === 'auditoria' && (canAccess('auditoria') || canAccess('config')) && (
        <div className="bg-[#111722] border border-white/10 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-white">
                Logs de Auditoría Financiera (Inmutables)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Registro histórico protegido (solo lectura) de aprobaciones, liberaciones Escrow,
                disputas, retiros, bonos de referidos y ofertas destacadas.
              </p>
            </div>
            {filteredAuditLogs.length > 0 && (
              <button
                type="button"
                onClick={handleExportAuditCsv}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-xs text-slate-200 hover:border-emerald-500/40 cursor-pointer shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-emerald-400" />
                Exportar Auditoría CSV
              </button>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Buscar por #orden, actor, UID o descripción..."
                className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <select
              aria-label="Filtrar tipo de evento de auditoría"
              value={auditTypeFilter}
              onChange={(e) => setAuditTypeFilter(e.target.value as 'todos' | TipoLogAuditoria)}
              className="px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-slate-200 focus:outline-none focus:border-emerald-500 cursor-pointer"
            >
              <option value="todos">Todos los eventos ({auditLogs.length})</option>
              <option value="PAGO_APROBADO">PAGO_APROBADO</option>
              <option value="LIBERACION_ESCROW">LIBERACION_ESCROW</option>
              <option value="DISPUTA_ABIERTA">DISPUTA_ABIERTA</option>
              <option value="DISPUTA_RESUELTA">DISPUTA_RESUELTA</option>
              <option value="RETIRO_SOLICITADO">RETIRO_SOLICITADO</option>
              <option value="RETIRO_PAGADO">RETIRO_PAGADO</option>
              <option value="RETIRO_RECHAZADO">RETIRO_RECHAZADO</option>
              <option value="BONO_REFERIDO">BONO_REFERIDO</option>
              <option value="OFERTA_DESTACADA">OFERTA_DESTACADA</option>
            </select>
          </div>

          {filteredAuditLogs.length === 0 ? (
            <p className="text-xs text-slate-400 py-8 text-center">
              Sin eventos de auditoría registrados para este filtro.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/10 text-slate-400">
                    <th className="py-3 px-3">Fecha</th>
                    <th className="py-3 px-3">Evento</th>
                    <th className="py-3 px-3">Actor</th>
                    <th className="py-3 px-3">Referencia</th>
                    <th className="py-3 px-3 text-right">Monto USD</th>
                    <th className="py-3 px-3">Detalle</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {filteredAuditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-white/[0.02]">
                      <td className="py-3 px-3 text-slate-400 font-mono-tabular whitespace-nowrap">
                        {log.createdAt?.toDate
                          ? log.createdAt.toDate().toLocaleString()
                          : 'Reciente'}
                      </td>
                      <td className="py-3 px-3 font-mono-tabular font-semibold whitespace-nowrap text-emerald-400">
                        {log.tipo}
                      </td>
                      <td className="py-3 px-3 text-slate-200 whitespace-nowrap">
                        {log.actorNombre}
                      </td>
                      <td className="py-3 px-3 font-mono-tabular text-slate-400 whitespace-nowrap">
                        {log.referenciaId}
                      </td>
                      <td className="py-3 px-3 text-right font-mono-tabular text-[#F0B90B] font-semibold whitespace-nowrap">
                        ${safeNum(log.montoUSD).toFixed(2)}
                      </td>
                      <td className="py-3 px-3 text-slate-300 max-w-md">{log.detalle}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {section === 'equipo' && canAccess('equipo') && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-[#111722] border border-white/10 rounded-xl p-4">
              <div className="text-xs text-slate-400">Usuarios Registrados</div>
              <div className="text-2xl font-bold text-white font-mono-tabular mt-1">
                {usersList.length}
              </div>
            </div>
            <div className="bg-[#111722] border border-emerald-500/25 rounded-xl p-4">
              <div className="text-xs text-slate-400">Administradores Activos</div>
              <div className="text-2xl font-bold text-emerald-400 font-mono-tabular mt-1">
                {usersList.filter((u) => u.rol === 'superadmin').length}
              </div>
            </div>
            <div className="bg-[#111722] border border-[#F0B90B]/25 rounded-xl p-4">
              <div className="text-xs text-slate-400">Vendedores Verificados</div>
              <div className="text-2xl font-bold text-[#F0B90B] font-mono-tabular mt-1">
                {usersList.filter((u) => u.verificado).length}
              </div>
            </div>
          </div>

          <div className="bg-[#111722] border border-white/10 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-white">
                  Gestión de Administradores, Permisos y Usuarios
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Asigna permisos granulares por módulo a tu equipo administrativo o verifica vendedores
                  directamente.
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Buscar usuario por nombre, correo o UID..."
                  className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div className="flex items-center gap-1 p-1 bg-[#090D12] border border-white/10 rounded-lg self-start overflow-x-auto max-w-full">
                {(
                  [
                    { id: 'todos', label: 'Todos' },
                    { id: 'superadmin', label: 'Admins' },
                    { id: 'vendedor', label: 'Vendedores' },
                    { id: 'comprador', label: 'Compradores' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setUserRoleFilter(tab.id)}
                    className={`px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap cursor-pointer ${
                      userRoleFilter === tab.id
                        ? 'bg-emerald-500 text-slate-950 font-semibold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              {filteredUsers.length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">
                  No se encontraron usuarios para este filtro.
                </p>
              ) : (
                filteredUsers.map((u) => {
                  const isMaster = u.email === SUPERADMIN_EMAIL;
                  const admRec = adminsMap.get(u.uid);
                  const isAdm = isMaster || Boolean(admRec) || u.rol === 'superadmin';
                  const isEditing = editingAdminUid === u.uid;
                  const isBusy = teamBusyUid === u.uid;

                  return (
                    <div
                      key={u.uid}
                      className="p-4 rounded-xl bg-[#090D12] border border-white/10 space-y-3"
                    >
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            {u.online && (
                              <span
                                className="w-2 h-2 rounded-full bg-emerald-400 shrink-0"
                                title="En línea"
                              />
                            )}
                            <span className="text-sm font-semibold text-white truncate">
                              {u.displayName || 'Usuario'}
                            </span>
                            <span
                              className={`text-xs font-semibold ${
                                isMaster
                                  ? 'text-[#F0B90B]'
                                  : isAdm
                                  ? 'text-emerald-400'
                                  : u.verificado
                                  ? 'text-sky-400'
                                  : 'text-slate-400'
                              }`}
                            >
                              {isMaster
                                ? 'Propietario Principal'
                                : isAdm
                                ? 'Administrador'
                                : u.verificado
                                ? 'Vendedor Verificado'
                                : 'Comprador'}
                            </span>
                          </div>
                          <div className="text-xs text-slate-400 truncate">
                            {u.email} · UID: <span className="font-mono-tabular">{u.uid.slice(0, 10)}...</span>
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono-tabular">
                            Disponible: ${safeNum(u.saldoDisponible).toFixed(2)} USD · Retenido: $
                            {safeNum(u.saldoRetenido).toFixed(2)} USD · Ventas:{' '}
                            {safeNum(u.ventasCompletadas)}
                          </div>
                          {admRec && !isMaster && (
                            <div className="text-[11px] text-emerald-300/90">
                              Permisos:{' '}
                              {admRec.permisos && admRec.permisos.length > 0
                                ? admRec.permisos
                                    .map(
                                      (p) =>
                                        ALL_ADMIN_PERMISSIONS.find((def) => def.id === p)?.label || p
                                    )
                                    .join(' · ')
                                : 'Acceso completo'}
                            </div>
                          )}
                        </div>

                        {!isMaster && (
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {!isAdm && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleToggleDirectSellerVerify(u)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer disabled:opacity-50 ${
                                  u.verificado
                                    ? 'border-rose-500/30 text-rose-300 hover:bg-rose-500/10'
                                    : 'border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/10'
                                }`}
                              >
                                {u.verificado ? 'Quitar Verificado' : 'Verificar Vendedor'}
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                isEditing ? setEditingAdminUid(null) : openPermEditor(u)
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F0B90B] text-slate-950 text-xs font-bold hover:bg-[#f5c531] cursor-pointer disabled:opacity-50"
                            >
                              <UserCog className="w-3.5 h-3.5" />
                              {isAdm ? 'Editar Permisos' : 'Hacer Admin'}
                            </button>

                            {isAdm && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleRevokeAdmin(u)}
                                className="px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-300 text-xs font-semibold hover:bg-rose-500/10 cursor-pointer disabled:opacity-50"
                              >
                                Revocar Admin
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {isEditing && !isMaster && (
                        <div className="pt-3 border-t border-white/10 space-y-3">
                          <div className="text-xs font-semibold text-white">
                            Permisos habilitados para {u.displayName || u.email}:
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                            {ALL_ADMIN_PERMISSIONS.map((perm) => (
                              <label
                                key={perm.id}
                                className="flex items-center gap-2 p-2.5 rounded-lg bg-[#111722] border border-white/10 text-xs text-slate-200 cursor-pointer hover:border-emerald-500/40"
                              >
                                <input
                                  type="checkbox"
                                  checked={draftPermisos.includes(perm.id)}
                                  onChange={() => toggleDraftPerm(perm.id)}
                                  className="rounded border-white/20 bg-[#090D12]"
                                />
                                <span>{perm.label}</span>
                              </label>
                            ))}
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleSaveAdminPermissions(u)}
                              className="px-4 py-2 rounded-lg bg-emerald-500 text-slate-950 font-bold text-xs hover:bg-emerald-400 cursor-pointer disabled:opacity-50"
                            >
                              {isBusy ? 'Guardando...' : 'Guardar Permisos Admin'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingAdminUid(null)}
                              className="px-4 py-2 rounded-lg bg-white/5 text-slate-300 text-xs hover:text-white cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {section === 'config' && canAccess('config') && (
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
          </div>

          {/* General & NOWPayments Config (configuracion/general) */}
          <form
            onSubmit={handleSaveConfig}
            className="lg:col-span-7 bg-[#111722] border border-white/10 rounded-xl p-6 space-y-4 self-start"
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

            <div className="p-4 rounded-lg bg-[#090D12] border border-white/10 space-y-3">
              <div className="text-xs font-semibold text-white">
                Reloj Escrow, Tarifas de Retiro y Destacadas
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Reloj Escrow Auto (horas)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="168"
                    step="1"
                    required
                    value={tiempoLiberacionEscrowHoras}
                    onChange={(e) => setTiempoLiberacionEscrowHoras(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#111722] border border-white/10 text-xs text-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Precio Destacar (USD)
                  </label>
                  <input
                    type="number"
                    min="0.5"
                    max="100"
                    step="0.5"
                    required
                    value={destacadoPrecioUSD}
                    onChange={(e) => setDestacadoPrecioUSD(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#111722] border border-white/10 text-xs text-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Duración Destacar (días)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="90"
                    step="1"
                    required
                    value={destacadoDias}
                    onChange={(e) => setDestacadoDias(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#111722] border border-white/10 text-xs text-white font-mono-tabular"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Fee Retiro (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="10"
                    step="0.1"
                    required
                    value={retiroFeePct}
                    onChange={(e) => setRetiroFeePct(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#111722] border border-white/10 text-xs text-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Fijo Retiro Cripto (USDT)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="50"
                    step="0.1"
                    required
                    value={retiroFeeFijoUSD}
                    onChange={(e) => setRetiroFeeFijoUSD(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#111722] border border-white/10 text-xs text-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Fijo Retiro COP ($)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100000"
                    step="50"
                    required
                    value={retiroFeeFijoCOP}
                    onChange={(e) => setRetiroFeeFijoCOP(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#111722] border border-white/10 text-xs text-white font-mono-tabular"
                  />
                </div>
              </div>
            </div>

            <div className="p-4 rounded-lg bg-[#090D12] border border-white/10 space-y-3">
              <label className="flex items-center justify-between gap-2 text-xs text-slate-200 cursor-pointer">
                <span className="font-semibold">
                  Programa de Referidos Activo (Descontado solo del margen admin)
                </span>
                <input
                  type="checkbox"
                  checked={referidosActivos}
                  onChange={(e) => setReferidosActivos(e.target.checked)}
                  className="rounded border-white/20 bg-[#111722]"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Tipo de Bono</label>
                  <select
                    value={referidoTipo}
                    onChange={(e) => setReferidoTipo(e.target.value as 'fijo' | 'porcentaje')}
                    className="w-full px-3 py-2 rounded-lg bg-[#111722] border border-white/10 text-xs text-white"
                  >
                    <option value="fijo">Monto fijo (USD)</option>
                    <option value="porcentaje">% de la comisión</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Bono Fijo (USD)</label>
                  <input
                    type="number"
                    min="0"
                    max="50"
                    step="0.05"
                    required
                    value={referidoBonoUSD}
                    onChange={(e) => setReferidoBonoUSD(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#111722] border border-white/10 text-xs text-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    % de Comisión Plataforma
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="50"
                    step="0.1"
                    required
                    value={referidoPorcentajeComision}
                    onChange={(e) => setReferidoPorcentajeComision(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#111722] border border-white/10 text-xs text-white font-mono-tabular"
                  />
                </div>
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
