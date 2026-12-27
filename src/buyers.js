// Simulated AI buyers. Seeded, so every demo run tells the same story.
import { CATEGORIES } from './catalog.js';

const BUDGETS = { shoes: [2999, 3300, 3600, 4200], backpack: [1300, 1700, 2000, 3000],
  jacket: [1800, 2300, 2600, 4600], bottle: [650, 800, 1400], earbuds: [1200, 1800, 2700, 3200] };

export function simulatedBuyers(n = 50, seed = 7) {
  let s = seed;
  const rand = (k) => { s = (s * 48271) % 2147483647; return s % k; };
  return Array.from({ length: n }, (_, i) => {
    const category = CATEGORIES[rand(CATEGORIES.length)];
    const req = { category, maxPrice: BUDGETS[category][rand(BUDGETS[category].length)] * 100 };
    if (rand(3) > 0) req.withinDays = 2 + rand(4);
    if (category !== 'bottle' && rand(3) === 0) req.waterproof = true;
    return { buyer: `sim-buyer-${i + 1}`, request: req };
  });
}
