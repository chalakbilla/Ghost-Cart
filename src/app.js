import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { POLICY } from './policy.js';
import { ShopError } from './shop.js';
import { cleanRequest } from './agent.js';
import { hmac, safeEqual } from './gateway.js';
import { simulatedBuyers } from './buyers.js';

export function createApp({ store, shop, gateway, agent, webhookSecret = '',
  merchantKey = randomBytes(12).toString('hex'), newShop }) {
  const pages = { '/': 'index.html', '/theme.css': 'theme.css', '/pay': 'pay.html' };

  const catalog = () => ({
    currency: 'INR', amountsIn: 'paise',
    how: {
      ask: 'POST /agent/request {"buyer":"...","message":"..."} or {"buyer":"...","request":{category,maxPrice,withinDays,waterproof}}',
      order: 'POST /agent/order {"quoteId":"...","signature":"..."}',
      pay: 'A person approves payment at /pay?quote=<id>&sig=<signature>',
    },
    products: store.all('product').map((p) => ({ id: p.id, name: p.name, category: p.category, price: p.price,
      inStock: p.stock > 0, image: `/img/${p.id}.jpg`, deliveryDays: p.deliveryDays, waterproof: p.waterproof })),
  });

  async function readBody(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 64 * 1024) throw new ShopError(413, 'Body too large');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  const parseJson = (raw) => {
    try { return JSON.parse(raw || '{}') ?? {}; } catch { throw new ShopError(400, 'Invalid JSON'); }
  };

  const publicOrder = ({ id, status, amount, productName, reason, alternative }) =>
    ({ id, status, amount, productName, reason, alternative });

  async function route(req, url) {
    const path = url.pathname;
    if (req.method === 'GET' && path === '/.well-known/agent-catalog.json') return catalog();

    if (req.method === 'GET' && path === '/api/quote') {
      const q = shop.quoteFor(url.searchParams.get('quote'), url.searchParams.get('sig'));
      return { quote: q, mode: gateway.mode, keyId: gateway.keyId, order: q.orderId ? publicOrder(store.get('order', q.orderId)) : null };
    }

    if (req.method === 'GET' && path === '/api/state') {
      requireMerchant(req);
      return { mode: gateway.mode, policy: POLICY, summary: shop.summary(), auditIntact: store.verifyAudit(),
        proposals: await agent.rank(shop.proposals()), losses: store.all('loss').reverse(),
        orders: store.all('order').reverse(), products: store.all('product'), quotes: store.all('quote'), audit: store.audit(80) };
    }

    if (req.method !== 'POST') throw new ShopError(404, 'Not found');
    const raw = await readBody(req);

    if (path === '/webhooks/razorpay') {
      if (!webhookSecret) throw new ShopError(503, 'Webhook secret not configured');
      if (!safeEqual(hmac(webhookSecret, raw), req.headers['x-razorpay-signature'])) throw new ShopError(400, 'Bad signature');
      const event = parseJson(raw);
      const pay = event.payload?.payment?.entity;
      if (['payment.captured', 'order.paid'].includes(event.event) && pay && store.get('order', pay.order_id)) {
        await shop.settle(pay.order_id, pay.id);
      }
      return { ok: true };
    }

    if (!String(req.headers['content-type']).startsWith('application/json')) throw new ShopError(415, 'Send application/json');
    const body = parseJson(raw);

    if (path === '/agent/request') {
      const buyer = String(body.buyer || 'anonymous-agent').slice(0, 60);
      let request = cleanRequest(body.request);
      if (!request && typeof body.message === 'string') {
        const parsed = await agent.parse(body.message.slice(0, 1000));
        request = parsed.request;
        store.log('agent', 'message.parsed', buyer, { by: parsed.by, message: body.message.slice(0, 200), request });
      }
      if (!request) throw new ShopError(422, 'Could not tell which product category you want');
      return shop.request(buyer, request);
    }
    if (path === '/agent/order') return publicOrder(await shop.createOrder(body.quoteId, body.signature));
    if (path === '/api/confirm') {
      return publicOrder(await shop.confirmCheckout(body.razorpay_order_id, body.razorpay_payment_id, body.razorpay_signature));
    }
    if (path === '/api/mock-pay') {
      if (gateway.mode !== 'SIMULATED') throw new ShopError(404, 'Not found');
      const q = shop.quoteFor(body.quoteId, body.signature);
      const order = await shop.createOrder(q.id, q.signature);
      const { paymentId, signature } = gateway.pay(order.id);
      return publicOrder(await shop.confirmCheckout(order.id, paymentId, signature));
    }

    requireMerchant(req);
    if (path === '/api/simulate') {
      for (const b of simulatedBuyers(50, 7 + store.count('loss'))) shop.request(b.buyer, b.request);
      return { ok: true };
    }
    if (path === '/api/approve') return shop.approve(body.proposalId);
    if (path === '/api/sell-out') { shop.sellOut(body.productId); return { ok: true }; }
    if (path === '/api/retry-refund') return publicOrder(await shop.retryRefund(body.orderId));
    if (path === '/api/reset') {
      if (store.all('order').some((o) => o.status === 'refund_failed')) throw new ShopError(409, 'Retry the failed refund before resetting');
      store.reset();
      shop = newShop();
      return { ok: true };
    }
    throw new ShopError(404, 'Not found');
  }

  function requireMerchant(req) {
    if (!safeEqual(req.headers['x-merchant-key'], merchantKey)) throw new ShopError(401, 'Merchant key required');
  }

  const server = createServer(async (req, res) => {
    const send = (status, type, data) => {
      res.writeHead(status, { 'content-type': type, 'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' });
      res.end(data);
    };
    try {
      const url = new URL(req.url, 'http://localhost');
      // Strict pattern: only product photos and their credits, never an arbitrary path.
      const asset = req.method === 'GET' && /^\/img\/([A-Z]{2}\d\.jpg|credits\.json)$/.exec(url.pathname);
      if (asset) {
        const file = await readFile(new URL(`../public/img/${asset[1]}`, import.meta.url)).catch(() => null);
        if (!file) throw new ShopError(404, 'Not found');
        return send(200, asset[1].endsWith('.jpg') ? 'image/jpeg' : 'application/json', file);
      }
      if (req.method === 'GET' && pages[url.pathname]) {
        return send(200, url.pathname.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8', await readFile(new URL(`../public/${pages[url.pathname]}`, import.meta.url)));
      }
      send(200, 'application/json', JSON.stringify(await route(req, url)));
    } catch (err) {
      const status = err instanceof ShopError ? err.status : 500;
      if (status === 500) console.error(err);
      send(status, 'application/json', JSON.stringify({ error: status === 500 ? 'Something went wrong' : err.message }));
    }
  });

  return { server, merchantKey };
}
