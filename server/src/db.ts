import mongoose, { type ClientSession } from "mongoose";
import { id, quantity } from "@freshnest/shared";
import { InventoryMovement, Product } from "./models.js";
export async function connect(uri: string) {
  mongoose.set("strictQuery", "throw");
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  await Promise.all(
    Object.values(mongoose.models).map((m) => m.createIndexes()),
  );
}
export async function deductStock(
  session: ClientSession,
  input: {
    productId: string;
    quantity: number;
    orderId: string;
    actorId: string;
  },
) {
  if (!session.inTransaction()) throw new Error("Transaction required");
  const product = id.parse(input.productId),
    count = quantity.parse(input.quantity);
  const before = await Product.findOneAndUpdate(
    { _id: product, active: true, stock: { $gte: count } },
    { $inc: { stock: -count } },
    { session, returnDocument: "before" },
  );
  if (!before) return null;
  await InventoryMovement.create(
    [
      {
        product,
        actor: id.parse(input.actorId),
        order: id.parse(input.orderId),
        kind: "sale",
        delta: -count,
        key: "sale:" + input.orderId + ":" + product,
      },
    ],
    { session },
  );
  return before;
}
