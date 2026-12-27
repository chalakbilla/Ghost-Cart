// Turns the loss ledger into bounded fix proposals and replays buyers to measure each one.
import { POLICY, floorPrice } from './policy.js';
import { evaluate } from './match.js';

export function applyFix(products, fix) {
  return products.map((p) => {
    if (p.id !== fix.productId) return p;
    // Facts are copied from the merchant's records, never generated.
    if (fix.type === 'publish_delivery') return { ...p, deliveryDays: p.records.deliveryDays };
    if (fix.type === 'publish_detail') return { ...p, waterproof: p.records.waterproof };
    if (fix.type === 'discount') return { ...p, price: fix.newPrice };
    if (fix.type === 'restock') return { ...p, stock: p.stock + fix.units };
    throw new Error('Unknown fix type');
  });
}

function impact(products, losses, fix) {
  const next = applyFix(products, fix);
  let wins = 0;
  let revenue = 0;
  let margin = 0;
  for (const loss of losses) {
    const r = evaluate(next, loss.request);
    if (r.blockers.length) continue;
    wins += 1;
    revenue += r.product.price;
    margin += r.product.price - r.product.cost;
  }
  return { wins, revenue, margin };
}

export function proposeFixes(products, losses) {
  const open = losses.filter((l) => l.status === 'open');
  const out = [];
  for (const p of products) {
    const mine = open.filter((l) => l.productId === p.id);
    if (!mine.length) continue;
    const has = (reason) => mine.filter((l) => l.reasons.includes(reason));
    const add = (fix, affected, label) => out.push({
      ...fix, id: `${fix.type}:${p.id}:${fix.newPrice ?? fix.units ?? ''}`,
      productName: p.name, label, affected: affected.length, ...impact(products, open, fix),
    });

    if (has('DELIVERY_UNKNOWN').length && p.records.deliveryDays != null) {
      add({ type: 'publish_delivery', productId: p.id }, has('DELIVERY_UNKNOWN'),
        `Publish delivery time (${p.records.deliveryDays} days, from your records)`);
    }
    if (has('DETAIL_MISSING').length && p.records.waterproof != null) {
      add({ type: 'publish_detail', productId: p.id }, has('DETAIL_MISSING'),
        `Publish "waterproof: ${p.records.waterproof ? 'yes' : 'no'}" (from your records)`);
    }
    if (has('OUT_OF_STOCK').length) {
      const units = Math.min(has('OUT_OF_STOCK').length, POLICY.maxRestockUnits);
      add({ type: 'restock', productId: p.id, units }, has('OUT_OF_STOCK'),
        `Restock ${units} unit(s) (approve only once they are on the shelf)`);
    }
    const priced = has('PRICE');
    if (priced.length) {
      const floor = floorPrice(p);
      const options = [...new Set(priced.map((l) => l.request.maxPrice))]
        .filter((v) => v >= floor && v < p.price)
        .map((newPrice) => ({ newPrice, ...impact(products, open, { type: 'discount', productId: p.id, newPrice }) }))
        .sort((a, b) => b.margin - a.margin || b.newPrice - a.newPrice);
      if (options.length) {
        const { newPrice } = options[0];
        add({ type: 'discount', productId: p.id, newPrice }, priced,
          `Lower price from ₹${p.price / 100} to ₹${newPrice / 100} (floor ₹${floor / 100})`);
      }
    }
  }
  return out.sort((a, b) => b.revenue - a.revenue || b.affected - a.affected);
}
