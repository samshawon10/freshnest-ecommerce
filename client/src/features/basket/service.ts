import {
  basket,
  transfer,
  net,
  type ProductDTO,
  type Basket,
  type Options,
  type Recommendation,
  type Transfer,
} from "@freshnest/shared";
import { api } from "../../api";
export async function loadOptions() {
  return (await api<Options>("basket/options")).data;
}
export async function generate(
  input: Basket,
  household: number,
  days: number,
  mode = "plan",
) {
  return (
    await api<Recommendation>(
      "basket/recommendations?household=" +
        household +
        "&days=" +
        days +
        "&mode=" +
        mode,
      "POST",
      basket.parse(input),
    )
  ).data;
}
export function matches(result: Recommendation, options: Options) {
  return result.items.every((i) =>
    options.products.some(
      (p) =>
        p.id === i.productId &&
        p.stock >= i.quantity &&
        p.size === i.size &&
        p.unit === i.unit &&
        net(p) === i.unitPrice,
    ),
  );
}
// Keep one key and one in-flight request for retries of the same reviewed selection.
export function handoff() {
  let last = "",
    request: Transfer,
    pending: Promise<void> | undefined,
    done = false;
  return (input: Basket, options: Options, household: number, days: number) => {
    if (pending) return pending;
    const key = JSON.stringify(transfer.shape.items.parse(input.items));
    if (key !== last) {
      request = transfer.parse({
        items: input.items,
        requestId: crypto.randomUUID(),
      });
      last = key;
      done = false;
    }
    if (done) return Promise.resolve();

    pending = (async () => {
      const current = await generate(input, household, days, "check");
      if (
        !matches(current, options) ||
        JSON.stringify(
          current.items.map(({ productId, quantity }) => ({
            productId,
            quantity,
          })),
        ) !== key
      )
        throw Object.assign(Error(), { code: "PRICE_CHANGED" });
      await api("cart/transfer", "POST", request);
      done = true;
    })().finally(() => {
      pending = undefined;
    });
    return pending;
  };
}
export function message(error: unknown) {
  const e = error as { code?: string; status?: number };
  if (e?.status === 404)
    return "Cart transfer is pending Member 4 integration. Your basket is still here.";
  if (e?.status === 401) return "Sign in before transferring your basket.";
  if (e?.code === "BUDGET_EXCEEDED")
    return "Your selected items exceed the budget. Reduce quantities or raise the budget.";
  if (e?.status === 409 || e?.code === "PRICE_CHANGED")
    return "Price or availability changed. Review the updated basket and try again.";
  return "We couldn’t reach the store. Please try again.";
}

const pictures: Record<string, string> = {
  miniket: "grains",
  nazirshail: "grains",
  milk: "dairy",
  roti: "bakery",
  masoor: "pantry",
  coconut: "beverages",
  banana: "banana",
  potato: "potato",
  "mustard-oil": "mustard-oil",
};
export function photo(p: ProductDTO) {
  return p.image === "/images/fallback.svg" && Object.hasOwn(pictures, p.slug)
    ? "/images/" + pictures[p.slug] + ".webp"
    : p.image;
}
