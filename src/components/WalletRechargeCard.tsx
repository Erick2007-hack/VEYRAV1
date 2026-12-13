import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  increment,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ArrowDownLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Wallet,
  XCircle,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { auth, db } from '../firebase';
import type { ConfiguracionGeneral, Moneda, Recarga, Usuario } from '../types';
import { setAuditLogInTransaction } from '../utils/auditLog';
import { formatMoney, fromUSD } from '../utils/currency';
import { DEFAULT_CONFIG } from '../utils/defaultCatalog';
import { playNotificationSound } from '../utils/sound';

interface WalletRechargeCardProps {
  usuario: Usuario;
  config: ConfiguracionGeneral;
  currency: Moneda;
}

interface LocalPendingRecharge {
  id: string;
  userId: string;
  userNombre: string;
  montoUSD: number;
  estado: Recarga['estado'];
  metodo: 'NOWPAYMENTS_USDTBSC';
  paymentId: string;
  payAddress: string;
  payAmount: number;
  payCurrency: string;
  nowpaymentsStatus: string;
  createdAtMs: number;
}

const PRESET_AMOUNTS = [10, 25, 50, 100];

function getLocalStorageKey(uid: string): string {
  return `veyra_pending_recharges_${uid}`;
}

function readLocalRecharges(uid: string): LocalPendingRecharge[] {
  if (!uid) return [];
  try {
    const raw = localStorage.getItem(getLocalStorageKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LocalPendingRecharge[]) : [];
  } catch {
    return [];
  }
}

function writeLocalRecharges(uid: string, list: LocalPendingRecharge[]): void {
  if (!uid) return;
  try {
    if (list.length === 0) {
      localStorage.removeItem(getLocalStorageKey(uid));
    } else {
      localStorage.setItem(getLocalStorageKey(uid), JSON.stringify(list.slice(0, 15)));
    }
  } catch {
    // ignore storage quota errors
  }
}

function normalizeRecarga(id: string, raw: Record<string, unknown>): Recarga {
  return {
    id,
    userId: String(raw.userId || ''),
    userNombre: String(raw.userNombre || 'Jugador'),
    montoUSD: Number(raw.montoUSD || 0) || 0,
    estado: (raw.estado as Recarga['estado']) || 'pendiente_pago',
    metodo: 'NOWPAYMENTS_USDTBSC',
    paymentId: String(raw.paymentId || ''),
    payAddress: String(raw.payAddress || ''),
    payAmount: Number(raw.payAmount || 0) || 0,
    payCurrency: String(raw.payCurrency || 'usdtbsc'),
    nowpaymentsStatus: String(raw.nowpaymentsStatus || 'waiting'),
    fecha: raw.fecha as Recarga['fecha'],
    completadoAt: raw.completadoAt as Recarga['completadoAt'],
    createdAt: raw.createdAt as Recarga['createdAt'],
    updatedAt: raw.updatedAt as Recarga['updatedAt'],
  };
}

export function WalletRechargeCard({ usuario, config, currency }: WalletRechargeCardProps) {
  const [amountInput, setAmountInput] = useState('20');
  const [creating, setCreating] = useState(false);
  const [checking, setChecking] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [copiedKey, setCopiedKey] = useState<'addr' | 'amt' | null>(null);

  const [firestoreRecargas, setFirestoreRecargas] = useState<Recarga[]>([]);
  const [localRecargas, setLocalRecargas] = useState<LocalPendingRecharge[]>(() =>
    readLocalRecharges(auth.currentUser?.uid || usuario?.uid || '')
  );
  const [selectedRecargaId, setSelectedRecargaId] = useState<string | null>(null);
  const confirmingIdsRef = useRef<Set<string>>(new Set());

  const safeTasa = Number(config?.tasaCOP ?? DEFAULT_CONFIG.tasaCOP) || 4200;

  useEffect(() => {
    const uid = auth.currentUser?.uid || usuario?.uid;
    if (!uid) {
      setFirestoreRecargas([]);
      setLocalRecargas([]);
      return;
    }

    setLocalRecargas(readLocalRecharges(uid));

    const q = query(collection(db, 'recargas'), where('userId', '==', uid), limit(25));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => normalizeRecarga(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        setFirestoreRecargas(list);
      },
      () => {
        // Silent listener fallback: localStorage keeps active wallets visible
      }
    );

    return unsub;
  }, [usuario?.uid]);

  const recargas = useMemo<Recarga[]>(() => {
    const byId = new Map<string, Recarga>();
    for (const fsRec of firestoreRecargas) {
      byId.set(fsRec.id, fsRec);
    }
    for (const loc of localRecargas) {
      const existing = byId.get(loc.id);
      if (!existing) {
        byId.set(loc.id, {
          id: loc.id,
          userId: loc.userId,
          userNombre: loc.userNombre,
          montoUSD: loc.montoUSD,
          estado: loc.estado,
          metodo: loc.metodo,
          paymentId: loc.paymentId,
          payAddress: loc.payAddress,
          payAmount: loc.payAmount,
          payCurrency: loc.payCurrency,
          nowpaymentsStatus: loc.nowpaymentsStatus,
        });
      } else if (!existing.payAddress && loc.payAddress) {
        byId.set(loc.id, {
          ...existing,
          paymentId: loc.paymentId,
          payAddress: loc.payAddress,
          payAmount: loc.payAmount,
          payCurrency: loc.payCurrency,
          nowpaymentsStatus: loc.nowpaymentsStatus,
        });
      }
    }
    return Array.from(byId.values());
  }, [firestoreRecargas, localRecargas]);

  const activeRecarga = useMemo(() => {
    if (selectedRecargaId) {
      const found = recargas.find((r) => r.id === selectedRecargaId);
      if (found) return found;
    }
    return recargas.find((r) => r.estado === 'pendiente_pago' && Boolean(r.payAddress)) || null;
  }, [recargas, selectedRecargaId]);

  const updateLocalEntry = useCallback(
    (uid: string, recId: string, patch: Partial<LocalPendingRecharge>) => {
      setLocalRecargas((prev) => {
        const next = prev.map((item) => (item.id === recId ? { ...item, ...patch } : item));
        writeLocalRecharges(uid, next);
        return next;
      });
    },
    []
  );

  const confirmRechargeInFirestore = useCallback(
    async (recarga: Recarga, finalStatus: string) => {
      if (confirmingIdsRef.current.has(recarga.id)) return;
      const currentUser = auth.currentUser;
      const uid = currentUser?.uid || usuario.uid;
      if (!uid || recarga.userId !== uid) return;

      confirmingIdsRef.current.add(recarga.id);
      updateLocalEntry(uid, recarga.id, {
        estado: 'completado',
        nowpaymentsStatus: finalStatus.slice(0, 40),
      });

      try {
        let credited = false;
        await runTransaction(db, async (tx) => {
          const recRef = doc(db, 'recargas', recarga.id);
          const userRef = doc(db, 'usuarios', uid);
          const [recSnap, userSnap] = await Promise.all([tx.get(recRef), tx.get(userRef)]);
          if (!recSnap.exists() || !userSnap.exists()) return;

          const recData = recSnap.data();
          if (recData.estado !== 'pendiente_pago') return;

          const montoUSD = Number(recData.montoUSD || recarga.montoUSD || 0);
          if (!(montoUSD > 0)) return;

          tx.update(recRef, {
            estado: 'completado',
            nowpaymentsStatus: finalStatus.slice(0, 40),
            completadoAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          tx.update(userRef, {
            saldoDisponible: increment(montoUSD),
            lastOrderId: recarga.id,
            updatedAt: serverTimestamp(),
          });

          setAuditLogInTransaction(
            tx,
            {
              tipo: 'RECARGA_COMPLETADA',
              referenciaId: recarga.id,
              actorUid: uid,
              actorNombre: (usuario.displayName || 'Comprador').slice(0, 80),
              targetUid: uid,
              montoUSD,
              detalle: `Recarga de billetera USDT BSC confirmada (${finalStatus}). +$${montoUSD.toFixed(2)} USD acreditados en saldo disponible.`,
            },
            `rec_${recarga.id}`
          );

          credited = true;
        });

        if (credited) {
          playNotificationSound('order');
          setSuccessMsg(
            `¡Recarga confirmada! Se acreditaron +$${recarga.montoUSD.toFixed(2)} USD en tu Saldo Disponible.`
          );
          setErrorMsg('');
          setLocalRecargas((prev) => {
            const next = prev.filter((item) => item.id !== recarga.id);
            writeLocalRecharges(uid, next);
            return next;
          });
        }
      } catch {
        // Silent Firestore sync failure; keep localStorage status updated without blocking UI
        confirmingIdsRef.current.delete(recarga.id);
      }
    },
    [updateLocalEntry, usuario.displayName, usuario.uid]
  );

  const checkRechargeStatus = useCallback(
    async (recarga: Recarga) => {
      const currentUser = auth.currentUser;
      if (!currentUser || !recarga.paymentId || recarga.estado !== 'pendiente_pago') return;

      setChecking(true);
      try {
        const idToken = await currentUser.getIdToken();
        const res = await fetch(
          `/api/nowpayments?paymentId=${encodeURIComponent(recarga.paymentId)}`,
          {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${idToken}`,
            },
          }
        );
        if (!res.ok) return;
        const data = (await res.json()) as { payment_status?: string };
        const nextStatus = String(data.payment_status || recarga.nowpaymentsStatus).toLowerCase();

        updateLocalEntry(currentUser.uid, recarga.id, {
          nowpaymentsStatus: nextStatus.slice(0, 40),
        });

        if (nextStatus === 'finished' || nextStatus === 'confirmed') {
          await confirmRechargeInFirestore(recarga, nextStatus);
        } else if (nextStatus === 'expired' || nextStatus === 'failed') {
          const nextEstado = nextStatus === 'expired' ? 'expirado' : 'fallido';
          updateLocalEntry(currentUser.uid, recarga.id, {
            estado: nextEstado,
            nowpaymentsStatus: nextStatus.slice(0, 40),
          });
          try {
            await updateDoc(doc(db, 'recargas', recarga.id), {
              estado: nextEstado,
              nowpaymentsStatus: nextStatus.slice(0, 40),
              updatedAt: serverTimestamp(),
            });
          } catch {
            // Silent Firestore sync
          }
        } else if (nextStatus && nextStatus !== recarga.nowpaymentsStatus) {
          try {
            await updateDoc(doc(db, 'recargas', recarga.id), {
              nowpaymentsStatus: nextStatus.slice(0, 40),
              updatedAt: serverTimestamp(),
            });
          } catch {
            // Silent Firestore sync
          }
        }
      } catch {
        // Silent retry on next 10s poll
      } finally {
        setChecking(false);
      }
    },
    [confirmRechargeInFirestore, updateLocalEntry]
  );

  useEffect(() => {
    if (
      !activeRecarga ||
      activeRecarga.estado !== 'pendiente_pago' ||
      !activeRecarga.paymentId
    ) {
      return;
    }

    const timer = window.setInterval(() => {
      void checkRechargeStatus(activeRecarga);
    }, 10000);

    return () => window.clearInterval(timer);
  }, [activeRecarga, checkRechargeStatus]);

  const handleCopy = async (text: string, key: 'addr' | 'amt') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleGenerateWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    const currentUser = auth.currentUser;
    if (!currentUser) {
      setErrorMsg('Primero accede a tu cuenta.');
      return;
    }

    const parsedAmount = Number(amountInput);
    if (!Number.isFinite(parsedAmount) || parsedAmount < 1 || parsedAmount > 100000) {
      setErrorMsg('Ingresa un monto válido entre $1.00 y $100,000 USD.');
      return;
    }

    const montoUSD = Number(parsedAmount.toFixed(2));
    const recargaId = `rec_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const userNombre = (usuario.displayName || currentUser.displayName || 'Jugador').slice(0, 80);

    setCreating(true);
    setErrorMsg('');
    setSuccessMsg('');

    try {
      const idToken = await currentUser.getIdToken();

      // 1. Call authenticated server proxy -> NOWPayments direct payment (no invoice_url)
      const npRes = await fetch('/api/nowpayments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          price_amount: montoUSD,
          price_currency: 'usd',
          pay_currency: 'usdtbsc',
          order_id: recargaId,
          order_description: `Recarga billetera Veyra $${montoUSD.toFixed(2)} USD`.slice(0, 120),
        }),
      });

      const npData = (await npRes.json().catch(() => ({}))) as {
        ok?: boolean;
        payment_id?: string | number;
        payment_status?: string;
        pay_address?: string;
        pay_amount?: number | string;
        pay_currency?: string;
        error?: string;
      };

      if (!npRes.ok || !npData.payment_id || !npData.pay_address) {
        throw new Error(
          npData.error ||
            'No se pudo generar la wallet de pago. Verifica el monto mínimo o intenta nuevamente.'
        );
      }

      const paymentIdStr = String(npData.payment_id).slice(0, 128);
      const payAddress = String(npData.pay_address).slice(0, 160);
      const payAmount = Number(npData.pay_amount) || montoUSD;
      const payCurrency = String(npData.pay_currency || 'usdtbsc')
        .toLowerCase()
        .slice(0, 40);
      const npStatus = String(npData.payment_status || 'waiting')
        .toLowerCase()
        .slice(0, 40);

      // 2. Save immediately in localStorage so wallet & QR render with zero blockers
      const newLocalEntry: LocalPendingRecharge = {
        id: recargaId,
        userId: currentUser.uid,
        userNombre,
        montoUSD,
        estado: 'pendiente_pago',
        metodo: 'NOWPAYMENTS_USDTBSC',
        paymentId: paymentIdStr,
        payAddress,
        payAmount,
        payCurrency,
        nowpaymentsStatus: npStatus,
        createdAtMs: Date.now(),
      };

      setLocalRecargas((prev) => {
        const next = [newLocalEntry, ...prev.filter((item) => item.id !== recargaId)];
        writeLocalRecharges(currentUser.uid, next);
        return next;
      });
      setSelectedRecargaId(recargaId);

      // 3. Silent Firestore sync (never blocks wallet generation or display)
      try {
        const recargaRef = doc(db, 'recargas', recargaId);
        await setDoc(recargaRef, {
          userId: currentUser.uid,
          userNombre,
          montoUSD,
          estado: 'pendiente_pago',
          metodo: 'NOWPAYMENTS_USDTBSC',
          paymentId: '',
          payAddress: '',
          payAmount: 0,
          payCurrency: 'usdtbsc',
          nowpaymentsStatus: 'creating',
          fecha: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        await updateDoc(recargaRef, {
          paymentId: paymentIdStr,
          payAddress,
          payAmount,
          payCurrency,
          nowpaymentsStatus: npStatus,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Silent catch: localStorage holds the active payment and polling continues smoothly
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Error generando wallet de recarga. Intenta nuevamente.'
      );
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="bg-[#111722] border border-emerald-500/25 rounded-xl p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
            <Wallet className="w-4 h-4" />
            Recarga Directa · USDT BEP20 (BSC)
          </div>
          <h2 className="text-lg font-bold text-white">Recargar Fondos en Billetera Veyra</h2>
          <p className="text-xs text-slate-400">
            Genera tu wallet única USDT BEP20 dentro de Veyra. Tu saldo se acredita al confirmarse
            el depósito en la red.
          </p>
        </div>

        <div className="px-4 py-2.5 rounded-xl bg-[#090D12] border border-white/10 text-right shrink-0">
          <div className="text-[11px] text-slate-400">Saldo Disponible Actual</div>
          <div className="text-base font-bold font-mono-tabular text-emerald-400">
            ${Number(usuario.saldoDisponible || 0).toFixed(2)} USD
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 flex items-center gap-2">
          <XCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Amount input & generator */}
        <form onSubmit={handleGenerateWallet} className="lg:col-span-5 space-y-4">
          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-300">
              Monto a recargar (USD)
            </label>
            <div className="flex flex-wrap gap-2">
              {PRESET_AMOUNTS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setAmountInput(String(preset))}
                  className={`px-3 py-1.5 rounded-lg text-xs font-mono-tabular font-semibold border cursor-pointer transition-colors ${
                    Number(amountInput) === preset
                      ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                      : 'bg-[#090D12] text-slate-300 border-white/10 hover:border-emerald-500/40'
                  }`}
                >
                  ${preset}
                </button>
              ))}
            </div>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-mono-tabular text-slate-400">
                $
              </span>
              <input
                type="number"
                min="1"
                max="100000"
                step="0.01"
                required
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="Ej. 20.00"
                className="w-full pl-8 pr-16 py-2.5 rounded-lg bg-[#090D12] border border-white/10 text-sm font-mono-tabular text-white focus:outline-none focus:border-emerald-500"
              />
              <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-mono-tabular text-slate-400">
                USD
              </span>
            </div>
            {currency === 'COP' && Number(amountInput) > 0 && (
              <div className="text-[11px] text-slate-400 font-mono-tabular">
                Equivalente aproximado:{' '}
                {formatMoney(fromUSD(Number(amountInput), 'COP', safeTasa), 'COP')}
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={creating}
            className="w-full py-3 rounded-lg bg-emerald-500 text-slate-950 font-bold text-sm hover:bg-emerald-400 transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            {creating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Generando Wallet USDT...
              </>
            ) : (
              <>
                <QrCode className="w-4 h-4" />
                Generar Wallet de Pago USDT
              </>
            )}
          </button>

          <div className="p-3 rounded-lg bg-[#090D12] border border-white/10 flex items-start gap-2 text-[11px] text-slate-400">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              Red exclusiva <strong className="text-slate-200">BEP20 (BSC)</strong>. Verificamos
              tu depósito cada 10 segundos sin salir de Veyra.
            </span>
          </div>
        </form>

        {/* Right: Minimal Direct Wallet + QR Display */}
        <div className="lg:col-span-7">
          {activeRecarga && activeRecarga.payAddress ? (
            <div className="p-5 rounded-xl bg-[#090D12] border border-[#F0B90B]/30 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] text-slate-400 font-mono-tabular">
                    ID de Pago #{activeRecarga.paymentId}
                  </span>
                  <h3 className="text-sm font-bold text-white mt-0.5">
                    {activeRecarga.estado === 'completado'
                      ? 'Depósito Confirmado y Acreditado'
                      : 'Envía USDT en red BEP20 (BSC)'}
                  </h3>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-md ${
                    activeRecarga.estado === 'completado'
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : activeRecarga.estado === 'fallido' || activeRecarga.estado === 'expirado'
                      ? 'bg-rose-500/15 text-rose-400'
                      : 'bg-[#F0B90B]/15 text-[#F0B90B]'
                  }`}
                >
                  {activeRecarga.estado === 'completado' ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : (
                    <Clock className="w-3.5 h-3.5" />
                  )}
                  {activeRecarga.estado === 'completado'
                    ? 'Completado'
                    : `Estado: ${activeRecarga.nowpaymentsStatus}`}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                <div className="sm:col-span-4 flex justify-center">
                  <div className="p-3 rounded-xl bg-white">
                    <QRCodeSVG value={activeRecarga.payAddress} size={136} />
                  </div>
                </div>

                <div className="sm:col-span-8 space-y-3">
                  <div className="p-3 rounded-lg bg-[#111722] border border-white/10 space-y-1">
                    <div className="text-[11px] text-slate-400">
                      Monto exacto · Red BEP20 (BSC)
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-tabular font-bold text-base text-[#F0B90B]">
                        {activeRecarga.payAmount} USDT
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(String(activeRecarga.payAmount), 'amt')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white/5 border border-white/10 text-[11px] text-white hover:border-emerald-500/40 cursor-pointer"
                      >
                        {copiedKey === 'amt' ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-400" />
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

                  <div className="p-3 rounded-lg bg-[#111722] border border-white/10 space-y-1">
                    <div className="text-[11px] text-slate-400">
                      Dirección de Wallet (BEP20 / BSC)
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-tabular text-xs text-white break-all">
                        {activeRecarga.payAddress}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(activeRecarga.payAddress, 'addr')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-500 text-slate-950 text-[11px] font-bold hover:bg-emerald-400 shrink-0 cursor-pointer"
                      >
                        {copiedKey === 'addr' ? (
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

              {activeRecarga.estado === 'pendiente_pago' && (
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10 text-xs">
                  <span className="text-slate-400 flex items-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 text-emerald-400 animate-spin" />
                    Verificando confirmación automáticamente cada 10s...
                  </span>
                  <button
                    type="button"
                    disabled={checking}
                    onClick={() => void checkRechargeStatus(activeRecarga)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs font-medium text-white hover:border-emerald-500/40 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
                    Verificar Estado Ahora
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="h-full min-h-[210px] p-6 rounded-xl bg-[#090D12] border border-white/10 flex flex-col items-center justify-center text-center space-y-2">
              <QrCode className="w-9 h-9 text-emerald-400/80" />
              <p className="text-sm font-semibold text-white">
                Listo para generar tu dirección USDT BEP20
              </p>
              <p className="text-xs text-slate-400 max-w-md">
                Elige el monto en USD a la izquierda y presiona &quot;Generar Wallet de Pago
                USDT&quot; para ver tu QR y dirección de depósito aquí mismo.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Recharge History */}
      {recargas.length > 0 && (
        <div className="pt-4 border-t border-white/10 space-y-3">
          <h3 className="text-sm font-semibold text-white flex items-center gap-1.5">
            <ArrowDownLeft className="w-4 h-4 text-emerald-400" />
            Historial de Recargas ({recargas.length})
          </h3>
          <div className="divide-y divide-white/5 max-h-60 overflow-y-auto pr-1">
            {recargas.map((rec) => {
              const isSelected = activeRecarga?.id === rec.id;
              return (
                <div
                  key={rec.id}
                  className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-tabular font-bold text-white">
                        +${rec.montoUSD.toFixed(2)} USD
                      </span>
                      <span className="text-slate-400 font-mono-tabular">
                        #{rec.id.slice(-8)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {rec.createdAt?.toDate ? rec.createdAt.toDate().toLocaleString() : 'Reciente'}{' '}
                      {rec.paymentId ? `· ID ${rec.paymentId}` : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <span
                      className={`font-semibold ${
                        rec.estado === 'completado'
                          ? 'text-emerald-400'
                          : rec.estado === 'fallido' || rec.estado === 'expirado'
                          ? 'text-rose-400'
                          : 'text-[#F0B90B]'
                      }`}
                    >
                      {rec.estado === 'completado'
                        ? 'Acreditado'
                        : rec.estado === 'fallido'
                        ? 'Fallido'
                        : rec.estado === 'expirado'
                        ? 'Expirado'
                        : 'Pendiente'}
                    </span>
                    {rec.payAddress && rec.estado === 'pendiente_pago' && !isSelected && (
                      <button
                        type="button"
                        onClick={() => setSelectedRecargaId(rec.id)}
                        className="px-2.5 py-1 rounded bg-white/5 border border-white/10 text-[11px] text-white hover:border-emerald-500/40 cursor-pointer"
                      >
                        Ver Wallet / QR
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
