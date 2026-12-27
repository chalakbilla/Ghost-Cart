import { openStore } from './store.js';
import { createShop } from './shop.js';
import { createApp } from './app.js';
import { createAgent } from './agent.js';
import { razorpayGateway, mockGateway } from './gateway.js';

const env = process.env;
const gateway = env.RAZORPAY_KEY_ID ? razorpayGateway(env.RAZORPAY_KEY_ID, env.RAZORPAY_KEY_SECRET ?? '') : mockGateway();
const store = openStore(gateway.mode === 'SIMULATED' ? 'demo-simulated.db' : 'demo-razorpay.db');
const newShop = () => createShop({ store, gateway });
const { server, merchantKey } = createApp({
  store, gateway, newShop, shop: newShop(), agent: createAgent(),
  webhookSecret: env.RAZORPAY_WEBHOOK_SECRET, merchantKey: env.MERCHANT_KEY || undefined,
});

const port = Number(env.PORT || 3000);
server.listen(port, '127.0.0.1', () => {
  console.log(`Ghost Cart  |  payments: ${gateway.mode}  |  Claude: ${env.ANTHROPIC_API_KEY ? 'on' : 'off (rules)'}`);
  console.log(`Dashboard:  http://localhost:${port}/#key=${merchantKey}`);
});
