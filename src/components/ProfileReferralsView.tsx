import { useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Award,
  Check,
  Clock,
  Copy,
  Gift,
  Heart,
  Share2,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { db } from '../firebase';
import type {
  ConfiguracionGeneral,
  FavoritoItem,
  Moneda,
  ReferidoRegistro,
  Usuario,
} from '../types';
import { formatMoney, fromUSD } from '../utils/currency';
import { DEFAULT_CONFIG } from '../utils/defaultCatalog';
import { buildReferralCode, getRealDeliveryLabel, getSellerTier } from '../utils/sellerTier';
import { WalletRechargeCard } from './WalletRechargeCard';

interface ProfileReferralsViewProps {
  usuario: Usuario;
  config: ConfiguracionGeneral;
  currency: Moneda;
  favoritos: FavoritoItem[];
  onGoToSeller: () => void;
  onGoToCatalog: () => void;
}

export function ProfileReferralsView({
  usuario,
  config,
  currency,
  favoritos,
  onGoToSeller,
  onGoToCatalog,
}: ProfileReferralsViewProps) {
  const [referidos, setReferidos] = useState<ReferidoRegistro[]>([]);
  const [copiedKey, setCopiedKey] = useState<'code' | 'link' | null>(null);
  const [ensuringCode, setEnsuringCode] = useState(false);

  const referralCode = usuario.codigoReferido || buildReferralCode(usuario.uid);
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://veyra.app';
  const referralUrl = `${origin}/?ref=${encodeURIComponent(referralCode)}`;

  // Ensure codigoReferido + /referidos_codigos/{codigo} exist for existing users
  useEffect(() => {
    if (!usuario?.uid || usuario.codigoReferido) return;
    let cancelled = false;
    const ensureCode = async () => {
      setEnsuringCode(true);
      try {
        const code = buildReferralCode(usuario.uid);
        const batch = writeBatch(db);
        batch.set(doc(db, 'referidos_codigos', code), {
          codigo: code,
          uid: usuario.uid,
          createdAt: serverTimestamp(),
        });
        batch.update(doc(db, 'usuarios', usuario.uid), {
          codigoReferido: code,
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
      } catch {
        // Ignore if already claimed
      } finally {
        if (!cancelled) setEnsuringCode(false);
      }
    };
    void ensureCode();
    return () => {
      cancelled = true;
    };
  }, [usuario?.uid, usuario?.codigoReferido]);

  useEffect(() => {
    if (!usuario?.uid) return;
    const q = query(
      collection(db, 'referidos'),
      where('referrerUid', '==', usuario.uid),
      limit(50)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as ReferidoRegistro)
          .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        setReferidos(list);
      },
      (err) => console.error('Error cargando referidos:', err)
    );
    return unsub;
  }, [usuario?.uid]);

  const handleCopy = async (text: string, key: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleRemoveFavorite = async (favId: string) => {
    try {
      await deleteDoc(doc(db, 'usuarios', usuario.uid, 'favoritos', favId));
    } catch (err) {
      console.error('Error eliminando favorito:', err);
    }
  };

  const safeTasa = Number(config?.tasaCOP ?? DEFAULT_CONFIG.tasaCOP) || 4200;
  const safeAvail = Number(usuario.saldoDisponible ?? 0) || 0;
  const safeRetenido = Number(usuario.saldoRetenido ?? 0) || 0;
  const referidosActivos = config?.referidosActivos ?? true;
  const bonoFijo = Number(config?.referidoBonoUSD ?? DEFAULT_CONFIG.referidoBonoUSD) || 0.5;
  const bonoPct =
    Number(config?.referidoPorcentajeComision ?? DEFAULT_CONFIG.referidoPorcentajeComision) || 0.5;
  const rewardDescription =
    config?.referidoTipo === 'porcentaje'
      ? `${bonoPct}% del margen de la plataforma en su primera compra completada`
      : `$${bonoFijo.toFixed(2)} USD directos en su primera compra completada`;

  const tier = getSellerTier(usuario.ventasCompletadas, usuario.calificacionPromedio);
  const deliveryMeta = getRealDeliveryLabel(usuario);

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Mi Billetera, Recargas y Referidos</h1>
          <p className="text-xs text-slate-400 mt-1">
            {usuario.displayName} · {usuario.email} ·{' '}
            <span className={tier.accentClass}>{tier.label}</span>
          </p>
        </div>
        <button
          type="button"
          onClick={onGoToSeller}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#111722] border border-white/10 text-xs font-semibold text-white hover:border-emerald-500/40 self-start cursor-pointer"
        >
          <Wallet className="w-4 h-4 text-emerald-400" />
          Panel Vendedor y Retiros
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#111722] border border-white/10 rounded-xl p-5 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Saldo Disponible</span>
            <Wallet className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-bold text-white font-mono-tabular">
            {safeAvail.toFixed(2)} USDT
          </div>
          <div className="text-xs text-slate-400 font-mono-tabular">
            ≈ {formatMoney(fromUSD(safeAvail, currency, safeTasa), currency)}
          </div>
        </div>

        <div className="bg-[#111722] border border-white/10 rounded-xl p-5 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>En Custodia Escrow</span>
            <ShieldCheck className="w-4 h-4 text-[#F0B90B]" />
          </div>
          <div className="text-2xl font-bold text-[#F0B90B] font-mono-tabular">
            {safeRetenido.toFixed(2)} USDT
          </div>
          <div className="text-xs text-slate-400">Órdenes activas en curso</div>
        </div>

        <div className="bg-[#111722] border border-white/10 rounded-xl p-5 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Nivel de Confianza</span>
            <Award className="w-4 h-4 text-[#F0B90B]" />
          </div>
          <div className={`text-lg font-bold ${tier.accentClass}`}>{tier.label}</div>
          <div className="text-xs text-slate-400 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>{deliveryMeta.text}</span>
          </div>
        </div>

        <div className="bg-[#111722] border border-white/10 rounded-xl p-5 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Ganado por Referidos</span>
            <Gift className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-bold text-emerald-400 font-mono-tabular">
            {Number(usuario.gananciasReferidosUSD ?? 0).toFixed(2)} USDT
          </div>
          <div className="text-xs text-slate-400 font-mono-tabular">
            {Number(usuario.referidosCompletados ?? 0)} referidos completados
          </div>
        </div>
      </div>

      {/* Buyer Wallet USDT BSC Recharge */}
      <WalletRechargeCard usuario={usuario} config={config} currency={currency} />

      {/* Referral Invite Card */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-[#111722] border border-emerald-500/25 rounded-xl p-6 space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                <Share2 className="w-4 h-4" />
                Sistema de Referidos Veyra
              </div>
              <h2 className="text-lg font-bold text-white">Invita gamers y gana saldo retirable</h2>
              <p className="text-xs text-slate-300 leading-relaxed">
                Comparte tu enlace único. Cuando un invitado se registre y complete su primera compra
                protegida por Escrow, recibirás automáticamente{' '}
                <span className="font-semibold text-emerald-300">{rewardDescription}</span> en tu
                saldo disponible (sin afectar las ganancias del vendedor).
              </p>
            </div>
            {!referidosActivos && (
              <span className="text-xs text-amber-300 font-semibold shrink-0">Pausado</span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="bg-[#090D12] border border-white/10 rounded-lg p-3.5 space-y-1.5">
              <div className="text-[11px] text-slate-400">Tu Código de Invitación</div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono-tabular font-bold text-sm text-[#F0B90B]">
                  {ensuringCode ? 'Generando...' : referralCode}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy(referralCode, 'code')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white/5 border border-white/10 text-[11px] text-white hover:border-emerald-500/40 cursor-pointer"
                >
                  {copiedKey === 'code' ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-400" />
                      Copiado
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      Copiar
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="bg-[#090D12] border border-white/10 rounded-lg p-3.5 space-y-1.5">
              <div className="text-[11px] text-slate-400">Enlace Único de Invitación</div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono-tabular text-xs text-slate-200 truncate">
                  {referralUrl}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy(referralUrl, 'link')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-500 text-slate-950 text-[11px] font-bold hover:bg-emerald-400 shrink-0 cursor-pointer"
                >
                  {copiedKey === 'link' ? (
                    <>
                      <Check className="w-3 h-3" />
                      Copiado
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      Copiar enlace
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-2.5 pt-2 border-t border-white/10">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white flex items-center gap-1.5">
                <Users className="w-4 h-4 text-emerald-400" />
                Tus Invitados ({referidos.length})
              </h3>
            </div>

            {referidos.length === 0 ? (
              <p className="text-xs text-slate-400 py-3">
                Aún no tienes invitados registrados. Comparte tu enlace en Discord, grupos de juego o
                con amigos.
              </p>
            ) : (
              <div className="divide-y divide-white/5">
                {referidos.map((r) => (
                  <div
                    key={r.inviteeUid}
                    className="py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <UserCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span className="text-white font-medium truncate">{r.inviteeNombre}</span>
                    </div>
                    <div className="font-mono-tabular shrink-0">
                      {r.completado ? (
                        <span className="text-emerald-400 font-semibold">
                          Completado · +${Number(r.bonoUSD || 0).toFixed(2)} USD
                        </span>
                      ) : (
                        <span className="text-slate-400">Esperando primera compra</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Favorites & Online Alerts */}
        <div className="lg:col-span-5 bg-[#111722] border border-white/10 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Heart className="w-4 h-4 text-rose-400" />
              <h2 className="text-base font-bold text-white">Mis Favoritos ({favoritos.length})</h2>
            </div>
            <button
              type="button"
              onClick={onGoToCatalog}
              className="text-xs text-emerald-400 hover:underline cursor-pointer"
            >
              Ver catálogo
            </button>
          </div>

          <p className="text-xs text-slate-400">
            Guarda ofertas o vendedores desde el catálogo para filtrarlos rápido y recibir alertas
            cuando el vendedor esté en línea.
          </p>

          {favoritos.length === 0 ? (
            <div className="p-6 rounded-lg bg-[#090D12] border border-white/5 text-center text-xs text-slate-400">
              Aún no guardas favoritos. Toca el ícono de corazón en cualquier oferta del catálogo.
            </div>
          ) : (
            <div className="divide-y divide-white/5 max-h-72 overflow-y-auto pr-1">
              {favoritos.map((fav) => (
                <div key={fav.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white truncate">{fav.titulo}</div>
                    <div className="text-[11px] text-slate-400 truncate">
                      Vendedor: {fav.vendedorNombre}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRemoveFavorite(fav.id)}
                    aria-label="Quitar favorito"
                    className="p-1.5 rounded text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
