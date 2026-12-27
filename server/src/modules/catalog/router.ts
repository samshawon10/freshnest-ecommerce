import { Router } from "express";
import mongoose, { Types } from "mongoose";
import { catalogQuery, id, reviewInput } from "@freshnest/shared";
import { z } from "zod";
import {
  Category,
  Order,
  Product,
  Review,
  User,
  Wishlist,
} from "../../models.js";
import {
  activeSession,
  ApiError,
  authorize,
  validate,
  type Config,
} from "../../security.js";

const productProjection = {
  name: 1,
  slug: 1,
  category: 1,
  unit: 1,
  size: 1,
  price: 1,
  discount: 1,
  stock: 1,
  diet: 1,
  image: 1,
  images: 1,
  description: 1,
  active: 1,
};
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const productParams = z.strictObject({
  productId: z.union([
    id,
    z
      .string()
      .trim()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  ]),
});
const objectIdParams = z.strictObject({ productId: id });
const reviewsQuery = z.strictObject({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(60).default(10),
});
async function publicProducts(query: Record<string, unknown>) {
  const parsed = catalogQuery.parse(query);
  const match: Record<string, unknown> = { active: true };
  if (parsed.q)
    match.$or = ["name", "description", "slug"].map((k) => ({
      [k]: { $regex: escapeRegex(parsed.q!), $options: "i" },
    }));
  if (parsed.category) {
    const c = Types.ObjectId.isValid(parsed.category)
      ? await Category.findOne({ _id: parsed.category, active: true })
          .select("_id")
          .lean()
      : await Category.findOne({ slug: parsed.category, active: true })
          .select("_id")
          .lean();
    if (!c)
      return {
        data: [],
        meta: { page: parsed.page, limit: parsed.limit, total: 0 },
      };
    match.category = c._id;
  }
  const sorts: Record<string, Record<string, 1 | -1>> = {
    price: { effectivePrice: 1, _id: 1 },
    "-price": { effectivePrice: -1, _id: 1 },
    newest: { createdAt: -1, _id: -1 },
    rating: { averageRating: -1, _id: 1 },
    name: { name: 1, _id: 1 },
    "-name": { name: -1, _id: 1 },
  };
  const sort = sorts[parsed.sort] ?? sorts.name;
  const stages: mongoose.PipelineStage[] = [
    { $match: match },
    { $addFields: { effectivePrice: { $subtract: ["$price", "$discount"] } } },
    {
      $lookup: {
        from: Category.collection.name,
        localField: "category",
        foreignField: "_id",
        as: "activeCategory",
      },
    },
    { $match: { "activeCategory.active": true } },
    { $unset: "activeCategory" },
    {
      $lookup: {
        from: Review.collection.name,
        let: { pid: "$_id" },
        pipeline: [
          { $match: { $expr: { $eq: ["$product", "$$pid"] } } },
          {
            $group: {
              _id: null,
              average: { $avg: "$rating" },
              count: { $sum: 1 },
            },
          },
        ],
        as: "ratingSummary",
      },
    },
    {
      $addFields: {
        averageRating: {
          $ifNull: [{ $arrayElemAt: ["$ratingSummary.average", 0] }, 0],
        },
        reviewCount: {
          $ifNull: [{ $arrayElemAt: ["$ratingSummary.count", 0] }, 0],
        },
      },
    },
  ];
  if (parsed.minPrice !== undefined)
    stages.push({ $match: { effectivePrice: { $gte: parsed.minPrice } } });
  if (parsed.maxPrice !== undefined)
    stages.push({
      $match: {
        effectivePrice: {
          ...(parsed.minPrice === undefined ? {} : { $gte: parsed.minPrice }),
          $lte: parsed.maxPrice,
        },
      },
    });
  if (parsed.minRating !== undefined)
    stages.push({ $match: { averageRating: { $gte: parsed.minRating } } });
  if (parsed.available === "true")
    stages.push({ $match: { stock: { $gt: 0 } } });
  if (parsed.available === "false") stages.push({ $match: { stock: 0 } });
  const [result] = await Product.aggregate([
    { $match: match },
    ...stages.slice(1),
    {
      $facet: {
        rows: [
          { $sort: sort },
          { $skip: (parsed.page - 1) * parsed.limit },
          { $limit: parsed.limit },
          {
            $project: {
              ...productProjection,
              averageRating: 1,
              reviewCount: 1,
              effectivePrice: 1,
            },
          },
        ],
        count: [{ $count: "total" }],
      },
    },
  ]).option({ maxTimeMS: 8000 });
  return {
    data: result.rows.map((p: any) => ({
      ...p,
      id: String(p._id),
      categoryId: String(p.category),
    })),
    meta: {
      page: parsed.page,
      limit: parsed.limit,
      total: result.count[0]?.total ?? 0,
    },
  };
}
export function catalogRouter(c: Config) {
  const r = Router();
  r.get("/categories", async (_req, res) => {
    const rows = await Category.find({ active: true })
      .select("name slug")
      .sort({ name: 1, _id: 1 })
      .lean();
    res.json({
      data: rows.map((x) => ({
        id: String(x._id),
        name: x.name,
        slug: x.slug,
      })),
    });
  });
  r.get("/products", validate(catalogQuery, "query"), async (_req, res) => {
    const result = await publicProducts(res.locals.query);
    res.json(result);
  });
  r.get(
    "/products/:productId",
    validate(productParams, "params"),
    async (_req, res) => {
      const productId = res.locals.params.productId as string;
      const p = await Product.findOne({
        active: true,
        ...(Types.ObjectId.isValid(productId)
          ? { _id: productId }
          : { slug: productId }),
      })
        .select(productProjection)
        .lean();
      if (!p) throw new ApiError(404, "PRODUCT_NOT_FOUND");
      const category = await Category.findById(p.category)
        .select("name slug active")
        .lean();
      if (!category?.active) throw new ApiError(404, "PRODUCT_NOT_FOUND");
      const stats = await Review.aggregate([
        { $match: { product: p._id } },
        {
          $group: {
            _id: "$rating",
            count: { $sum: 1 },
            average: { $avg: "$rating" },
          },
        },
      ]);
      const count = stats.reduce((n, x) => n + x.count, 0),
        weighted = stats.reduce((n, x) => n + x._id * x.count, 0);
      res.json({
        data: {
          ...p,
          id: String(p._id),
          categoryId: String(p.category),
          category: category
            ? {
                id: String(p.category),
                name: category.name,
                slug: category.slug,
              }
            : null,
          effectivePrice: p.price - p.discount,
          averageRating: count ? weighted / count : 0,
          reviewCount: count,
          ratingDistribution: Object.fromEntries(
            [1, 2, 3, 4, 5].map((n) => [
              n,
              stats.find((x) => x._id === n)?.count ?? 0,
            ]),
          ),
        },
      });
    },
  );
  r.get(
    "/products/:productId/related",
    validate(productParams, "params"),
    async (_req, res) => {
      const productId = res.locals.params.productId as string;
      const current = await Product.findOne({
        active: true,
        ...(Types.ObjectId.isValid(productId)
          ? { _id: productId }
          : { slug: productId }),
      })
        .select("_id category")
        .lean();
      if (!current) throw new ApiError(404, "PRODUCT_NOT_FOUND");
      const rows = await Product.aggregate([
        {
          $match: {
            active: true,
            category: current.category,
            _id: { $ne: current._id },
          },
        },
        {
          $lookup: {
            from: Category.collection.name,
            localField: "category",
            foreignField: "_id",
            as: "activeCategory",
          },
        },
        { $match: { "activeCategory.active": true } },
        { $unset: "activeCategory" },
        {
          $addFields: {
            effectivePrice: { $subtract: ["$price", "$discount"] },
          },
        },
        {
          $lookup: {
            from: Review.collection.name,
            let: { pid: "$_id" },
            pipeline: [
              { $match: { $expr: { $eq: ["$product", "$$pid"] } } },
              {
                $group: {
                  _id: null,
                  average: { $avg: "$rating" },
                  count: { $sum: 1 },
                },
              },
            ],
            as: "ratingSummary",
          },
        },
        {
          $addFields: {
            averageRating: {
              $ifNull: [{ $arrayElemAt: ["$ratingSummary.average", 0] }, 0],
            },
            reviewCount: {
              $ifNull: [{ $arrayElemAt: ["$ratingSummary.count", 0] }, 0],
            },
          },
        },
        { $sort: { stock: -1, averageRating: -1, _id: 1 } },
        { $limit: 4 },
        {
          $project: {
            ...productProjection,
            effectivePrice: 1,
            averageRating: 1,
            reviewCount: 1,
          },
        },
      ]).option({ maxTimeMS: 8000 });
      res.json({
        data: rows.map((p: any) => ({
          ...p,
          id: String(p._id),
          categoryId: String(p.category),
        })),
      });
    },
  );
  r.get(
    "/products/:productId/reviews",
    validate(productParams, "params"),
    validate(reviewsQuery, "query"),
    async (req, res) => {
      const productId = res.locals.params.productId as string;
      const visible = await Product.findOne({
        active: true,
        ...(Types.ObjectId.isValid(productId)
          ? { _id: productId }
          : { slug: productId }),
      })
        .select("_id category")
        .lean();
      if (
        !visible ||
        !(await Category.exists({ _id: visible.category, active: true }))
      )
        throw new ApiError(404, "PRODUCT_NOT_FOUND");
      const { page, limit } = res.locals.query;
      const filter = { product: visible._id };
      const [data, total, session] = await Promise.all([
        Review.find(filter)
          .sort({ createdAt: -1, _id: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .populate("user", "name")
          .populate("order", "status")
          .lean(),
        Review.countDocuments(filter),
        activeSession(c, req.cookies.session),
      ]);
      res.json({
        data: data.map((x) => {
          const owner =
            !!session &&
            session.role === "customer" &&
            String((x.user as any)?._id ?? x.user) === session.id;
          return {
            id: String(x._id),
            rating: x.rating,
            body: x.body,
            createdAt: x.createdAt,
            customer: (x.user as any)?.name ?? "Customer",
            verifiedPurchase: (x.order as any)?.status === "delivered",
            canEdit: owner,
            ...(owner
              ? { orderId: String((x.order as any)?._id ?? x.order) }
              : {}),
          };
        }),
        meta: { page, limit, total },
      });
    },
  );
  r.get("/wishlist", authorize(c, "customer"), async (_req, res) => {
    const rows = await Wishlist.find({ user: res.locals.user.id })
      .populate({
        path: "product",
        match: { active: true },
        select:
          "name slug category unit size price discount stock image images description",
        populate: {
          path: "category",
          match: { active: true },
          select: "name slug",
        },
      })
      .sort({ createdAt: -1 })
      .lean();
    res.set("Cache-Control", "private, no-store").json({
      data: rows.flatMap((x) => {
        const p = x.product as any;
        return p?.category
          ? [{ ...p, id: String(p._id), categoryId: String(p.category._id) }]
          : [];
      }),
    });
  });
  r.put(
    "/wishlist/:productId",
    authorize(c, "customer"),
    validate(objectIdParams, "params"),
    async (_req, res) => {
      const productId = res.locals.params.productId as string;
      if (!(await Product.exists({ _id: productId, active: true })))
        throw new ApiError(404, "PRODUCT_NOT_FOUND");
      await Wishlist.updateOne(
        { user: res.locals.user.id, product: productId },
        { $setOnInsert: { user: res.locals.user.id, product: productId } },
        { upsert: true },
      );
      res.status(204).end();
    },
  );
  r.delete(
    "/wishlist/:productId",
    authorize(c, "customer"),
    validate(objectIdParams, "params"),
    async (_req, res) => {
      await Wishlist.deleteOne({
        user: res.locals.user.id,
        product: res.locals.params.productId,
      });
      res.status(204).end();
    },
  );
  r.put(
    "/products/:productId/review",
    authorize(c, "customer"),
    validate(productParams, "params"),
    validate(reviewInput),
    async (_req, res) => {
      const productId = res.locals.params.productId as string,
        userId = res.locals.user.id,
        body = res.locals.body;
      const product = await Product.findOne({
        active: true,
        ...(Types.ObjectId.isValid(productId)
          ? { _id: productId }
          : { slug: productId }),
      })
        .select("_id category")
        .lean();
      if (
        !product ||
        !(await Category.exists({ _id: product.category, active: true }))
      )
        throw new ApiError(404, "PRODUCT_NOT_FOUND");
      const order = await Order.findOne({
        _id: body.orderId,
        user: userId,
        status: "delivered",
        "items.product": product._id,
      })
        .select("_id")
        .lean();
      if (!order) throw new ApiError(403, "PURCHASE_NOT_VERIFIED");
      const review = await Review.findOneAndUpdate(
        { user: userId, product: product._id },
        { $set: { rating: body.rating, body: body.body, order: order._id } },
        { upsert: true, returnDocument: "after", runValidators: true },
      );
      res.json({
        data: {
          id: String(review!._id),
          rating: review!.rating,
          body: review!.body,
          verifiedPurchase: true,
        },
      });
    },
  );
  r.delete(
    "/products/:productId/review",
    authorize(c, "customer"),
    validate(productParams, "params"),
    async (_req, res) => {
      const productId = res.locals.params.productId as string;
      const product = await Product.findOne(
        Types.ObjectId.isValid(productId)
          ? { _id: productId }
          : { slug: productId },
      )
        .select("_id")
        .lean();
      if (!product) throw new ApiError(404, "PRODUCT_NOT_FOUND");
      const result = await Review.deleteOne({
        user: res.locals.user.id,
        product: product._id,
      });
      if (!result.deletedCount) throw new ApiError(404, "REVIEW_NOT_FOUND");
      res.status(204).end();
    },
  );
  return r;
}
