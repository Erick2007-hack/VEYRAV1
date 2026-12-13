import { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import type { User as FirebaseUser } from 'firebase/auth';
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
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowUpDown,
  Bell,
  CheckCircle2,
  Gamepad2,
  Headphones,
  Heart,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { AdminDashboard } from './components/AdminDashboard';
import { AuthModal } from './components/AuthModal';
import { CheckoutModal } from './components/CheckoutModal';
import { Footer } from './components/Footer';
import { HowItWorksView } from './components/HowItWorksView';
import { Navbar } from './components/Navbar';
import type { ActiveTab } from './components/Navbar';
import { OfferCard } from './components/OfferCard';
import { OfflineIndicator } from './components/OfflineIndicator';
import { OrderDetailModal } from './components/OrderDetailModal';
import { OrdersView } from './components/OrdersView';
import { ProfileReferralsView } from './components/ProfileReferralsView';
import { SellerDashboard } from './components/SellerDashboard';
import { SupportWidget } from './components/SupportWidget';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  CATEGORIAS_OFERTA,
  SUPERADMIN_EMAIL,
} from './types';
import type {
  AdminRegistry,
  CategoriaOferta,
  ConfiguracionGeneral,
  ConfiguracionPagos,
  FavoritoItem,
  Juego,
  Moneda,
  Oferta,
  Orden,
  PerfilPublico,
  Usuario,
} from './types';
import { calculateEscrowBreakdown } from './utils/currency';
import {
  DEFAULT_CONFIG,
  DEFAULT_GAMES,
  DEFAULT_PAYMENT_CONFIG,
  HERO_IMAGE_PATH,
} from './utils/defaultCatalog';
import { buildReferralCode, isOfferFeaturedActive } from './utils/sellerTier';
import { playNotificationSound } from './utils/sound';

const REFERRAL_STORAGE_KEY = 'veyra_ref_code';

type CatalogSort = 'recomendados' | 'menor_precio' | 'mayor_calificacion' | 'mas_rapido';

function safeNum(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeUsuario(uid: string, raw: Record<string, unknown> | undefined): Usuario {
  const data = raw ?? {};
  const rolRaw = data.rol;
  const rol =
    rolRaw === 'vendedor' || rolRaw === 'superadmin' || rolRaw === 'comprador'
      ? rolRaw
      : 'comprador';
  const kycRaw = data.kycEstado;
  const kycEstado =
    kycRaw === 'pendiente' || kycRaw === 'aprobado' || kycRaw === 'rechazado' || kycRaw === 'ninguno'
      ? kycRaw
      : 'ninguno';

  return {
    uid: String(data.uid || uid),
    email: String(data.email || ''),
    displayName: String(data.displayName || 'Jugador'),
    photoURL: String(data.photoURL || ''),
    rol,
    verificado: Boolean(data.verificado),
    kycEstado,
    saldoDisponible: safeNum(data.saldoDisponible, 0),
    saldoRetenido: safeNum(data.saldoRetenido, 0),
    calificacionPromedio: safeNum(data.calificacionPromedio, 0),
    totalResenas: safeNum(data.totalResenas, 0),
    ventasCompletadas: safeNum(data.ventasCompletadas, 0),
    tiempoEntregaPromedioMin: safeNum(data.tiempoEntregaPromedioMin, 0),
    entregasMedidas: safeNum(data.entregasMedidas, 0),
    codigoReferido: data.codigoReferido ? String(data.codigoReferido) : undefined,
    referidoPor: data.referidoPor ? String(data.referidoPor) : undefined,
    referidoPorCodigo: data.referidoPorCodigo ? String(data.referidoPorCodigo) : undefined,
    bonoReferidoOtorgado: Boolean(data.bonoReferidoOtorgado),
    referidosCompletados: safeNum(data.referidosCompletados, 0),
    gananciasReferidosUSD: safeNum(data.gananciasReferidosUSD, 0),
    online: Boolean(data.online),
    lastOrderId: data.lastOrderId ? String(data.lastOrderId) : undefined,
    createdAt: data.createdAt as Usuario['createdAt'],
    updatedAt: data.updatedAt as Usuario['updatedAt'],
  };
}

function normalizeJuego(id: string, raw: Record<string, unknown> | undefined): Juego {
  const data = raw ?? {};
  const cats = Array.isArray(data.categorias)
    ? data.categorias.map((c) => String(c)).filter(Boolean)
    : ['Monedas', 'Cuentas'];
  return {
    id: String(data.id || id),
    nombre: String(data.nombre || id),
    slug: String(data.slug || id),
    imagenUrl: String(data.imagenUrl || ''),
    categorias: cats.length > 0 ? cats : ['Monedas', 'Cuentas'],
    activo: data.activo !== false,
    orden: safeNum(data.orden, 99),
    createdAt: data.createdAt as Juego['createdAt'],
    updatedAt: data.updatedAt as Juego['updatedAt'],
  };
}

function normalizeOferta(id: string, raw: Record<string, unknown> | undefined): Oferta {
  const data = raw ?? {};
  const catRaw = String(data.categoria || 'Monedas') as CategoriaOferta;
  const categoria = CATEGORIAS_OFERTA.includes(catRaw) ? catRaw : 'Monedas';
  return {
    id,
    vendedorId: String(data.vendedorId || ''),
    vendedorNombre: String(data.vendedorNombre || 'Vendedor'),
    vendedorVerificado: Boolean(data.vendedorVerificado),
    vendedorRating: safeNum(data.vendedorRating, 0),
    juegoId: String(data.juegoId || ''),
    juegoNombre: String(data.juegoNombre || 'Juego'),
    categoria,
    titulo: String(data.titulo || 'Oferta gamer'),
    descripcion: String(data.descripcion || ''),
    precioBase: Math.max(0.01, safeNum(data.precioBase, 1)),
    monedaBase: data.monedaBase === 'COP' ? 'COP' : 'USD',
    tiempoEntregaMin: Math.max(1, Math.floor(safeNum(data.tiempoEntregaMin, 15))),
    stock: Math.max(0, Math.floor(safeNum(data.stock, 0))),
    destacada: Boolean(data.destacada),
    destacadaHasta: data.destacadaHasta as Oferta['destacadaHasta'],
    activa: data.activa !== false,
    lastOrderId: data.lastOrderId ? String(data.lastOrderId) : undefined,
    createdAt: data.createdAt as Oferta['createdAt'],
    updatedAt: data.updatedAt as Oferta['updatedAt'],
  };
}

function normalizeOrden(id: string, raw: Record<string, unknown> | undefined): Orden {
  const data = raw ?? {};
  return {
    id,
    compradorId: String(data.compradorId || ''),
    compradorNombre: String(data.compradorNombre || 'Comprador'),
    vendedorId: String(data.vendedorId || ''),
    vendedorNombre: String(data.vendedorNombre || 'Vendedor'),
    ofertaId: String(data.ofertaId || ''),
    ofertaTitulo: String(data.ofertaTitulo || 'Orden'),
    juegoNombre: String(data.juegoNombre || ''),
    categoria: String(data.categoria || 'Monedas'),
    cantidad: Math.max(1, Math.floor(safeNum(data.cantidad, 1))),
    precioSubtotalUSD: safeNum(data.precioSubtotalUSD, 0),
    comisionCompradorUSD: safeNum(data.comisionCompradorUSD, 0),
    comisionVendedorUSD: safeNum(data.comisionVendedorUSD, 0),
    montoNetoVendedorUSD: safeNum(data.montoNetoVendedorUSD, 0),
    totalPagadoUSD: safeNum(data.totalPagadoUSD, 0),
    tasaCOPSnapshot: safeNum(data.tasaCOPSnapshot, 4200) || 4200,
    metodoPago: (data.metodoPago as Orden['metodoPago']) || 'BINANCE_PAY_MANUAL',
    referenciaPago: String(data.referenciaPago || ''),
    referenciaPagoNorm: data.referenciaPagoNorm ? String(data.referenciaPagoNorm) : undefined,
    comprobantePagoUrl: String(data.comprobantePagoUrl || ''),
    nowpaymentsPaymentId: data.nowpaymentsPaymentId ? String(data.nowpaymentsPaymentId) : undefined,
    nowpaymentsAddress: data.nowpaymentsAddress ? String(data.nowpaymentsAddress) : undefined,
    nowpaymentsPayAmount:
      data.nowpaymentsPayAmount !== undefined ? safeNum(data.nowpaymentsPayAmount, 0) : undefined,
    nowpaymentsPayCurrency: data.nowpaymentsPayCurrency
      ? String(data.nowpaymentsPayCurrency)
      : undefined,
    nowpaymentsStatus: data.nowpaymentsStatus ? String(data.nowpaymentsStatus) : undefined,
    estado: (data.estado as Orden['estado']) || 'verificando_pago',
    evidenciaEntregaUrl: String(data.evidenciaEntregaUrl || ''),
    notaEntrega: String(data.notaEntrega || ''),
    motivoDisputa: String(data.motivoDisputa || ''),
    resolucionAdmin: String(data.resolucionAdmin || ''),
    resenado: Boolean(data.resenado),
    pagadoAt: data.pagadoAt as Orden['pagadoAt'],
    entregadoAt: data.entregadoAt as Orden['entregadoAt'],
    completadoAt: data.completadoAt as Orden['completadoAt'],
    tiempoEntregaRealMin:
      data.tiempoEntregaRealMin !== undefined ? safeNum(data.tiempoEntregaRealMin, 0) : undefined,
    createdAt: data.createdAt as Orden['createdAt'],
    updatedAt: data.updatedAt as Orden['updatedAt'],
  };
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [fbUser, setFbUser] = useState<FirebaseUser | null>(null);
  const [usuario, setUsuario] = useState<Usuario | null>(null);
  const [adminRegistry, setAdminRegistry] = useState<AdminRegistry | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('catalogo');
  const [currency, setCurrency] = useState<Moneda>('USD');
  const [authModalOpen, setAuthModalOpen] = useState(false);

  // Storefront data
  const [config, setConfig] = useState<ConfiguracionGeneral>(DEFAULT_CONFIG);
  const [paymentConfig, setPaymentConfig] = useState<ConfiguracionPagos>(DEFAULT_PAYMENT_CONFIG);
  const [juegos, setJuegos] = useState<Juego[]>(DEFAULT_GAMES as Juego[]);
  const [ofertas, setOfertas] = useState<Oferta[]>([]);
  const [publicProfiles, setPublicProfiles] = useState<Record<string, PerfilPublico>>({});

  // Orders & notification sound refs
  const [buyerOrders, setBuyerOrders] = useState<Orden[]>([]);
  const [sellerOrders, setSellerOrders] = useState<Orden[]>([]);
  const sellerInitRef = useRef(false);
  const knownSellerOrdersRef = useRef<Map<string, string>>(new Map());
  const buyerInitRef = useRef(false);
  const knownBuyerOrdersRef = useRef<Map<string, string>>(new Map());

  // Catalog filters & sort
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedGameId, setSelectedGameId] = useState<string>('all');
  const [selectedCategory, setSelectedCategory] = useState<CategoriaOferta | 'Todas'>('Todas');
  const [onlyVerified, setOnlyVerified] = useState(false);
  const [onlyOnline, setOnlyOnline] = useState(false);
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [sortBy, setSortBy] = useState<CatalogSort>('recomendados');
  const lastOnlineWrittenRef = useRef<boolean | null>(null);

  // Favorites & live online seller alert
  const [favoritos, setFavoritos] = useState<FavoritoItem[]>([]);
  const favOnlineInitRef = useRef(false);
  const prevFavOnlineRef = useRef<Record<string, boolean>>({});
  const [onlineSellerAlert, setOnlineSellerAlert] = useState<{
    vendedorId: string;
    vendedorNombre: string;
  } | null>(null);

  // Active modals
  const [checkoutOferta, setCheckoutOferta] = useState<Oferta | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);

  // 0. Capture ?ref=CODE affiliate link on first visit
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const rawRef = (params.get('ref') || '').trim().toUpperCase();
      if (rawRef && /^[A-Z0-9_-]{3,32}$/.test(rawRef)) {
        localStorage.setItem(REFERRAL_STORAGE_KEY, rawRef);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  // 1. Auth & Unified User Profile Sync
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFbUser(user);
      if (!user) {
        setUsuario(null);
        setAdminRegistry(null);
        setAuthReady(true);
        return;
      }

      const isMasterAdmin = user.email === SUPERADMIN_EMAIL && user.emailVerified === true;
      let isAdminFromRegistry = false;
      if (user.emailVerified) {
        try {
          const admSnap = await getDoc(doc(db, 'admins', user.uid));
          if (admSnap.exists()) {
            isAdminFromRegistry = true;
            setAdminRegistry(admSnap.data() as AdminRegistry);
          } else {
            setAdminRegistry(null);
          }
        } catch {
          setAdminRegistry(null);
        }
      } else {
        setAdminRegistry(null);
      }

      const hasAdminAccess = isMasterAdmin || isAdminFromRegistry;
      const userRef = doc(db, 'usuarios', user.uid);
      const pubRef = doc(db, 'perfiles_publicos', user.uid);

      try {
        const snap = await getDoc(userRef);
        const safeName = (user.displayName || user.email?.split('@')[0] || 'Jugador').slice(0, 80);
        const safePhoto = (user.photoURL || '').slice(0, 500);

        if (!snap.exists()) {
          let ownCode = buildReferralCode(user.uid);
          try {
            const codeCollisionSnap = await getDoc(doc(db, 'referidos_codigos', ownCode));
            if (codeCollisionSnap.exists()) {
              ownCode = `VY_${user.uid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12).toUpperCase()}`;
            }
          } catch {
            // keep default ownCode
          }

          let referrerUid = '';
          let referredByCode = '';
          try {
            const savedRef = (localStorage.getItem(REFERRAL_STORAGE_KEY) || '').trim().toUpperCase();
            if (savedRef && savedRef !== ownCode && /^[A-Z0-9_-]{3,32}$/.test(savedRef)) {
              const refCodeSnap = await getDoc(doc(db, 'referidos_codigos', savedRef));
              if (refCodeSnap.exists()) {
                const candidateUid = String(refCodeSnap.data().uid || '');
                if (candidateUid && candidateUid !== user.uid) {
                  referrerUid = candidateUid;
                  referredByCode = savedRef;
                }
              }
            }
          } catch {
            // ignore referral lookup failures on signup
          }

          const batch = writeBatch(db);
          batch.set(userRef, {
            uid: user.uid,
            email: user.email || '',
            displayName: safeName,
            photoURL: safePhoto,
            rol: isMasterAdmin ? 'superadmin' : 'comprador',
            verificado: false,
            kycEstado: 'ninguno',
            saldoDisponible: 0,
            saldoRetenido: 0,
            calificacionPromedio: 0,
            totalResenas: 0,
            ventasCompletadas: 0,
            tiempoEntregaPromedioMin: 0,
            entregasMedidas: 0,
            codigoReferido: ownCode,
            ...(referrerUid ? { referidoPor: referrerUid, referidoPorCodigo: referredByCode } : {}),
            bonoReferidoOtorgado: false,
            referidosCompletados: 0,
            gananciasReferidosUSD: 0,
            online: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.set(pubRef, {
            uid: user.uid,
            displayName: safeName,
            photoURL: safePhoto,
            verificado: false,
            calificacionPromedio: 0,
            totalResenas: 0,
            ventasCompletadas: 0,
            tiempoEntregaPromedioMin: 0,
            entregasMedidas: 0,
            online: true,
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'referidos_codigos', ownCode), {
            codigo: ownCode,
            uid: user.uid,
            createdAt: serverTimestamp(),
          });
          if (referrerUid) {
            batch.set(doc(db, 'referidos', user.uid), {
              inviteeUid: user.uid,
              referrerUid,
              inviteeNombre: safeName,
              codigoUsado: referredByCode,
              completado: false,
              bonoUSD: 0,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit();
          try {
            localStorage.removeItem(REFERRAL_STORAGE_KEY);
          } catch {
            // ignore storage errors
          }
        } else if (hasAdminAccess && snap.data().rol !== 'superadmin') {
          await updateDoc(userRef, {
            rol: 'superadmin',
            verificado: true,
            kycEstado: 'aprobado',
            updatedAt: serverTimestamp(),
          });
        }

        // One-time catalog & payment config bootstrap when SuperAdmin signs in
        if (hasAdminAccess) {
          const [cfgSnap, pagosSnap, gamesSnap] = await Promise.all([
            getDoc(doc(db, 'configuracion', 'general')),
            getDoc(doc(db, 'configuracion', 'pagos')),
            getDocs(query(collection(db, 'juegos'), limit(1))),
          ]);
          if (!cfgSnap.exists() || !pagosSnap.exists() || gamesSnap.empty) {
            const seedBatch = writeBatch(db);
            if (!cfgSnap.exists()) {
              seedBatch.set(doc(db, 'configuracion', 'general'), {
                ...DEFAULT_CONFIG,
                updatedAt: serverTimestamp(),
                updatedBy: user.uid,
              });
            }
            if (!pagosSnap.exists()) {
              seedBatch.set(doc(db, 'configuracion', 'pagos'), {
                ...DEFAULT_PAYMENT_CONFIG,
                updatedAt: serverTimestamp(),
                updatedBy: user.uid,
              });
            }
            if (gamesSnap.empty) {
              for (const g of DEFAULT_GAMES) {
                seedBatch.set(doc(db, 'juegos', g.id), {
                  ...g,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }
            }
            await seedBatch.commit();
          }
        }
      } catch (err) {
        console.error('Error sincronizando usuario:', err);
        handleFirestoreError(err, OperationType.WRITE, `usuarios/${user.uid}`);
      } finally {
        setAuthReady(true);
      }
    });

    return unsub;
  }, []);

  // 2. Live Usuario profile & AdminRegistry permissions
  useEffect(() => {
    if (!authReady || !fbUser) return;
    const path = `usuarios/${fbUser.uid}`;
    const unsubUser = onSnapshot(
      doc(db, 'usuarios', fbUser.uid),
      (snap) => {
        if (snap.exists()) {
          setUsuario(normalizeUsuario(snap.id, snap.data() as Record<string, unknown>));
        }
      },
      (err) => {
        console.error(`Firestore snapshot error en ${path}:`, err);
      }
    );

    const unsubAdmin = fbUser.emailVerified
      ? onSnapshot(
          doc(db, 'admins', fbUser.uid),
          (snap) => {
            setAdminRegistry(snap.exists() ? (snap.data() as AdminRegistry) : null);
          },
          () => {
            setAdminRegistry(null);
          }
        )
      : undefined;

    return () => {
      unsubUser();
      if (unsubAdmin) unsubAdmin();
    };
  }, [authReady, fbUser]);

  // 2b. Real-time Online Presence Sync
  useEffect(() => {
    lastOnlineWrittenRef.current = null;
    if (!authReady || !fbUser || !usuario) return;

    const uid = fbUser.uid;
    const syncOnline = (isOnline: boolean) => {
      if (!auth.currentUser || auth.currentUser.uid !== uid) return;
      if (lastOnlineWrittenRef.current === isOnline) return;
      lastOnlineWrittenRef.current = isOnline;

      const payload = {
        online: isOnline,
        updatedAt: serverTimestamp(),
      };
      void Promise.allSettled([
        updateDoc(doc(db, 'usuarios', uid), payload),
        updateDoc(doc(db, 'perfiles_publicos', uid), payload),
      ]);
    };

    syncOnline(document.visibilityState !== 'hidden');

    const handleVisibility = () => {
      syncOnline(document.visibilityState === 'visible');
    };
    const handlePageHide = () => {
      syncOnline(false);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [authReady, fbUser, usuario?.uid]);

  // 3. Public Config, Payment Info, Games, Offers & Public Profiles
  useEffect(() => {
    const unsubCfg = onSnapshot(
      doc(db, 'configuracion', 'general'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<ConfiguracionGeneral>;
          setConfig({
            tasaCOP: safeNum(data.tasaCOP, DEFAULT_CONFIG.tasaCOP) || DEFAULT_CONFIG.tasaCOP,
            comisionCompradorPct: safeNum(
              data.comisionCompradorPct,
              DEFAULT_CONFIG.comisionCompradorPct
            ),
            comisionVendedorPct: safeNum(
              data.comisionVendedorPct,
              DEFAULT_CONFIG.comisionVendedorPct
            ),
            sandboxMode: Boolean(data.sandboxMode),
            nowpaymentsApiKey:
              String(data.nowpaymentsApiKey || '').trim() || DEFAULT_CONFIG.nowpaymentsApiKey,
            preferredNetwork:
              String(data.preferredNetwork || '').trim() || DEFAULT_CONFIG.preferredNetwork,
            paymentMode: data.paymentMode === 'manual' ? 'manual' : 'automatic',
            autoWithdrawEnabled:
              data.autoWithdrawEnabled ?? DEFAULT_CONFIG.autoWithdrawEnabled,
            maxAutoWithdrawUSD:
              safeNum(data.maxAutoWithdrawUSD, DEFAULT_CONFIG.maxAutoWithdrawUSD) ||
              DEFAULT_CONFIG.maxAutoWithdrawUSD,
            minWithdrawUSD:
              safeNum(data.minWithdrawUSD, DEFAULT_CONFIG.minWithdrawUSD) ||
              DEFAULT_CONFIG.minWithdrawUSD,
            tiempoLiberacionEscrowHoras:
              safeNum(
                data.tiempoLiberacionEscrowHoras,
                DEFAULT_CONFIG.tiempoLiberacionEscrowHoras
              ) || DEFAULT_CONFIG.tiempoLiberacionEscrowHoras,
            retiroFeePct: safeNum(data.retiroFeePct, DEFAULT_CONFIG.retiroFeePct),
            retiroFeeFijoUSD: safeNum(data.retiroFeeFijoUSD, DEFAULT_CONFIG.retiroFeeFijoUSD),
            retiroFeeFijoCOP: safeNum(data.retiroFeeFijoCOP, DEFAULT_CONFIG.retiroFeeFijoCOP),
            referidosActivos: data.referidosActivos ?? DEFAULT_CONFIG.referidosActivos,
            referidoTipo: data.referidoTipo === 'porcentaje' ? 'porcentaje' : 'fijo',
            referidoBonoUSD: safeNum(data.referidoBonoUSD, DEFAULT_CONFIG.referidoBonoUSD),
            referidoPorcentajeComision: safeNum(
              data.referidoPorcentajeComision,
              DEFAULT_CONFIG.referidoPorcentajeComision
            ),
            destacadoPrecioUSD:
              safeNum(data.destacadoPrecioUSD, DEFAULT_CONFIG.destacadoPrecioUSD) ||
              DEFAULT_CONFIG.destacadoPrecioUSD,
            destacadoDias:
              Math.max(
                1,
                Math.floor(safeNum(data.destacadoDias, DEFAULT_CONFIG.destacadoDias))
              ) || DEFAULT_CONFIG.destacadoDias,
            updatedAt: data.updatedAt,
            updatedBy: data.updatedBy,
          });
        }
      },
      (err) => {
        console.error('Error cargando configuracion/general:', err);
      }
    );

    const unsubPagos = onSnapshot(
      doc(db, 'configuracion', 'pagos'),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data() as Partial<ConfiguracionPagos>;
          setPaymentConfig({
            binancePayId: String(d.binancePayId || DEFAULT_PAYMENT_CONFIG.binancePayId),
            imagenQrUrl: String(d.imagenQrUrl || ''),
            nequiNumero: String(d.nequiNumero || ''),
            nequiTitular: String(d.nequiTitular || ''),
            instrucciones: String(d.instrucciones || DEFAULT_PAYMENT_CONFIG.instrucciones),
            soporteWhatsapp: String(d.soporteWhatsapp || DEFAULT_PAYMENT_CONFIG.soporteWhatsapp),
            soporteTelegram: String(d.soporteTelegram || DEFAULT_PAYMENT_CONFIG.soporteTelegram),
            updatedAt: d.updatedAt,
            updatedBy: d.updatedBy,
          });
        }
      },
      (err) => {
        console.error('Error cargando configuracion/pagos:', err);
      }
    );

    const unsubGames = onSnapshot(
      query(collection(db, 'juegos'), orderBy('orden', 'asc'), limit(40)),
      (snap) => {
        if (!snap.empty) {
          const normalized = snap.docs
            .map((d) => normalizeJuego(d.id, d.data() as Record<string, unknown>))
            .filter((g) => g.activo);
          if (normalized.length > 0) {
            setJuegos(normalized);
          }
        }
      },
      (err) => {
        console.error('Error cargando juegos:', err);
      }
    );

    const unsubOffers = onSnapshot(
      query(
        collection(db, 'ofertas'),
        where('activa', '==', true),
        orderBy('destacada', 'desc'),
        orderBy('createdAt', 'desc'),
        limit(60)
      ),
      (snap) => {
        setOfertas(
          snap.docs.map((d) => normalizeOferta(d.id, d.data() as Record<string, unknown>))
        );
      },
      (err) => {
        console.error('Error cargando ofertas:', err);
      }
    );

    const unsubProfiles = onSnapshot(
      query(collection(db, 'perfiles_publicos'), limit(100)),
      (snap) => {
        const map: Record<string, PerfilPublico> = {};
        snap.docs.forEach((d) => {
          const raw = d.data() as Record<string, unknown>;
          map[d.id] = {
            uid: String(raw.uid || d.id),
            displayName: String(raw.displayName || 'Usuario'),
            photoURL: String(raw.photoURL || ''),
            verificado: Boolean(raw.verificado),
            calificacionPromedio: safeNum(raw.calificacionPromedio, 0),
            totalResenas: safeNum(raw.totalResenas, 0),
            ventasCompletadas: safeNum(raw.ventasCompletadas, 0),
            tiempoEntregaPromedioMin: safeNum(raw.tiempoEntregaPromedioMin, 0),
            entregasMedidas: safeNum(raw.entregasMedidas, 0),
            online: Boolean(raw.online),
            lastOrderId: raw.lastOrderId ? String(raw.lastOrderId) : undefined,
            updatedAt: raw.updatedAt as PerfilPublico['updatedAt'],
          };
        });
        setPublicProfiles(map);
      },
      (err) => {
        console.error('Error cargando perfiles_publicos:', err);
      }
    );

    return () => {
      unsubCfg();
      unsubPagos();
      unsubGames();
      unsubOffers();
      unsubProfiles();
    };
  }, []);

  // 4. Live Buyer & Seller Orders (with arrival sound notifications)
  useEffect(() => {
    sellerInitRef.current = false;
    knownSellerOrdersRef.current = new Map();
    buyerInitRef.current = false;
    knownBuyerOrdersRef.current = new Map();

    if (!authReady || !fbUser) {
      setBuyerOrders([]);
      setSellerOrders([]);
      return;
    }

    const qBuyer = query(
      collection(db, 'ordenes'),
      where('compradorId', '==', fbUser.uid),
      orderBy('createdAt', 'desc'),
      limit(40)
    );
    const qSeller = query(
      collection(db, 'ordenes'),
      where('vendedorId', '==', fbUser.uid),
      orderBy('createdAt', 'desc'),
      limit(40)
    );

    const unsubBuyer = onSnapshot(
      qBuyer,
      (snap) => {
        const list = snap.docs.map((d) => normalizeOrden(d.id, d.data() as Record<string, unknown>));
        if (buyerInitRef.current) {
          const changedToActionable = list.some((ord) => {
            const prev = knownBuyerOrdersRef.current.get(ord.id);
            return (
              prev !== undefined &&
              prev !== ord.estado &&
              (ord.estado === 'pagado_retenido' ||
                ord.estado === 'entregado_por_vendedor' ||
                ord.estado === 'pago_rechazado')
            );
          });
          if (changedToActionable) {
            playNotificationSound('order');
          }
        } else {
          buyerInitRef.current = true;
        }
        knownBuyerOrdersRef.current = new Map(list.map((o) => [o.id, o.estado]));
        setBuyerOrders(list);
      },
      (err) => {
        console.error('Error cargando órdenes de compra:', err);
      }
    );

    const unsubSeller = onSnapshot(
      qSeller,
      (snap) => {
        const list = snap.docs.map((d) => normalizeOrden(d.id, d.data() as Record<string, unknown>));
        if (sellerInitRef.current) {
          const hasNewOrApproved = list.some((ord) => {
            const prev = knownSellerOrdersRef.current.get(ord.id);
            return prev === undefined || (prev !== ord.estado && ord.estado === 'pagado_retenido');
          });
          if (hasNewOrApproved) {
            playNotificationSound('order');
          }
        } else {
          sellerInitRef.current = true;
        }
        knownSellerOrdersRef.current = new Map(list.map((o) => [o.id, o.estado]));
        setSellerOrders(list);
      },
      (err) => {
        console.error('Error cargando órdenes de venta:', err);
      }
    );

    return () => {
      unsubBuyer();
      unsubSeller();
    };
  }, [authReady, fbUser]);

  // 4b. User Favorites Live Subscription
  useEffect(() => {
    favOnlineInitRef.current = false;
    prevFavOnlineRef.current = {};
    if (!authReady || !fbUser) {
      setFavoritos([]);
      return;
    }

    const qFavs = query(
      collection(db, 'usuarios', fbUser.uid, 'favoritos'),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    const unsubFavs = onSnapshot(
      qFavs,
      (snap) => {
        setFavoritos(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FavoritoItem, 'id'>) }))
        );
      },
      (err) => {
        console.error('Error cargando favoritos:', err);
      }
    );

    return unsubFavs;
  }, [authReady, fbUser]);

  // 4c. Live alert when a favorited seller transitions to Online
  useEffect(() => {
    if (!fbUser || favoritos.length === 0) {
      favOnlineInitRef.current = false;
      prevFavOnlineRef.current = {};
      return;
    }
    const profileKeys = Object.keys(publicProfiles);
    if (profileKeys.length === 0) return;

    const watchedVendors = new Map<string, string>();
    for (const f of favoritos) {
      if (f.vendedorId && f.vendedorId !== fbUser.uid) {
        watchedVendors.set(
          f.vendedorId,
          publicProfiles[f.vendedorId]?.displayName || f.vendedorNombre || 'Vendedor'
        );
      }
    }

    if (!favOnlineInitRef.current) {
      const initMap: Record<string, boolean> = {};
      watchedVendors.forEach((_name, vid) => {
        initMap[vid] = publicProfiles[vid]?.online === true;
      });
      prevFavOnlineRef.current = initMap;
      favOnlineInitRef.current = true;
      return;
    }

    const nextMap: Record<string, boolean> = { ...prevFavOnlineRef.current };
    watchedVendors.forEach((name, vid) => {
      const isNowOnline = publicProfiles[vid]?.online === true;
      const wasOnline = prevFavOnlineRef.current[vid] === true;
      if (isNowOnline && !wasOnline) {
        playNotificationSound('message');
        setOnlineSellerAlert({ vendedorId: vid, vendedorNombre: name });
      }
      nextMap[vid] = isNowOnline;
    });
    prevFavOnlineRef.current = nextMap;
  }, [fbUser, favoritos, publicProfiles]);

  const isPrincipalAdmin = Boolean(fbUser?.emailVerified && fbUser?.email === SUPERADMIN_EMAIL);
  const isVerifiedAdmin = Boolean(
    fbUser?.emailVerified && (isPrincipalAdmin || usuario?.rol === 'superadmin' || adminRegistry)
  );

  const allUserOrders = useMemo(() => {
    const map = new Map<string, Orden>();
    for (const o of [...buyerOrders, ...sellerOrders]) {
      map.set(o.id, o);
    }
    return Array.from(map.values()).sort((a, b) => {
      const ta = a.createdAt?.toMillis?.() ?? 0;
      const tb = b.createdAt?.toMillis?.() ?? 0;
      return tb - ta;
    });
  }, [buyerOrders, sellerOrders]);

  const activeOrdersCount = useMemo(
    () =>
      allUserOrders.filter(
        (o) =>
          o.estado !== 'completado' &&
          o.estado !== 'reembolsado' &&
          o.estado !== 'pago_rechazado'
      ).length,
    [allUserOrders]
  );

  const favoriteOfferTargetIds = useMemo(
    () => new Set(favoritos.filter((f) => f.tipo === 'oferta').map((f) => f.targetId)),
    [favoritos]
  );

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      selectedGameId !== 'all' ||
      selectedCategory !== 'Todas' ||
      onlyVerified ||
      onlyOnline ||
      onlyFavorites
  );

  const resetCatalogFilters = () => {
    setSearchQuery('');
    setSelectedGameId('all');
    setSelectedCategory('Todas');
    setOnlyVerified(false);
    setOnlyOnline(false);
    setOnlyFavorites(false);
  };

  const handleToggleFavorite = async (oferta: Oferta) => {
    if (!usuario) {
      setAuthModalOpen(true);
      return;
    }
    const favId = `of_${oferta.id}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
    const favRef = doc(db, 'usuarios', usuario.uid, 'favoritos', favId);
    try {
      if (favoriteOfferTargetIds.has(oferta.id)) {
        await deleteDoc(favRef);
      } else {
        await setDoc(favRef, {
          tipo: 'oferta',
          targetId: oferta.id,
          titulo: (oferta.titulo || 'Oferta').slice(0, 120),
          vendedorId: oferta.vendedorId,
          vendedorNombre: (
            publicProfiles[oferta.vendedorId]?.displayName ||
            oferta.vendedorNombre ||
            'Vendedor'
          ).slice(0, 80),
          createdAt: serverTimestamp(),
        });
      }
    } catch (err) {
      console.error('Error actualizando favorito:', err);
    }
  };

  const filteredOffers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = ofertas.filter((of) => {
      if (selectedGameId !== 'all' && of.juegoId !== selectedGameId) return false;
      if (selectedCategory !== 'Todas' && of.categoria !== selectedCategory) return false;
      if (onlyVerified && !(publicProfiles[of.vendedorId]?.verificado ?? of.vendedorVerificado)) {
        return false;
      }
      if (onlyOnline && publicProfiles[of.vendedorId]?.online !== true) {
        return false;
      }
      if (onlyFavorites && !favoriteOfferTargetIds.has(of.id)) {
        return false;
      }
      if (q) {
        const hay = `${of.titulo || ''} ${of.descripcion || ''} ${of.juegoNombre || ''} ${of.vendedorNombre || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return list.sort((a, b) => {
      const featA = Number(isOfferFeaturedActive(a));
      const featB = Number(isOfferFeaturedActive(b));
      if (sortBy === 'menor_precio') {
        const priceA = calculateEscrowBreakdown(a.precioBase, a.monedaBase, 1, config).totalPagadoUSD;
        const priceB = calculateEscrowBreakdown(b.precioBase, b.monedaBase, 1, config).totalPagadoUSD;
        return priceA - priceB;
      }
      if (sortBy === 'mayor_calificacion') {
        const rateA = safeNum(publicProfiles[a.vendedorId]?.calificacionPromedio, a.vendedorRating);
        const rateB = safeNum(publicProfiles[b.vendedorId]?.calificacionPromedio, b.vendedorRating);
        if (rateB !== rateA) return rateB - rateA;
        return featB - featA;
      }
      if (sortBy === 'mas_rapido') {
        const ta = safeNum(
          publicProfiles[a.vendedorId]?.tiempoEntregaPromedioMin || a.tiempoEntregaMin,
          15
        );
        const tb = safeNum(
          publicProfiles[b.vendedorId]?.tiempoEntregaPromedioMin || b.tiempoEntregaMin,
          15
        );
        if (ta !== tb) return ta - tb;
        return featB - featA;
      }
      return featB - featA;
    });
  }, [
    ofertas,
    selectedGameId,
    selectedCategory,
    onlyVerified,
    onlyOnline,
    onlyFavorites,
    favoriteOfferTargetIds,
    searchQuery,
    publicProfiles,
    sortBy,
    config,
  ]);

  const handleSignOut = async () => {
    if (fbUser) {
      lastOnlineWrittenRef.current = false;
      const payload = {
        online: false,
        updatedAt: serverTimestamp(),
      };
      await Promise.allSettled([
        updateDoc(doc(db, 'usuarios', fbUser.uid), payload),
        updateDoc(doc(db, 'perfiles_publicos', fbUser.uid), payload),
      ]);
    }
    await signOut(auth);
    setAdminRegistry(null);
    setActiveTab('catalogo');
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#090D12] text-slate-100">
      <Navbar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        currency={currency}
        onChangeCurrency={setCurrency}
        usuario={usuario}
        isAdmin={isVerifiedAdmin}
        onOpenAuth={() => setAuthModalOpen(true)}
        onSignOut={handleSignOut}
        activeOrdersCount={activeOrdersCount}
      />

      {/* Email Verification Prompt for Email/Password signups */}
      {fbUser && !fbUser.emailVerified && (
        <div className="bg-[#F0B90B]/10 border-b border-[#F0B90B]/20 px-4 py-2 text-center text-xs text-[#F0B90B]">
          Verifica tu correo electrónico ({fbUser.email}) mediante el enlace enviado a tu bandeja para habilitar privilegios completos.
        </div>
      )}

      {/* Live Favorited Seller Online Alert */}
      {onlineSellerAlert && (
        <div className="bg-emerald-500/15 border-b border-emerald-500/30 px-4 py-2.5 flex flex-wrap items-center justify-center gap-3 text-xs text-emerald-200">
          <span className="inline-flex items-center gap-1.5 font-semibold text-white">
            <Bell className="w-3.5 h-3.5 text-emerald-400" />
            ¡Tu vendedor favorito {onlineSellerAlert.vendedorNombre} se conectó y está en línea ahora!
          </span>
          <button
            type="button"
            onClick={() => {
              setActiveTab('catalogo');
              setSearchQuery(onlineSellerAlert.vendedorNombre);
              setOnlineSellerAlert(null);
            }}
            className="px-2.5 py-1 rounded bg-emerald-500 text-slate-950 font-semibold hover:bg-emerald-400 cursor-pointer"
          >
            Ver ofertas
          </button>
          <button
            type="button"
            onClick={() => setOnlineSellerAlert(null)}
            aria-label="Cerrar alerta de vendedor en línea"
            className="text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <main className="flex-1">
        {activeTab === 'catalogo' && (
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-12">
            {/* Hero Section (Split-column balanced) */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
              <div className="lg:col-span-7 flex flex-col justify-center space-y-5">
                <p className="text-xs font-medium text-emerald-400">
                  Depósito en garantía Escrow · Pagos USDT instantáneos · Compra Protegida
                </p>
                <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white leading-[1.1]">
                  Compraventa gamer P2P con custodia Escrow en cada orden
                </h1>
                <p className="text-sm sm:text-base text-slate-300 max-w-2xl leading-relaxed">
                  Compra monedas, cuentas verificadas, ítems, recargas y servicios de boosting. Tu
                  dinero permanece protegido hasta que confirmas la entrega dentro del juego.
                </p>

                {/* Instant Search + Primary CTA */}
                <div className="flex flex-col sm:flex-row gap-3 pt-1">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Buscar Valorant, Robux, FC Coins, Boosting..."
                      className="w-full pl-10 pr-9 py-3 rounded-lg bg-[#111722] border border-white/10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        aria-label="Limpiar búsqueda"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-white cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('vendedor')}
                    className="px-5 py-3 rounded-lg bg-emerald-500 text-slate-950 font-semibold text-sm hover:bg-emerald-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Vender en Veyra
                  </button>
                </div>

                {/* Minimalist Trust Bar */}
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 pt-2 text-xs text-slate-300">
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                    Compra 100% Protegida
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    Entrega Verificada
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Headphones className="w-4 h-4 text-emerald-400 shrink-0" />
                    Soporte Directo
                  </span>
                </div>
              </div>

              <div className="lg:col-span-5 rounded-xl overflow-hidden border border-white/10 bg-[#111722] relative min-h-[240px]">
                <img
                  src={HERO_IMAGE_PATH}
                  alt="Bóveda de activos gamer Veyra"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#090D12]/90 via-transparent to-transparent flex items-end p-5">
                  <div className="flex items-center gap-2 text-xs text-slate-200 font-medium">
                    <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>Vendedores verificados con KYC y chat anti-fugas</span>
                  </div>
                </div>
              </div>
            </section>

            {/* Games Grid */}
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-xl font-bold text-white">Explorar por Juego</h2>
                {selectedGameId !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setSelectedGameId('all')}
                    className="text-xs text-emerald-400 hover:underline cursor-pointer"
                  >
                    Ver todos los juegos
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
                {juegos.map((juego) => {
                  const selected = selectedGameId === juego.id;
                  const cats = Array.isArray(juego.categorias) ? juego.categorias : [];
                  return (
                    <button
                      key={juego.id}
                      type="button"
                      onClick={() => setSelectedGameId(selected ? 'all' : juego.id)}
                      className={`group text-left rounded-xl overflow-hidden bg-[#111722] border transition-transform duration-150 hover:-translate-y-0.5 cursor-pointer ${
                        selected ? 'border-emerald-400' : 'border-white/10 hover:border-white/25'
                      }`}
                    >
                      <div className="aspect-[4/3] w-full bg-[#161E2E] overflow-hidden relative">
                        {juego.imagenUrl ? (
                          <img
                            src={juego.imagenUrl}
                            alt={juego.nombre}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                          />
                        ) : (
                          <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#161E2E] to-[#090D12] p-3">
                            <Gamepad2 className="w-7 h-7 text-emerald-400 mb-1" />
                            <span className="text-xs font-semibold text-slate-300 text-center">
                              {juego.nombre}
                            </span>
                          </div>
                        )}
                      </div>
                      <div className="p-3">
                        <div className="text-sm font-semibold text-white truncate">{juego.nombre}</div>
                        <div className="text-[11px] text-slate-400 truncate mt-0.5">
                          {cats.slice(0, 2).join(' · ')}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Category Filters, Sort & Marketplace Grid */}
            <section className="space-y-5">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-[#111722] border border-white/10 rounded-lg overflow-x-auto max-w-full">
                  {(['Todas', ...CATEGORIAS_OFERTA] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        selectedCategory === cat
                          ? 'bg-emerald-500 text-slate-950 font-semibold'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-xs text-slate-400 font-mono-tabular px-1">
                    {filteredOffers.length} {filteredOffers.length === 1 ? 'oferta' : 'ofertas'}
                  </span>

                  <div className="relative inline-flex items-center">
                    <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
                    <select
                      aria-label="Ordenar ofertas"
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as CatalogSort)}
                      className="pl-8 pr-7 py-2 rounded-lg bg-[#111722] border border-white/10 text-xs font-medium text-slate-200 focus:outline-none focus:border-emerald-500 cursor-pointer"
                    >
                      <option value="recomendados">Recomendados</option>
                      <option value="menor_precio">Menor precio</option>
                      <option value="mayor_calificacion">Mayor calificación</option>
                      <option value="mas_rapido">Entrega más rápida</option>
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={() => setOnlyVerified((v) => !v)}
                    className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                      onlyVerified
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : 'bg-[#111722] border-white/10 text-slate-300 hover:border-white/25'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    Solo Verificados
                  </button>

                  <button
                    type="button"
                    onClick={() => setOnlyOnline((v) => !v)}
                    className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                      onlyOnline
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : 'bg-[#111722] border-white/10 text-slate-300 hover:border-white/25'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        onlyOnline ? 'bg-emerald-400' : 'bg-emerald-500/70'
                      }`}
                    />
                    En Línea
                  </button>

                  {usuario && (
                    <button
                      type="button"
                      onClick={() => setOnlyFavorites((v) => !v)}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                        onlyFavorites
                          ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                          : 'bg-[#111722] border-white/10 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      <Heart
                        className={`w-3.5 h-3.5 ${
                          onlyFavorites ? 'fill-rose-400 text-rose-400' : ''
                        }`}
                      />
                      Favoritos ({favoritos.length})
                    </button>
                  )}

                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={resetCatalogFilters}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/10 bg-[#111722] text-xs font-medium text-slate-300 hover:text-white hover:border-white/25 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Limpiar
                    </button>
                  )}
                </div>
              </div>

              {filteredOffers.length === 0 ? (
                <div className="rounded-xl bg-[#111722] border border-white/10 p-12 text-center space-y-3">
                  <Sparkles className="w-8 h-8 text-[#F0B90B] mx-auto" />
                  <h3 className="text-base font-semibold text-white">
                    No hay ofertas para este filtro todavía
                  </h3>
                  <p className="text-xs text-slate-400 max-w-md mx-auto">
                    Prueba otro juego o categoría, o sé el primero en publicar una oferta como
                    Vendedor Verificado.
                  </p>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={resetCatalogFilters}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500 text-slate-950 font-semibold text-xs hover:bg-emerald-400 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Mostrar todas las ofertas
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {filteredOffers.map((oferta) => (
                    <OfferCard
                      key={oferta.id}
                      oferta={oferta}
                      currency={currency}
                      config={config}
                      sellerProfile={publicProfiles[oferta.vendedorId]}
                      currentUserId={usuario?.uid}
                      isFavorite={favoriteOfferTargetIds.has(oferta.id)}
                      onToggleFavorite={handleToggleFavorite}
                      onBuy={(of) => setCheckoutOferta(of)}
                    />
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {activeTab === 'ordenes' && usuario && (
          <OrdersView
            ordenes={allUserOrders}
            usuario={usuario}
            currency={currency}
            config={config}
            onSelectOrder={(id) => setSelectedOrderId(id)}
          />
        )}

        {activeTab === 'vendedor' && (
          <SellerDashboard
            usuario={usuario}
            juegos={juegos}
            ofertas={ofertas}
            sellerOrders={sellerOrders}
            config={config}
            currency={currency}
            onOpenAuth={() => setAuthModalOpen(true)}
          />
        )}

        {activeTab === 'perfil' && (
          usuario ? (
            <ProfileReferralsView
              usuario={usuario}
              config={config}
              currency={currency}
              favoritos={favoritos}
              onGoToSeller={() => setActiveTab('vendedor')}
              onGoToCatalog={() => setActiveTab('catalogo')}
            />
          ) : (
            <section className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
              <div className="bg-[#111722] border border-white/10 rounded-xl p-8 space-y-4">
                <h2 className="text-xl font-bold text-white">Inicia sesión para ver tu Perfil</h2>
                <p className="text-xs text-slate-400">
                  Obtén tu enlace único de referidos, revisa tus favoritos y consulta tu reputación en
                  Veyra.
                </p>
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(true)}
                  className="px-5 py-2.5 rounded-lg bg-emerald-500 text-slate-950 font-semibold text-xs hover:bg-emerald-400 cursor-pointer"
                >
                  Iniciar Sesión o Crear Cuenta
                </button>
              </div>
            </section>
          )
        )}

        {activeTab === 'como_funciona' && (
          <HowItWorksView
            config={config}
            paymentConfig={paymentConfig}
            onGoToCatalog={() => {
              setActiveTab('catalogo');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onGoToReferrals={() => {
              if (!usuario) {
                setAuthModalOpen(true);
              } else {
                setActiveTab('perfil');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            }}
          />
        )}

        {activeTab === 'admin' && usuario && isVerifiedAdmin && (
          <AdminDashboard
            usuario={usuario}
            isPrincipalAdmin={isPrincipalAdmin}
            adminRecord={adminRegistry}
            config={config}
            paymentConfig={paymentConfig}
            currency={currency}
            juegos={juegos}
            ofertas={ofertas}
            onInspectOrder={(id) => setSelectedOrderId(id)}
          />
        )}
      </main>

      <Footer
        onOpenHowItWorks={() => {
          setActiveTab('como_funciona');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />

      <AuthModal open={authModalOpen} onClose={() => setAuthModalOpen(false)} />

      <CheckoutModal
        oferta={checkoutOferta}
        sellerProfile={checkoutOferta ? publicProfiles[checkoutOferta.vendedorId] : undefined}
        usuario={usuario}
        config={config}
        paymentConfig={paymentConfig}
        currency={currency}
        onClose={() => setCheckoutOferta(null)}
        onRequireAuth={() => setAuthModalOpen(true)}
        onOrderCreated={(newOrdenId) => {
          setCheckoutOferta(null);
          setActiveTab('ordenes');
          setSelectedOrderId(newOrdenId);
        }}
      />

      {usuario && (
        <OrderDetailModal
          ordenId={selectedOrderId}
          usuario={usuario}
          publicProfiles={publicProfiles}
          config={config}
          currency={currency}
          onClose={() => setSelectedOrderId(null)}
        />
      )}

      <SupportWidget paymentConfig={paymentConfig} />

      <OfflineIndicator />
    </div>
  );
}
