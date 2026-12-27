import { z } from "zod";
export const units = ["kg", "g", "litre", "ml", "piece", "pack"] as const;
export const roles = ["customer", "admin"] as const;
export const diets = [
  "vegetarian",
  "vegan",
  "gluten-free",
  "dairy-free",
] as const;
export const orderFlow = {
  pending: ["confirmed", "cancelled"],
  confirmed: ["packed", "cancelled"],
  packed: ["shipped"],
  shipped: ["delivered"],
  delivered: [],
  cancelled: [],
} as const;
export const paymentFlow = {
  pending: ["paid", "failed"],
  paid: ["refunded"],
  failed: [],
  refunded: [],
} as const;
export const methods = ["cod", "sslcommerz"] as const;
export const movementKinds = [
  "receipt",
  "sale",
  "release",
  "adjustment",
] as const;
export const chatStates = ["open", "closed"] as const;
export const id = z.string().regex(/^[a-f0-9]{24}$/);
export const money = z.int().nonnegative();
export const quantity = z.int().min(1).max(999);
export const line = z.strictObject({ productId: id, quantity });
export const lines = z
  .array(line)
  .min(1)
  .max(100)
  .refine(
    (xs) => new Set(xs.map((x) => x.productId)).size === xs.length,
    "Duplicate product",
  );
export const basket = z.strictObject({
  budget: money.positive(),
  diet: z.array(z.enum(diets)),
  items: lines.or(z.tuple([])),
});
export const transfer = z.strictObject({ requestId: z.uuid(), items: lines });
export const pagination = z.strictObject({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export const product = z
  .strictObject({
    name: z.string().trim().min(1).max(120),
    slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    categoryId: id,
    unit: z.enum(units),
    size: z.number().positive(),
    price: money.positive(),
    discount: money,
    stock: z.int().nonnegative(),
    diet: z.array(z.enum(diets)),
    image: z.string().regex(/^\/images\/[\w-]+\.(webp|avif|svg)$/),
    active: z.boolean(),
  })
  .refine((p) => p.discount < p.price);
export type ProductDTO = z.infer<typeof product> & { id: string };
export const catalogQuery = z.strictObject({
  q: z.string().trim().max(100).optional(), category: z.string().trim().max(200).optional(),
  minPrice: z.coerce.number().int().min(0).optional(), maxPrice: z.coerce.number().int().min(0).optional(),
  minRating: z.coerce.number().min(0).max(5).optional(), available: z.enum(["true", "false"]).optional(),
  sort: z.enum("price -price newest rating name -name".split(" ")).default("name"),
  page: z.coerce.number().int().min(1).max(10000).default(1), limit: z.coerce.number().int().min(1).max(60).default(12),
}).refine((x) => x.minPrice === undefined || x.maxPrice === undefined || x.minPrice <= x.maxPrice);
export const reviewInput = z.strictObject({ rating: z.int().min(1).max(5), body: z.string().trim().min(1).max(1000), orderId: id });
export type CategoryDTO = { id: string; name: string; slug: string };
export type Transfer = z.infer<typeof transfer>;
export type Basket = z.infer<typeof basket>;
export type Role = (typeof roles)[number];
export type Result<T> =
  | {
      data: T;
      meta?: {
        page?: number;
        limit?: number;
        total?: number;
        hasMore?: boolean;
        nextBefore?: number | null;
      };
    }
  | {
      error: {
        code: string;
        message: string;
        fields?: Record<string, string[]>;
      };
    };
export const locale = "en-BD",
  timeZone = "Asia/Dhaka";
export const formatBDT = (n: number) =>
  "৳" + money.parse(n).toLocaleString(locale);
export * from "./fixtures.js";
export * from "./planning.js";

export const accountEmail = z.string().trim().toLowerCase().max(200).email();
const password = z
  .string()
  .min(12, "Use at least 12 characters.")
  .max(72)
  .refine(
    (s) => new TextEncoder().encode(s).length <= 72,
    "Use at most 72 UTF-8 bytes.",
  );
export const passwordChange = z.strictObject({ currentPassword: password, newPassword: password });
export type PasswordChange = z.infer<typeof passwordChange>;
export type SecurityMethods = { localPassword: boolean; google: boolean };

export const supportConversationQuery = z.strictObject({
  view: z.enum(["unassigned", "mine", "closed"]).optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export const supportMessagesQuery = z.strictObject({
  before: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export const supportMessageInput = z.strictObject({
  body: z.string().trim().min(1).max(2000),
  clientMessageId: z.uuid(),
});
export const supportConversationAction = z.strictObject({
  action: z.enum(["claim", "close"]),
});
export const supportReadInput = z.strictObject({
  sequence: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
});
export const notificationQuery = z.strictObject({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  unread: z.enum(["true", "false"]).optional(),
});
export type SupportConversationDTO = {
  id: string;
  status: (typeof chatStates)[number];
  latestActivityAt: string;
  lastSequence?: number;
  unreadCount: number;
  assignedToMe: boolean;
  customerName?: string;
  customerEmail?: string;
};
export type SupportMessageDTO = {
  id: string;
  conversationId: string;
  sequence: number;
  senderId: string;
  senderName: string;
  body: string;
  createdAt: string;
  clientMessageId: string;
};
export type NotificationDTO = {
  id: string;
  type: "support_message" | "support_request" | "support_claimed" | "support_closed" | "order_update";
  title: string;
  preview: string;
  related: { type: "conversation" | "order"; id: string; sequence?: number };
  createdAt: string;
  readAt: string | null;
};
export const login = z.strictObject({ email: accountEmail, password });
export const registration = login.extend({
  name: z.string().trim().min(1, "Enter your name.").max(200),
});
export type Profile = { id: string; name: string; email: string; role: Role };

export const summaryQuery = z.strictObject({
  days: z.enum(["7", "30", "90"]).default("30"),
});
export type SummaryDays = 7 | 30 | 90;
export type AdminSummary = {
  days: SummaryDays;
  orders: number;
  revenue: number;
  gross: number;
  previous: { orders: number; revenue: number } | null;
  customers: number;
  products: number;
  active: number;
  available: number;
  threshold: number;
  lowStockCount: number;
  outOfStock: number;
  daily: { date: string; orders: number; revenue: number; gross: number }[];
  statuses: Record<keyof typeof orderFlow, number>;
  recent: {
    id: string;
    createdAt: string;
    status: keyof typeof orderFlow;
    total: number;
    method: (typeof methods)[number];
    settled: boolean;
  }[];
  top: { id: string; name: string; units: number }[];
};
