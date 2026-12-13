import { useEffect, useMemo, useState } from 'react';
import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { Check, CheckCircle2, Copy, Lock, ShieldCheck, Upload, X } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  ConfiguracionGeneral,
  ConfiguracionPagos,
  MetodoPago,
  Moneda,
  Oferta,
  Usuario,
} from '../types';
import { calculateEscrowBreakdown, formatMoney, fromUSD } from '../utils/currency';
import { compressImageToBase64, isImageFile } from '../utils/imageCompression';

interface CheckoutModalProps {
  oferta: Oferta | null;
  usuario: Usuario | null;
  config: ConfiguracionGeneral;
  paymentConfig: ConfiguracionPagos;
  currency: Moneda;
  onClose: () => void;
  onRequireAuth: () => void;
  onOrderCreated: (ordenId: string) => void;
}

export function CheckoutModal({
  oferta,
  usuario,
  config,
  paymentConfig,
  currency,
  onClose,
  onRequireAuth,
  onOrderCreated,
}: CheckoutModalProps) {
  const [cantidad, setCantidad] = useState(1);
  const [ordenIdDraft, setOrdenIdDraft] = useState('');
  const [metodoPago, setMetodoPago] = useState<MetodoPago>('BINANCE_PAY_MANUAL');
  const [referenciaPago, setReferenciaPago] = useState('');
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [copiedKey, setCopiedKey] = useState<'binance' | 'nequi' | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (oferta) {
      setCantidad(1);
      setOrdenIdDraft(`ord_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
      setMetodoPago('BINANCE_PAY_MANUAL');
      setReferenciaPago('');
      setReceiptFile(null);
      setCopiedKey(null);
      setErrorMsg('');
    }
  }, [oferta]);

  const breakdown = useMemo(() => {
    if (!oferta) return null;
    return calculateEscrowBreakdown(oferta.precioBase, oferta.monedaBase, cantidad, config);
  }, [oferta, cantidad, config]);

  if (!oferta || !breakdown) return null;

  const hasNequi = Boolean(paymentConfig.nequiNumero && paymentConfig.nequiNumero.trim().length >= 7);

  const handleCopy = async (text: string, key: 'binance' | 'nequi') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Fallback ignored
    }
  };

  const handleSubmitManualPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!usuario) {
      onRequireAuth();
      return;
    }
    setErrorMsg('');

    const cleanRef = referenciaPago.trim();
    if (cleanRef.length < 4) {
      setErrorMsg('Ingresa el ID de transacción o referencia de al menos 4 caracteres.');
      return;
    }
    if (!receiptFile) {
      setErrorMsg('Debes subir la captura del comprobante de pago para verificación.');
      return;
    }

    setSubmitting(true);
    try {
      const comprobantePagoUrl = await compressImageToBase64(receiptFile);

      const ofertaRef = doc(db, 'ofertas', oferta.id);
      const ordenRef = doc(db, 'ordenes', ordenIdDraft);

      try {
        await runTransaction(db, async (tx) => {
          const ofertaSnap = await tx.get(ofertaRef);
          if (!ofertaSnap.exists()) {
            throw new Error('La oferta ya no está disponible.');
          }
          const ofertaData = ofertaSnap.data();
          if (!ofertaData.activa || ofertaData.stock < cantidad) {
            throw new Error('Stock insuficiente para completar tu pedido.');
          }

          tx.set(ordenRef, {
            compradorId: usuario.uid,
            compradorNombre: usuario.displayName,
            vendedorId: oferta.vendedorId,
            vendedorNombre: oferta.vendedorNombre,
            ofertaId: oferta.id,
            ofertaTitulo: oferta.titulo,
            juegoNombre: oferta.juegoNombre,
            categoria: oferta.categoria,
            cantidad,
            precioSubtotalUSD: breakdown.precioSubtotalUSD,
            comisionCompradorUSD: breakdown.comisionCompradorUSD,
            comisionVendedorUSD: breakdown.comisionVendedorUSD,
            montoNetoVendedorUSD: breakdown.montoNetoVendedorUSD,
            totalPagadoUSD: breakdown.totalPagadoUSD,
            tasaCOPSnapshot: config.tasaCOP,
            metodoPago,
            referenciaPago: cleanRef,
            comprobantePagoUrl,
            estado: 'verificando_pago',
            evidenciaEntregaUrl: '',
            notaEntrega: '',
            motivoDisputa: '',
            resolucionAdmin: '',
            resenado: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          tx.update(ofertaRef, {
            stock: ofertaData.stock - cantidad,
            lastOrderId: ordenIdDraft,
            updatedAt: serverTimestamp(),
          });
        });
      } catch (fsErr) {
        if (fsErr instanceof Error && fsErr.message.includes('Missing or insufficient permissions')) {
          handleFirestoreError(fsErr, OperationType.WRITE, `ordenes/${ordenIdDraft}`);
        }
        throw fsErr;
      }

      onOrderCreated(ordenIdDraft);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error registrando el comprobante de pago.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto">
      <div className="w-full max-w-xl bg-[#111722] border border-white/10 rounded-xl p-5 sm:p-6 space-y-5 my-4 sm:my-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs text-emerald-400 font-medium">
              Compra Protegida Escrow · Pago Verificado Manualmente
            </p>
            <h2 className="text-lg font-bold text-white mt-1">{oferta.titulo}</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {oferta.juegoNombre} · {oferta.categoria} · Vendedor: {oferta.vendedorNombre}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Quantity selector */}
        <div className="flex items-center justify-between py-2.5 px-4 rounded-lg bg-[#090D12] border border-white/10">
          <span className="text-xs text-slate-300">Cantidad (disponible: {oferta.stock})</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCantidad((q) => Math.max(1, q - 1))}
              className="w-7 h-7 rounded-md bg-[#161E2E] text-white font-semibold hover:bg-slate-700 cursor-pointer"
            >
              -
            </button>
            <span className="w-7 text-center font-mono-tabular font-semibold text-sm text-white">
              {cantidad}
            </span>
            <button
              type="button"
              onClick={() => setCantidad((q) => Math.min(oferta.stock, q + 1))}
              className="w-7 h-7 rounded-md bg-[#161E2E] text-white font-semibold hover:bg-slate-700 cursor-pointer"
            >
              +
            </button>
          </div>
        </div>

        {/* Direct Final Total (no internal commission/FX breakdown) */}
        <div className="flex items-center justify-between py-3.5 px-4 rounded-xl bg-[#090D12] border border-white/10">
          <div>
            <div className="text-xs font-semibold text-white">Total a pagar ({cantidad}x)</div>
            <div className="text-[11px] text-slate-400">Precio final con Compra Protegida</div>
          </div>
          <div className="text-right">
            <div className="text-xl font-bold text-white font-mono-tabular">
              {formatMoney(fromUSD(breakdown.totalPagadoUSD, currency, config.tasaCOP), currency)}
            </div>
          </div>
        </div>

        {/* Payment Method Selector */}
        {hasNequi && (
          <div className="grid grid-cols-2 gap-2 p-1 bg-[#090D12] border border-white/10 rounded-lg">
            <button
              type="button"
              onClick={() => setMetodoPago('BINANCE_PAY_MANUAL')}
              className={`py-2 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                metodoPago === 'BINANCE_PAY_MANUAL'
                  ? 'bg-[#F0B90B] text-slate-950'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Binance Pay (USDT)
            </button>
            <button
              type="button"
              onClick={() => setMetodoPago('NEQUI_MANUAL')}
              className={`py-2 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                metodoPago === 'NEQUI_MANUAL'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Nequi (COP)
            </button>
          </div>
        )}

        {/* Guided Payment Instructions */}
        <div className="rounded-xl bg-[#090D12] border border-white/10 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/5 text-xs">
            <span className="text-slate-400">Monto exacto a transferir:</span>
            <span className="font-mono-tabular font-bold text-white">
              {metodoPago === 'BINANCE_PAY_MANUAL'
                ? `${breakdown.totalPagadoUSD.toFixed(2)} USDT`
                : formatMoney(fromUSD(breakdown.totalPagadoUSD, 'COP', config.tasaCOP), 'COP')}
            </span>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">{paymentConfig.instrucciones}</p>

          {metodoPago === 'BINANCE_PAY_MANUAL' ? (
            <div className="flex flex-col sm:flex-row items-center gap-4">
              {paymentConfig.imagenQrUrl && (
                <div className="w-32 h-32 rounded-lg bg-white p-1.5 shrink-0 overflow-hidden">
                  <img
                    src={paymentConfig.imagenQrUrl}
                    alt="QR de Binance Pay"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain"
                  />
                </div>
              )}

              <div className="flex-1 w-full space-y-2">
                <div className="text-[11px] text-slate-400">Binance Pay ID oficial</div>
                <div className="flex items-center justify-between gap-2 bg-[#111722] border border-white/10 rounded-lg px-3 py-2.5">
                  <span className="font-mono-tabular font-bold text-sm text-[#F0B90B] truncate">
                    {paymentConfig.binancePayId}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy(paymentConfig.binancePayId, 'binance')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#F0B90B] text-slate-950 text-xs font-bold hover:bg-[#f5c531] shrink-0 cursor-pointer"
                  >
                    {copiedKey === 'binance' ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Copiado
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copiar ID
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="text-[11px] text-slate-400">
                Cuenta Nequi ({paymentConfig.nequiTitular || 'Titular verificado'})
              </div>
              <div className="flex items-center justify-between gap-2 bg-[#111722] border border-white/10 rounded-lg px-3 py-2.5">
                <span className="font-mono-tabular font-bold text-sm text-emerald-400">
                  {paymentConfig.nequiNumero}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy(paymentConfig.nequiNumero, 'nequi')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-emerald-500 text-slate-950 text-xs font-bold hover:bg-emerald-400 shrink-0 cursor-pointer"
                >
                  {copiedKey === 'nequi' ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Copiado
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copiar ID
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Receipt & Transaction ID Form */}
        {!usuario ? (
          <button
            type="button"
            onClick={onRequireAuth}
            className="w-full py-3 px-4 rounded-lg bg-emerald-500 text-slate-950 font-bold text-sm hover:bg-emerald-400 transition-colors cursor-pointer"
          >
            Inicia sesión para subir tu comprobante
          </button>
        ) : (
          <form onSubmit={handleSubmitManualPayment} className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                ID de Transacción / Referencia del pago
              </label>
              <input
                type="text"
                required
                minLength={4}
                maxLength={128}
                value={referenciaPago}
                onChange={(e) => setReferenciaPago(e.target.value)}
                placeholder="Ej. 29481048291 o M1234567"
                className="w-full px-3 py-2.5 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white font-mono-tabular placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Captura del Comprobante de Pago (obligatoria)
              </label>
              <label className="flex items-center gap-3 p-3.5 rounded-lg bg-[#090D12] border border-dashed border-white/20 hover:border-emerald-500/50 cursor-pointer text-xs text-slate-300">
                <Upload className="w-4 h-4 text-emerald-400 shrink-0" />
                <span className="truncate">
                  {receiptFile ? receiptFile.name : 'Subir captura de imagen (PNG, JPG o WEBP)'}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    const file = e.target.files?.[0] || null;
                    if (file && !isImageFile(file)) {
                      e.target.value = '';
                      setReceiptFile(null);
                      setErrorMsg(
                        'Archivo no válido: sube una imagen (PNG, JPG o WEBP) del comprobante.'
                      );
                      return;
                    }
                    setErrorMsg('');
                    setReceiptFile(file);
                  }}
                  className="hidden"
                />
              </label>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-lg bg-emerald-500 text-slate-950 font-bold text-sm hover:bg-emerald-400 transition-colors disabled:opacity-60 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              {submitting ? 'Procesando comprobante...' : 'Enviar Comprobante y Crear Orden'}
            </button>

            <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
              <Lock className="w-3.5 h-3.5 text-emerald-500" />
              <span>
                El SuperAdmin verificará el pago y bloqueará los fondos en Escrow antes de la
                entrega.
              </span>
            </div>
            <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              <span>Protección total contra fraude</span>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
