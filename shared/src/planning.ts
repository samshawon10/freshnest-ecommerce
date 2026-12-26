import { z } from "zod";
import type { Basket, ProductDTO } from "./index.js";

// P01 context travels separately from the strict Basket body.
export const planningQuery = z.strictObject({
  household: z.coerce.number().int().min(1).max(20).default(2),
  days: z.coerce.number().int().min(1).max(30).default(7),
  mode: z.enum(["plan", "check"]).default("plan"),
});
export type Options = {
  categories: { id: string; slug: string; name: string }[];
  products: ProductDTO[];
};
export type Recommendation = {
  items: (Basket["items"][number] &
    Pick<ProductDTO, "name" | "unit" | "size"> & { unitPrice: number })[];
  total: number;
  remainingBudget: number;
};
export const net = (p: ProductDTO) => p.price - p.discount;
export function totals(
  items: Basket["items"],
  products: ProductDTO[],
  budget: number,
) {
  const byId = new Map(products.map((p) => [p.id, p]));
  let total = 0n,
    savings = 0n;
  for (const { productId, quantity } of items) {
    const p = byId.get(productId);
    if (
      !p ||
      !Number.isSafeInteger(p.price) ||
      !Number.isSafeInteger(p.discount) ||
      p.discount < 0 ||
      p.price <= p.discount
    )
      throw Error("Invalid product");
    total += BigInt(net(p)) * BigInt(quantity);
    savings += BigInt(p.discount) * BigInt(quantity);
  }
  if (
    total > BigInt(Number.MAX_SAFE_INTEGER) ||
    savings > BigInt(Number.MAX_SAFE_INTEGER)
  )
    throw RangeError("Amount outside supported range");
  return {
    total: Number(total),
    savings: Number(savings),
    remainingBudget: budget - Number(total),
  };
}
// Shopping estimates per person-day. Each dimension has its own target.
export const targets = [
  { slug: "grains", label: "Rice & grains", rates: { g: 150 } },
  { slug: "produce", label: "Fresh produce", rates: { g: 200, piece: 1 } },
  { slug: "pantry", label: "Pantry", rates: { g: 40, ml: 20 } },
  { slug: "dairy", label: "Dairy", rates: { ml: 150 } },
  { slug: "bakery", label: "Bakery", rates: { pack: 0.125, piece: 1, g: 75 } },
  { slug: "beverages", label: "Beverages", rates: { ml: 200, piece: 0.25 } },
] as const;
export function measure(p: ProductDTO) {
  const unit = p.unit === "kg" ? "g" : p.unit === "litre" ? "ml" : p.unit;
  return { unit, amount: p.size * (unit === p.unit ? 1 : 1000) };
}
export function demand(p: ProductDTO, slug: string, peopleDays: number) {
  const { unit, amount } = measure(p);
  const rates: Partial<Record<typeof unit, number>> =
    targets.find((t) => t.slug === slug)?.rates ?? {};
  const rate = rates[unit];
  if (!rate) return null;
  const target = Math.ceil(rate * peopleDays);
  return { unit, target, amount, packs: Math.ceil(target / amount) };
}
export function compatible(p: ProductDTO, diet: Basket["diet"]) {
  return p.active && p.stock > 0 && diet.every((tag) => p.diet.includes(tag));
}
export function coverage(
  options: Options,
  items: Basket["items"],
  peopleDays: number,
  diet: Basket["diet"],
) {
  const amounts = new Map(items.map((x) => [x.productId, x.quantity]));
  return targets
    .filter(
      (t) =>
        !(
          t.slug === "dairy" &&
          (diet.includes("vegan") || diet.includes("dairy-free"))
        ),
    )
    .map((t) => {
      const category = options.categories.find((c) => c.slug === t.slug);
      const candidates = options.products.filter(
        (p) =>
          p.categoryId === category?.id &&
          compatible(p, diet) &&
          demand(p, t.slug, peopleDays),
      );
      // Independent alternatives contribute a share of this category's shopping target.
      const share = candidates.reduce((s, p) => {
        const d = demand(p, t.slug, peopleDays)!;
        return s + ((amounts.get(p.id) ?? 0) * d.amount) / d.target;
      }, 0);
      return { ...t, candidates, share };
    });
}
