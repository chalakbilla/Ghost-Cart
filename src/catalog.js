// price/cost are in rupees here and converted to paise on load.
// deliveryDays / waterproof = what AI buyers can see (null = never published).
// records = what the merchant's own back office knows.
const row = (id, name, category, price, cost, stock, deliveryDays, waterproof, records) =>
  ({ id, name, category, price, cost, stock, deliveryDays, waterproof, records });

const ROWS = [
  row('SH1', 'Stride Road Runner', 'shoes', 3499, 2100, 8, 3, false, { deliveryDays: 3, waterproof: false }),
  row('SH2', 'Stride Trail Grip', 'shoes', 3299, 2000, 6, null, true, { deliveryDays: 2, waterproof: true }),
  row('SH3', 'Dash Lite', 'shoes', 2799, 1700, 5, null, false, { deliveryDays: 3, waterproof: false }),
  row('SH4', 'Monsoon Sprint', 'shoes', 3999, 2600, 4, 2, null, { deliveryDays: 2, waterproof: true }),
  row('SH5', 'Tempo Racer', 'shoes', 4999, 3100, 0, 2, false, { deliveryDays: 2, waterproof: false }),
  row('BP1', 'Commuter 22L', 'backpack', 1899, 1100, 10, 4, null, { deliveryDays: 4, waterproof: true }),
  row('BP2', 'Office Slim 16L', 'backpack', 1499, 900, 7, null, false, { deliveryDays: 2, waterproof: false }),
  row('BP3', 'Trek 45L', 'backpack', 3299, 1900, 0, 3, true, { deliveryDays: 3, waterproof: true }),
  row('BP4', 'Daypack 18L', 'backpack', 999, 650, 12, 6, false, { deliveryDays: 6, waterproof: false }),
  row('BP5', 'Camera Pack 24L', 'backpack', 2799, 1600, 3, null, null, { deliveryDays: 5, waterproof: true }),
  row('JK1', 'Rain Shell', 'jacket', 2499, 1400, 9, null, true, { deliveryDays: 2, waterproof: true }),
  row('JK2', 'City Windbreaker', 'jacket', 1999, 1200, 6, 3, null, { deliveryDays: 3, waterproof: false }),
  row('JK3', 'Storm Parka', 'jacket', 4499, 2700, 5, 4, true, { deliveryDays: 4, waterproof: true }),
  row('JK4', 'Fleece Zip', 'jacket', 1699, 1000, 0, 2, false, { deliveryDays: 2, waterproof: false }),
  row('BT1', 'Steel Bottle 750ml', 'bottle', 699, 350, 30, null, false, { deliveryDays: 2, waterproof: false }),
  row('BT2', 'Insulated Flask 1L', 'bottle', 1299, 750, 15, 3, false, { deliveryDays: 3, waterproof: false }),
  row('HP1', 'Buds Active', 'earbuds', 2999, 1800, 8, 2, null, { deliveryDays: 2, waterproof: true }),
  row('HP2', 'Buds Basic', 'earbuds', 1299, 850, 20, null, false, { deliveryDays: 4, waterproof: false }),
  row('HP3', 'Buds Pro ANC', 'earbuds', 5999, 3800, 4, 2, false, { deliveryDays: 2, waterproof: false }),
  row('HP4', 'Sport Hooks', 'earbuds', 1999, 1200, 0, 3, true, { deliveryDays: 3, waterproof: true }),
];

export const CATEGORIES = [...new Set(ROWS.map((p) => p.category))];

export const seedProducts = () => ROWS.map((p) => ({
  ...p, records: { ...p.records }, price: p.price * 100, listPrice: p.price * 100, cost: p.cost * 100,
}));
