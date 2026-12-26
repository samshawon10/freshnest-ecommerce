import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { products, type orderFlow } from "@freshnest/shared";
import { Order, Payment } from "../src/models.js";

// Test-runner-only inserts into the disposable replica set.
export async function place(
  createdAt: Date,
  status: keyof typeof orderFlow,
  quantity = 1,
  index = 0,
  method: "cod" | "sslcommerz" = "sslcommerz",
) {
  if (
    mongoose.connection.host !== "127.0.0.1" ||
    !/^freshnest_test_(browser|test)$/.test(mongoose.connection.name)
  )
    throw Error("Unsafe test database");
  const p = products[index];
  const unitPrice = p.price - p.discount;
  const order = await Order.create({
    createdAt,
    status,
    method,
    requestId: randomUUID(),
    user: new mongoose.Types.ObjectId(),
    delivery: {
      recipient: "Test",
      phone: "01700000000",
      street: "Test",
      area: "Test",
      district: "Dhaka",
      postcode: "1207",
    },
    deliveryFee: 20,
    total: quantity * unitPrice + 20,
    items: [
      {
        product: p.id,
        name: p.name,
        unitPrice,
        unit: p.unit,
        size: p.size,
        quantity,
      },
    ],
  });
  return {
    id: order.id,
    total: order.total,
    pay: (state = "paid", verified = true, amount = order.total) =>
      Payment.create({
        order: order.id,
        method,
        amount,
        status: state,
        transactionId: randomUUID(),
        validationId: verified && method !== "cod" ? randomUUID() : undefined,
      }),
  };
}
