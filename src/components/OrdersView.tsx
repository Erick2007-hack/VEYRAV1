import { useState } from 'react';
import { MessageSquare, ShieldCheck, Wallet } from 'lucide-react';
import type { ConfiguracionGeneral, Moneda, Orden, Usuario } from '../types';
import { formatMoney, fromUSD } from '../utils/currency';

interface OrdersViewProps {
  ordenes: Orden[];
  usuario: Usuario;
  currency: Moneda;
  config: ConfiguracionGeneral;
  onSelectOrder: (ordenId: string) => void;
  onGoToWallet?: () => void;
}

export function OrdersView({
  ordenes,
  usuario,
  currency,
  config,
  onSelectOrder,
  onGoToWallet,
}: OrdersViewProps) {
  const [filter, setFilter] = useState<'todas' | 'activas' | 'disputa' | 'completadas'>('todas');

  const safeOrders = Array.isArray(ordenes) ? ordenes : [];
  const activeCount = safeOrders.filter(
    (o) =>
      o.estado === 'verificando_pago' ||
      o.estado === 'pagado_retenido' ||
      o.estado === 'entregado_por_vendedor'
  ).length;
  const disputeCount = safeOrders.filter((o) => o.estado === 'en_disputa').length;
  const completedCount = safeOrders.filter((o) => o.estado === 'completado').length;

  const filtered = safeOrders.filter((o) => {
    if (filter === 'activas') {
      return (
        o.estado === 'verificando_pago' ||
        o.estado === 'pagado_retenido' ||
        o.estado === 'entregado_por_vendedor'
      );
    }
    if (filter === 'disputa') return o.estado === 'en_disputa';
    if (filter === 'completadas') {
      return o.estado === 'completado' || o.estado === 'reembolsado' || o.estado === 'pago_rechazado';
    }
    return true;
  });

  const statusLabel = (estado?: Orden['estado']) => {
    switch (estado) {
      case 'verificando_pago':
        return 'Verificando Pago';
      case 'pagado_retenido':
        return 'Pagado · En Escrow';
      case 'entregado_por_vendedor':
        return 'Entregado · Confirmar';
      case 'completado':
        return 'Completado';
      case 'en_disputa':
        return 'En Disputa';
      case 'reembolsado':
        return 'Reembolsado';
      case 'pago_rechazado':
        return 'Pago Rechazado';
      default:
        return estado || 'En proceso';
    }
  };

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Mis Órdenes Escrow</h1>
          <p className="text-sm text-slate-400 mt-1">
            Gestiona pagos verificados, entregas, chat en vivo y confirmaciones de recepción.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start">
          {onGoToWallet && (
            <button
              type="button"
              onClick={onGoToWallet}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
            >
              <Wallet className="w-3.5 h-3.5" />
              Recargar Billetera
            </button>
          )}
          <div className="flex items-center gap-1 p-1 bg-[#111722] border border-white/10 rounded-lg overflow-x-auto max-w-full">
          {(
            [
              { id: 'todas', label: `Todas (${safeOrders.length})` },
              { id: 'activas', label: `Activas (${activeCount})` },
              { id: 'disputa', label: `En Disputa (${disputeCount})` },
              { id: 'completadas', label: `Finalizadas` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filter === tab.id
                  ? 'bg-emerald-500 text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
          </div>
        </div>
      </div>

      {/* Summary KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-[#111722] border border-white/10 rounded-xl p-4">
          <div className="text-xs text-slate-400">En Garantía / Activas</div>
          <div className="text-2xl font-bold text-[#F0B90B] font-mono-tabular mt-1">
            {activeCount}
          </div>
        </div>
        <div className="bg-[#111722] border border-white/10 rounded-xl p-4">
          <div className="text-xs text-slate-400">En Disputa</div>
          <div className="text-2xl font-bold text-rose-400 font-mono-tabular mt-1">
            {disputeCount}
          </div>
        </div>
        <div className="bg-[#111722] border border-white/10 rounded-xl p-4">
          <div className="text-xs text-slate-400">Completadas</div>
          <div className="text-2xl font-bold text-emerald-400 font-mono-tabular mt-1">
            {completedCount}
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl bg-[#111722] border border-white/10 p-10 text-center space-y-2">
          <ShieldCheck className="w-8 h-8 text-emerald-500 mx-auto" />
          <p className="text-sm font-medium text-white">No hay órdenes en esta vista</p>
          <p className="text-xs text-slate-400">
            Todas tus compras y ventas protegidas con Escrow aparecerán aquí.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#111722]">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-white/10 text-xs text-slate-400">
                <th className="py-3.5 px-4 font-medium">Orden / Artículo</th>
                <th className="py-3.5 px-4 font-medium">Rol</th>
                <th className="py-3.5 px-4 font-medium">Estado Escrow</th>
                <th className="py-3.5 px-4 font-medium text-right">Monto</th>
                <th className="py-3.5 px-4 font-medium text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {filtered.map((ord) => {
                const isSeller = ord.vendedorId === usuario?.uid;
                const displayUSD = Number(
                  isSeller ? ord.montoNetoVendedorUSD ?? 0 : ord.totalPagadoUSD ?? 0
                ) || 0;
                return (
                  <tr key={ord.id} className="hover:bg-white/[0.02]">
                    <td className="py-3.5 px-4">
                      <div className="font-medium text-white">{ord.ofertaTitulo || 'Orden'}</div>
                      <div className="text-xs text-slate-400">
                        {ord.juegoNombre || 'Juego'} · #{ord.id.slice(-8)}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-300">
                      {isSeller
                        ? `Vendedor (a ${ord.compradorNombre || 'Comprador'})`
                        : `Comprador (de ${ord.vendedorNombre || 'Vendedor'})`}
                    </td>
                    <td className="py-3.5 px-4 text-xs">
                      <span
                        className={
                          ord.estado === 'completado'
                            ? 'text-emerald-400 font-medium'
                            : ord.estado === 'en_disputa' || ord.estado === 'pago_rechazado'
                            ? 'text-rose-400 font-medium'
                            : 'text-[#F0B90B] font-medium'
                        }
                      >
                        {statusLabel(ord.estado)}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-tabular text-white font-semibold">
                      <div>{displayUSD.toFixed(2)} USDT</div>
                      {currency === 'COP' && (
                        <div className="text-[11px] text-slate-400 font-normal">
                          {formatMoney(fromUSD(displayUSD, 'COP', config?.tasaCOP ?? 4200), 'COP')}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onSelectOrder(ord.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs font-medium text-white hover:border-emerald-500/40 cursor-pointer"
                      >
                        <MessageSquare className="w-3.5 h-3.5 text-emerald-400" />
                        Abrir
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
