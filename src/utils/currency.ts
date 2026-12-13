import type { ConfiguracionGeneral, Moneda } from '../types';

function safeNum(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function toUSD(amount: number, baseCurrency: Moneda, tasaCOP: number): number {
  const safeAmount = safeNum(amount, 0);
  const safeRate = safeNum(tasaCOP, 4200) > 0 ? safeNum(tasaCOP, 4200) : 4200;
  if (baseCurrency === 'USD') return safeAmount;
  return safeAmount / safeRate;
}

export function fromUSD(amountUSD: number, targetCurrency: Moneda, tasaCOP: number): number {
  const safeAmount = safeNum(amountUSD, 0);
  const safeRate = safeNum(tasaCOP, 4200) > 0 ? safeNum(tasaCOP, 4200) : 4200;
  if (targetCurrency === 'USD') return safeAmount;
  return safeAmount * safeRate;
}

export function convertPrice(
  amount: number,
  fromCurrency: Moneda,
  toCurrency: Moneda,
  tasaCOP: number
): number {
  const safeAmount = safeNum(amount, 0);
  if (fromCurrency === toCurrency) return safeAmount;
  const usd = toUSD(safeAmount, fromCurrency, tasaCOP);
  return fromUSD(usd, toCurrency, tasaCOP);
}

export function formatMoney(amount: number, currency: Moneda): string {
  const safeAmount = safeNum(amount, 0);
  if (currency === 'USD') {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safeAmount);
  }
  return (
    new Intl.NumberFormat('es-CO', {
      style: 'currency',
      currency: 'COP',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(Math.round(safeAmount)) + ' COP'
  );
}

export interface EscrowBreakdown {
  precioUnitarioUSD: number;
  precioSubtotalUSD: number;
  comisionCompradorUSD: number;
  comisionVendedorUSD: number;
  montoNetoVendedorUSD: number;
  totalPagadoUSD: number;
}

export function calculateEscrowBreakdown(
  precioBase: number,
  monedaBase: Moneda,
  cantidad: number,
  config?: Partial<ConfiguracionGeneral> | null
): EscrowBreakdown {
  const safeQty = Math.max(1, Math.floor(safeNum(cantidad, 1)));
  const safeRate = safeNum(config?.tasaCOP, 4200);
  const safeBuyerPct = safeNum(config?.comisionCompradorPct, 2);
  const safeSellerPct = safeNum(config?.comisionVendedorPct, 3);
  const unitUSD = toUSD(safeNum(precioBase, 0), monedaBase === 'COP' ? 'COP' : 'USD', safeRate);
  const subtotalUSD = Number((unitUSD * safeQty).toFixed(4));
  const buyerFee = Number((subtotalUSD * (safeBuyerPct / 100)).toFixed(4));
  const sellerFee = Number((subtotalUSD * (safeSellerPct / 100)).toFixed(4));
  const netSeller = Number(Math.max(0, subtotalUSD - sellerFee).toFixed(4));
  const totalPaid = Number((subtotalUSD + buyerFee).toFixed(2));

  return {
    precioUnitarioUSD: Number(unitUSD.toFixed(4)),
    precioSubtotalUSD: subtotalUSD,
    comisionCompradorUSD: buyerFee,
    comisionVendedorUSD: sellerFee,
    montoNetoVendedorUSD: netSeller,
    totalPagadoUSD: Math.max(0.01, totalPaid),
  };
}
