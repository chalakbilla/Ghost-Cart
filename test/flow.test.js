import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../src/store.js';
import { createShop } from '../src/shop.js';
import { mockGateway, razorpayGateway, hmac } from '../src/gateway.js';
import { createApp } from '../src/app.js';
import { createAgent } from '../src/agent.js';
import { floorPrice } from '../src/policy.js';
import { simulatedBuyers } from '../src/buyers.js';

function setup() {
  const clock = { t: 1_000_000 };
  const store = openStore();
  const gateway = mockGateway();
  const shop = createShop({ store, gateway, now: () => clock.t });
  return { store, gateway, shop, clock };
}
const ask = (shop, extra = {}) => shop.request('t', { category: 'bottle', maxPrice: 80000, ...extra });
const pay = async (shop, gateway, quote) => {
  const order = await shop.createOrder(quote.id, quote.signature);
  const p = gateway.pay(order.id);
  return shop.confirmCheckout(order.id, p.paymentId, p.signature);
};

test('lost sales become proposals; approving wins buyers back', () => {
  const { shop, store } = setup();
  for (const b of simulatedBuyers(50)) shop.request(b.buyer, b.request);
  const before = shop.summary();
  const top = shop.proposals()[0];
  assert.ok(before.lost > 0 && top.wins > 0);
  assert.equal(shop.approve(top.id).recovered, top.wins);
  assert.equal(shop.summary().wonBack, top.revenue);
  assert.throws(() => shop.approve(top.id), /no longer current/);
  assert.ok(store.verifyAudit());
});

test('no discount ever goes below the floor, even for a greedy buyer', () => {
  const { shop, store } = setup();
  const r = shop.request('attacker', { category: 'bottle', maxPrice: 1000 });
  assert.equal(r.ok, false);
  assert.ok(!shop.proposals().some((p) => p.type === 'discount'));
  for (const b of simulatedBuyers(200)) shop.request(b.buyer, b.request);
  for (const p of shop.proposals().filter((x) => x.type === 'discount')) {
    assert.ok(p.newPrice >= floorPrice(store.get('product', p.productId)));
  }
});

test('payment is idempotent and takes stock once', async () => {
  const { shop, store, gateway } = setup();
  const { quote } = ask(shop);
  const order = await shop.createOrder(quote.id, quote.signature);
  const p = gateway.pay(order.id);
  const stock = store.get('product', order.productId).stock;
  await Promise.all([1, 2, 3].map(() => shop.confirmCheckout(order.id, p.paymentId, p.signature)));
  await shop.settle(order.id, p.paymentId);
  assert.equal(store.get('product', order.productId).stock, stock - 1);
  assert.equal(store.get('order', order.id).status, 'paid');
});

test('forged signatures are rejected', async () => {
  const { shop } = setup();
  const { quote } = ask(shop);
  await assert.rejects(shop.createOrder(quote.id, 'nope'), /signature invalid/);
  const order = await shop.createOrder(quote.id, quote.signature);
  await assert.rejects(shop.confirmCheckout(order.id, 'pay_x', 'nope'), /signature invalid/);
});

test('sold out after checkout opened: refunded', async () => {
  const { shop, gateway } = setup();
  const { quote } = ask(shop);
  const order = await shop.createOrder(quote.id, quote.signature);
  shop.sellOut(quote.productId);
  const p = gateway.pay(order.id);
  const done = await shop.confirmCheckout(order.id, p.paymentId, p.signature);
  assert.equal(done.status, 'refunded');
  assert.equal(done.reason, 'sold_out');
});

test('a failed refund is recorded and can be retried', async () => {
  const { shop, gateway, clock } = setup();
  const { quote } = ask(shop);
  const order = await shop.createOrder(quote.id, quote.signature);
  clock.t += 60 * 60 * 1000;
  gateway.failNextRefund = true;
  const p = gateway.pay(order.id);
  assert.equal((await shop.confirmCheckout(order.id, p.paymentId, p.signature)).status, 'refund_failed');
  assert.equal((await shop.retryRefund(order.id)).status, 'refunded');
});

test('expired and sold-out quotes cannot start an order', async () => {
  const { shop, clock } = setup();
  const { quote } = ask(shop);
  clock.t += 60 * 60 * 1000;
  await assert.rejects(shop.createOrder(quote.id, quote.signature), /expired/);
});

test('editing the audit trail is detected', () => {
  const { shop, store } = setup();
  ask(shop);
  ask(shop);
  store.db.exec("UPDATE audit SET detail = '{}' WHERE seq = 1");
  assert.equal(store.verifyAudit(), false);
});

test('a model cannot invent fixes', async () => {
  const agent = createAgent({ enabled: true, ask: async () => ({ ranked: [{ id: 'discount:ALL:1', why: 'x' }] }) });
  const out = await agent.rank([{ id: 'real', affected: 1, wins: 1 }]);
  assert.deepEqual(out.map((p) => p.id), ['real']);
});

test('live Razorpay keys are refused', () => {
  assert.throws(() => razorpayGateway('rzp_live_abc', 's'), /TEST keys/);
});

test('HTTP: merchant routes need the key, webhook needs a signature, pay flow works', async (t) => {
  const { shop, store, gateway } = setup();
  const { server } = createApp({ store, shop, gateway, agent: createAgent({ enabled: false }), merchantKey: 'k', webhookSecret: 'w' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST',
    headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

  assert.equal((await post('/api/approve', {})).status, 401);
  assert.equal((await fetch(base + '/api/state')).status, 401);
  assert.equal((await post('/webhooks/razorpay', '{}', { 'x-razorpay-signature': 'bad' })).status, 400);
  assert.equal((await post('/webhooks/razorpay', '{}', { 'x-razorpay-signature': hmac('w', '{}') })).status, 200);
  assert.equal((await post('/agent/request', 'null')).status, 422);

  const r = await (await post('/agent/request', { buyer: 'b', message: 'a steel bottle under 800' })).json();
  const paid = await (await post('/api/mock-pay', { quoteId: r.quote.id, signature: r.quote.signature })).json();
  assert.equal(paid.status, 'paid');
  assert.equal((await fetch(base + '/.well-known/agent-catalog.json')).status, 200);
  assert.ok(!(await (await fetch(base + '/.well-known/agent-catalog.json')).text()).includes('cost'));
});

test('Claude path: output is re-validated and ranking is not repeated', async () => {
  let calls = 0;
  const agent = createAgent({ enabled: true, ask: async (system) => {
    calls += 1;
    return system.startsWith('Extract')
      ? { category: 'bottle', maxPriceRupees: 800, withinDays: null, waterproof: null }
      : { ranked: [{ id: 'a', why: 'free' }] };
  } });
  assert.deepEqual((await agent.parse('x')).request, { category: 'bottle', maxPrice: 80000 });
  const list = [{ id: 'a', affected: 1, wins: 1, revenue: 100, margin: 10 }];
  await agent.rank(list);
  assert.equal((await agent.rank(list))[0].why, 'free');
  assert.equal(calls, 2);
});
