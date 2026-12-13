import { verifyFirebaseIdToken } from './_firebaseAuth.js';

const ALLOWED_CURRENCIES = new Set(['usdtbsc', 'usdttrc20', 'usdtsol', 'usdtmatic']);
const PAYMENT_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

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

function getPaymentIdFromRequest(req) {
  if (req.query && typeof req.query.paymentId === 'string') {
    return req.query.paymentId.trim();
  }
  try {
    const parsedUrl = new URL(req.url || '/', 'http://localhost');
    return (parsedUrl.searchParams.get('paymentId') || '').trim();
  } catch {
    return '';
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST' && req.method !== 'GET') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({
      ok: false,
      error: 'Método no permitido. Usa GET o POST.',
    });
  }

  const decodedUser = await verifyFirebaseIdToken(req);
  if (!decodedUser) {
    return res.status(401).json({
      ok: false,
      error: 'Primero accede a tu cuenta.',
    });
  }

  const apiKey = (process.env.NOWPAYMENTS_API_KEY || '').trim();
  if (!apiKey) {
    return res.status(503).json({
      ok: false,
      error: 'La pasarela NOWPayments no está configurada en el servidor.',
    });
  }

  if (req.method === 'GET') {
    const paymentId = getPaymentIdFromRequest(req);
    if (!PAYMENT_ID_REGEX.test(paymentId)) {
      return res.status(400).json({
        ok: false,
        error: 'paymentId inválido.',
      });
    }

    try {
      const npRes = await fetch(
        `https://api.nowpayments.io/v1/payment/${encodeURIComponent(paymentId)}`,
        {
          method: 'GET',
          headers: {
            'x-api-key': apiKey,
          },
        }
      );

      const npData = await npRes.json().catch(() => ({}));
      if (!npRes.ok) {
        return res.status(502).json({
          ok: false,
          error: npData?.message || 'Error consultando el estado del pago.',
        });
      }

      return res.status(200).json({
        ok: true,
        payment_id: String(npData.payment_id || paymentId),
        payment_status: String(npData.payment_status || 'waiting').toLowerCase(),
        pay_address: String(npData.pay_address || ''),
        pay_amount: Number(npData.pay_amount || 0),
        pay_currency: String(npData.pay_currency || 'usdtbsc').toLowerCase(),
      });
    } catch {
      return res.status(502).json({
        ok: false,
        error: 'Error de red consultando el estado en NOWPayments.',
      });
    }
  }

  // POST: Create direct wallet payment (no invoice_url returned or used)
  try {
    const body = parseBody(req);
    const numericAmount = Number(body.price_amount);
    if (!Number.isFinite(numericAmount) || numericAmount < 1 || numericAmount > 100000) {
      return res.status(400).json({
        ok: false,
        error: 'Monto inválido. Debe estar entre $1.00 y $100,000 USD.',
      });
    }

    const rawPayCurrency =
      typeof body.pay_currency === 'string' ? body.pay_currency.trim().toLowerCase() : 'usdtbsc';
    const payCurrency = ALLOWED_CURRENCIES.has(rawPayCurrency) ? rawPayCurrency : 'usdtbsc';

    const orderId =
      typeof body.order_id === 'string'
        ? body.order_id.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128)
        : `np_${Date.now()}`;
    const orderDescription =
      typeof body.order_description === 'string' && body.order_description.trim()
        ? body.order_description.trim().slice(0, 120)
        : `Veyra USDT ${numericAmount.toFixed(2)} USD`;

    const npRes = await fetch('https://api.nowpayments.io/v1/payment', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
      },
      body: JSON.stringify({
        price_amount: Number(numericAmount.toFixed(2)),
        price_currency: 'usd',
        pay_currency: payCurrency,
        order_id: orderId,
        order_description: orderDescription,
      }),
    });

    const npData = await npRes.json().catch(() => ({}));
    if (!npRes.ok || !npData?.payment_id || !npData?.pay_address) {
      return res.status(502).json({
        ok: false,
        error:
          npData?.message ||
          'No se pudo generar la wallet de depósito. Verifica el monto mínimo o intenta de nuevo.',
      });
    }

    return res.status(200).json({
      ok: true,
      payment_id: String(npData.payment_id),
      payment_status: String(npData.payment_status || 'waiting').toLowerCase(),
      pay_address: String(npData.pay_address),
      pay_amount: Number(npData.pay_amount) || Number(numericAmount.toFixed(2)),
      pay_currency: String(npData.pay_currency || payCurrency).toLowerCase(),
    });
  } catch {
    return res.status(500).json({
      ok: false,
      error: 'Error interno creando la wallet de depósito.',
    });
  }
}
