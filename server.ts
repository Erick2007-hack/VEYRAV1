import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response } from 'express';
import nowpaymentsHandler from './api/nowpayments.js';
import payoutHandler from './api/payout.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const NODE_ENV = process.env.NODE_ENV || 'development';
const SERVER_HMAC_SECRET =
  process.env.BINANCE_SECRET_KEY && process.env.BINANCE_SECRET_KEY.length > 0
    ? process.env.BINANCE_SECRET_KEY
    : crypto.randomBytes(32).toString('hex');

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{3,128}$/;

function createBinanceNonce(length = 32): string {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

function signBinancePayload(timestamp: string, nonce: string, bodyJson: string, secretKey: string): string {
  const payload = `${timestamp}\n${nonce}\n${bodyJson}\n`;
  return crypto.createHmac('sha512', secretKey).update(payload).digest('hex').toUpperCase();
}

function signSandboxReceipt(ordenId: string, prepayId: string, amountUSD: number, buyerUid: string): string {
  const msg = `${ordenId}:${prepayId}:${amountUSD.toFixed(2)}:${buyerUid}`;
  return crypto.createHmac('sha256', SERVER_HMAC_SECRET).update(msg).digest('hex');
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Capture raw body for webhook signature verification
  app.use(
    express.json({
      limit: '256kb',
      verify: (req: Request & { rawBody?: string }, _res, buf) => {
        req.rawBody = buf.toString('utf8');
      },
    })
  );

  // Healthcheck
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      nowpaymentsApiConfigured: Boolean((process.env.NOWPAYMENTS_API_KEY || '').trim()),
      nowpaymentsPayoutConfigured: Boolean(
        process.env.NOWPAYMENTS_API_KEY &&
          process.env.NOWPAYMENTS_EMAIL &&
          process.env.NOWPAYMENTS_PASSWORD
      ),
    });
  });

  // Automated NOWPayments Direct Deposit & Status Polling Proxy
  app.all('/api/nowpayments', (req: Request, res: Response) => {
    void nowpaymentsHandler(req, res);
  });

  // Automated NOWPayments BEP20 Payout (mirrors Vercel Serverless /api/payout.js)
  app.post('/api/payout', (req: Request, res: Response) => {
    void payoutHandler(req, res);
  });

  // Create Binance Pay Order (Live OpenAPI v3 or Cryptographically Signed Sandbox)
  app.post('/api/binance/create-order', async (req: Request, res: Response) => {
    try {
      const { ordenId, amountUSD, productName, buyerUid, sandbox } = req.body ?? {};

      if (typeof ordenId !== 'string' || !VALID_ID_REGEX.test(ordenId)) {
        res.status(400).json({ error: 'ordenId inválido.' });
        return;
      }
      if (typeof buyerUid !== 'string' || !VALID_ID_REGEX.test(buyerUid)) {
        res.status(400).json({ error: 'buyerUid inválido.' });
        return;
      }
      const numericAmount = Number(amountUSD);
      if (!Number.isFinite(numericAmount) || numericAmount <= 0 || numericAmount > 100000) {
        res.status(400).json({ error: 'Monto USDT fuera de rango válido.' });
        return;
      }
      const cleanProductName =
        typeof productName === 'string' && productName.trim().length > 0
          ? productName.trim().slice(0, 120)
          : 'Orden Marketplace Veyra';

      const apiKey = process.env.BINANCE_API_KEY || '';
      const secretKey = process.env.BINANCE_SECRET_KEY || '';
      const useSandbox = sandbox !== false || !apiKey || !secretKey;

      if (!useSandbox) {
        const timestamp = Date.now().toString();
        const nonce = createBinanceNonce(32);
        const appUrl = process.env.APP_URL || `http://localhost:${PORT}`;
        const requestBody = {
          env: { terminalType: 'WEB' },
          merchantTradeNo: ordenId.slice(0, 32),
          orderAmount: numericAmount.toFixed(2),
          currency: 'USDT',
          description: cleanProductName,
          goodsDetails: [
            {
              goodsType: '02',
              goodsCategory: '6000',
              referenceGoodsId: ordenId.slice(0, 32),
              goodsName: cleanProductName,
            },
          ],
          returnUrl: `${appUrl}/?orden=${encodeURIComponent(ordenId)}&status=paid`,
          cancelUrl: `${appUrl}/?orden=${encodeURIComponent(ordenId)}&status=cancelled`,
          webhookUrl: `${appUrl}/api/binance/webhook`,
        };

        const bodyJson = JSON.stringify(requestBody);
        const signature = signBinancePayload(timestamp, nonce, bodyJson, secretKey);

        const binanceRes = await fetch('https://bpay.binanceapi.com/binancepay/openapi/v3/order', {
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

        const binanceJson = (await binanceRes.json()) as {
          status?: string;
          data?: { prepayId: string; qrcodeLink: string; checkoutUrl: string; universalUrl: string };
          errorMessage?: string;
        };

        if (binanceJson.status === 'SUCCESS' && binanceJson.data) {
          res.json({
            mode: 'BINANCE_PAY',
            prepayId: binanceJson.data.prepayId,
            qrContent: binanceJson.data.qrcodeLink || binanceJson.data.universalUrl,
            checkoutUrl: binanceJson.data.checkoutUrl,
            amountUSDT: Number(numericAmount.toFixed(2)),
            expiresAt: Date.now() + 15 * 60 * 1000,
          });
          return;
        }

        res.status(502).json({
          error: binanceJson.errorMessage || 'Error al crear orden en Binance Pay OpenAPI.',
        });
        return;
      }

      // Sandbox Mode: Signed deterministic prepay order for end-to-end testing
      const prepayId = `BNP_SBX_${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
      const sandboxSignature = signSandboxReceipt(ordenId, prepayId, numericAmount, buyerUid);
      const qrContent = `https://app.binance.com/payment/secpay?linkToken=${prepayId}&amount=${numericAmount.toFixed(2)}&currency=USDT&merchant=Veyra`;

      res.json({
        mode: 'BINANCE_SANDBOX',
        prepayId,
        qrContent,
        checkoutUrl: qrContent,
        amountUSDT: Number(numericAmount.toFixed(2)),
        sandboxSignature,
        expiresAt: Date.now() + 15 * 60 * 1000,
      });
    } catch (error) {
      console.error('Binance create-order error:', error);
      res.status(500).json({ error: 'Error interno creando la orden de pago.' });
    }
  });

  // Verify Sandbox Payment Receipt (Server-verified HMAC)
  app.post('/api/binance/verify-sandbox', (req: Request, res: Response) => {
    const { ordenId, prepayId, amountUSD, buyerUid, sandboxSignature } = req.body ?? {};
    if (
      typeof ordenId !== 'string' ||
      typeof prepayId !== 'string' ||
      typeof buyerUid !== 'string' ||
      typeof sandboxSignature !== 'string'
    ) {
      res.status(400).json({ verified: false, error: 'Parámetros de verificación incompletos.' });
      return;
    }

    const numericAmount = Number(amountUSD);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      res.status(400).json({ verified: false, error: 'Monto inválido.' });
      return;
    }

    const expected = signSandboxReceipt(ordenId, prepayId, numericAmount, buyerUid);
    const sigBuf = Buffer.from(sandboxSignature, 'utf8');
    const expBuf = Buffer.from(expected, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      res.status(403).json({ verified: false, error: 'Firma Sandbox inválida.' });
      return;
    }

    res.json({
      verified: true,
      prepayId,
      metodoPago: 'BINANCE_SANDBOX',
      paidAt: new Date().toISOString(),
    });
  });

  // Binance Pay Webhook Endpoint (HMAC/Certificate verification)
  app.post('/api/binance/webhook', (req: Request & { rawBody?: string }, res: Response) => {
    const timestamp = req.header('BinancePay-Timestamp') || '';
    const nonce = req.header('BinancePay-Nonce') || '';
    const signature = req.header('BinancePay-Signature') || '';
    const secretKey = process.env.BINANCE_SECRET_KEY || '';

    if (!timestamp || !nonce || !signature) {
      res.status(400).json({ returnCode: 'FAIL', returnMessage: 'Missing signature headers' });
      return;
    }

    if (secretKey) {
      const expected = signBinancePayload(timestamp, nonce, req.rawBody || '', secretKey);
      const sigBuf = Buffer.from(signature.toUpperCase(), 'utf8');
      const expBuf = Buffer.from(expected, 'utf8');
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        res.status(401).json({ returnCode: 'FAIL', returnMessage: 'Invalid signature' });
        return;
      }
    }

    res.json({ returnCode: 'SUCCESS', returnMessage: null });
  });

  if (NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        watch: null,
      },
      appType: 'spa',
    });

    // Serve a WebSocket-free @vite/client module when HMR is disabled so the
    // browser never attempts a doomed WebSocket connection to port 24678.
    app.get('/@vite/client', (_req: Request, res: Response) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if ("document" in globalThis) {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  const noop = () => {};
  return {
    data: {},
    accept: noop,
    acceptExports: noop,
    dispose: noop,
    prune: noop,
    invalidate: noop,
    on: noop,
    off: noop,
    send: noop,
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Veyra server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
