// Every state change and every money action goes through here and is audited.
import { randomBytes } from 'node:crypto';
import { seedProducts } from './catalog.js';
import { POLICY, assertPrice } from './policy.js';
import { evaluate } from './match.js';
import { applyFix, proposeFixes } from './growth.js';
import { hmac, safeEqual } from './gateway.js';

export class ShopError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function createShop({ store, gateway, now = () => Date.now() }) {
  if (!store.count('product')) for (const p of seedProducts()) store.put('product', p);
  let secretDoc = store.get('secret', 'quote');
  if (!secretDoc) secretDoc = store.put('secret', { id: 'quote', value: randomBytes(32).toString('hex') });
  const sign = (q) => hmac(secretDoc.value, `${q.id}|${q.productId}|${q.amount}|${q.expiresAt}`);
  const newId = (prefix) => `${prefix}_${randomBytes(6).toString('hex')}`;
  const inflight = new Map();
  const products = () => store.all('product');

  // Concurrent callers for the same key share one run, so money moves once.
  function once(key, fn) {
    if (!inflight.has(key)) inflight.set(key, fn().finally(() => inflight.delete(key)));
    return inflight.get(key);
  }

  function makeQuote(product, buyer) {
    assertPrice(product, product.price);
    const q = { id: newId('q'), productId: product.id, productName: product.name, amount: product.price,
      buyer, expiresAt: now() + POLICY.quoteTtlMs, orderId: null };
    q.signature = sign(q);
    store.put('quote', q);
    store.log('system', 'quote.issued', q.id, { product: product.id, paise: q.amount, buyer });
    return q;
  }

  function request(buyer, req) {
    const { product, blockers } = evaluate(products(), req);
    if (!blockers.length) return { ok: true, quote: makeQuote(product, buyer) };
    const loss = { id: newId('loss'), at: now(), buyer, request: req, productId: product?.id ?? null,
      productName: product?.name ?? null, value: product?.price ?? 0, reasons: blockers, status: 'open' };
    store.put('loss', loss);
    store.log('buyer', 'sale.lost', loss.id, { buyer, reasons: blockers, product: loss.productId });
    return { ok: false, lossId: loss.id, reasons: blockers, closest: product && { id: product.id, name: product.name } };
  }

  const proposals = () => proposeFixes(products(), store.all('loss'));

  function approve(proposalId) {
    // Re-derived from current data: the client only names a proposal, never its contents.
    const fix = proposals().find((p) => p.id === proposalId);
    if (!fix) throw new ShopError(409, 'That proposal is no longer current');
    const before = store.get('product', fix.productId);
    const [after] = applyFix([before], fix);
    if (fix.type === 'discount') assertPrice(before, after.price);
    store.put('product', after);
    store.log('merchant', 'fix.approved', fix.id, { label: fix.label, product: fix.productId });

    let recovered = 0;
    for (const loss of store.all('loss').filter((l) => l.status === 'open')) {
      const r = evaluate(products(), loss.request);
      if (r.blockers.length) {
        store.put('loss', { ...loss, productId: r.product?.id ?? null, productName: r.product?.name ?? null,
          value: r.product?.price ?? 0, reasons: r.blockers });
        continue;
      }
      const quote = makeQuote(r.product, loss.buyer);
      store.put('loss', { ...loss, status: 'recovered', recoveredAt: now(), quoteId: quote.id, value: quote.amount, fixId: fix.id });
      store.log('system', 'sale.recovered', loss.id, { quote: quote.id, after: fix.id });
      recovered += 1;
    }
    return { recovered };
  }

  function quoteFor(quoteId, signature) {
    const q = store.get('quote', quoteId);
    if (!q || !safeEqual(sign(q), signature)) throw new ShopError(404, 'Quote not found or signature invalid');
    return q;
  }

  async function createOrder(quoteId, signature) {
    quoteFor(quoteId, signature);
    return once(`quote:${quoteId}`, async () => {
      const q = store.get('quote', quoteId);
      if (q.orderId) return store.get('order', q.orderId);
      if (now() > q.expiresAt) throw new ShopError(410, 'Quote expired. Ask for a new one.');
      const product = store.get('product', q.productId);
      if (product.stock <= 0) throw new ShopError(409, 'Sold out. You have not been charged.');
      assertPrice(product, q.amount);
      const created = await gateway.createOrder(q.amount, q.id); // amount comes from our quote only
      const order = { id: created.id, quoteId: q.id, productId: q.productId, productName: q.productName,
        buyer: q.buyer, amount: q.amount, status: 'awaiting_payment' };
      store.put('order', order);
      store.put('quote', { ...q, orderId: order.id });
      store.log('buyer', 'order.created', order.id, { quote: q.id, paise: q.amount, gateway: gateway.mode });
      return order;
    });
  }

  async function refund(order, reason) {
    try {
      const r = await gateway.refund(order.paymentId, order.amount);
      const done = store.put('order', { ...order, status: 'refunded', reason, refundId: r.id });
      store.log('system', 'payment.refunded', order.id, { reason, refund: r.id, paise: order.amount });
      return done;
    } catch (err) {
      const failed = store.put('order', { ...order, status: 'refund_failed', reason });
      store.log('system', 'refund.failed', order.id, { reason, error: err.message });
      return failed;
    }
  }

  // Call only after the payment proof (checkout or webhook signature) is verified.
  function settle(orderId, paymentId) {
    return once(`order:${orderId}`, async () => {
      let order = store.get('order', orderId);
      if (!order) throw new ShopError(404, 'Unknown order');
      if (order.status !== 'awaiting_payment') {
        store.log('system', 'payment.duplicate_ignored', order.id, { payment: paymentId });
        return order;
      }
      await gateway.capture(paymentId, order.id, order.amount);
      order = store.put('order', { ...order, paymentId });
      store.log('system', 'payment.captured', order.id, { payment: paymentId, paise: order.amount });

      const product = store.get('product', order.productId);
      const expired = now() > store.get('quote', order.quoteId).expiresAt;
      if (expired || product.stock <= 0) {
        const done = await refund(order, expired ? 'quote_expired' : 'sold_out');
        const next = evaluate(products().filter((p) => p.id !== product.id),
          { category: product.category, maxPrice: order.amount });
        const alternative = next.blockers.length ? null : { id: next.product.id, name: next.product.name, amount: next.product.price };
        return store.put('order', { ...done, alternative });
      }
      store.put('product', { ...product, stock: product.stock - 1 });
      const paid = store.put('order', { ...order, status: 'paid' });
      store.log('system', 'order.fulfilled', order.id, { stockLeft: product.stock - 1 });
      return paid;
    });
  }

  async function confirmCheckout(orderId, paymentId, signature) {
    if (!gateway.verifyCheckout(orderId, paymentId, signature)) {
      store.log('system', 'payment.signature_rejected', orderId, { payment: paymentId });
      throw new ShopError(400, 'Payment signature invalid');
    }
    return settle(orderId, paymentId);
  }

  async function retryRefund(orderId) {
    return once(`order:${orderId}`, async () => {
      const order = store.get('order', orderId);
      if (order?.status !== 'refund_failed') throw new ShopError(409, 'No failed refund on that order');
      store.log('merchant', 'refund.retry', order.id);
      return refund(order, order.reason);
    });
  }

  function sellOut(productId) {
    const p = store.get('product', productId);
    if (!p) throw new ShopError(404, 'Unknown product');
    store.put('product', { ...p, stock: 0 });
    store.log('merchant', 'demo.sold_out', p.id);
  }

  function summary() {
    const losses = store.all('loss');
    const orders = store.all('order');
    const total = (list, key) => list.reduce((s, x) => s + x[key], 0);
    return {
      lost: total(losses.filter((l) => l.status === 'open'), 'value'),
      wonBack: total(losses.filter((l) => l.status === 'recovered'), 'value'),
      paid: total(orders.filter((o) => o.status === 'paid'), 'amount'),
      openLosses: losses.filter((l) => l.status === 'open').length,
    };
  }

  return { request, proposals, approve, quoteFor, createOrder, confirmCheckout, settle, retryRefund, sellOut, summary };
}
