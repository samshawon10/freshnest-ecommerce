import {
  compatible,
  coverage,
  demand,
  net,
  totals,
  type Basket,
  type Options,
  type Recommendation,
} from "@freshnest/shared";
import { ApiError } from "../../security.js";
export function recommend(
  options: Options,
  b: Basket,
  peopleDays: number,
  check = false,
): Recommendation {
  const products = new Map(options.products.map((p) => [p.id, p]));
  const counts = new Map(b.items.map((i) => [i.productId, i.quantity]));
  let remaining = b.budget;
  for (const [id, q] of counts) {
    const p = products.get(id);
    if (!p || !compatible(p, b.diet) || q > p.stock)
      throw new ApiError(409, "UNAVAILABLE_ITEM");
    if (BigInt(net(p)) * BigInt(q) > BigInt(remaining))
      throw new ApiError(409, "BUDGET_EXCEEDED");
    remaining -= net(p) * q;
  }
  if (!check) {
    const groups = coverage(options, b.items, peopleDays, b.diet);
    // Fill empty categories before topping up existing ones, one pack per round.
    for (let round = 0; round < 999 && remaining > 0; round++) {
      let changed = false;
      for (const group of groups) {
        if (group.share >= 1 - 1e-10 || (!round && group.share > 0)) continue;
        const ranked = group.candidates
          .flatMap((p) => {
            const have = counts.get(p.id) ?? 0;
            if (
              have >= Math.min(999, p.stock) ||
              net(p) > remaining ||
              (!have && counts.size >= 100)
            )
              return [];
            const d = demand(p, group.slug, peopleDays)!;
            const share = d.amount / d.target;
            const useful = BigInt(
              Math.round(Math.min(1 - group.share, share) * 1000000),
            );
            return [{ p, have, share, useful, available: p.stock - have }];
          })
          .sort((a, b) => {
            const diff =
              b.useful * BigInt(net(a.p)) - a.useful * BigInt(net(b.p));
            if (diff !== 0n) return diff > 0n ? 1 : -1;
            return (
              net(a.p) - net(b.p) ||
              b.available - a.available ||
              a.p.id.localeCompare(b.p.id)
            );
          });
        const best = ranked[0];
        if (!best) continue;
        counts.set(best.p.id, best.have + 1);
        group.share += best.share;
        remaining -= net(best.p);
        changed = true;
      }
      if (round && !changed) break;
    }
  }
  const items = Array.from(counts, ([productId, quantity]) => {
    const p = products.get(productId)!;
    return {
      productId,
      quantity,
      name: p.name,
      unit: p.unit,
      size: p.size,
      unitPrice: net(p),
    };
  });
  try {
    const { total, remainingBudget } = totals(
      items,
      options.products,
      b.budget,
    );
    return { items, total, remainingBudget };
  } catch {
    throw new ApiError(409, "AMOUNT_OUT_OF_RANGE");
  }
}
