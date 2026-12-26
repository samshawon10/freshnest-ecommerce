import { Router } from "express";
import {
  basket,
  planningQuery,
  product,
  type Options,
} from "@freshnest/shared";
import { Category, Product } from "../../models.js";
import { validate } from "../../security.js";
import { recommend } from "./recommend.js";

// Read-only planner adapter while P02 product reads are pending.
async function options(): Promise<Options> {
  const categories = (
    await Category.find({ active: true })
      .select("slug name")
      .sort({ _id: 1 })
      .lean()
  ).map((c) => ({ id: String(c._id), slug: c.slug, name: c.name }));
  const rows = await Product.find({
    active: true,
    category: { $in: categories.map((c) => c.id) },
  })
    .select(
      "name slug category unit size price discount stock diet image active",
    )
    .sort({ _id: 1 })
    .lean();
  const products = rows.flatMap(({ _id, category, ...fields }) => {
    const parsed = product.safeParse({
      ...fields,
      categoryId: String(category),
    });
    return parsed.success ? [{ id: String(_id), ...parsed.data }] : [];
  });
  return { categories, products };
}
export const planner = Router();
planner.get("/options", async (_req, res) => {
  res.set("Cache-Control", "no-store").json({ data: await options() });
});
planner.post(
  "/recommendations",
  validate(planningQuery, "query"),
  validate(basket),
  async (_req, res) => {
    const { household, days, mode } = res.locals.query;
    res.json({
      data: recommend(
        await options(),
        res.locals.body,
        household * days,
        mode === "check",
      ),
    });
  },
);
