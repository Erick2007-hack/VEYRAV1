import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  increment,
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
  Download,
  Loader2,
  Lock,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Star,
  Timer,
  Upload,
  X,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { auth, db } from '../firebase';
import type {
  ConfiguracionGeneral,
  MensajeOrden,
  Moneda,
  Orden,
  PerfilPublico,
  Usuario,
} from '../types';
import { createAuditLogId, setAuditLogInTransaction } from '../utils/auditLog';
import { getLiveChatScamWarning, validateChatMessage } from '../utils/chatFilter';
import { formatMoney, fromUSD } from '../utils/currency';
import { DEFAULT_CONFIG } from '../utils/defaultCatalog';
import { completeOrderEscrowTransaction } from '../utils/escrowCompletion';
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
  pendiente_pago: { label: 'Pendiente de Pago · Esperando Wallet', color: 'text-amber-300' },
  verificando_pago: { label: 'Verificando Pago · Revisión SuperAdmin', color: 'text-amber-300' },
  pagado_retenido: { label: 'Pagado · Escrow retenido', color: 'text-[#F0B90B]' },
  entregado_por_vendedor: { label: 'Entregado · Pendiente de confirmar', color: 'text-emerald-400' },
  completado: { label: 'Completado · Fondos liberados', color: 'text-emerald-400' },
  en_disputa: { label: 'En Disputa · Revisión SuperAdmin', color: 'text-rose-400' },
  reembolsado: { label: 'Reembolsado al comprador', color: 'text-slate-400' },
  pago_rechazado: { label: 'Pago Rechazado · Comprobante inválido', color: 'text-rose-400' },
};

function formatCountdown(msRemaining: number): string {
  const totalSec = Math.max(0, Math.floor(msRemaining / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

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

  // Review & confirmation guard state
  const [estrellas, setEstrellas] = useState(5);
  const [comentarioResena, setComentarioResena] = useState('');
  const [submittingAction, setSubmittingAction] = useState(false);
  const [confirmStepOpen, setConfirmStepOpen] = useState(false);
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [actionError, setActionError] = useState('');
  const [liveNpStatus, setLiveNpStatus] = useState('');
  const [checkingNp, setCheckingNp] = useState(false);
  const [copiedNpKey, setCopiedNpKey] = useState<'addr' | 'amt' | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const chatEndRef = useRef<HTMLDivElement>(null);
  const knownMsgIdsRef = useRef<Set<string>>(new Set());
  const initialMsgLoadedRef = useRef(false);
  const confirmingNpRef = useRef(false);

  const escrowHours = Math.max(
    1,
    Math.floor(Number(config?.tiempoLiberacionEscrowHoras ?? DEFAULT_CONFIG.tiempoLiberacionEscrowHoras) || 12)
  );

  // Live 1s clock for the 12-hour Escrow release countdown
  useEffect(() => {
    if (!orden || orden.estado !== 'entregado_por_vendedor') return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [orden?.id, orden?.estado]);

  useEffect(() => {
    knownMsgIdsRef.current = new Set();
    initialMsgLoadedRef.current = false;
    confirmingNpRef.current = false;
    setLiveNpStatus('');
    setActionError('');
    setChatError('');
    setConfirmStepOpen(false);
    setConfirmChecked(false);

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
          pagadoAt: d.pagadoAt as Orden['pagadoAt'],
          entregadoAt: d.entregadoAt as Orden['entregadoAt'],
          completadoAt: d.completadoAt as Orden['completadoAt'],
          tiempoEntregaRealMin:
            d.tiempoEntregaRealMin !== undefined ? Number(d.tiempoEntregaRealMin) : undefined,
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
              const ordSnap = await tx.get(ordRef);
              if (!ordSnap.exists() || ordSnap.data().estado !== 'verificando_pago') {
                return;
              }
              tx.update(ordRef, {
                estado: 'pagado_retenido',
                nowpaymentsStatus: nextStatus,
                pagadoAt: serverTimestamp(),
                resolucionAdmin:
                  'Pago verificado automáticamente vía NOWPayments. Saldo retenido en custodia Escrow.',
                updatedAt: serverTimestamp(),
              });
              tx.update(sellerRef, {
                saldoRetenido: increment(targetOrden.montoNetoVendedorUSD),
                lastOrderId: targetOrden.id,
                updatedAt: serverTimestamp(),
              });

              setAuditLogInTransaction(
                tx,
                {
                  tipo: 'PAGO_APROBADO',
                  referenciaId: targetOrden.id,
                  actorUid: usuario.uid,
                  actorNombre: usuario.displayName,
                  targetUid: targetOrden.vendedorId,
                  montoUSD: targetOrden.totalPagadoUSD,
                  detalle: `Autopago NOWPayments confirmado (${nextStatus}).`,
                },
                createAuditLogId(`pay_${targetOrden.id.slice(-8)}`)
              );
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
    [config.nowpaymentsApiKey, usuario.displayName, usuario.uid]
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

  const liveChatWarning = useMemo(() => getLiveChatScamWarning(chatText), [chatText]);

  const escrowCountdown = useMemo(() => {
    if (!orden || orden.estado !== 'entregado_por_vendedor') return null;
    const deliveredAtMs =
      orden.entregadoAt?.toMillis?.() ?? orden.updatedAt?.toMillis?.() ?? null;
    if (!deliveredAtMs) return null;
    const releaseAtMs = deliveredAtMs + escrowHours * 3600 * 1000;
    const remainingMs = releaseAtMs - nowMs;
    return {
      remainingMs,
      canAutoRelease: remainingMs <= 0 && Boolean(orden.entregadoAt),
      formatted: formatCountdown(remainingMs),
    };
  }, [orden, escrowHours, nowMs]);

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
      setChatError('No se pudo enviar el mensaje. Verifica que no incluya enlaces ni palabras bloqueadas.');
      console.error(err);
    } finally {
      setSendingMsg(false);
    }
  };

  const handleGeneratePendingWallet = async () => {
    if (!isBuyer || orden.estado !== 'pendiente_pago') return;
    const currentUser = auth.currentUser;
    if (!currentUser) {
      setActionError('Tu sesión expiró. Inicia sesión nuevamente para generar la wallet.');
      return;
    }
    const apiKey = (config?.nowpaymentsApiKey || DEFAULT_CONFIG.nowpaymentsApiKey).trim();
    const activeNetwork = (config?.preferredNetwork || 'usdtbsc').trim().toLowerCase();
    if (!apiKey) {
      setActionError('La pasarela automática NOWPayments no está configurada.');
      return;
    }

    setActionError('');
    setCheckingNp(true);
    try {
      const priceAmountUSD = Number(Number(orden.totalPagadoUSD || 0).toFixed(2));
      const npRes = await fetch('https://api.nowpayments.io/v1/payment', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
        },
        body: JSON.stringify({
          price_amount: priceAmountUSD,
          price_currency: 'usd',
          pay_currency: activeNetwork,
          order_id: orden.id,
          order_description: `${orden.ofertaTitulo} x${orden.cantidad}`.slice(0, 120),
        }),
      });

      const rawText = await npRes.text();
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
        npData = rawText ? (JSON.parse(rawText) as typeof npData) : {};
      } catch {
        npData = {};
      }

      if (!npRes.ok || !npData.payment_id || !npData.pay_address) {
        const detail =
          npData.message || npData.error || rawText || `Error HTTP ${npRes.status}`;
        throw new Error(`No se pudo generar la wallet en NOWPayments: ${detail}`);
      }

      const paymentIdStr = String(npData.payment_id);
      const safeRef =
        paymentIdStr.length >= 4 ? paymentIdStr.slice(0, 128) : `np_${paymentIdStr}`;

      await updateDoc(doc(db, 'ordenes', orden.id), {
        estado: 'verificando_pago',
        referenciaPago: safeRef,
        nowpaymentsPaymentId: paymentIdStr,
        nowpaymentsAddress: String(npData.pay_address),
        nowpaymentsPayAmount: Number(npData.pay_amount) || priceAmountUSD,
        nowpaymentsPayCurrency: String(npData.pay_currency || activeNetwork).toLowerCase(),
        nowpaymentsStatus: String(npData.payment_status || 'waiting').toLowerCase(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Error generando la wallet de pago USDT.'
      );
    } finally {
      setCheckingNp(false);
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
        entregadoAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Error al marcar entrega.');
    } finally {
      setDelivering(false);
    }
  };

  const handleConfirmReception = async (isAuto12h = false) => {
    if (orden.estado !== 'entregado_por_vendedor') return;
    if (!isAuto12h && !isBuyer) return;
    if (isAuto12h && !isSeller) return;
    setActionError('');
    setSubmittingAction(true);
    try {
      await completeOrderEscrowTransaction({
        orden,
        actorUid: usuario.uid,
        actorNombre: usuario.displayName,
        config,
        reasonLabel: isAuto12h
          ? `Liberación automática tras ${escrowHours}h sin disputa`
          : 'Confirmación de recepción por el comprador',
        resolucionAdmin: isAuto12h
          ? `Escrow liberado automáticamente al cumplirse ${escrowHours} horas tras la entrega sin disputa.`
          : undefined,
      });
      setConfirmStepOpen(false);
      setConfirmChecked(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Error liberando fondos Escrow.');
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleDownloadReceipt = () => {
    const localFormatted = formatMoney(
      fromUSD(Number(orden?.totalPagadoUSD ?? 0), currency, config?.tasaCOP ?? 4200),
      currency
    );
    const createdStr = orden.createdAt?.toDate?.()?.toLocaleString?.() || 'Registrado';
    const completedStr = orden.completadoAt?.toDate?.()?.toLocaleString?.() || 'Completado';
    const lines = [
      '====================================================',
      '        VEYRA MARKETPLACE · COMPROBANTE ESCROW      ',
      '====================================================',
      `Orden ID          : ${orden.id}`,
      `Estado Final      : COMPLETADO · ESCROW LIBERADO`,
      `Juego / Categoría : ${orden.juegoNombre} · ${orden.categoria}`,
      `Oferta            : ${orden.ofertaTitulo}`,
      `Cantidad          : ${orden.cantidad}`,
      `Total Pagado      : ${Number(orden.totalPagadoUSD ?? 0).toFixed(2)} USDT (${localFormatted})`,
      `Método de Pago    : ${orden.metodoPago}`,
      `Referencia Pago   : ${orden.referenciaPago}`,
      `Comprador         : ${orden.compradorNombre}`,
      `Vendedor          : ${orden.vendedorNombre}`,
      `Fecha Creación    : ${createdStr}`,
      `Fecha Liberación  : ${completedStr}`,
      ...(orden.tiempoEntregaRealMin !== undefined
        ? [`Entrega Real      : ${orden.tiempoEntregaRealMin} min`]
        : []),
      '====================================================',
      'Comprobante generado automáticamente por Veyra.',
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `veyra_comprobante_${orden.id.slice(-8)}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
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
      const reason = motivoDisputa.trim();
      await runTransaction(db, async (tx) => {
        tx.update(doc(db, 'ordenes', orden.id), {
          estado: 'en_disputa',
          motivoDisputa: reason,
          updatedAt: serverTimestamp(),
        });
        setAuditLogInTransaction(
          tx,
          {
            tipo: 'DISPUTA_ABIERTA',
            referenciaId: orden.id,
            actorUid: usuario.uid,
            actorNombre: usuario.displayName,
            targetUid: orden.vendedorId,
            montoUSD: orden.montoNetoVendedorUSD,
            detalle: `Disputa abierta por comprador: ${reason.slice(0, 260)}`,
          },
          `disp_${orden.id}`
        );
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
        const pubSnap = await tx.get(pubRef);
        const prevAvg = Number(pubSnap.exists() ? pubSnap.data().calificacionPromedio || 0 : 0);
        const prevCount = Number(pubSnap.exists() ? pubSnap.data().totalResenas || 0 : 0);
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
          totalResenas: increment(1),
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

          {/* 4-Stage Visual Escrow Progress Timeline */}
          {(() => {
            const steps = ['Pago', 'Escrow', 'Entrega', 'Completado'];
            const isException =
              orden.estado === 'en_disputa' ||
              orden.estado === 'reembolsado' ||
              orden.estado === 'pago_rechazado';
            const activeIndex =
              orden.estado === 'pendiente_pago' || orden.estado === 'verificando_pago'
                ? 0
                : orden.estado === 'pagado_retenido'
                ? 1
                : orden.estado === 'entregado_por_vendedor'
                ? 2
                : orden.estado === 'completado'
                ? 4
                : 1;
            return (
              <div className="bg-[#090D12] border border-white/10 rounded-lg p-3 space-y-2">
                <div className="grid grid-cols-4 gap-1.5">
                  {steps.map((stepLabel, idx) => {
                    const done = !isException && activeIndex > idx;
                    const current = !isException && activeIndex === idx;
                    return (
                      <div key={stepLabel} className="space-y-1">
                        <div
                          className={`h-1.5 rounded-sm transition-colors ${
                            isException
                              ? idx <= 1
                                ? 'bg-rose-500/70'
                                : 'bg-white/10'
                              : done
                              ? 'bg-emerald-500'
                              : current
                              ? 'bg-[#F0B90B]'
                              : 'bg-white/10'
                          }`}
                        />
                        <div
                          className={`text-[10px] font-medium truncate ${
                            isException && idx <= 1
                              ? 'text-rose-300'
                              : done
                              ? 'text-emerald-400'
                              : current
                              ? 'text-[#F0B90B]'
                              : 'text-slate-500'
                          }`}
                        >
                          {idx + 1}. {stepLabel}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}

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

          {orden.estado === 'pendiente_pago' && (
            <div className="p-4 rounded-lg bg-amber-500/10 border border-amber-500/30 space-y-3">
              <div className="flex items-start gap-3">
                <Clock className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <div className="text-xs text-slate-200 space-y-1">
                  <div className="font-semibold text-amber-300">Orden creada · Pendiente de Pago</div>
                  <p>
                    Tu orden ya fue registrada. Genera la dirección USDT para completar el depósito
                    y activar la custodia Escrow.
                  </p>
                </div>
              </div>
              {isBuyer && orden.metodoPago === 'NOWPAYMENTS_AUTO' && (
                <button
                  type="button"
                  disabled={checkingNp}
                  onClick={() => void handleGeneratePendingWallet()}
                  className="w-full py-2 px-3 rounded-lg bg-emerald-500 text-slate-950 font-bold text-xs hover:bg-emerald-400 disabled:opacity-60 cursor-pointer"
                >
                  {checkingNp ? 'Generando Wallet USDT...' : 'Generar Wallet / Pagar ahora'}
                </button>
              )}
            </div>
          )}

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
            <div className="p-4 rounded-lg bg-emerald-500/10 border border-emerald-500/25 space-y-3">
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

              {/* 12-hour Escrow Release Clock */}
              {escrowCountdown && (
                <div className="p-3 rounded-lg bg-[#090D12] border border-white/10 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 text-slate-300">
                      <Timer className="w-3.5 h-3.5 text-[#F0B90B]" />
                      Reloj de liberación Escrow ({escrowHours}h)
                    </span>
                    <span className="font-mono-tabular font-bold text-[#F0B90B]">
                      {escrowCountdown.canAutoRelease ? '00:00:00 · Listo' : escrowCountdown.formatted}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Si no se abre disputa dentro de {escrowHours} horas desde la entrega, los fondos
                    se liberan automáticamente al vendedor.
                  </p>
                  {isSeller && escrowCountdown.canAutoRelease && (
                    <button
                      type="button"
                      disabled={submittingAction}
                      onClick={() => void handleConfirmReception(true)}
                      className="w-full py-2 px-3 rounded-lg bg-emerald-500 text-slate-950 font-bold text-xs hover:bg-emerald-400 disabled:opacity-60 cursor-pointer"
                    >
                      {submittingAction
                        ? 'Liberando Escrow...'
                        : 'Liberar Escrow Automático (plazo cumplido)'}
                    </button>
                  )}
                </div>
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
              <span className="text-slate-400 font-semibold block mb-1">Resolución / Escrow:</span>
              {orden.resolucionAdmin}
            </div>
          )}

          {orden.estado === 'completado' && (
            <button
              type="button"
              onClick={handleDownloadReceipt}
              className="w-full flex items-center justify-center gap-2 py-2 px-4 rounded-lg bg-[#090D12] border border-emerald-500/30 text-emerald-300 text-xs font-semibold hover:bg-emerald-500/10 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Descargar Comprobante Escrow (.txt)
            </button>
          )}

          {actionError && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              {actionError}
            </div>
          )}

          {/* Seller action: mark as delivered */}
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
              {orden.estado === 'entregado_por_vendedor' &&
                (!confirmStepOpen ? (
                  <button
                    type="button"
                    disabled={submittingAction}
                    onClick={() => {
                      setConfirmChecked(false);
                      setConfirmStepOpen(true);
                    }}
                    className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-emerald-500 text-slate-950 font-bold text-xs hover:bg-emerald-400 transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    Confirmar Recepción y Liberar Pago
                  </button>
                ) : (
                  <div className="p-3.5 rounded-lg bg-[#090D12] border border-emerald-500/40 space-y-3">
                    <div className="flex items-start gap-2 text-xs text-emerald-200">
                      <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <span>
                        Al confirmar, los fondos retenidos se transfieren de forma irreversible al
                        saldo disponible del vendedor.
                      </span>
                    </div>
                    <label className="flex items-start gap-2 text-xs text-slate-200 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={confirmChecked}
                        onChange={(e) => setConfirmChecked(e.target.checked)}
                        className="mt-0.5 accent-emerald-500"
                      />
                      <span>
                        Verifiqué dentro del juego que recibí exactamente lo comprado y funciona sin
                        inconvenientes.
                      </span>
                    </label>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={!confirmChecked || submittingAction}
                        onClick={() => void handleConfirmReception(false)}
                        className="flex-1 py-2 px-3 rounded-lg bg-emerald-500 text-slate-950 font-bold text-xs hover:bg-emerald-400 disabled:opacity-45 cursor-pointer"
                      >
                        {submittingAction ? 'Liberando Escrow...' : 'Sí, Liberar Escrow Ahora'}
                      </button>
                      <button
                        type="button"
                        disabled={submittingAction}
                        onClick={() => {
                          setConfirmStepOpen(false);
                          setConfirmChecked(false);
                        }}
                        className="px-3 py-2 rounded-lg bg-white/5 text-slate-300 text-xs hover:text-white cursor-pointer"
                      >
                        Volver
                      </button>
                    </div>
                  </div>
                ))}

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

        {/* Right: Real-time Anti-Scam Chat */}
        <div className="lg:col-span-6 flex flex-col h-[460px] lg:h-[560px] bg-[#090D12]">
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
                Filtro antifraude activo: links, teléfonos y pagos por fuera bloqueados.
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
              {(liveChatWarning || chatError) && (
                <div className="flex items-start gap-2 text-[11px] text-amber-200 bg-rose-500/15 px-3 py-2 rounded-lg border border-rose-500/30">
                  <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{liveChatWarning || chatError}</span>
                </div>
              )}
              {(isBuyer || isSeller) && (
                <div className="flex flex-wrap gap-1.5">
                  {(isBuyer
                    ? [
                        'Estoy en línea listo para recibir en el juego.',
                        'Mi usuario o ID dentro del juego es: ',
                      ]
                    : [
                        'Estoy en línea, ¿me confirmas tu ID en el juego?',
                        'Pedido entregado, por favor revisa y confirma recepción.',
                      ]
                  ).map((tpl) => (
                    <button
                      key={tpl}
                      type="button"
                      onClick={() => {
                        setChatText(tpl);
                        if (chatError) setChatError('');
                      }}
                      className="px-2.5 py-1 rounded-md bg-[#090D12] border border-white/10 text-[11px] text-slate-300 hover:border-emerald-500/40 hover:text-white transition-colors cursor-pointer"
                    >
                      {tpl}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={800}
                  value={chatText}
                  onChange={(e) => {
                    setChatText(e.target.value);
                    if (chatError) setChatError('');
                  }}
                  placeholder="Escribe un mensaje (sin links, redes ni pagos por fuera)..."
                  className="flex-1 px-3 py-2 rounded-lg bg-[#090D12] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                />
                <button
                  type="submit"
                  disabled={sendingMsg || !chatText.trim() || Boolean(liveChatWarning)}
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
