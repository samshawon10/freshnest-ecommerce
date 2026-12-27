import { Schema, model, Types } from "mongoose";
import {
  units,
  roles,
  diets,
  orderFlow,
  paymentFlow,
  methods,
  movementKinds,
  chatStates,
} from "@freshnest/shared";
const options = { timestamps: true, strict: "throw" } as const;
const str = {
  type: String,
  required: true,
  trim: true,
  maxlength: 200,
} as const;
const ref = (ref: string) =>
  ({ type: Schema.Types.ObjectId, ref, required: true }) as const;
const integer = {
  type: Number,
  required: true,
  min: 0,
  validate: Number.isSafeInteger,
} as const;
const positive = { ...integer, min: 1 };
const slug = { ...str, match: /^[a-z0-9]+(-[a-z0-9]+)*$/, unique: true };
const active = { type: Boolean, default: true };
export const User = model(
  "User",
  new Schema(
    {
      name: str,
      email: {
        ...str,
        lowercase: true,
        unique: true,
        match: /^[^@\s]+@[^@\s]+\.[^@\s]+$/,
      },
      googleSub: {
        type: String,
        unique: true,
        sparse: true,
        select: false,
        minlength: 1,
        maxlength: 255,
      },
      passwordHash: {
        ...str,
        required: function (this: { googleSub?: string }) {
          return !this.googleSub;
        },
        select: false,
        match: /^\$2[aby]\$\d\d\$.{53}$/,
      },
      role: { type: String, enum: roles, default: "customer" },
      active,
      sessionVersion: { ...integer, default: 0 },
      addressRevision: { ...integer, default: 0 },
      supportRevision: { ...integer, default: 0 },
    },
    options,
  ),
);
export const Category = model(
  "Category",
  new Schema({ name: { ...str, unique: true }, slug, active }, options),
);
const productSchema = new Schema(
  {
    name: { ...str, maxlength: 120 },
    slug,
    category: ref("Category"),
    unit: { ...str, enum: units },
    size: {
      type: Number,
      required: true,
      min: Number.MIN_VALUE,
      validate: Number.isFinite,
    },
    price: positive,
    discount: { ...integer, default: 0 },
    stock: integer,
    diet: [{ type: String, enum: diets }],
    image: { ...str, match: /^\/images\/[\w-]+\.(webp|avif|svg)$/ },
    images: [{ type: String, trim: true, match: /^\/images\/[\w-]+\.(webp|avif|svg)$/ }],
    description: { type: String, trim: true, maxlength: 2000, default: "" },
    active,
  },
  options,
);
productSchema.pre("validate", function () {
  if (this.discount >= this.price)
    this.invalidate("discount", "Discount must be below price");
});
productSchema.index({ category: 1, active: 1, price: 1 });
productSchema.index({ name: "text" });
export const Product = model("Product", productSchema);
const user = ref("User"),
  product = ref("Product");
const address = {
  recipient: str,
  phone: { ...str, match: /^(\+?88)?01[3-9]\d{8}$/ },
  street: str,
  area: str,
  district: str,
  postcode: { ...str, match: /^\d{4}$/ },
};
export const Address = model(
  "Address",
  new Schema({ user, ...address, isDefault: { type: Boolean, default: false } }, options)
    .index({ user: 1, createdAt: -1 })
    .index({ user: 1, isDefault: 1 }),
);
const item = new Schema(
  {
    product,
    quantity: { ...positive, max: 999 },
    unitPrice: positive,
    name: str,
    size: {
      type: Number,
      min: Number.MIN_VALUE,
      required: true,
      validate: Number.isFinite,
    },
    unit: { ...str, enum: units },
  },
  { _id: false, strict: "throw" },
);
const items = {
  type: [item],
  required: true,
  validate: (xs: { product: Types.ObjectId }[]) =>
    xs.length <= 100 &&
    new Set(xs.map((x) => String(x.product))).size === xs.length,
};
export const Cart = model(
  "Cart",
  new Schema(
    { user: { ...user, unique: true }, items, transferKeys: [String] },
    { ...options, optimisticConcurrency: true },
  ),
);
const orderSchema = new Schema(
  {
    user,
    items,
    delivery: {
      type: new Schema(address, { _id: false, strict: "throw" }),
      required: true,
    },
    deliveryFee: integer,
    total: positive,
    method: { ...str, enum: methods },
    requestId: str,
    status: { type: String, enum: Object.keys(orderFlow), default: "pending" },
  },
  options,
);
orderSchema.pre("validate", function () {
  if (
    !this.items?.length ||
    this.items.reduce(
      (s, i) => s + i.quantity * i.unitPrice,
      this.deliveryFee,
    ) !== this.total
  )
    this.invalidate("total", "Invalid order total");
});
orderSchema
  .index({ user: 1, requestId: 1 }, { unique: true })
  .index({ user: 1, createdAt: -1 })
  .index({ status: 1, createdAt: -1 });
export const Order = model("Order", orderSchema);
const order = ref("Order");
export const Payment = model(
  "Payment",
  new Schema(
    {
      order: { ...order, index: true },
      transactionId: { ...str, unique: true },
      validationId: {
        type: String,
        unique: true,
        sparse: true,
        trim: true,
        minlength: 1,
      },
      amount: positive,
      currency: { type: String, enum: ["BDT"], default: "BDT" },
      method: { ...str, enum: methods },
      status: {
        type: String,
        enum: Object.keys(paymentFlow),
        default: "pending",
      },
    },
    options,
  ),
);
export const Conversation = model(
  "Conversation",
  new Schema(
    {
      user,
      agent: { type: Schema.Types.ObjectId, ref: "User" },
      status: { type: String, enum: chatStates, default: "open" },
      latestActivityAt: { type: Date, default: Date.now },
      lastSequence: { type: Number, default: 0, min: 0, validate: Number.isSafeInteger },
      relatedOrderId: { type: Schema.Types.ObjectId, ref: "Order" },
    },
    options,
  )
    .index({ user: 1, latestActivityAt: -1 })
    .index({ status: 1, latestActivityAt: -1 })
    .index({ agent: 1, status: 1, latestActivityAt: -1 })
    .index({ user: 1 }, { unique: true, partialFilterExpression: { status: "open" } }),
);
export const Message = model(
  "Message",
  new Schema(
    {
      conversation: ref("Conversation"),
      sender: user,
      body: { ...str, maxlength: 2000 },
      sequence: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
      clientMessageId: { type: String, required: true, minlength: 1, maxlength: 100 },
    },
    options,
  )
    .index({ conversation: 1, sequence: -1 })
    .index({ conversation: 1, sequence: 1 }, { unique: true })
    .index({ conversation: 1, sender: 1, clientMessageId: 1 }, { unique: true }),
);
export const ConversationRead = model(
  "ConversationRead",
  new Schema(
    {
      conversation: ref("Conversation"),
      user,
      lastReadSequence: { type: Number, required: true, min: 0, default: 0, validate: Number.isSafeInteger },
    },
    options,
  ).index({ conversation: 1, user: 1 }, { unique: true }),
);
export const Notification = model(
  "Notification",
  new Schema(
    {
      user,
      type: { type: String, enum: ["support_message", "support_request", "support_claimed", "support_closed", "order_update"], required: true },
      title: { ...str, maxlength: 120 },
      preview: { type: String, trim: true, maxlength: 180, required: true },
      relatedType: { type: String, enum: ["conversation", "order"], required: true },
      relatedId: { type: Schema.Types.ObjectId, required: true },
      relatedSequence: { type: Number, min: 1, validate: Number.isSafeInteger },
      dedupeKey: { type: String, required: true, trim: true, maxlength: 200 },
      readAt: { type: Date },
    },
    options,
  )
    .index({ user: 1, dedupeKey: 1 }, { unique: true })
    .index({ user: 1, readAt: 1, createdAt: -1 }),
);
export const Review = model(
  "Review",
  new Schema(
    {
      user,
      product,
      order,
      rating: { ...positive, max: 5 },
      body: { ...str, maxlength: 1000 },
    },
    options,
  )
    .index({ user: 1, product: 1 }, { unique: true })
    .index({ product: 1, createdAt: -1 }),
);
export const Wishlist = model(
  "Wishlist",
  new Schema({ user, product }, options).index({ user: 1, product: 1 }, { unique: true }).index({ user: 1, createdAt: -1 }),
);
export const InventoryMovement = model(
  "InventoryMovement",
  new Schema(
    {
      product,
      actor: user,
      order: { ...order, required: false },
      key: { ...str, unique: true },
      kind: { ...str, enum: movementKinds },
      delta: {
        type: Number,
        required: true,
        validate: (v: number) => Number.isSafeInteger(v) && v !== 0,
      },
    },
    options,
  ).index({ product: 1, createdAt: -1 }),
);

const expiresAt = { type: Date, required: true, expires: 0 } as const;
export const Session = model(
  "Session",
  new Schema({ user, expiresAt }, options),
);
export const OAuthAttempt = model(
  "OAuthAttempt",
  new Schema(
    {
      stateHash: { ...str, unique: true },
      browserHash: str,
      nonceHash: str,
      expiresAt,
      linkSession: String,
      claimedAt: Date,
      codeHash: { type: String, unique: true, sparse: true },
    },
    options,
  ),
);
