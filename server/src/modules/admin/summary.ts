import {
  orderFlow,
  timeZone,
  money,
  type AdminSummary,
  type SummaryDays,
} from "@freshnest/shared";
import { Order, Payment, Product, User } from "../../models.js";
import { ApiError } from "../../security.js";

const dayMs = 86400000;
const calendar = new Intl.DateTimeFormat("sv-SE", {
  timeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const threshold = 5;
const amount = (value: unknown) => {
  const parsed = money.safeParse(value);
  if (!parsed.success) throw new ApiError(500, "SUMMARY_OUT_OF_RANGE");
  return parsed.data;
};

export async function summarize(
  days: SummaryDays,
  now = new Date(),
): Promise<AdminSummary> {
  // Bangladesh uses UTC+06 throughout these recent reporting windows.
  const tomorrow = Date.parse(calendar.format(now) + "T00:00:00+06:00") + dayMs;
  const start = new Date(tomorrow - days * dayMs);
  const previous = new Date(start.getTime() - days * dayMs);
  const statuses = Object.keys(orderFlow) as (keyof typeof orderFlow)[];
  const [customers, stock, [report]] = await Promise.all([
    User.countDocuments({ role: "customer" }).maxTimeMS(8000),
    Product.aggregate([
      {
        $group: {
          _id: null,
          products: { $sum: 1 },
          active: { $sum: { $cond: ["$active", 1, 0] } },
          available: { $sum: { $cond: ["$active", { $toLong: "$stock" }, 0] } },
          lowStockCount: {
            $sum: {
              $cond: [
                {
                  $and: [
                    "$active",
                    { $gt: ["$stock", 0] },
                    { $lte: ["$stock", threshold] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          outOfStock: {
            $sum: {
              $cond: [{ $and: ["$active", { $eq: ["$stock", 0] }] }, 1, 0],
            },
          },
        },
      },
    ]).option({ maxTimeMS: 8000 }),
    Order.aggregate([
      {
        $match: {
          status: { $in: statuses },
          createdAt: { $gte: previous, $lte: now },
        },
      },
      {
        $project: {
          createdAt: 1,
          status: 1,
          total: 1,
          method: 1,
          "items.product": 1,
          "items.quantity": 1,
          "items.name": 1,
        },
      },
      // One settlement flag per order, regardless of how many attempts were made.
      {
        $lookup: {
          from: Payment.collection.name,
          localField: "_id",
          foreignField: "order",
          let: { due: "$total", channel: "$method" },
          pipeline: [
            {
              $match: {
                currency: "BDT",
                status: { $in: ["paid", "refunded"] },
                $expr: {
                  $and: [
                    { $eq: ["$amount", "$$due"] },
                    { $eq: ["$method", "$$channel"] },
                  ],
                },
              },
            },
            {
              $group: {
                _id: null,
                refund: { $max: { $eq: ["$status", "refunded"] } },
                verified: {
                  $max: {
                    $and: [
                      { $eq: ["$status", "paid"] },
                      {
                        $or: [
                          { $eq: ["$method", "cod"] },
                          {
                            $and: [
                              { $eq: ["$method", "sslcommerz"] },
                              {
                                $ne: [
                                  {
                                    $trim: {
                                      input: { $ifNull: ["$validationId", ""] },
                                    },
                                  },
                                  "",
                                ],
                              },
                            ],
                          },
                        ],
                      },
                    ],
                  },
                },
              },
            },
          ],
          as: "payment",
        },
      },
      {
        $set: {
          settled: {
            $and: [
              { $eq: [{ $first: "$payment.verified" }, true] },
              { $eq: [{ $first: "$payment.refund" }, false] },
              {
                $or: [
                  { $eq: ["$status", "delivered"] },
                  {
                    $and: [
                      { $eq: ["$method", "sslcommerz"] },
                      { $in: ["$status", ["confirmed", "packed", "shipped"]] },
                    ],
                  },
                ],
              },
            ],
          },
        },
      },
      {
        $facet: {
          series: [
            {
              $group: {
                _id: {
                  date: {
                    $dateToString: {
                      date: "$createdAt",
                      timezone: timeZone,
                      format: "%Y-%m-%d",
                    },
                  },
                  status: "$status",
                },
                orders: { $sum: 1 },
                gross: {
                  $sum: {
                    $cond: [
                      { $eq: ["$status", "cancelled"] },
                      0,
                      { $toLong: "$total" },
                    ],
                  },
                },
                revenue: {
                  $sum: { $cond: ["$settled", { $toLong: "$total" }, 0] },
                },
              },
            },
          ],
          recent: [
            { $match: { createdAt: { $gte: start } } },
            { $sort: { createdAt: -1, _id: -1 } },
            { $limit: 5 },
            {
              $project: {
                _id: 0,
                id: { $toString: "$_id" },
                createdAt: 1,
                status: 1,
                total: 1,
                method: 1,
                settled: 1,
              },
            },
          ],
          top: [
            { $match: { createdAt: { $gte: start }, settled: true } },
            { $unwind: "$items" },
            {
              $group: {
                _id: "$items.product",
                name: {
                  $top: {
                    sortBy: { createdAt: -1, _id: -1 },
                    output: "$items.name",
                  },
                },
                units: { $sum: "$items.quantity" },
              },
            },
            { $sort: { units: -1, _id: 1 } },
            { $limit: 5 },
            {
              $project: {
                _id: 0,
                id: { $toString: "$_id" },
                name: 1,
                units: 1,
              },
            },
          ],
        },
      },
    ]).option({ maxTimeMS: 8000 }),
  ]);
  const inventory = stock[0];
  const daily = Array.from({ length: days }, (_, i) => ({
    date: calendar.format(start.getTime() + i * dayMs),
    orders: 0,
    gross: 0,
    revenue: 0,
  }));
  const byDate = new Map(daily.map((d) => [d.date, d]));
  const breakdown = Object.fromEntries(
    statuses.map((s) => [s, 0]),
  ) as AdminSummary["statuses"];
  const priorDays = new Set<string>();
  let priorRevenue = 0,
    priorOrders = 0;
  for (const row of report.series) {
    const date = byDate.get(row._id.date);
    if (!date) {
      priorDays.add(row._id.date);
      priorOrders += row.orders;
      priorRevenue = amount(priorRevenue + amount(row.revenue));
      continue;
    }
    breakdown[row._id.status as keyof typeof orderFlow] += row.orders;
    date.orders += row.orders;
    date.gross = amount(date.gross + amount(row.gross));
    date.revenue = amount(date.revenue + amount(row.revenue));
  }
  const sum = (key: "revenue" | "orders" | "gross") =>
    amount(daily.reduce((n, d) => n + d[key], 0));
  return {
    days,
    daily,
    orders: sum("orders"),
    gross: sum("gross"),
    revenue: sum("revenue"),
    statuses: breakdown,
    previous:
      priorDays.size >= 2 && daily.filter((d) => d.orders).length >= 2
        ? { orders: priorOrders, revenue: priorRevenue }
        : null,
    customers,
    products: inventory?.products ?? 0,
    active: inventory?.active ?? 0,
    available: amount(inventory?.available ?? 0),
    lowStockCount: inventory?.lowStockCount ?? 0,
    outOfStock: inventory?.outOfStock ?? 0,
    threshold,
    recent: report.recent,
    top: report.top,
  };
}
