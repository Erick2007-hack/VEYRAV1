import { useState } from 'react';
import { Headphones, MessageCircle, Send, X } from 'lucide-react';
import type { ConfiguracionPagos } from '../types';
import { DEFAULT_PAYMENT_CONFIG } from '../utils/defaultCatalog';

interface SupportWidgetProps {
  paymentConfig: ConfiguracionPagos;
}

export function SupportWidget({ paymentConfig }: SupportWidgetProps) {
  const [open, setOpen] = useState(false);

  const rawWhatsapp = (paymentConfig.soporteWhatsapp || DEFAULT_PAYMENT_CONFIG.soporteWhatsapp).replace(
    /[^0-9]/g,
    ''
  );
  const rawTelegram = (paymentConfig.soporteTelegram || DEFAULT_PAYMENT_CONFIG.soporteTelegram)
    .replace(/^@+/, '')
    .trim();

  const whatsappUrl = `https://wa.me/${rawWhatsapp}?text=${encodeURIComponent(
    'Hola soporte Veyra, necesito ayuda con una orden Escrow.'
  )}`;
  const telegramUrl = `https://t.me/${rawTelegram}`;

  return (
    <div className="fixed bottom-4 right-4 sm:bottom-5 sm:right-5 z-40 flex flex-col items-end gap-3">
      {open && (
        <div className="w-72 rounded-xl bg-[#111722] border border-white/15 shadow-2xl p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-sm font-bold text-white">Soporte Directo Veyra</div>
              <div className="text-xs text-slate-400">
                Asistencia en pagos, verificaciones KYC y disputas Escrow.
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Cerrar soporte"
              className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/5 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-2">
            {rawWhatsapp && (
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-emerald-500 text-slate-950 font-semibold text-xs hover:bg-emerald-400 transition-colors"
              >
                <span className="flex items-center gap-2">
                  <MessageCircle className="w-4 h-4" />
                  Escribir por WhatsApp
                </span>
                <span className="font-mono-tabular text-[11px] opacity-80">+{rawWhatsapp}</span>
              </a>
            )}

            {rawTelegram && (
              <a
                href={telegramUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-[#161E2E] border border-white/10 text-white font-semibold text-xs hover:border-sky-400/50 transition-colors"
              >
                <span className="flex items-center gap-2">
                  <Send className="w-4 h-4 text-sky-400" />
                  Chat en Telegram
                </span>
                <span className="text-[11px] text-sky-300">@{rawTelegram}</span>
              </a>
            )}
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-2 px-4 py-3 rounded-full bg-emerald-500 text-slate-950 font-bold text-xs shadow-lg shadow-emerald-950/50 hover:bg-emerald-400 transition-colors cursor-pointer"
      >
        <Headphones className="w-4 h-4" />
        <span>Soporte</span>
      </button>
    </div>
  );
}
