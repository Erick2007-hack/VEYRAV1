import { Award, Clock, Heart, ShieldCheck, Star, Zap } from 'lucide-react';
import type { ConfiguracionGeneral, Moneda, Oferta, PerfilPublico } from '../types';
import { calculateEscrowBreakdown, formatMoney, fromUSD } from '../utils/currency';
import { getRealDeliveryLabel, getSellerTier, isOfferFeaturedActive } from '../utils/sellerTier';

interface OfferCardProps {
  oferta: Oferta;
  currency: Moneda;
  config: ConfiguracionGeneral;
  sellerProfile?: PerfilPublico;
  currentUserId?: string;
  isFavorite?: boolean;
  onToggleFavorite?: (oferta: Oferta) => void;
  onBuy: (oferta: Oferta) => void;
}

export function OfferCard({
  oferta,
  currency,
  config,
  sellerProfile,
  currentUserId,
  isFavorite = false,
  onToggleFavorite,
  onBuy,
}: OfferCardProps) {
  const { totalPagadoUSD } = calculateEscrowBreakdown(
    Number(oferta?.precioBase ?? 0),
    oferta?.monedaBase === 'COP' ? 'COP' : 'USD',
    1,
    config
  );
  const finalDisplayPrice = fromUSD(totalPagadoUSD, currency, config?.tasaCOP ?? 4200);
  const rating = Number(sellerProfile?.calificacionPromedio ?? oferta?.vendedorRating ?? 0) || 0;
  const totalReviews = Number(sellerProfile?.totalResenas ?? 0) || 0;
  const totalSales = Number(sellerProfile?.ventasCompletadas ?? 0) || 0;
  const verified = Boolean(sellerProfile?.verificado ?? oferta?.vendedorVerificado);
  const sellerName = sellerProfile?.displayName || oferta?.vendedorNombre || 'Vendedor';
  const isOnline = sellerProfile?.online === true;
  const isOwnOffer = currentUserId === oferta?.vendedorId;
  const stockCount = Math.max(0, Number(oferta?.stock ?? 0) || 0);
  const etaMinutes = Math.max(1, Number(oferta?.tiempoEntregaMin ?? 15) || 15);
  const featuredActive = isOfferFeaturedActive(oferta);
  const tier = getSellerTier(totalSales, rating);
  const delivery = getRealDeliveryLabel(sellerProfile, etaMinutes);

  return (
    <article
      className={`group flex flex-col justify-between rounded-xl bg-[#111722] p-5 transition-transform duration-150 hover:-translate-y-0.5 ${
        featuredActive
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
          <div className="flex items-center gap-2 shrink-0">
            {featuredActive && (
              <span className="inline-flex items-center gap-1 text-[#F0B90B] font-semibold">
                <Zap className="w-3.5 h-3.5" />
                Destacada
              </span>
            )}
            {onToggleFavorite && !isOwnOffer && (
              <button
                type="button"
                onClick={() => onToggleFavorite(oferta)}
                aria-label={isFavorite ? 'Quitar de favoritos' : 'Guardar en favoritos'}
                title={isFavorite ? 'En tus favoritos' : 'Guardar oferta y seguir vendedor'}
                className={`p-1 rounded-md transition-colors cursor-pointer ${
                  isFavorite
                    ? 'text-rose-400 hover:bg-rose-500/10'
                    : 'text-slate-500 hover:text-rose-300 hover:bg-white/5'
                }`}
              >
                <Heart className={`w-3.5 h-3.5 ${isFavorite ? 'fill-rose-400' : ''}`} />
              </button>
            )}
          </div>
        </div>

        <h3 className="text-base font-semibold text-white leading-snug line-clamp-2">
          {oferta.titulo}
        </h3>

        <p className="text-xs text-slate-400 leading-relaxed line-clamp-2">
          {oferta.descripcion}
        </p>
      </div>

      <div className="mt-5 pt-4 border-t border-white/10 space-y-3.5">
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
            ) : totalSales > 0 ? (
              <span className="text-slate-400 font-mono-tabular shrink-0">
                {totalSales} ventas
              </span>
            ) : (
              <span className="text-slate-500 shrink-0">0 ventas</span>
            )}
          </div>

          <div className="inline-flex items-center gap-1 text-slate-400 shrink-0 font-mono-tabular">
            <Clock className="w-3.5 h-3.5 text-emerald-400" />
            <span>{delivery.text}</span>
          </div>
        </div>

        {/* Seller Rank Tier (clean inline typography, zero pills) */}
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className={`inline-flex items-center gap-1 font-medium ${tier.accentClass}`}>
            <Award className="w-3.5 h-3.5 shrink-0" />
            {tier.label}
          </span>
          <span className="text-slate-500 font-mono-tabular">
            Stock: <span className="text-slate-300">{stockCount}</span>
          </span>
        </div>

        <div className="flex items-end justify-between gap-3">
          <div>
            <div className="text-lg font-bold text-white font-mono-tabular">
              {formatMoney(finalDisplayPrice, currency)}
            </div>
          </div>

          <button
            type="button"
            disabled={stockCount <= 0 || isOwnOffer}
            onClick={() => onBuy(oferta)}
            className="px-4 py-2 rounded-lg bg-emerald-500 text-slate-950 text-xs font-semibold hover:bg-emerald-400 transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isOwnOffer ? 'Tu oferta' : stockCount > 0 ? 'Comprar' : 'Agotado'}
          </button>
        </div>
      </div>
    </article>
  );
}
