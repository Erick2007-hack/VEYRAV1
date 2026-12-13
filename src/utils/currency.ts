import type { ConfiguracionGeneral, Moneda } from '../types';

export function toUSD(amount: number, baseCurrency: Moneda, tasaCOP: number): number {
  const safeRate = tasaCOP > 0 ? tasaCOP : 4200;
  if (baseCurrency === 'USD') return amount;
  return amount / safeRate;
}

export function fromUSD(amountUSD: number, targetCurrency: Moneda, tasaCOP: number): number {
  const safeRate = tasaCOP > 0 ? tasaCOP : 4200;
  if (targetCurrency === 'USD') return amountUSD;
  return amountUSD * safeRate;
}

export function convertPrice(
  amount: number,
  fromCurrency: Moneda,
  toCurrency: Moneda,
  tasaCOP: number
): number {
  if (fromCurrency === toCurrency) return amount;
  const usd = toUSD(amount, fromCurrency, tasaCOP);
  return fromUSD(usd, toCurrency, tasaCOP);
}

export function formatMoney(amount: number, currency: Moneda): string {
  if (currency === 'USD') {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  }
  return (
    new Intl.NumberFormat('es-CO', {
      style: 'currency',
      currency: 'COP',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(Math.round(amount)) + ' COP'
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
  config: ConfiguracionGeneral
): EscrowBreakdown {
  const safeQty = Math.max(1, Math.floor(cantidad));
  const unitUSD = toUSD(precioBase, monedaBase, config.tasaCOP);
  const subtotalUSD = Number((unitUSD * safeQty).toFixed(4));
  const buyerFee = Number((subtotalUSD * (config.comisionCompradorPct / 100)).toFixed(4));
  const sellerFee = Number((subtotalUSD * (config.comisionVendedorPct / 100)).toFixed(4));
  const netSeller = Number((subtotalUSD - sellerFee).toFixed(4));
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
