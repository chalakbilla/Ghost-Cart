// Pure matching and diagnosis: same input, same answer. No I/O.
export function blockersFor(p, req) {
  const out = [];
  if (p.stock <= 0) out.push('OUT_OF_STOCK');
  if (req.withinDays != null) {
    if (p.deliveryDays == null) out.push('DELIVERY_UNKNOWN');
    else if (p.deliveryDays > req.withinDays) out.push('DELIVERY_TOO_SLOW');
  }
  if (req.waterproof && p.waterproof == null) out.push('DETAIL_MISSING');
  if (req.maxPrice != null && p.price > req.maxPrice) out.push('PRICE');
  return out;
}

export function evaluate(products, req) {
  const candidates = products
    .filter((p) => p.category === req.category)
    .filter((p) => !(req.waterproof && p.waterproof === false))
    .map((p) => ({ product: p, blockers: blockersFor(p, req) }))
    .sort((a, b) => a.blockers.length - b.blockers.length || a.product.price - b.product.price);
  if (!candidates.length) return { product: null, blockers: ['NOT_SOLD'] };
  return candidates[0]; // zero blockers = sale; otherwise the closest miss
}
