import type { Oferta, PerfilPublico, Usuario } from '../types';

export type SellerTierId = 'nuevo' | 'confiable' | 'elite';

export interface SellerTierMeta {
  id: SellerTierId;
  label: string;
  shortLabel: string;
  accentClass: string;
  description: string;
}

export function getSellerTier(
  ventasCompletadas: number,
  calificacionPromedio: number
): SellerTierMeta {
  const sales = Math.max(0, Number(ventasCompletadas) || 0);
  const rating = Math.max(0, Number(calificacionPromedio) || 0);

  if (sales >= 25 && rating >= 4.8) {
    return {
      id: 'elite',
      label: 'Vendedor Élite',
      shortLabel: 'Élite',
      accentClass: 'text-[#F0B90B]',
      description: '25+ ventas completadas y calificación >= 4.8',
    };
  }

  if (sales >= 5 && rating >= 4.5) {
    return {
      id: 'confiable',
      label: 'Vendedor Confiable',
      shortLabel: 'Confiable',
      accentClass: 'text-emerald-400',
      description: '5–24 ventas completadas y calificación >= 4.5',
    };
  }

  return {
    id: 'nuevo',
    label: 'Nuevo Vendedor',
    shortLabel: 'Nuevo',
    accentClass: 'text-slate-400',
    description: '0–4 ventas completadas en proceso de consolidación',
  };
}

export function getRealDeliveryLabel(
  profile?: Pick<PerfilPublico | Usuario, 'tiempoEntregaPromedioMin' | 'entregasMedidas'> | null,
  fallbackEtaMin = 15
): { text: string; isMeasured: boolean; minutes: number } {
  const count = Math.max(0, Number(profile?.entregasMedidas ?? 0) || 0);
  const avg = Math.max(0, Number(profile?.tiempoEntregaPromedioMin ?? 0) || 0);
  if (count > 0 && avg > 0) {
    return {
      text: `Entrega prom: ${Math.round(avg)} min`,
      isMeasured: true,
      minutes: Math.round(avg),
    };
  }
  const safeEta = Math.max(1, Math.round(Number(fallbackEtaMin) || 15));
  return {
    text: `${safeEta} min est.`,
    isMeasured: false,
    minutes: safeEta,
  };
}

export function isOfferFeaturedActive(oferta: Pick<Oferta, 'destacada' | 'destacadaHasta'>): boolean {
  if (!oferta?.destacada) return false;
  const untilMs = oferta.destacadaHasta?.toMillis?.();
  if (typeof untilMs === 'number' && untilMs > 0) {
    return untilMs > Date.now();
  }
  return true;
}

export function buildReferralCode(uid: string): string {
  const clean = uid.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return `VY_${clean.slice(0, 8) || 'USER'}`;
}
