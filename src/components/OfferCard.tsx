import { Clock, ShieldCheck, Star, Zap } from 'lucide-react';
import type { ConfiguracionGeneral, Moneda, Oferta, PerfilPublico } from '../types';
import { calculateEscrowBreakdown, formatMoney, fromUSD } from '../utils/currency';

interface OfferCardProps {
  oferta: Oferta;
  currency: Moneda;
  config: ConfiguracionGeneral;
  sellerProfile?: PerfilPublico;
  currentUserId?: string;
  onBuy: (oferta: Oferta) => void;
}

export function OfferCard({
  oferta,
  currency,
  config,
  sellerProfile,
  currentUserId,
  onBuy,
}: OfferCardProps) {
  const { totalPagadoUSD } = calculateEscrowBreakdown(
    oferta.precioBase,
    oferta.monedaBase,
    1,
    config
  );
  const finalDisplayPrice = fromUSD(totalPagadoUSD, currency, config.tasaCOP);
  const rating = sellerProfile?.calificacionPromedio ?? oferta.vendedorRating ?? 0;
  const totalReviews = sellerProfile?.totalResenas ?? 0;
  const verified = sellerProfile?.verificado ?? oferta.vendedorVerificado;
  const sellerName = sellerProfile?.displayName ?? oferta.vendedorNombre;
  const isOnline = sellerProfile?.online === true;
  const isOwnOffer = currentUserId === oferta.vendedorId;

  return (
    <article
      className={`group flex flex-col justify-between rounded-xl bg-[#111722] p-5 transition-transform duration-150 hover:-translate-y-0.5 ${
        oferta.destacada
          ? 'border border-[#F0B90B]/50'
          : 'border border-white/10 hover:border-white/20'
      }`}
    >
      <div className="space-y-3">
        {/* Quiet single-line metadata without pills */}
        <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
          <div className="flex items-center gap-1.5 truncate">
            <span className="text-slate-200 font-medium">{oferta.juegoNombre}</span>
            <span aria-hidden="true">·</span>
            <span>{oferta.categoria}</span>
          </div>
          {oferta.destacada && (
            <span className="inline-flex items-center gap-1 text-[#F0B90B] font-semibold shrink-0">
              <Zap className="w-3.5 h-3.5" />
              Destacada
            </span>
          )}
        </div>

        <h3 className="text-base font-semibold text-white leading-snug line-clamp-2">
          {oferta.titulo}
        </h3>

        <p className="text-xs text-slate-400 leading-relaxed line-clamp-2">
          {oferta.descripcion}
        </p>
      </div>

      <div className="mt-5 pt-4 border-t border-white/10 space-y-4">
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 text-slate-300 truncate">
            {verified && (
              <ShieldCheck
                className="w-4 h-4 text-emerald-400 shrink-0"
                aria-label="Vendedor Verificado"
              />
            )}
            <span className="truncate font-medium">{sellerName}</span>
            {isOnline && (
              <span
                className="w-2 h-2 rounded-full bg-emerald-400 shrink-0"
                title="En línea"
                aria-label="En línea"
              />
            )}
            {totalReviews > 0 ? (
              <span className="inline-flex items-center gap-1 text-[#F0B90B] font-mono-tabular shrink-0">
                <Star className="w-3.5 h-3.5 fill-[#F0B90B]" />
                {rating.toFixed(1)} ({totalReviews})
              </span>
            ) : (
              <span className="text-slate-500 shrink-0">Nuevo</span>
            )}
          </div>

          <div className="inline-flex items-center gap-1 text-slate-400 shrink-0 font-mono-tabular">
            <Clock className="w-3.5 h-3.5 text-emerald-400" />
            <span>{oferta.tiempoEntregaMin} min</span>
          </div>
        </div>

        <div className="flex items-end justify-between gap-3">
          <div>
            <div className="text-[11px] text-slate-500">
              Stock: <span className="font-mono-tabular text-slate-300">{oferta.stock}</span>
            </div>
            <div className="text-lg font-bold text-white font-mono-tabular">
              {formatMoney(finalDisplayPrice, currency)}
            </div>
          </div>

          <button
            type="button"
            disabled={oferta.stock <= 0 || isOwnOffer}
            onClick={() => onBuy(oferta)}
            className="px-4 py-2 rounded-lg bg-emerald-500 text-slate-950 text-xs font-semibold hover:bg-emerald-400 transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isOwnOffer ? 'Tu oferta' : oferta.stock > 0 ? 'Comprar' : 'Agotado'}
          </button>
        </div>
      </div>
    </article>
  );
}
