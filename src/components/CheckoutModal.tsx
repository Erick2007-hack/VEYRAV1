import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Award,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Loader2,
  Lock,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Star,
  Upload,
  X,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { auth, db } from '../firebase';
import type {
  ConfiguracionGeneral,
  ConfiguracionPagos,
  MetodoPago,
  Moneda,
  Oferta,
  PerfilPublico,
  Resena,
  Usuario,
} from '../types';
import { setAuditLogInTransaction } from '../utils/auditLog';
import { calculateEscrowBreakdown, formatMoney, fromUSD } from '../utils/currency';
import { DEFAULT_CONFIG } from '../utils/defaultCatalog';
import { compressImageToBase64, isImageFile } from '../utils/imageCompression';
import { getRealDeliveryLabel, getSellerTier } from '../utils/sellerTier';
import { playNotificationSound } from '../utils/sound';

interface CheckoutModalProps {
  oferta: Oferta | null;
  sellerProfile?: PerfilPublico;
  usuario: Usuario | null;
  config: ConfiguracionGeneral;
  paymentConfig: ConfiguracionPagos;
  currency: Moneda;
  onClose: () => void;
  onRequireAuth: () => void;
  onOrderCreated: (ordenId: string) => void;
}

interface ActiveAutoOrder {
  ordenId: string;
  paymentId: string;
  payAddress: string;
  payAmount: number;
  payCurrency: string;
  status: string;
}

const STATUS_DESCRIPTIONS: Record<string, string> = {
  waiting: 'Esperando depósito en red...',
  confirming: 'Transacción detectada, confirmando bloques...',
  confirmed: 'Confirmado en blockchain, liberando Escrow...',
  finished: 'Pago acreditado exitosamente',
  sending: 'Procesando liquidación...',
  partially_paid: 'Pago parcial recibido, verifica el monto exacto',
  failed: 'Pago fallido',
  expired: 'Tiempo de pago expirado',
};

function formatCheckoutError(err: unknown, fallback: string): string {
  if (err instanceof Error) {
    if (err.message.includes('Missing or insufficient permissions')) {
      return 'Firebase rechazó la escritura por permisos (Missing or insufficient permissions). Verifica que tu sesión esté iniciada e intenta de nuevo.';
    }
    return err.message;
  }
  return fallback;
}

export function CheckoutModal({
  oferta,
  sellerProfile,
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
  const [copiedKey, setCopiedKey] = useState<'binance' | 'nequi' | 'np_addr' | 'np_amt' | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // NOWPayments live state & seller reviews
  const [activeAutoOrder, setActiveAutoOrder] = useState<ActiveAutoOrder | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [sellerReviews, setSellerReviews] = useState<Resena[]>([]);
  const confirmingOrderRef = useRef(false);
  const pendingOrderIdRef = useRef<string | null>(null);
  const stockReservedOrderIdRef = useRef<string | null>(null);

  const isAutoMode = (config?.paymentMode || 'automatic') === 'automatic';
  const activeApiKey = (config?.nowpaymentsApiKey || DEFAULT_CONFIG.nowpaymentsApiKey).trim();
  const activeNetwork = (config?.preferredNetwork || 'usdtbsc').trim().toLowerCase();

  useEffect(() => {
    if (oferta) {
      setCantidad(1);
      setOrdenIdDraft(`ord_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
      setMetodoPago('BINANCE_PAY_MANUAL');
      setReferenciaPago('');
      setReceiptFile(null);
      setCopiedKey(null);
      setErrorMsg('');
      setActiveAutoOrder(null);
      setCheckingStatus(false);
      setSellerReviews([]);
      confirmingOrderRef.current = false;
      pendingOrderIdRef.current = null;
      stockReservedOrderIdRef.current = null;

      if (oferta.vendedorId) {
        void getDocs(
          query(
            collection(db, 'resenas'),
            where('vendedorId', '==', oferta.vendedorId),
            limit(3)
          )
        )
          .then((snap) => {
            setSellerReviews(
              snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Resena, 'id'>) }))
            );
          })
          .catch(() => {
            setSellerReviews([]);
          });
      }
    }
  }, [oferta]);

  const breakdown = useMemo(() => {
    if (!oferta) return null;
    return calculateEscrowBreakdown(oferta.precioBase, oferta.monedaBase, cantidad, config);
  }, [oferta, cantidad, config]);

  const confirmAutoPaymentInFirestore = useCallback(
    async (ordenId: string, finalStatus: string) => {
      if (confirmingOrderRef.current) return;
      confirmingOrderRef.current = true;
      try {
        await runTransaction(db, async (tx) => {
          const ordRef = doc(db, 'ordenes', ordenId);
          const ordSnap = await tx.get(ordRef);
          if (!ordSnap.exists()) {
            throw new Error('Orden no encontrada.');
          }
          const ordData = ordSnap.data();
          if (ordData.estado !== 'verificando_pago') {
            return;
          }

          const sellerRef = doc(db, 'usuarios', String(ordData.vendedorId));
          const neto = Number(ordData.montoNetoVendedorUSD || 0);

          tx.update(ordRef, {
            estado: 'pagado_retenido',
            nowpaymentsStatus: finalStatus,
            pagadoAt: serverTimestamp(),
            resolucionAdmin:
              'Pago confirmado automáticamente por NOWPayments. Saldo retenido en custodia Escrow.',
            updatedAt: serverTimestamp(),
          });

          tx.update(sellerRef, {
            saldoRetenido: increment(neto),
            lastOrderId: ordenId,
            updatedAt: serverTimestamp(),
          });

          setAuditLogInTransaction(
            tx,
            {
              tipo: 'PAGO_APROBADO',
              referenciaId: ordenId,
              actorUid: String(ordData.compradorId || usuario?.uid || 'sistema'),
              actorNombre: String(ordData.compradorNombre || usuario?.displayName || 'Comprador'),
              targetUid: String(ordData.vendedorId),
              montoUSD: Number(ordData.totalPagadoUSD || 0),
              detalle: `Autopago NOWPayments confirmado (${finalStatus}). Neto retenido: ${neto.toFixed(2)} USDT.`,
            },
            `pay_${ordenId}`
          );
        });

        playNotificationSound('order');
        onOrderCreated(ordenId);
      } catch (err) {
        confirmingOrderRef.current = false;
        setErrorMsg(
          err instanceof Error ? err.message : 'Error acreditando el pago automático en Escrow.'
        );
      }
    },
    [onOrderCreated, usuario?.displayName, usuario?.uid]
  );

  const pollNowpaymentsStatus = useCallback(
    async (autoOrd: ActiveAutoOrder) => {
      if (!activeApiKey) return;
      setCheckingStatus(true);
      try {
        const res = await fetch(`https://api.nowpayments.io/v1/payment/${autoOrd.paymentId}`, {
          method: 'GET',
          headers: {
            'x-api-key': activeApiKey,
          },
        });
        if (!res.ok) return;
        const data = (await res.json()) as { payment_status?: string };
        const nextStatus = String(data.payment_status || autoOrd.status).toLowerCase();

        setActiveAutoOrder((prev) =>
          prev && prev.ordenId === autoOrd.ordenId ? { ...prev, status: nextStatus } : prev
        );

        if (nextStatus === 'finished' || nextStatus === 'confirmed') {
          await confirmAutoPaymentInFirestore(autoOrd.ordenId, nextStatus);
        }
      } catch {
        // Silent retry on next 10s interval
      } finally {
        setCheckingStatus(false);
      }
    },
    [activeApiKey, confirmAutoPaymentInFirestore]
  );

  useEffect(() => {
    if (!activeAutoOrder) return;
    if (activeAutoOrder.status === 'finished' || activeAutoOrder.status === 'confirmed') {
      return;
    }

    const timer = window.setInterval(() => {
      void pollNowpaymentsStatus(activeAutoOrder);
    }, 10000);

    return () => window.clearInterval(timer);
  }, [activeAutoOrder, pollNowpaymentsStatus]);

  if (!oferta || !breakdown) return null;

  const hasNequi = Boolean(
    paymentConfig?.nequiNumero && paymentConfig.nequiNumero.trim().length >= 7
  );
  const sellerSales = Number(sellerProfile?.ventasCompletadas ?? 0) || 0;
  const sellerRating = Number(sellerProfile?.calificacionPromedio ?? oferta.vendedorRating ?? 0) || 0;
  const sellerTier = getSellerTier(sellerSales, sellerRating);
  const sellerDelivery = getRealDeliveryLabel(sellerProfile, oferta.tiempoEntregaMin);

  const handleCopy = async (text: string, key: 'binance' | 'nequi' | 'np_addr' | 'np_amt') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Fallback ignored
    }
  };

  const handleStartAutoPayment = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser || !usuario) {
      setErrorMsg('Debes iniciar sesión con tu cuenta antes de generar el enlace de pago.');
      onRequireAuth();
      return;
    }
    if (currentUser.uid === oferta.vendedorId) {
      setErrorMsg('No puedes comprar tus propias ofertas.');
      return;
    }
    if (!activeApiKey) {
      setErrorMsg('La pasarela automática no está configurada por el administrador.');
      return;
    }

    setErrorMsg('');
    setSubmitting(true);
    try {
      const activeOrderId = pendingOrderIdRef.current || ordenIdDraft;
      const ofertaRef = doc(db, 'ofertas', oferta.id);
      const ordenRef = doc(db, 'ordenes', activeOrderId);

      // Paso 1: Crear primero la orden en Firestore en estado 'pendiente_pago'
      if (!pendingOrderIdRef.current) {
        const ofertaSnap = await getDoc(ofertaRef);
        if (!ofertaSnap.exists()) {
          throw new Error('La oferta ya no está disponible.');
        }
        const ofertaData = ofertaSnap.data();
        if (!ofertaData.activa || Number(ofertaData.stock ?? 0) < cantidad) {
          throw new Error('Stock insuficiente para completar tu pedido.');
        }

        const pendingRef = `pendiente_${activeOrderId.slice(-8)}`;
        try {
          await setDoc(ordenRef, {
            compradorId: currentUser.uid,
            compradorNombre: usuario.displayName || currentUser.displayName || 'Comprador',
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
            tasaCOPSnapshot: Number(config?.tasaCOP ?? 4200) || 4200,
            metodoPago: 'NOWPAYMENTS_AUTO',
            referenciaPago: pendingRef,
            comprobantePagoUrl: 'nowpayments_auto',
            estado: 'pendiente_pago',
            evidenciaEntregaUrl: '',
            notaEntrega: '',
            motivoDisputa: '',
            resolucionAdmin: '',
            resenado: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          pendingOrderIdRef.current = activeOrderId;
        } catch (createErr) {
          console.error('Error guardando orden pendiente_pago:', createErr);
          throw new Error(
            formatCheckoutError(
              createErr,
              'No se pudo registrar la orden inicial en la base de datos.'
            )
          );
        }

        // Reserva de stock en la oferta sin bloquear el flujo principal si falla
        if (stockReservedOrderIdRef.current !== activeOrderId) {
          try {
            await runTransaction(db, async (tx) => {
              const snap = await tx.get(ofertaRef);
              if (!snap.exists()) return;
              const currentStock = Number(snap.data().stock ?? 0);
              if (currentStock >= cantidad) {
                tx.update(ofertaRef, {
                  stock: currentStock - cantidad,
                  lastOrderId: activeOrderId,
                  updatedAt: serverTimestamp(),
                });
              }
            });
            stockReservedOrderIdRef.current = activeOrderId;
          } catch (stockErr) {
            console.warn('No se pudo descontar stock automáticamente:', stockErr);
          }
        }
      }

      // Paso 2: Solicitar la dirección/wallet de pago a NOWPayments
      const priceAmountUSD = Number(breakdown.totalPagadoUSD.toFixed(2));
      const npRes = await fetch('https://api.nowpayments.io/v1/payment', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': activeApiKey,
        },
        body: JSON.stringify({
          price_amount: priceAmountUSD,
          price_currency: 'usd',
          pay_currency: activeNetwork,
          order_id: activeOrderId,
          order_description: `${oferta.titulo} x${cantidad}`.slice(0, 120),
        }),
      });

      const npRawText = await npRes.text();
      let npData: {
        payment_id?: string | number;
        payment_status?: string;
        pay_address?: string;
        pay_amount?: number | string;
        pay_currency?: string;
        message?: string;
        error?: string;
      } = {};
      try {
        npData = npRawText ? (JSON.parse(npRawText) as typeof npData) : {};
      } catch {
        npData = {};
      }

      if (!npRes.ok || !npData.payment_id || !npData.pay_address) {
        const apiDetail =
          npData.message ||
          npData.error ||
          npRawText ||
          `Error HTTP ${npRes.status} en NOWPayments`;
        throw new Error(
          `NOWPayments no pudo generar la wallet (${npRes.status}): ${apiDetail}`
        );
      }

      const paymentIdStr = String(npData.payment_id);
      const safeRef =
        paymentIdStr.length >= 4 ? paymentIdStr.slice(0, 128) : `np_${paymentIdStr}`;
      const payAddress = String(npData.pay_address);
      const payAmount = Number(npData.pay_amount) || priceAmountUSD;
      const payCurrency = String(npData.pay_currency || activeNetwork).toLowerCase();
      const npStatus = String(npData.payment_status || 'waiting').toLowerCase();

      // Paso 3: Actualizar la orden con los datos de NOWPayments y pasar a 'verificando_pago'
      try {
        await updateDoc(ordenRef, {
          estado: 'verificando_pago',
          referenciaPago: safeRef,
          nowpaymentsPaymentId: paymentIdStr,
          nowpaymentsAddress: payAddress,
          nowpaymentsPayAmount: payAmount,
          nowpaymentsPayCurrency: payCurrency,
          nowpaymentsStatus: npStatus,
          updatedAt: serverTimestamp(),
        });
      } catch (updateErr) {
        console.error('Error actualizando orden con wallet NOWPayments:', updateErr);
        throw new Error(
          formatCheckoutError(
            updateErr,
            'Se generó la wallet en NOWPayments pero falló al guardarse en la orden.'
          )
        );
      }

      setActiveAutoOrder({
        ordenId: activeOrderId,
        paymentId: paymentIdStr,
        payAddress,
        payAmount,
        payCurrency,
        status: npStatus,
      });
    } catch (err) {
      setErrorMsg(
        formatCheckoutError(err, 'Error generando dirección de depósito USDT.')
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitManualPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const currentUser = auth.currentUser;
    if (!currentUser || !usuario) {
      setErrorMsg('Debes iniciar sesión con tu cuenta antes de enviar el comprobante.');
      onRequireAuth();
      return;
    }
    if (currentUser.uid === oferta.vendedorId) {
      setErrorMsg('No puedes comprar tus propias ofertas.');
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

    const refKey =
      cleanRef
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 120) || `ref_${cleanRef.length}`;

    setSubmitting(true);
    try {
      const refDoc = doc(db, 'referencias_pago', refKey);
      const preCheckSnap = await getDoc(refDoc);
      if (preCheckSnap.exists()) {
        throw new Error(
          'Este ID de transacción ya fue utilizado en una orden previa. Verifica tu comprobante.'
        );
      }

      const comprobantePagoUrl = await compressImageToBase64(receiptFile);

      const ofertaRef = doc(db, 'ofertas', oferta.id);
      const ordenRef = doc(db, 'ordenes', ordenIdDraft);

      await runTransaction(db, async (tx) => {
        const [ofertaSnap, refSnap] = await Promise.all([tx.get(ofertaRef), tx.get(refDoc)]);
        if (!ofertaSnap.exists()) {
          throw new Error('La oferta ya no está disponible.');
        }
        if (refSnap.exists()) {
          throw new Error(
            'Este ID de transacción ya fue utilizado en una orden previa. Verifica tu comprobante.'
          );
        }
        const ofertaData = ofertaSnap.data();
        if (!ofertaData.activa || Number(ofertaData.stock ?? 0) < cantidad) {
          throw new Error('Stock insuficiente para completar tu pedido.');
        }

        tx.set(refDoc, {
          ordenId: ordenIdDraft,
          compradorId: currentUser.uid,
          createdAt: serverTimestamp(),
        });

        tx.set(ordenRef, {
          compradorId: currentUser.uid,
          compradorNombre: usuario.displayName || currentUser.displayName || 'Comprador',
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
          tasaCOPSnapshot: Number(config?.tasaCOP ?? 4200) || 4200,
          metodoPago,
          referenciaPago: cleanRef,
          referenciaPagoNorm: refKey,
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
          stock: Number(ofertaData.stock ?? 0) - cantidad,
          lastOrderId: ordenIdDraft,
          updatedAt: serverTimestamp(),
        });
      });

      onOrderCreated(ordenIdDraft);
    } catch (err) {
      console.error('Error enviando comprobante manual:', err);
      setErrorMsg(formatCheckoutError(err, 'Error registrando el comprobante de pago.'));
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
              Compra Protegida Escrow ·{' '}
              {isAutoMode
                ? `Autopago Cripto (${activeNetwork.toUpperCase()})`
                : 'Pago Verificado Manualmente'}
            </p>
            <h2 className="text-lg font-bold text-white mt-1">{oferta.titulo}</h2>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400 mt-1">
              <span>
                {oferta.juegoNombre} · {oferta.categoria} · {oferta.vendedorNombre}
              </span>
              <span className={`inline-flex items-center gap-1 font-medium ${sellerTier.accentClass}`}>
                <Award className="w-3.5 h-3.5" />
                {sellerTier.label}
              </span>
              <span className="inline-flex items-center gap-1 font-mono-tabular text-slate-300">
                <Clock className="w-3.5 h-3.5 text-emerald-400" />
                {sellerDelivery.text}
              </span>
            </div>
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

        {/* Live NOWPayments Deposit Screen */}
        {activeAutoOrder ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-[#090D12] border border-emerald-500/30 p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Loader2 className="w-4 h-4 text-[#F0B90B] animate-spin shrink-0" />
                  <span className="text-xs font-semibold text-[#F0B90B]">
                    {STATUS_DESCRIPTIONS[activeAutoOrder.status] ||
                      `Estado: ${activeAutoOrder.status}`}
                  </span>
                </div>
                <span className="text-[11px] font-mono-tabular text-slate-400">
                  ID #{activeAutoOrder.paymentId}
                </span>
              </div>

              <div className="flex flex-col sm:flex-row items-center gap-5">
                <div className="bg-white p-2.5 rounded-xl shrink-0">
                  <QRCodeSVG
                    value={activeAutoOrder.payAddress}
                    size={148}
                    level="M"
                    includeMargin={false}
                  />
                </div>

                <div className="flex-1 w-full space-y-3">
                  <div>
                    <div className="text-[11px] text-slate-400 mb-1">
                      Monto exacto a enviar ({activeAutoOrder.payCurrency.toUpperCase()})
                    </div>
                    <div className="flex items-center justify-between gap-2 bg-[#111722] border border-white/10 rounded-lg px-3 py-2">
                      <span className="font-mono-tabular font-bold text-sm text-[#F0B90B]">
                        {activeAutoOrder.payAmount} {activeAutoOrder.payCurrency.toUpperCase()}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(String(activeAutoOrder.payAmount), 'np_amt')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#F0B90B] text-slate-950 text-[11px] font-bold hover:bg-[#f5c531] shrink-0 cursor-pointer"
                      >
                        {copiedKey === 'np_amt' ? (
                          <>
                            <Check className="w-3 h-3" />
                            Copiado
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            Copiar
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] text-slate-400 mb-1">
                      Dirección de depósito ({activeAutoOrder.payCurrency.toUpperCase()})
                    </div>
                    <div className="flex items-center justify-between gap-2 bg-[#111722] border border-white/10 rounded-lg px-3 py-2">
                      <span className="font-mono-tabular text-xs text-white break-all">
                        {activeAutoOrder.payAddress}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(activeAutoOrder.payAddress, 'np_addr')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-500 text-slate-950 text-[11px] font-bold hover:bg-emerald-400 shrink-0 cursor-pointer"
                      >
                        {copiedKey === 'np_addr' ? (
                          <>
                            <Check className="w-3 h-3" />
                            Copiado
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            Copiar
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/5 text-[11px] text-slate-400">
                <span>Verificando blockchain automáticamente cada 10 segundos...</span>
                <button
                  type="button"
                  disabled={checkingStatus}
                  onClick={() => void pollNowpaymentsStatus(activeAutoOrder)}
                  className="inline-flex items-center gap-1 text-emerald-400 hover:underline cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3 h-3 ${checkingStatus ? 'animate-spin' : ''}`} />
                  Verificar ahora
                </button>
              </div>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
                {errorMsg}
              </div>
            )}

            <button
              type="button"
              onClick={() => onOrderCreated(activeAutoOrder.ordenId)}
              className="w-full py-2.5 px-4 rounded-lg bg-white/5 border border-white/10 text-xs font-semibold text-slate-200 hover:border-emerald-500/40 cursor-pointer"
            >
              Ver estado en Mis Órdenes (el monitoreo continúa activo)
            </button>
          </div>
        ) : (
          <>
            {/* Quantity selector */}
            <div className="flex items-center justify-between py-2.5 px-4 rounded-lg bg-[#090D12] border border-white/10">
              <span className="text-xs text-slate-300">Cantidad (disponible: {oferta.stock})</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    pendingOrderIdRef.current = null;
                    setOrdenIdDraft(`ord_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
                    setCantidad((q) => Math.max(1, q - 1));
                  }}
                  className="w-7 h-7 rounded-md bg-[#161E2E] text-white font-semibold hover:bg-slate-700 cursor-pointer"
                >
                  -
                </button>
                <span className="w-7 text-center font-mono-tabular font-semibold text-sm text-white">
                  {cantidad}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    pendingOrderIdRef.current = null;
                    setOrdenIdDraft(`ord_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
                    setCantidad((q) => Math.min(oferta.stock, q + 1));
                  }}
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
                  {formatMoney(
                    fromUSD(breakdown.totalPagadoUSD, currency, config?.tasaCOP ?? 4200),
                    currency
                  )}
                </div>
              </div>
            </div>

            {sellerReviews.length > 0 && (
              <div className="rounded-xl bg-[#090D12] border border-white/10 p-3.5 space-y-2">
                <div className="text-[11px] font-semibold text-slate-300">
                  Últimas reseñas del vendedor
                </div>
                <div className="space-y-2">
                  {sellerReviews.map((rev) => (
                    <div
                      key={rev.id}
                      className="text-xs border-t border-white/5 pt-2 first:border-t-0 first:pt-0"
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-medium text-slate-200">{rev.compradorNombre}</span>
                        <span className="inline-flex items-center gap-0.5 text-[#F0B90B] font-mono-tabular">
                          <Star className="w-3 h-3 fill-[#F0B90B]" />
                          {Number(rev.estrellas ?? 5)}
                        </span>
                      </div>
                      <p className="text-slate-400 text-[11px] line-clamp-2 mt-0.5">
                        {rev.comentario}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {isAutoMode ? (
              <div className="space-y-4">
                <div className="rounded-xl bg-[#090D12] border border-white/10 p-4 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
                    <QrCode className="w-4 h-4" />
                    <span>Checkout Cripto Automático ({activeNetwork.toUpperCase()})</span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Al continuar se generará una dirección única y código QR para enviar{' '}
                    <span className="font-mono-tabular font-semibold text-white">
                      {breakdown.totalPagadoUSD.toFixed(2)} USD
                    </span>{' '}
                    en <span className="uppercase font-semibold">{activeNetwork}</span>. Tu orden
                    pasará automáticamente a Escrow en cuanto se confirme en la red.
                  </p>
                </div>

                {errorMsg && (
                  <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
                    {errorMsg}
                  </div>
                )}

                {!usuario ? (
                  <button
                    type="button"
                    onClick={onRequireAuth}
                    className="w-full py-3 px-4 rounded-lg bg-emerald-500 text-slate-950 font-bold text-sm hover:bg-emerald-400 transition-colors cursor-pointer"
                  >
                    Inicia sesión para pagar con USDT
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleStartAutoPayment()}
                    className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-lg bg-emerald-500 text-slate-950 font-bold text-sm hover:bg-emerald-400 transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Generando dirección de pago...
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        Pagar Automáticamente con USDT ({activeNetwork.toUpperCase()})
                      </>
                    )}
                  </button>
                )}

                <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
                  <Lock className="w-3.5 h-3.5 text-emerald-500" />
                  <span>
                    Confirmación en tiempo real y retención automática Escrow hasta recibir tu pedido.
                  </span>
                </div>
              </div>
            ) : (
              <>
                {/* Manual Payment Method Selector */}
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

                {/* Guided Manual Instructions */}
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
                        ID de Transacción / Referencia del pago (único por orden)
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
                          {receiptFile
                            ? receiptFile.name
                            : 'Subir captura de imagen (PNG, JPG o WEBP)'}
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
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
