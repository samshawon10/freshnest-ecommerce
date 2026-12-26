import { afterEach, expect, it, vi } from "vitest";
import { categories, products, transfer } from "@freshnest/shared";
import { handoff } from "../src/features/basket/service";
const options = { categories, products };
const item = { productId: products[0].id, quantity: 1 };
const input = { budget: 500, diet: [], items: [item] };
const checked = (unitPrice = 400) =>
  Response.json({
    data: {
      items: [{ ...item, size: 5, unit: "kg", unitPrice }],
      total: unitPrice,
      remainingBudget: 500 - unitPrice,
    },
  });
afterEach(() => {
  vi.unstubAllGlobals();
});
it("blocks duplicate or injected lines before sending", () => {
  const send = handoff();
  expect(() =>
    send({ ...input, items: [item, item] }, options, 1, 1),
  ).toThrow();
  expect(
    transfer.safeParse({
      requestId: crypto.randomUUID(),
      items: [{ ...item, price: 0 }],
    }).success,
  ).toBe(false);
});
it("preflights stock and price, coalesces clicks and keeps the idempotency key after a network error", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(checked())
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(checked())
    .mockResolvedValueOnce(Response.json({ data: { items: [] } }));
  vi.stubGlobal("fetch", fetch);
  const send = handoff();
  const attempt = () => send(input, options, 1, 1);
  const first = attempt();
  expect(attempt()).toBe(first);
  await expect(first).rejects.toThrow("offline");
  await attempt();
  await attempt();
  expect(fetch).toHaveBeenCalledTimes(4);
  const [url, init] = fetch.mock.calls[1];
  expect(url).toBe("/api/v1/cart/transfer");
  expect(init.headers["X-FreshNest"]).toBe("1");
  expect(transfer.parse(JSON.parse(init.body)).items).toEqual([item]);
  expect(fetch.mock.calls[3][1].body).toBe(init.body);
});
it("never posts a transfer after a stale price or stock conflict", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(checked(410))
    .mockResolvedValueOnce(
      Response.json(
        { error: { code: "UNAVAILABLE_ITEM", message: "stock" } },
        { status: 409 },
      ),
    );
  vi.stubGlobal("fetch", fetch);
  const send = handoff();
  await expect(send(input, options, 1, 1)).rejects.toMatchObject({
    code: "PRICE_CHANGED",
  });
  await expect(send(input, options, 1, 1)).rejects.toMatchObject({
    status: 409,
  });
  expect(fetch.mock.calls.every(([url]) => url.includes("mode=check"))).toBe(
    true,
  );
});
