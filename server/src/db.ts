import mongoose, { type ClientSession } from "mongoose";
import { id, quantity } from "@freshnest/shared";
import { InventoryMovement, Product } from "./models.js";
import { migrateSupportData } from "./modules/support/migration.js";
export async function connect(uri: string) {
  mongoose.set("strictQuery", "throw");
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000, autoIndex: false });
  await migrateSupportData();
  await Promise.all(
    Object.values(mongoose.models).map((m) => m.createIndexes()),
  );
  const indexes = new Map(
    (await mongoose.connection.db!.collection("messages").indexes()).map((index) => [index.name, index]),
  );
  for (const name of ["conversation_1_sequence_1", "conversation_1_sender_1_clientMessageId_1"]) {
    if (!indexes.get(name)?.unique) throw new Error("Support message index verification failed");
  }
  const conversationIndexes = await mongoose.connection.db!.collection("conversations").indexes();
  if (!conversationIndexes.some((index) => index.unique && index.key.user === 1 && (index.partialFilterExpression as { status?: string } | undefined)?.status === "open"))
    throw new Error("Support conversation index verification failed");
  const notificationIndexes = await mongoose.connection.db!.collection("notifications").indexes();
  if (!notificationIndexes.some((index) => index.unique && index.key.user === 1 && index.key.dedupeKey === 1))
    throw new Error("Support notification index verification failed");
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
