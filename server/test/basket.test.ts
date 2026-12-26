import { describe, it, expect } from "vitest";
import {
  categories,
  products,
  coverage,
  measure,
  demand,
  totals,
  type Basket,
} from "@freshnest/shared";
import { recommend } from "../src/modules/basket/recommend";
const options = { categories, products };
const input: Basket = { items: [], budget: 1500, diet: [] };
const [rice, small, potato, banana, lentils, milk] = products;
describe("Smart Basket", () => {
  it("normalizes only compatible dimensions and scales whole packs", () => {
    expect(measure(rice)).toEqual({ amount: 5000, unit: "g" });
    expect(measure(lentils)).toEqual({ amount: 500, unit: "g" });
    expect(measure(milk)).toEqual({ amount: 1000, unit: "ml" });
    expect(measure(products[6])).toEqual({ amount: 500, unit: "ml" });
    expect(demand(milk, "grains", 1)).toBeNull();
    expect(demand(small, "grains", 7)?.packs).toBe(2);
    expect(demand(small, "grains", 14)?.packs).toBe(3);
  });
  it("ranks useful coverage per net taka, with stable IDs and stock tie breaks", () => {
    const cheap = { ...rice, price: 110, discount: 20, size: 1 };
    const plan = (ps: typeof products) =>
      recommend({ categories, products: ps }, input, 1).items[0];
    expect(plan([small, cheap]).productId).toBe(rice.id);
    expect(plan([small, { ...cheap, price: 118, stock: 1 }]).productId).toBe(
      small.id,
    );
    expect(
      plan([small, { ...cheap, price: 118, stock: small.stock }]).productId,
    ).toBe(rice.id);
    expect(plan([small, rice]).productId).toBe(small.id);
  });
  it("handles missing, constrained and excluded products", () => {
    expect(recommend({ categories, products: [] }, input, 7).items).toEqual([]);
    expect(recommend(options, { ...input, budget: 1 }, 7).items).toEqual([]);
    const result = recommend(
      {
        ...options,
        products: [
          { ...rice, active: false },
          { ...small, stock: 1 },
          milk,
          products[8],
        ],
      },
      { ...input, diet: ["vegan", "gluten-free"] },
      14,
    );
    expect(result.items).toMatchObject([{ productId: small.id, quantity: 1 }]);
    expect(
      coverage(options, result.items, 14, ["vegan"]).find(
        (g) => g.slug === "grains",
      )?.share,
    ).toBeLessThan(1);
    expect(
      coverage(options, result.items, 14, ["vegan"]).some(
        (g) => g.slug === "dairy",
      ),
    ).toBe(false);
  });
  it("prioritizes missing categories over top ups and validates existing lines", () => {
    const items = [{ productId: small.id, quantity: 1 }];
    const result = recommend(options, { ...input, budget: 196, items }, 14);
    expect(result.items[0].quantity).toBe(1);
    expect(result.items[1].productId).toBe(potato.id);
    expect(() =>
      recommend(options, { ...input, budget: 97, items }, 14),
    ).toThrow("BUDGET_EXCEEDED");
    expect(() =>
      recommend(
        options,
        { ...input, items: [{ productId: milk.id, quantity: 21 }] },
        14,
      ),
    ).toThrow("UNAVAILABLE_ITEM");
    expect(() =>
      recommend(
        options,
        {
          ...input,
          diet: ["vegan"],
          items: [{ productId: milk.id, quantity: 1 }],
        },
        14,
      ),
    ).toThrow("UNAVAILABLE_ITEM");
  });
  it("is deterministic under catalog permutations and respects every budget", () => {
    for (const budget of [1, 12, 50, 89, 100, 234, 399, 500, 1500, 9999]) {
      const b = { ...input, budget };
      const result = recommend(options, b, 14);
      expect(result).toEqual(
        recommend({ categories, products: [...products].reverse() }, b, 14),
      );
      expect(result.remainingBudget).toBeGreaterThanOrEqual(0);
      expect(result.total + result.remainingBudget).toBe(budget);
      expect(
        result.items.reduce((s, i) => s + i.unitPrice * i.quantity, 0),
      ).toBe(result.total);
      expect(new Set(result.items.map((i) => i.productId)).size).toBe(
        result.items.length,
      );
    }
  });
  it("recalculates edited totals and refuses invalid discounts", () => {
    const items = [
      { productId: potato.id, quantity: 2 },
      { productId: banana.id, quantity: 1 },
    ];
    expect(totals(items, products, 200)).toEqual({
      total: 102,
      remainingBudget: 98,
      savings: 6,
    });
    expect(totals(items.slice(1), products, 200).savings).toBe(0);
    expect(() =>
      totals(items, [banana, { ...potato, discount: potato.price }], 200),
    ).toThrow();
    expect(
      recommend(options, { ...input, items }, 14, true).items,
    ).toHaveLength(2);
  });
});
