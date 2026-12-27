// Razorpay test mode, or a clearly labelled simulator with the same interface.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const hmac = (secret, data) => createHmac('sha256', secret).update(data).digest('hex');
export const safeEqual = (a, b) => {
  const x = Buffer.from(String(a ?? ''));
  const y = Buffer.from(String(b ?? ''));
  return x.length === y.length && timingSafeEqual(x, y);
};

export function razorpayGateway(keyId, keySecret, fetchImpl = fetch) {
  if (!keyId.startsWith('rzp_test_')) throw new Error('Only Razorpay TEST keys (rzp_test_...) are allowed');
  const auth = 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  async function call(method, path, body) {
    const res = await fetchImpl(`https://api.razorpay.com/v1${path}`, {
      method,
      headers: { authorization: auth, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Razorpay ${res.status}: ${json.error?.description ?? 'request failed'}`);
    return json;
  }
  return {
    mode: 'razorpay-test',
    keyId,
    createOrder: (amount, receipt) => call('POST', '/orders', { amount, currency: 'INR', receipt }),
    verifyCheckout: (orderId, paymentId, signature) =>
      safeEqual(hmac(keySecret, `${orderId}|${paymentId}`), signature),
    async capture(paymentId, orderId, amount) {
      let pay = await call('GET', `/payments/${encodeURIComponent(paymentId)}`);
      if (pay.order_id !== orderId || pay.amount !== amount) throw new Error('Payment does not match the order');
      if (pay.status === 'authorized') {
        pay = await call('POST', `/payments/${encodeURIComponent(paymentId)}/capture`, { amount, currency: 'INR' });
      }
      if (pay.status !== 'captured' && pay.status !== 'refunded') throw new Error(`Payment is ${pay.status}`);
    },
    async refund(paymentId, amount) {
      const pay = await call('GET', `/payments/${encodeURIComponent(paymentId)}`);
      if (pay.amount_refunded >= amount) return { id: 'already-refunded' };
      return call('POST', `/payments/${encodeURIComponent(paymentId)}/refund`, { amount });
    },
  };
}

export function mockGateway() {
  const secret = randomBytes(16).toString('hex');
  const id = (prefix) => `${prefix}_SIM${randomBytes(6).toString('hex')}`;
  const refunded = new Map();
  return {
    mode: 'SIMULATED',
    keyId: null,
    failNextRefund: false,
    async createOrder(amount) { return { id: id('order'), amount }; },
    pay(orderId) {
      const paymentId = id('pay');
      return { paymentId, signature: hmac(secret, `${orderId}|${paymentId}`) };
    },
    verifyCheckout: (orderId, paymentId, signature) => safeEqual(hmac(secret, `${orderId}|${paymentId}`), signature),
    async capture() {},
    async refund(paymentId) {
      if (this.failNextRefund) { this.failNextRefund = false; throw new Error('Simulated refund outage'); }
      if (!refunded.has(paymentId)) refunded.set(paymentId, id('rfnd'));
      return { id: refunded.get(paymentId) };
    },
  };
}
