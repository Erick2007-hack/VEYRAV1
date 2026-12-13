import { useCallback, useEffect, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Loader2,
  Lock,
  RefreshCw,
  Send,
  ShieldAlert,
  Star,
  Upload,
  X,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  ConfiguracionGeneral,
  MensajeOrden,
  Moneda,
  Orden,
  PerfilPublico,
  Usuario,
} from '../types';
import { validateChatMessage } from '../utils/chatFilter';
import { formatMoney, fromUSD } from '../utils/currency';
import { DEFAULT_CONFIG } from '../utils/defaultCatalog';
import { compressImageToBase64, isImageFile } from '../utils/imageCompression';
import { playNotificationSound } from '../utils/sound';

interface OrderDetailModalProps {
  ordenId: string | null;
  usuario: Usuario;
  publicProfiles: Record<string, PerfilPublico>;
  config: ConfiguracionGeneral;
  currency: Moneda;
  onClose: () => void;
}

const ESTADO_LABELS: Record<Orden['estado'], { label: string; color: string }> = {
  verificando_pago: { label: 'Verificando Pago · Revisión SuperAdmin', color: 'text-amber-300' },
  pagado_retenido: { label: 'Pagado · Escrow retenido', color: 'text-[#F0B90B]' },
  entregado_por_vendedor: { label: 'Entregado · Pendiente de confirmar', color: 'text-emerald-400' },
  completado: { label: 'Completado · Fondos liberados', color: 'text-emerald-400' },
  en_disputa: { label: 'En Disputa · Revisión SuperAdmin', color: 'text-rose-400' },
  reembolsado: { label: 'Reembolsado al comprador', color: 'text-slate-400' },
  pago_rechazado: { label: 'Pago Rechazado · Comprobante inválido', color: 'text-rose-400' },
};

export function OrderDetailModal({
  ordenId,
  usuario,
  publicProfiles,
  config,
  currency,
  onClose,
}: OrderDetailModalProps) {
  const [orden, setOrden] = useState<Orden | null>(null);
  const [mensajes, setMensajes] = useState<MensajeOrden[]>([]);
  const [chatText, setChatText] = useState('');
  const [chatError, setChatError] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);

  // Delivery state (seller)
  const [notaEntrega, setNotaEntrega] = useState('');
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [delivering, setDelivering] = useState(false);
  const [previewImage, setPreviewImage] = useState<string | null>(null);

  // Dispute state (buyer)
  const [showDisputeForm, setShowDisputeForm] = useState(false);
  const [motivoDisputa, setMotivoDisputa] = useState('');

  // Review state (buyer after completado)
  const [estrellas, setEstrellas] = useState(5);
  const [comentarioResena, setComentarioResena] = useState('');
  const [submittingAction, setSubmittingAction] = useState(false);
  const [actionError, setActionError] = useState('');
  const [liveNpStatus, setLiveNpStatus] = useState('');
  const [checkingNp, setCheckingNp] = useState(false);
  const [copiedNpKey, setCopiedNpKey] = useState<'addr' | 'amt' | null>(null);

  const chatEndRef = useRef<HTMLDivElement>(null);
  const knownMsgIdsRef = useRef<Set<string>>(new Set());
  const initialMsgLoadedRef = useRef(false);
  const confirmingNpRef = useRef(false);

  useEffect(() => {
    knownMsgIdsRef.current = new Set();
    initialMsgLoadedRef.current = false;
    confirmingNpRef.current = false;
    setLiveNpStatus('');
    setActionError('');
    setChatError('');

    if (!ordenId) {
      setOrden(null);
      setMensajes([]);
      return;
    }

    const unsubOrd = onSnapshot(
      doc(db, 'ordenes', ordenId),
      (snap) => {
        if (!snap.exists()) {
          setOrden(null);
          return;
        }
        const d = snap.data() as Record<string, unknown>;
        setOrden({
          id: snap.id,
          compradorId: String(d.compradorId || ''),
          compradorNombre: String(d.compradorNombre || 'Comprador'),
          vendedorId: String(d.vendedorId || ''),
          vendedorNombre: String(d.vendedorNombre || 'Vendedor'),
          ofertaId: String(d.ofertaId || ''),
          ofertaTitulo: String(d.ofertaTitulo || 'Orden'),
          juegoNombre: String(d.juegoNombre || ''),
          categoria: String(d.categoria || 'Monedas'),
          cantidad: Math.max(1, Number(d.cantidad ?? 1) || 1),
          precioSubtotalUSD: Number(d.precioSubtotalUSD ?? 0) || 0,
          comisionCompradorUSD: Number(d.comisionCompradorUSD ?? 0) || 0,
          comisionVendedorUSD: Number(d.comisionVendedorUSD ?? 0) || 0,
          montoNetoVendedorUSD: Number(d.montoNetoVendedorUSD ?? 0) || 0,
          totalPagadoUSD: Number(d.totalPagadoUSD ?? 0) || 0,
          tasaCOPSnapshot: Number(d.tasaCOPSnapshot ?? 4200) || 4200,
          metodoPago: (d.metodoPago as Orden['metodoPago']) || 'BINANCE_PAY_MANUAL',
          referenciaPago: String(d.referenciaPago || ''),
          referenciaPagoNorm: d.referenciaPagoNorm ? String(d.referenciaPagoNorm) : undefined,
          comprobantePagoUrl: String(d.comprobantePagoUrl || ''),
          nowpaymentsPaymentId: d.nowpaymentsPaymentId ? String(d.nowpaymentsPaymentId) : undefined,
          nowpaymentsAddress: d.nowpaymentsAddress ? String(d.nowpaymentsAddress) : undefined,
          nowpaymentsPayAmount:
            d.nowpaymentsPayAmount !== undefined ? Number(d.nowpaymentsPayAmount) : undefined,
          nowpaymentsPayCurrency: d.nowpaymentsPayCurrency
            ? String(d.nowpaymentsPayCurrency)
            : undefined,
          nowpaymentsStatus: d.nowpaymentsStatus ? String(d.nowpaymentsStatus) : undefined,
          estado: (d.estado as Orden['estado']) || 'verificando_pago',
          evidenciaEntregaUrl: String(d.evidenciaEntregaUrl || ''),
          notaEntrega: String(d.notaEntrega || ''),
          motivoDisputa: String(d.motivoDisputa || ''),
          resolucionAdmin: String(d.resolucionAdmin || ''),
          resenado: Boolean(d.resenado),
          createdAt: d.createdAt as Orden['createdAt'],
          updatedAt: d.updatedAt as Orden['updatedAt'],
        });
      },
      (err) => {
        console.error('Error cargando detalle de orden:', err);
      }
    );

    const unsubMsgs = onSnapshot(
      query(collection(db, 'ordenes', ordenId, 'mensajes'), orderBy('createdAt', 'asc'), limit(120)),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<MensajeOrden, 'id'>),
        }));
        if (initialMsgLoadedRef.current) {
          const hasIncoming = list.some(
            (m) => !knownMsgIdsRef.current.has(m.id) && m.autorId !== usuario.uid
          );
          if (hasIncoming) {
            playNotificationSound('message');
          }
        } else {
          initialMsgLoadedRef.current = true;
        }
        knownMsgIdsRef.current = new Set(list.map((m) => m.id));
        setMensajes(list);
        window.setTimeout(() => {
          chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        }, 60);
      },
      (err) => {
        console.error('Error cargando mensajes de orden:', err);
      }
    );

    return () => {
      unsubOrd();
      unsubMsgs();
    };
  }, [ordenId, usuario.uid]);

  const checkNowpaymentsOrder = useCallback(
    async (targetOrden: Orden) => {
      const paymentId = targetOrden.nowpaymentsPaymentId;
      const apiKey = (config?.nowpaymentsApiKey || DEFAULT_CONFIG.nowpaymentsApiKey).trim();
      if (!paymentId || !apiKey) return;

      setCheckingNp(true);
      try {
        const res = await fetch(`https://api.nowpayments.io/v1/payment/${paymentId}`, {
          method: 'GET',
          headers: { 'x-api-key': apiKey },
        });
        if (!res.ok) return;
        const data = (await res.json()) as { payment_status?: string };
        const nextStatus = String(data.payment_status || '').toLowerCase();
        if (!nextStatus) return;
        setLiveNpStatus(nextStatus);

        if (
          (nextStatus === 'finished' || nextStatus === 'confirmed') &&
          targetOrden.compradorId === usuario.uid &&
          !confirmingNpRef.current
        ) {
          confirmingNpRef.current = true;
          try {
            await runTransaction(db, async (tx) => {
              const ordRef = doc(db, 'ordenes', targetOrden.id);
              const sellerRef = doc(db, 'usuarios', targetOrden.vendedorId);
              const [ordSnap, sellerSnap] = await Promise.all([tx.get(ordRef), tx.get(sellerRef)]);
              if (!ordSnap.exists() || ordSnap.data().estado !== 'verificando_pago') {
                return;
              }
              if (!sellerSnap.exists()) {
                throw new Error('Vendedor no encontrado.');
              }
              const currentRetenido = Number(sellerSnap.data().saldoRetenido || 0);
              tx.update(ordRef, {
                estado: 'pagado_retenido',
                nowpaymentsStatus: nextStatus,
                resolucionAdmin:
                  'Pago verificado automáticamente vía NOWPayments. Saldo retenido en custodia Escrow.',
                updatedAt: serverTimestamp(),
              });
              tx.update(sellerRef, {
                saldoRetenido: Number((currentRetenido + targetOrden.montoNetoVendedorUSD).toFixed(4)),
                lastOrderId: targetOrden.id,
                updatedAt: serverTimestamp(),
              });
            });
            playNotificationSound('order');
          } catch (txErr) {
            confirmingNpRef.current = false;
            setActionError(
              txErr instanceof Error ? txErr.message : 'Error confirmando pago automático.'
            );
          }
        }
      } catch {
        // Retry on next interval
      } finally {
        setCheckingNp(false);
      }
    },
    [config.nowpaymentsApiKey, usuario.uid]
  );

  useEffect(() => {
    if (
      !orden ||
      orden.estado !== 'verificando_pago' ||
      orden.metodoPago !== 'NOWPAYMENTS_AUTO' ||
      !orden.nowpaymentsPaymentId ||
      orden.compradorId !== usuario.uid
    ) {
      return;
    }

    const timer = window.setInterval(() => {
      void checkNowpaymentsOrder(orden);
    }, 10000);

    return () => window.clearInterval(timer);
  }, [orden, usuario.uid, checkNowpaymentsOrder]);

  if (!ordenId || !orden) return null;

  const isBuyer = usuario.uid === orden.compradorId;
  const isSeller = usuario.uid === orden.vendedorId;
  const sellerOnline = Boolean(publicProfiles[orden.vendedorId]?.online);
  const buyerOnline = Boolean(publicProfiles[orden.compradorId]?.online);
  const counterpartyOnline = isBuyer ? sellerOnline : isSeller ? buyerOnline : sellerOnline;
  const counterpartyName = isBuyer ? orden.vendedorNombre : orden.compradorNombre;
  const isClosed =
    orden.estado === 'completado' ||
    orden.estado === 'reembolsado' ||
    orden.estado === 'pago_rechazado';
  const statusMeta = ESTADO_LABELS[orden?.estado] ?? {
    label: orden?.estado || 'En proceso',
    color: 'text-slate-300',
  };

  const handleCopyMessage = async (msgId: string, texto: string) => {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiedMsgId(msgId);
      setTimeout(() => {
        setCopiedMsgId((prev) => (prev === msgId ? null : prev));
      }, 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isClosed) return;
    const validation = validateChatMessage(chatText);
    if (!validation.valid) {
      setChatError(validation.reason || 'Mensaje no permitido.');
      return;
    }

    setChatError('');
    setSendingMsg(true);
    try {
      await addDoc(collection(db, 'ordenes', orden.id, 'mensajes'), {
        ordenId: orden.id,
        autorId: usuario.uid,
        autorNombre: usuario.displayName,
        autorRol: usuario.rol,
        texto: chatText.trim(),
        createdAt: serverTimestamp(),
      });
      setChatText('');
    } catch (err) {
      setChatError('No se pudo enviar el mensaje. Verifica que no incluya enlaces ni teléfonos.');
      console.error(err);
    } finally {
      setSendingMsg(false);
    }
  };

  const handleMarkDelivered = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSeller || orden.estado !== 'pagado_retenido') return;
    setActionError('');
    setDelivering(true);
    try {
      let evidenciaUrl = '';
      if (evidenceFile) {
        evidenciaUrl = await compressImageToBase64(evidenceFile);
      }

      await updateDoc(doc(db, 'ordenes', orden.id), {
        estado: 'entregado_por_vendedor',
        evidenciaEntregaUrl: evidenciaUrl,
        notaEntrega: notaEntrega.trim() || 'Artículo entregado dentro del juego.',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Error al marcar entrega.');
    } finally {
      setDelivering(false);
    }
  };

  const handleConfirmReception = async () => {
    if (!isBuyer || orden.estado !== 'entregado_por_vendedor') return;
    setActionError('');
    setSubmittingAction(true);
    try {
      const ordenRef = doc(db, 'ordenes', orden.id);
      const sellerRef = doc(db, 'usuarios', orden.vendedorId);
      const sellerPublicRef = doc(db, 'perfiles_publicos', orden.vendedorId);
      const ingresoRef = doc(db, 'ingresos_admin', orden.id);

      await runTransaction(db, async (tx) => {
        const [ordSnap, sellerSnap, pubSnap] = await Promise.all([
          tx.get(ordenRef),
          tx.get(sellerRef),
          tx.get(sellerPublicRef),
        ]);

        if (!ordSnap.exists() || ordSnap.data().estado !== 'entregado_por_vendedor') {
          throw new Error('La orden no está lista para confirmar recepción.');
        }
        if (!sellerSnap.exists()) {
          throw new Error('Cuenta de vendedor no encontrada.');
        }

        const sellerData = sellerSnap.data();
        const newRetenido = Math.max(
          0,
          Number((Number(sellerData.saldoRetenido || 0) - orden.montoNetoVendedorUSD).toFixed(4))
        );
        const newDisponible = Number(
          (Number(sellerData.saldoDisponible || 0) + orden.montoNetoVendedorUSD).toFixed(4)
        );
        const nextSales = Number(sellerData.ventasCompletadas || 0) + 1;

        tx.update(ordenRef, {
          estado: 'completado',
          updatedAt: serverTimestamp(),
        });

        tx.update(sellerRef, {
          saldoRetenido: newRetenido,
          saldoDisponible: newDisponible,
          ventasCompletadas: nextSales,
          lastOrderId: orden.id,
          updatedAt: serverTimestamp(),
        });

        if (pubSnap.exists()) {
          tx.update(sellerPublicRef, {
            ventasCompletadas: Number(pubSnap.data().ventasCompletadas || 0) + 1,
            lastOrderId: orden.id,
            updatedAt: serverTimestamp(),
          });
        }

        tx.set(ingresoRef, {
          ordenId: orden.id,
          vendedorId: orden.vendedorId,
          compradorId: orden.compradorId,
          comisionCompradorUSD: orden.comisionCompradorUSD,
          comisionVendedorUSD: orden.comisionVendedorUSD,
          totalGananciaUSD: Number(
            (orden.comisionCompradorUSD + orden.comisionVendedorUSD).toFixed(4)
          ),
          createdAt: serverTimestamp(),
        });
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Error liberando fondos Escrow.');
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleOpenDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isBuyer || motivoDisputa.trim().length < 5) {
      setActionError('Describe el problema con al menos 5 caracteres.');
      return;
    }
    setActionError('');
    setSubmittingAction(true);
    try {
      await updateDoc(doc(db, 'ordenes', orden.id), {
        estado: 'en_disputa',
        motivoDisputa: motivoDisputa.trim(),
        updatedAt: serverTimestamp(),
      });
      setShowDisputeForm(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo abrir la disputa.');
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isBuyer || orden.estado !== 'completado' || orden.resenado) return;
    if (comentarioResena.trim().length < 2) {
      setActionError('Escribe un comentario breve para tu calificación.');
      return;
    }

    setActionError('');
    setSubmittingAction(true);
    try {
      const ordenRef = doc(db, 'ordenes', orden.id);
      const resenaRef = doc(db, 'resenas', orden.id);
      const sellerRef = doc(db, 'usuarios', orden.vendedorId);
      const pubRef = doc(db, 'perfiles_publicos', orden.vendedorId);

      await runTransaction(db, async (tx) => {
        const [sellerSnap, pubSnap] = await Promise.all([tx.get(sellerRef), tx.get(pubRef)]);
        if (!sellerSnap.exists()) throw new Error('Vendedor no encontrado.');

        const prevAvg = Number(sellerSnap.data().calificacionPromedio || 0);
        const prevCount = Number(sellerSnap.data().totalResenas || 0);
        const nextCount = prevCount + 1;
        const nextAvg = Number(((prevAvg * prevCount + estrellas) / nextCount).toFixed(2));

        tx.set(resenaRef, {
          ordenId: orden.id,
          ofertaId: orden.ofertaId,
          vendedorId: orden.vendedorId,
          compradorId: usuario.uid,
          compradorNombre: usuario.displayName,
          estrellas,
          comentario: comentarioResena.trim(),
          createdAt: serverTimestamp(),
        });

        tx.update(ordenRef, {
          resenado: true,
          updatedAt: serverTimestamp(),
        });

        tx.update(sellerRef, {
          calificacionPromedio: nextAvg,
          totalResenas: nextCount,
          lastOrderId: orden.id,
          updatedAt: serverTimestamp(),
        });

        if (pubSnap.exists()) {
          tx.update(pubRef, {
            calificacionPromedio: nextAvg,
            totalResenas: nextCount,
            lastOrderId: orden.id,
            updatedAt: serverTimestamp(),
          });
        }
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Error guardando calificación.');
    } finally {
      setSubmittingAction(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-black/85 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto">
      <div className="w-full max-w-4xl bg-[#111722] border border-white/10 rounded-xl overflow-hidden my-4 sm:my-6 grid grid-cols-1 lg:grid-cols-12">
        {/* Left: Escrow Order State & Actions */}
        <div className="lg:col-span-6 p-5 sm:p-6 space-y-5 border-b lg:border-b-0 lg:border-r border-white/10">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-mono-tabular text-slate-400">Orden #{orden.id}</div>
              <h2 className="text-lg font-bold text-white mt-0.5">{orden.ofertaTitulo}</h2>
              <p className={`text-xs font-semibold mt-1 ${statusMeta.color}`}>{statusMeta.label}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs bg-[#090D12] p-4 rounded-lg border border-white/5">
            <div>
              <span className="text-slate-500 block">Juego / Categoría</span>
              <span className="text-slate-200 font-medium">
                {orden.juegoNombre} · {orden.categoria}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Total pagado</span>
              <span className="text-[#F0B90B] font-mono-tabular font-bold">
                {Number(orden?.totalPagadoUSD ?? 0).toFixed(2)} USDT
              </span>
              <span className="block text-[11px] text-slate-400 font-mono-tabular">
                {formatMoney(
                  fromUSD(Number(orden?.totalPagadoUSD ?? 0), currency, config?.tasaCOP ?? 4200),
                  currency
                )}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Comprador</span>
              <span className="inline-flex items-center gap-1.5 text-slate-200 font-medium">
                {buyerOnline && (
                  <span
                    className="w-2 h-2 rounded-full bg-emerald-400 shrink-0"
                    title="En línea"
                  />
                )}
                {orden.compradorNombre}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Vendedor</span>
              <span className="inline-flex items-center gap-1.5 text-slate-200 font-medium">
                {sellerOnline && (
                  <span
                    className="w-2 h-2 rounded-full bg-emerald-400 shrink-0"
                    title="En línea"
                  />
                )}
                {orden.vendedorNombre}
              </span>
            </div>
            <div className="col-span-2 pt-2 border-t border-white/5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">
                  Ref. pago:{' '}
                  <span className="font-mono-tabular text-slate-200">{orden.referenciaPago}</span>
                </span>
                {(isBuyer || usuario.rol === 'superadmin') &&
                  orden.comprobantePagoUrl &&
                  orden.comprobantePagoUrl !== 'nowpayments_auto' && (
                    <button
                      type="button"
                      onClick={() => setPreviewImage(orden.comprobantePagoUrl)}
                      className="text-emerald-400 hover:underline shrink-0 cursor-pointer"
                    >
                      Ampliar comprobante
                    </button>
                  )}
              </div>
              {(isBuyer || usuario.rol === 'superadmin') &&
                orden.comprobantePagoUrl &&
                orden.comprobantePagoUrl !== 'nowpayments_auto' && (
                  <button
                    type="button"
                    onClick={() => setPreviewImage(orden.comprobantePagoUrl)}
                    className="block w-full rounded-lg overflow-hidden border border-white/10 bg-[#111722] cursor-pointer"
                  >
                    <img
                      src={orden.comprobantePagoUrl}
                      alt={`Comprobante de pago orden ${orden.id}`}
                      className="w-full h-28 object-contain"
                    />
                  </button>
                )}
            </div>
          </div>

          {orden.estado === 'verificando_pago' &&
            (orden.metodoPago === 'NOWPAYMENTS_AUTO' && orden.nowpaymentsAddress ? (
              <div className="p-4 rounded-lg bg-[#090D12] border border-emerald-500/30 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#F0B90B]">
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>
                      NOWPayments ({liveNpStatus || orden.nowpaymentsStatus || 'waiting'})
                    </span>
                  </div>
                  {isBuyer && (
                    <button
                      type="button"
                      disabled={checkingNp}
                      onClick={() => void checkNowpaymentsOrder(orden)}
                      className="inline-flex items-center gap-1 text-[11px] text-emerald-400 hover:underline cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${checkingNp ? 'animate-spin' : ''}`} />
                      Verificar
                    </button>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row items-center gap-3.5">
                  <div className="bg-white p-2 rounded-lg shrink-0">
                    <QRCodeSVG value={orden.nowpaymentsAddress} size={110} level="M" />
                  </div>
                  <div className="flex-1 w-full space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2 bg-[#111722] px-2.5 py-1.5 rounded border border-white/10">
                      <span className="font-mono-tabular font-semibold text-[#F0B90B]">
                        {orden.nowpaymentsPayAmount ?? orden.totalPagadoUSD}{' '}
                        {(orden.nowpaymentsPayCurrency || 'usdtbsc').toUpperCase()}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(
                            String(orden.nowpaymentsPayAmount ?? orden.totalPagadoUSD)
                          );
                          setCopiedNpKey('amt');
                          setTimeout(() => setCopiedNpKey(null), 1500);
                        }}
                        className="text-[11px] text-emerald-400 hover:underline cursor-pointer"
                      >
                        {copiedNpKey === 'amt' ? 'Copiado' : 'Copiar monto'}
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-2 bg-[#111722] px-2.5 py-1.5 rounded border border-white/10">
                      <span className="font-mono-tabular text-[11px] text-slate-200 break-all">
                        {orden.nowpaymentsAddress}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(orden.nowpaymentsAddress || '');
                          setCopiedNpKey('addr');
                          setTimeout(() => setCopiedNpKey(null), 1500);
                        }}
                        className="text-[11px] text-emerald-400 hover:underline shrink-0 cursor-pointer"
                      >
                        {copiedNpKey === 'addr' ? 'Copiado' : 'Copiar'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-start gap-3">
                <Clock className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <div className="text-xs text-slate-200 space-y-1">
                  <div className="font-semibold text-amber-300">Pago en verificación</div>
                  <p>
                    El SuperAdmin está validando el comprobante de pago. Cuando se apruebe, el
                    saldo pasará a Escrow y el vendedor podrá entregar el pedido.
                  </p>
                </div>
              </div>
            ))}

          {orden.estado === 'entregado_por_vendedor' && (
            <div className="p-4 rounded-lg bg-emerald-500/10 border border-emerald-500/25 space-y-2">
              <div className="text-xs font-semibold text-emerald-300">
                Respaldo de entrega del vendedor
              </div>
              <p className="text-xs text-slate-200">{orden.notaEntrega}</p>
              {orden.evidenciaEntregaUrl && (
                <button
                  type="button"
                  onClick={() => setPreviewImage(orden.evidenciaEntregaUrl)}
                  className="block w-full rounded-lg overflow-hidden border border-emerald-500/25 bg-[#090D12] cursor-pointer text-left"
                >
                  <img
                    src={orden.evidenciaEntregaUrl}
                    alt={`Captura de entrega orden ${orden.id}`}
                    className="w-full h-36 object-contain"
                  />
                  <span className="block px-2.5 py-1.5 text-[11px] text-emerald-400 border-t border-white/5">
                    Toca para ampliar captura de entrega
                  </span>
                </button>
              )}
            </div>
          )}

          {orden.estado === 'en_disputa' && (
            <div className="p-4 rounded-lg bg-rose-500/10 border border-rose-500/30 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-300">
                <ShieldAlert className="w-4 h-4" />
                Disputa abierta — Fondos congelados en Escrow
              </div>
              <p className="text-xs text-slate-300">{orden.motivoDisputa}</p>
            </div>
          )}

          {orden.resolucionAdmin && (
            <div className="p-4 rounded-lg bg-[#090D12] border border-white/10 text-xs text-slate-300">
              <span className="text-slate-400 font-semibold block mb-1">Resolución SuperAdmin:</span>
              {orden.resolucionAdmin}
            </div>
          )}

          {actionError && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              {actionError}
            </div>
          )}

          {/* Seller action: mark as delivered (only once payment is verified -> pagado_retenido) */}
          {isSeller && orden.estado === 'pagado_retenido' && (
            <form onSubmit={handleMarkDelivered} className="space-y-3 pt-2 border-t border-white/10">
              <h3 className="text-sm font-semibold text-white">Entregar pedido</h3>
              <textarea
                rows={2}
                value={notaEntrega}
                onChange={(e) => setNotaEntrega(e.target.value)}
                placeholder="Detalles de la entrega dentro del juego (ID, servidor, hora)..."
                className="w-full p-2.5 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
              />
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer bg-[#090D12] border border-dashed border-white/20 rounded-lg p-3 hover:border-emerald-500/50">
                <Upload className="w-4 h-4 text-emerald-400 shrink-0" />
                <span className="truncate">
                  {evidenceFile ? evidenceFile.name : 'Subir captura de respaldo (opcional)'}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    const file = e.target.files?.[0] || null;
                    if (file && !isImageFile(file)) {
                      e.target.value = '';
                      setEvidenceFile(null);
                      setActionError(
                        'Archivo no válido: la captura de respaldo debe ser una imagen (PNG, JPG o WEBP).'
                      );
                      return;
                    }
                    setActionError('');
                    setEvidenceFile(file);
                  }}
                  className="hidden"
                />
              </label>
              <button
                type="submit"
                disabled={delivering}
                className="w-full py-2.5 px-4 rounded-lg bg-emerald-500 text-slate-950 font-bold text-xs hover:bg-emerald-400 transition-colors disabled:opacity-60 cursor-pointer"
              >
                {delivering ? 'Procesando captura...' : 'Marcar como Entregado'}
              </button>
            </form>
          )}

          {/* Buyer actions: Confirm reception or Report problem */}
          {isBuyer && (orden.estado === 'pagado_retenido' || orden.estado === 'entregado_por_vendedor') && (
            <div className="space-y-2.5 pt-2 border-t border-white/10">
              {orden.estado === 'entregado_por_vendedor' && (
                <button
                  type="button"
                  disabled={submittingAction}
                  onClick={handleConfirmReception}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-emerald-500 text-slate-950 font-bold text-xs hover:bg-emerald-400 transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {submittingAction ? 'Liberando Escrow...' : 'Confirmar Recepción y Liberar Pago'}
                </button>
              )}

              {!showDisputeForm ? (
                <button
                  type="button"
                  onClick={() => setShowDisputeForm(true)}
                  className="w-full flex items-center justify-center gap-2 py-2 px-4 rounded-lg border border-rose-500/30 text-rose-300 text-xs font-medium hover:bg-rose-500/10 transition-colors cursor-pointer"
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Reportar Problema (Abrir Disputa)
                </button>
              ) : (
                <form onSubmit={handleOpenDispute} className="space-y-2 bg-[#090D12] p-3 rounded-lg border border-rose-500/30">
                  <textarea
                    rows={2}
                    required
                    minLength={5}
                    value={motivoDisputa}
                    onChange={(e) => setMotivoDisputa(e.target.value)}
                    placeholder="Explica el inconveniente para congelar el saldo Escrow..."
                    className="w-full p-2 rounded-md bg-[#111722] border border-white/10 text-xs text-white focus:outline-none"
                  />
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={submittingAction}
                      className="flex-1 py-2 rounded-md bg-rose-500 text-white text-xs font-semibold hover:bg-rose-400 cursor-pointer"
                    >
                      Enviar Disputa
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowDisputeForm(false)}
                      className="px-3 py-2 rounded-md bg-white/5 text-slate-300 text-xs cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* Buyer rating after completion */}
          {isBuyer && orden.estado === 'completado' && !orden.resenado && (
            <form onSubmit={handleSubmitReview} className="space-y-3 pt-3 border-t border-white/10">
              <div className="text-sm font-semibold text-white">Califica tu experiencia</div>
              <div className="flex items-center gap-1.5">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setEstrellas(star)}
                    className="p-1 cursor-pointer"
                  >
                    <Star
                      className={`w-5 h-5 ${
                        star <= estrellas ? 'fill-[#F0B90B] text-[#F0B90B]' : 'text-slate-600'
                      }`}
                    />
                  </button>
                ))}
              </div>
              <input
                type="text"
                required
                minLength={2}
                maxLength={500}
                value={comentarioResena}
                onChange={(e) => setComentarioResena(e.target.value)}
                placeholder="Entrega rápida y confiable..."
                className="w-full px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white focus:outline-none focus:border-[#F0B90B]"
              />
              <button
                type="submit"
                disabled={submittingAction}
                className="w-full py-2 px-4 rounded-lg bg-[#F0B90B] text-slate-950 font-bold text-xs hover:bg-[#f5c531] cursor-pointer"
              >
                Publicar Calificación
              </button>
            </form>
          )}
        </div>

        {/* Right: Real-time Anti-Leak Chat */}
        <div className="lg:col-span-6 flex flex-col h-[440px] lg:h-[540px] bg-[#090D12]">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/10 bg-[#111722]">
            <div>
              <div className="flex items-center gap-2.5">
                <h3 className="text-sm font-semibold text-white">Chat seguro de la orden</h3>
                {counterpartyOnline && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-emerald-400 font-medium">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                    {counterpartyName} en línea
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400">
                Enlaces externos y teléfonos bloqueados automáticamente.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar"
              className="hidden lg:inline-flex p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {mensajes.length === 0 && (
              <div className="text-center text-xs text-slate-500 py-10">
                Coordina aquí la entrega dentro del juego. Todo queda registrado para tu protección.
              </div>
            )}
            {mensajes.map((m) => {
              const mine = m.autorId === usuario.uid;
              const authorOnline = Boolean(publicProfiles[m.autorId]?.online);
              const isCopied = copiedMsgId === m.id;
              return (
                <div key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                  <div className="flex items-center gap-1.5 text-[10px] text-slate-500 mb-1">
                    {authorOnline && (
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" title="En línea" />
                    )}
                    <span>
                      {m.autorNombre} · {m.autorRol}
                    </span>
                  </div>
                  <div
                    className={`max-w-[85%] px-3.5 py-2 rounded-xl text-xs leading-relaxed break-words ${
                      mine
                        ? 'bg-emerald-500/20 border border-emerald-500/30 text-emerald-100'
                        : 'bg-[#161E2E] border border-white/10 text-slate-200'
                    }`}
                  >
                    {m.texto}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopyMessage(m.id, m.texto)}
                    className="mt-1 inline-flex items-center gap-1 text-[10px] text-slate-400 hover:text-emerald-300 transition-colors cursor-pointer"
                  >
                    {isCopied ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" />
                        <span className="text-emerald-400">Copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copiar texto</span>
                      </>
                    )}
                  </button>
                </div>
              );
            })}
            <div ref={chatEndRef} />
          </div>

          {isClosed ? (
            <div className="p-3.5 border-t border-white/10 bg-[#111722] flex items-center justify-center gap-2 text-xs text-slate-400">
              <Lock className="w-3.5 h-3.5" />
              <span>Chat cerrado permanentemente porque la orden finalizó.</span>
            </div>
          ) : (
            <form onSubmit={handleSendMessage} className="p-3.5 border-t border-white/10 bg-[#111722] space-y-2">
              {chatError && (
                <div className="text-[11px] text-rose-400 bg-rose-500/10 px-2.5 py-1.5 rounded border border-rose-500/20">
                  {chatError}
                </div>
              )}
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={800}
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                  placeholder="Escribe un mensaje (sin links ni teléfonos)..."
                  className="flex-1 px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                />
                <button
                  type="submit"
                  disabled={sendingMsg || !chatText.trim()}
                  className="p-2.5 rounded-lg bg-emerald-500 text-slate-950 hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
                  aria-label="Enviar"
                >
                  <Send className="w-4 h-4" />
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      {previewImage && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-4"
          onClick={() => setPreviewImage(null)}
        >
          <div
            className="relative max-w-3xl w-full bg-[#111722] border border-white/15 rounded-xl p-3"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setPreviewImage(null)}
              aria-label="Cerrar imagen"
              className="absolute top-3 right-3 p-1.5 rounded-lg bg-black/70 text-white hover:bg-black cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <img
              src={previewImage}
              alt="Vista ampliada"
              className="w-full max-h-[80vh] object-contain rounded-lg"
            />
          </div>
        </div>
      )}
    </div>
  );
}
