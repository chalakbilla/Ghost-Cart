// The merchant's hard limits. Only code reads these; no model or buyer can change them.
export const POLICY = Object.freeze({
  maxDiscountPct: 15,   // off the original list price, never compounding
  minMarginPct: 20,     // over cost
  maxOrderPaise: 50_000_00,
  quoteTtlMs: 15 * 60 * 1000,
  maxRestockUnits: 10,
});

export function floorPrice(p) {
  const byDiscount = Math.ceil((p.listPrice * (100 - POLICY.maxDiscountPct)) / 100);
  const byMargin = Math.ceil((p.cost * (100 + POLICY.minMarginPct)) / 100);
  return Math.max(byDiscount, byMargin);
}

export function assertPrice(product, paise) {
  if (!Number.isInteger(paise)) throw new Error('Price must be whole paise');
  if (paise < floorPrice(product)) throw new Error(`Price is below the floor for ${product.id}`);
  if (paise > product.listPrice) throw new Error('Price is above list price');
  if (paise > POLICY.maxOrderPaise) throw new Error('Amount is above the order limit');
}
