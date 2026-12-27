# Ghost Cart

A shopper who leaves your store leaves a trail: views, clicks, a half-filled cart. An AI buyer doesn't. It asks
for "waterproof shoes under ₹3,300, here in 3 days", gets nothing that fits, and goes elsewhere.

Ghost Cart writes down each of those misses, works out why it happened, and suggests what the merchant could
change to win the sale. Nothing changes until the merchant approves it. Payments go through Razorpay test mode.

![Merchant dashboard](docs/dashboard.png)

In this run, 22 sales worth ₹28,988 are still lost and ₹29,990 has been won back. "Won back" means the buyer now
has a quote, not that they have paid. The buyers are simulated.

## Running it

You need Node 24 or newer.

    npm install
    npm test
    npm start

Open the dashboard link printed in the terminal. It carries the merchant key, which changes on each start.

Without any keys, payments are simulated. To use Razorpay, copy `.env.example` to `.env` and add your test keys.
Live keys are rejected.

`ANTHROPIC_API_KEY` is optional. With it, Claude reads buyer messages and orders the suggested fixes. Without it,
simple keyword rules and a fixed sort do the same jobs.

## Trying it out

1. Click "Run 50 AI buyers" and watch the lost revenue climb.
2. Approve a fix. The buyers who were turned away are checked again.
3. Under "Ready to Pay", pay one of the quotes.
4. To see a failure: open another quote's payment page, click "Sell out first" for it on the dashboard, then pay.
   The money is refunded.
5. In the chat, press "Attack". It asks for running shoes at ₹300 and gets no sale.

## What keeps the money safe

- Discounts stop at 15% off the list price, and every sale keeps at least a 20% margin. These limits are in
  `src/policy.js`, and no model or buyer can change them.
- The merchant approves each fix. A person approves each payment.
- Delivery times and product details are only published from the merchant's own records.
- If an item sells out or the quote expires after payment, the buyer is refunded. A failed refund can be retried.
- Each step is logged, and every log entry includes a hash of the one before it, so edits to old entries show up.

## For buyer agents

    GET  /.well-known/agent-catalog.json
    POST /agent/request   {"buyer":"a1","request":{"category":"shoes","maxPrice":330000,"withinDays":3}}
    POST /agent/order     {"quoteId":"...","signature":"..."}

Amounts are in paise.

## What it doesn't do yet

- It doesn't speak ACP, AP2, x402 or UAP. The API above is a small JSON stand-in.
- It handles one merchant and one item per order, and runs on your own machine.
- Buyers aren't authenticated or rate limited.
- Slow delivery can't be fixed from the dashboard, so those sales stay lost.
- Razorpay webhooks need a public HTTPS address. Checkout works without one.

## Photos

The product photos are openly licensed images from Wikimedia Commons and Openverse, credited in
`public/img/credits.json`. The products are made up, so a few photos show real brands. Swap them out before any
commercial use.
