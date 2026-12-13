import { useState } from 'react';
import {
  ArrowRight,
  Award,
  CheckCircle2,
  ChevronDown,
  Clock,
  Gift,
  HelpCircle,
  Lock,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  Truck,
  Wallet,
} from 'lucide-react';
import type { ConfiguracionGeneral, ConfiguracionPagos } from '../types';
import { DEFAULT_CONFIG } from '../utils/defaultCatalog';

interface HowItWorksViewProps {
  config: ConfiguracionGeneral;
  paymentConfig: ConfiguracionPagos;
  onGoToCatalog: () => void;
  onGoToReferrals: () => void;
}

interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

export function HowItWorksView({
  config,
  paymentConfig,
  onGoToCatalog,
  onGoToReferrals,
}: HowItWorksViewProps) {
  const escrowHours = Math.max(
    1,
    Number(config?.tiempoLiberacionEscrowHoras ?? DEFAULT_CONFIG.tiempoLiberacionEscrowHoras) || 12
  );
  const retiroPct = Number(config?.retiroFeePct ?? DEFAULT_CONFIG.retiroFeePct) || 0.4;
  const retiroFijoUSD = Number(config?.retiroFeeFijoUSD ?? DEFAULT_CONFIG.retiroFeeFijoUSD) || 0.5;
  const retiroFijoCOP = Number(config?.retiroFeeFijoCOP ?? DEFAULT_CONFIG.retiroFeeFijoCOP) || 500;
  const destacadoDias = Math.max(1, Number(config?.destacadoDias ?? DEFAULT_CONFIG.destacadoDias) || 7);

  const faqs: FaqItem[] = [
    {
      id: 'escrow-protection',
      question: '¿Cómo protege Veyra mi dinero cuando compro en la plataforma?',
      answer:
        'Cada compra entra en custodia Escrow. Ni siquiera tras aprobarse el pago el vendedor puede retirar ese dinero inmediatamente: los fondos permanecen retenidos en garantía hasta que confirmas la entrega dentro del juego o se resuelve cualquier reclamo.',
    },
    {
      id: 'release-clock',
      question: `¿Qué es el reloj automático de liberación de ${escrowHours} horas?`,
      answer: `Una vez el vendedor sube su evidencia y marca la orden como entregada, puedes confirmar la recepción al instante para liberar el pago. Si transcurren ${escrowHours} horas sin que confirmes ni abras una disputa, el sistema habilita la liberación automática de Escrow para proteger también al vendedor cumplido.`,
    },
    {
      id: 'disputes',
      question: '¿Qué ocurre si tengo un problema con mi compra o entrega?',
      answer:
        'Mientras la orden esté en custodia (pagada o marcada como entregada), puedes pulsar "Abrir Disputa" desde el detalle de tu orden. El reloj automático se detiene al instante y el equipo de mediación revisa el chat y las evidencias para reembolsarte o resolver el caso.',
    },
    {
      id: 'anti-scam-chat',
      question: '¿Por qué el chat bloquea enlaces, teléfonos o redes externas?',
      answer:
        'Es una medida antifraude obligatoria. Las estafas ocurren cuando alguien intenta llevarte fuera de la plataforma (WhatsApp, Telegram, Discord o pagos directos). Cualquier trato fuera de Veyra pierde automáticamente la garantía Escrow.',
    },
    {
      id: 'seller-tiers',
      question: '¿Cómo funcionan los rangos Nuevo Vendedor, Confiable y Élite?',
      answer:
        'Los rangos se calculan automáticamente con base en el historial real del vendedor: Nuevo Vendedor (0–4 ventas), Vendedor Confiable (5+ ventas completadas y calificación mínima de 4.5★) y Vendedor Élite (25+ ventas completadas y calificación mínima de 4.8★). También mostramos el tiempo promedio real de entrega medido entre el pago y la entrega.',
    },
    {
      id: 'withdrawals',
      question: '¿Cuánto tardan los retiros para vendedores y qué costos aplican?',
      answer: `Los retiros se procesan en un plazo estimado de 2 a 6 horas (o al instante cuando el pago automático en USDT BEP20 está disponible). Se aplica una tarifa operativa de ${retiroPct}% + $${retiroFijoUSD.toFixed(2)} USDT para envíos cripto, o ${retiroPct}% + $${retiroFijoCOP.toLocaleString('es-CO')} COP para Nequi y Bancolombia.`,
    },
    {
      id: 'referrals',
      question: '¿Cómo gano recompensas con el Programa de Referidos?',
      answer:
        'Comparte tu enlace único (?ref=) desde la pestaña Referidos. Cuando un nuevo usuario se registra con tu enlace y completa su primera compra protegida, recibes automáticamente un bono directo en tu saldo disponible, sin afectar las ganancias del vendedor.',
    },
  ];

  const [openFaqId, setOpenFaqId] = useState<string>(faqs[0].id);

  const whatsappNum = (paymentConfig?.soporteWhatsapp || '').replace(/[^0-9]/g, '');
  const telegramUser = (paymentConfig?.soporteTelegram || '').replace(/^@/, '').trim();

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-12">
      {/* Header */}
      <div className="bg-[#111722] border border-white/10 rounded-xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-2 max-w-3xl">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            Guía Oficial de Seguridad, Escrow y Crecimiento · Veyra
          </div>
          <h1 className="text-2xl sm:text-4xl font-bold text-white tracking-tight">
            Cómo funciona el mercado P2P protegido de Veyra
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            Desde el pago inicial hasta la liberación de fondos, cada paso cuenta con verificación en
            custodia, chat antifraude en vivo, métricas reales de entrega y respaldo humano directo.
          </p>
        </div>

        <div className="flex flex-wrap gap-3 shrink-0">
          <button
            type="button"
            onClick={onGoToCatalog}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-emerald-500 text-slate-950 font-semibold text-xs hover:bg-emerald-400 cursor-pointer"
          >
            Explorar Catálogo
            <ArrowRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onGoToReferrals}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-white/5 border border-white/10 text-white font-semibold text-xs hover:border-[#F0B90B]/40 cursor-pointer"
          >
            <Gift className="w-4 h-4 text-[#F0B90B]" />
            Mi Enlace de Referidos
          </button>
        </div>
      </div>

      {/* 4-Step Escrow Flow */}
      <div className="space-y-4">
        <div>
          <h2 className="text-xl font-bold text-white">Ciclo de Compra Protegida (Escrow)</h2>
          <p className="text-xs text-slate-400 mt-1">
            Cuatro pasos transparentes para proteger tanto al comprador como al vendedor verificado.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-[#111722] border border-white/10 rounded-xl p-5 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-semibold text-emerald-400">
              <span>Paso 01</span>
              <Award className="w-4 h-4" />
            </div>
            <h3 className="text-sm font-bold text-white">Elige Vendedor y Rango</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Revisa su rango (Nuevo, Confiable o Élite), calificación con estrellas, estado en línea y
              tiempo promedio real de entrega antes de comprar.
            </p>
          </div>

          <div className="bg-[#111722] border border-white/10 rounded-xl p-5 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-semibold text-[#F0B90B]">
              <span>Paso 02</span>
              <Lock className="w-4 h-4" />
            </div>
            <h3 className="text-sm font-bold text-white">Pago en Custodia</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Paga en segundos con USDT automático (NOWPayments) o mediante Binance Pay / Nequi con
              comprobante verificado. El saldo queda bloqueado en garantía.
            </p>
          </div>

          <div className="bg-[#111722] border border-white/10 rounded-xl p-5 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-semibold text-sky-400">
              <span>Paso 03</span>
              <Truck className="w-4 h-4" />
            </div>
            <h3 className="text-sm font-bold text-white">Entrega con Evidencia</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Coordina por el chat privado antifraude dentro de la orden. El vendedor entrega en el
              juego y sube captura comprobatoria.
            </p>
          </div>

          <div className="bg-[#111722] border border-white/10 rounded-xl p-5 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-semibold text-emerald-400">
              <span>Paso 04</span>
              <Clock className="w-4 h-4" />
            </div>
            <h3 className="text-sm font-bold text-white">Confirmación o Reloj {escrowHours}h</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Confirma tu entrega para liberar al instante o abre disputa si algo falla. Tras{' '}
              {escrowHours} horas sin reclamo, el vendedor puede liberar su saldo automáticamente.
            </p>
          </div>
        </div>
      </div>

      {/* Highlights: Seller Tiers, Withdrawals, Referrals & Boosts */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="bg-[#111722] border border-white/10 rounded-xl p-6 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Award className="w-4 h-4 text-[#F0B90B] shrink-0" />
            <span>Niveles de Confianza</span>
          </div>
          <ul className="space-y-2 text-xs text-slate-300">
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
              <span>
                <strong className="text-white">Nuevo Vendedor:</strong> Identidad KYC aprobada (0–4
                ventas).
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
              <span>
                <strong className="text-emerald-300">Vendedor Confiable:</strong> 5+ ventas
                completadas y calificación ≥ 4.5★.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#F0B90B] shrink-0 mt-0.5" />
              <span>
                <strong className="text-[#F0B90B]">Vendedor Élite:</strong> 25+ ventas completadas y
                calificación ≥ 4.8★.
              </span>
            </li>
          </ul>
        </div>

        <div className="bg-[#111722] border border-white/10 rounded-xl p-6 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Wallet className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Retiros Rápidos (2–6h)</span>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            Retira tu saldo disponible hacia USDT BEP20, Binance USDT, Nequi o Bancolombia en un
            tiempo estimado de 2 a 6 horas (o automático vía NOWPayments BEP20).
          </p>
          <div className="p-3 rounded-lg bg-[#090D12] border border-white/10 text-[11px] text-slate-300 space-y-1 font-mono-tabular">
            <div>
              Cripto USDT: {retiroPct}% + ${retiroFijoUSD.toFixed(2)} USDT
            </div>
            <div>
              COP (Nequi / Bancolombia): {retiroPct}% + ${retiroFijoCOP.toLocaleString('es-CO')} COP
            </div>
          </div>
        </div>

        <div className="bg-[#111722] border border-white/10 rounded-xl p-6 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Sparkles className="w-4 h-4 text-[#F0B90B] shrink-0" />
            <span>Referidos y Destacadas</span>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            Invita jugadores con tu código único para ganar bonos cuando completen su primera compra.
            Además, los vendedores pueden destacar sus ofertas por {destacadoDias} días usando su
            saldo disponible.
          </p>
          <button
            type="button"
            onClick={onGoToReferrals}
            className="text-xs font-semibold text-[#F0B90B] hover:underline cursor-pointer"
          >
            Ver mi código de invitación →
          </button>
        </div>
      </div>

      {/* Interactive FAQ Accordion */}
      <div className="bg-[#111722] border border-white/10 rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <HelpCircle className="w-5 h-5 text-emerald-400 shrink-0" />
          <h2 className="text-lg font-bold text-white">Preguntas Frecuentes (FAQ)</h2>
        </div>

        <div className="divide-y divide-white/10">
          {faqs.map((item) => {
            const isOpen = openFaqId === item.id;
            return (
              <div key={item.id} className="py-3.5">
                <button
                  type="button"
                  onClick={() => setOpenFaqId(isOpen ? '' : item.id)}
                  className="w-full flex items-center justify-between gap-4 text-left cursor-pointer group"
                >
                  <span className="text-sm font-semibold text-white group-hover:text-emerald-300 transition-colors">
                    {item.question}
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                      isOpen ? 'rotate-180 text-emerald-400' : ''
                    }`}
                  />
                </button>
                {isOpen && (
                  <p className="text-xs text-slate-300 leading-relaxed mt-2.5 pr-6">
                    {item.answer}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Direct Support Bar */}
      {(whatsappNum || telegramUser) && (
        <div className="bg-[#111722] border border-emerald-500/25 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <MessageCircle className="w-5 h-5 text-emerald-400 shrink-0" />
            <div>
              <div className="text-sm font-bold text-white">¿Tienes dudas antes de operar?</div>
              <div className="text-xs text-slate-400">
                Nuestro equipo de soporte responde directamente por canales oficiales.
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {whatsappNum && (
              <a
                href={`https://wa.me/${whatsappNum}`}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 rounded-lg bg-emerald-500 text-slate-950 font-semibold text-xs hover:bg-emerald-400"
              >
                Soporte WhatsApp
              </a>
            )}
            {telegramUser && (
              <a
                href={`https://t.me/${telegramUser}`}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 rounded-lg bg-white/5 border border-white/10 text-white font-semibold text-xs hover:border-sky-400/50"
              >
                Soporte Telegram
              </a>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
