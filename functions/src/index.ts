import * as crypto from 'node:crypto';
import * as admin from 'firebase-admin';
import { onRequest } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';

admin.initializeApp();
const db = admin.firestore();

const BINANCE_API_KEY = defineSecret('BINANCE_API_KEY');
const BINANCE_SECRET_KEY = defineSecret('BINANCE_SECRET_KEY');

function generateNonce(length = 32): string {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const bytes = crypto.randomBytes(length);
  let nonce = '';
  for (let i = 0; i < length; i++) {
    nonce += chars[bytes[i] % chars.length];
  }
  return nonce;
}

function signBinancePay(timestamp: string, nonce: string, body: string, secret: string): string {
  const payload = `${timestamp}\n${nonce}\n${body}\n`;
  return crypto.createHmac('sha512', secret).update(payload).digest('hex').toUpperCase();
}

/**
 * Cloud Function: createBinanceOrder
 * Recibe Authorization: Bearer <Firebase ID Token>, calcula montos desde Firestore
 * y genera orden de cobro oficial en Binance Pay OpenAPI v3 sin exponer API keys al cliente.
 */
export const createBinanceOrder = onRequest(
  { secrets: [BINANCE_API_KEY, BINANCE_SECRET_KEY], cors: false },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method Not Allowed' });
      return;
    }

    try {
      const authHeader = req.headers.authorization || '';
      const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
      if (!idToken) {
        res.status(401).json({ error: 'Token de autenticación requerido.' });
        return;
      }

      const decoded = await admin.auth().verifyIdToken(idToken);
      const { ofertaId, cantidad, ordenId } = req.body ?? {};
      if (typeof ofertaId !== 'string' || typeof ordenId !== 'string') {
        res.status(400).json({ error: 'ofertaId y ordenId son obligatorios.' });
        return;
      }

      const qty = Math.max(1, Math.min(1000, Math.floor(Number(cantidad) || 1)));
      const [ofertaSnap, cfgSnap] = await Promise.all([
        db.collection('ofertas').doc(ofertaId).get(),
        db.collection('configuracion').doc('general').get(),
      ]);

      if (!ofertaSnap.exists || !ofertaSnap.data()?.activa) {
        res.status(404).json({ error: 'Oferta no disponible.' });
        return;
      }

      const oferta = ofertaSnap.data()!;
      if (oferta.vendedorId === decoded.uid) {
        res.status(400).json({ error: 'No puedes comprar tu propia oferta.' });
        return;
      }
      if ((oferta.stock ?? 0) < qty) {
        res.status(409).json({ error: 'Stock insuficiente.' });
        return;
      }

      const cfg = cfgSnap.exists ? cfgSnap.data()! : { tasaCOP: 4200, comisionCompradorPct: 2 };
      const tasaCOP = Number(cfg.tasaCOP) || 4200;
      const buyerFeePct = Number(cfg.comisionCompradorPct) || 2;
      const unitUSD = oferta.monedaBase === 'USD' ? Number(oferta.precioBase) : Number(oferta.precioBase) / tasaCOP;
      const subtotalUSD = unitUSD * qty;
      const totalPagadoUSD = Number((subtotalUSD * (1 + buyerFeePct / 100)).toFixed(2));

      const apiKey = BINANCE_API_KEY.value();
      const secretKey = BINANCE_SECRET_KEY.value();
      const timestamp = Date.now().toString();
      const nonce = generateNonce(32);

      const payloadObj = {
        env: { terminalType: 'WEB' },
        merchantTradeNo: ordenId.slice(0, 32),
        orderAmount: totalPagadoUSD.toFixed(2),
        currency: 'USDT',
        description: String(oferta.titulo).slice(0, 120),
        goodsDetails: [
          {
            goodsType: '02',
            goodsCategory: '6000',
            referenceGoodsId: ofertaId.slice(0, 32),
            goodsName: String(oferta.titulo).slice(0, 120),
          },
        ],
      };

      const bodyJson = JSON.stringify(payloadObj);
      const signature = signBinancePay(timestamp, nonce, bodyJson, secretKey);

      const response = await fetch('https://bpay.binanceapi.com/binancepay/openapi/v3/order', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'BinancePay-Timestamp': timestamp,
          'BinancePay-Nonce': nonce,
          'BinancePay-Certificate-SN': apiKey,
          'BinancePay-Signature': signature,
        },
        body: bodyJson,
      });

      const result = (await response.json()) as {
        status?: string;
        data?: { prepayId: string; qrcodeLink: string; checkoutUrl: string; universalUrl: string };
        errorMessage?: string;
      };

      if (result.status !== 'SUCCESS' || !result.data) {
        res.status(502).json({ error: result.errorMessage || 'Error en pasarela Binance Pay.' });
        return;
      }

      res.json({
        prepayId: result.data.prepayId,
        qrContent: result.data.qrcodeLink || result.data.universalUrl,
        checkoutUrl: result.data.checkoutUrl,
        amountUSDT: totalPagadoUSD,
      });
    } catch (error) {
      console.error('createBinanceOrder failed:', error);
      res.status(500).json({ error: 'Error interno procesando la orden.' });
    }
  }
);

/**
 * Cloud Function: binanceWebhook
 * Verifica firma HMAC-SHA512 de Binance Pay y confirma el bloqueo Escrow atómicamente.
 */
export const binanceWebhook = onRequest(
  { secrets: [BINANCE_SECRET_KEY], cors: false },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ returnCode: 'FAIL', returnMessage: 'Method Not Allowed' });
      return;
    }

    try {
      const timestamp = String(req.header('BinancePay-Timestamp') || '');
      const nonce = String(req.header('BinancePay-Nonce') || '');
      const signature = String(req.header('BinancePay-Signature') || '').toUpperCase();
      const rawBody = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body ?? {});

      if (!timestamp || !nonce || !signature) {
        res.status(400).json({ returnCode: 'FAIL', returnMessage: 'Missing signature headers' });
        return;
      }

      const expected = signBinancePay(timestamp, nonce, rawBody, BINANCE_SECRET_KEY.value());
      const sigBuf = Buffer.from(signature, 'utf8');
      const expBuf = Buffer.from(expected, 'utf8');
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        res.status(401).json({ returnCode: 'FAIL', returnMessage: 'Invalid signature' });
        return;
      }

      const event = req.body as {
        bizType?: string;
        bizStatus?: string;
        data?: string;
      };

      if (event.bizType === 'PAY' && event.bizStatus === 'PAY_SUCCESS' && event.data) {
        const parsedData = JSON.parse(event.data) as { merchantTradeNo?: string; prepayId?: string };
        const ordenId = parsedData.merchantTradeNo;
        if (ordenId) {
          const ordenRef = db.collection('ordenes').doc(ordenId);
          await db.runTransaction(async (tx) => {
            const snap = await tx.get(ordenRef);
            if (!snap.exists) return;
            const orden = snap.data()!;
            if (orden.estado !== 'pagado_retenido') {
              tx.update(ordenRef, {
                estado: 'pagado_retenido',
                binancePrepayId: parsedData.prepayId || orden.binancePrepayId,
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
              });
            }
          });
        }
      }

      res.json({ returnCode: 'SUCCESS', returnMessage: null });
    } catch (error) {
      console.error('binanceWebhook error:', error);
      res.status(500).json({ returnCode: 'FAIL', returnMessage: 'Internal Error' });
    }
  }
);
