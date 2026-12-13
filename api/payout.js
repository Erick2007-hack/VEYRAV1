import { verifyFirebaseIdToken } from './_firebaseAuth.js';

const BEP20_ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;
const ALLOWED_PAYOUT_CURRENCIES = new Set(['usdtbsc', 'usdttrc20', 'usdtsol', 'usdtmatic']);

function parseBody(req) {
  if (!req.body) return {};
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  return req.body;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({
      ok: false,
      fallbackStatus: 'pendiente_revision',
      error: 'Método no permitido. Usa POST.',
    });
  }

  const decodedUser = await verifyFirebaseIdToken(req);
  if (!decodedUser) {
    return res.status(401).json({
      ok: false,
      fallbackStatus: 'pendiente_revision',
      error: 'Primero accede a tu cuenta.',
    });
  }

  try {
    const body = parseBody(req);
    const rawAddress = typeof body.address === 'string' ? body.address.trim() : '';
    const numericAmount = Number(body.amount);
    const rawCurrency =
      typeof body.currency === 'string' ? body.currency.trim().toLowerCase() : 'usdtbsc';
    const currency = ALLOWED_PAYOUT_CURRENCIES.has(rawCurrency) ? rawCurrency : 'usdtbsc';

    if (!BEP20_ADDRESS_REGEX.test(rawAddress)) {
      return res.status(400).json({
        ok: false,
        fallbackStatus: 'pendiente_revision',
        error:
          'Dirección de billetera inválida. Debe iniciar por 0x y tener exactamente 42 caracteres (formato BEP20).',
      });
    }

    if (!Number.isFinite(numericAmount) || numericAmount <= 0 || numericAmount > 100000) {
      return res.status(400).json({
        ok: false,
        fallbackStatus: 'pendiente_revision',
        error: 'Monto de retiro inválido.',
      });
    }

    const apiKey = (process.env.NOWPAYMENTS_API_KEY || '').trim();
    const email = (process.env.NOWPAYMENTS_EMAIL || '').trim();
    const password = process.env.NOWPAYMENTS_PASSWORD || '';

    if (!apiKey || !email || !password) {
      return res.status(503).json({
        ok: false,
        fallbackStatus: 'pendiente_revision',
        error:
          'Credenciales NOWPayments de servidor incompletas. El retiro pasó a revisión manual.',
      });
    }

    // 1. Authenticate to obtain short-lived Bearer JWT token
    const authResponse = await fetch('https://api.nowpayments.io/v1/auth', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email, password }),
    });

    const authData = await authResponse.json().catch(() => ({}));
    if (!authResponse.ok || !authData?.token) {
      return res.status(502).json({
        ok: false,
        fallbackStatus: 'pendiente_revision',
        error:
          authData?.message ||
          'No se pudo autenticar con NOWPayments para ejecutar el retiro automático.',
      });
    }

    // 2. Execute BEP20 Mass Payout withdrawal
    const payoutResponse = await fetch('https://api.nowpayments.io/v1/payout', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        Authorization: `Bearer ${authData.token}`,
      },
      body: JSON.stringify({
        withdrawals: [
          {
            address: rawAddress,
            currency,
            amount: Number(numericAmount.toFixed(4)),
          },
        ],
      }),
    });

    const payoutData = await payoutResponse.json().catch(() => ({}));
    if (!payoutResponse.ok) {
      return res.status(502).json({
        ok: false,
        fallbackStatus: 'pendiente_revision',
        error:
          payoutData?.message ||
          'NOWPayments no pudo completar el envío automático (saldo en custodia insuficiente o verificación pendiente).',
      });
    }

    const payoutId = String(
      payoutData?.id ||
        payoutData?.withdrawals?.[0]?.id ||
        payoutData?.withdrawals?.[0]?.batch_withdrawal_id ||
        ''
    );

    return res.status(200).json({
      ok: true,
      status: 'completado',
      payoutId,
      currency,
      amount: Number(numericAmount.toFixed(4)),
    });
  } catch (error) {
    console.error('NOWPayments payout error:', error);
    return res.status(500).json({
      ok: false,
      fallbackStatus: 'pendiente_revision',
      error: 'Error de red ejecutando el retiro automático. Marcado para revisión manual.',
    });
  }
}
