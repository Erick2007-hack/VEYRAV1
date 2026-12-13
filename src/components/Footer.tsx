import { useState } from 'react';
import { CheckCircle2, FileText, Lock, ShieldCheck, Truck, X } from 'lucide-react';

interface FooterProps {
  onOpenHowItWorks?: () => void;
}

export function Footer({ onOpenHowItWorks }: FooterProps) {
  const [termsOpen, setTermsOpen] = useState(false);

  return (
    <>
      <footer className="border-t border-white/10 bg-[#0B1018] mt-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 space-y-10">
          {/* Compra Protegida Escrow Visual Guide */}
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                  <ShieldCheck className="w-4 h-4" />
                  Compra 100% Protegida · Sistema Escrow Veyra
                </div>
                <h2 className="text-lg sm:text-xl font-bold text-white mt-1">
                  ¿Cómo protegemos cada compra de principio a fin?
                </h2>
              </div>
              <span className="text-xs text-slate-400">
                Fondos resguardados hasta confirmar entrega o reloj de 12 horas
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="rounded-xl bg-[#111722] border border-white/10 p-5 space-y-2">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <Lock className="w-4 h-4 text-[#F0B90B] shrink-0" />
                  <span>1. Pago Verificado en Custodia</span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Realizas el pago automático con USDT (NOWPayments) o mediante Binance Pay / Nequi
                  con comprobante. Los fondos quedan en garantía antes de habilitar la entrega.
                </p>
              </div>

              <div className="rounded-xl bg-[#111722] border border-white/10 p-5 space-y-2">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <Truck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>2. Entrega Directa con Respaldo</span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Vendedores verificados con rangos de confianza entregan las monedas, cuentas o
                  recargas en el juego, coordinando por el chat privado antifraude con evidencia.
                </p>
              </div>

              <div className="rounded-xl bg-[#111722] border border-white/10 p-5 space-y-2">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>3. Liberación 12h o Mediación</span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Confirmas al instante o cuentas con 12 horas tras la entrega para abrir disputa si
                  algo falla. Los vendedores verificados retiran en 2 a 6 horas o en automático.
                </p>
              </div>
            </div>
          </div>

          {/* Bottom Metadata & Legal Row (no internal fees or FX rates exposed) */}
          <div className="pt-6 border-t border-white/10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-slate-400">
            <div className="space-y-1">
              <div className="font-semibold text-white">
                Veyra · Mercado P2P Gamer con Protección Escrow
              </div>
              <div>Compra segura, entrega verificada y soporte directo en cada orden</div>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              {onOpenHowItWorks && (
                <button
                  type="button"
                  onClick={onOpenHowItWorks}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-200 hover:text-emerald-400 cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                  Cómo funciona y FAQ
                </button>
              )}
              <button
                type="button"
                onClick={() => setTermsOpen(true)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 hover:underline cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                Términos y Condiciones
              </button>
              <span className="text-slate-500">© {new Date().getFullYear()} Veyra</span>
            </div>
          </div>
        </div>
      </footer>

      {termsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="w-full max-w-2xl bg-[#111722] border border-white/10 rounded-xl p-6 space-y-4 my-8">
            <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-3">
              <div>
                <h2 className="text-lg font-bold text-white">
                  Términos y Condiciones de Uso · Veyra
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Reglas de custodia Escrow, pagos verificados y convivencia P2P.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTermsOpen(false)}
                aria-label="Cerrar términos"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-slate-300 leading-relaxed max-h-[60vh] overflow-y-auto pr-1">
              <section className="space-y-1">
                <h3 className="font-semibold text-white">1. Funcionamiento del Depósito en Garantía (Escrow)</h3>
                <p>
                  Veyra actúa como intermediario de custodia temporal para activos digitales de
                  videojuegos. El monto pagado por el comprador permanece retenido en la plataforma
                  hasta que el comprador confirme la recepción satisfactoria o la administración
                  emita una resolución de disputa.
                </p>
              </section>

              <section className="space-y-1">
                <h3 className="font-semibold text-white">2. Verificación de Pagos Manuales</h3>
                <p>
                  Al realizar el pago mediante Binance Pay ID o Nequi, el comprador debe registrar el
                  ID de transacción exacto y adjuntar una captura legible. El envío de comprobantes
                  adulterados, duplicados o falsos resultará en el rechazo inmediato de la orden y
                  la suspensión permanente de la cuenta.
                </p>
              </section>

              <section className="space-y-1">
                <h3 className="font-semibold text-white">3. Vendedores Verificados (KYC) y Retiros</h3>
                <p>
                  Para publicar ofertas es obligatorio completar la verificación de identidad (KYC).
                  Los saldos disponibles solo pueden retirarse hacia cuentas verificadas mediante
                  Binance USDT, Nequi o Bancolombia.
                </p>
              </section>

              <section className="space-y-1">
                <h3 className="font-semibold text-white">4. Prohibición de Comercio Fuera de la Plataforma</h3>
                <p>
                  Por seguridad antifraude, está prohibido compartir enlaces externos, números
                  telefónicos, redes sociales o solicitudes de pago por fuera del chat de la orden.
                  Cualquier transacción realizada fuera de Veyra pierde automáticamente la cobertura
                  Escrow.
                </p>
              </section>

              <section className="space-y-1">
                <h3 className="font-semibold text-white">5. Disputas y Evidencias</h3>
                <p>
                  En caso de desacuerdo, tanto comprador como vendedor deben aportar capturas y
                  registros dentro de la orden. La decisión administrativa basada en el historial de
                  chat y evidencias adjuntas es definitiva para liberar o reembolsar el saldo
                  retenido.
                </p>
              </section>
            </div>

            <div className="pt-2 border-t border-white/10 flex justify-end">
              <button
                type="button"
                onClick={() => setTermsOpen(false)}
                className="px-4 py-2 rounded-lg bg-emerald-500 text-slate-950 font-semibold text-xs hover:bg-emerald-400 cursor-pointer"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
