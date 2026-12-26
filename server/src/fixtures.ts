import { categories, products, product, roles } from "@freshnest/shared";
import bcrypt from "bcrypt";
import { Category, Product, User } from "./models.js";
import { z } from "zod";
export async function seedDevelopment(password: string) {
  z.string()
    .min(12)
    .refine((p) => Buffer.byteLength(p) <= 72)
    .parse(password);
  for (const { _id, ...data } of categories.map(({ id, ...c }) => ({
    _id: id,
    ...c,
  }))) {
    if (!(await Category.exists({ _id })))
      await Category.create({ _id, ...data });
  }
  for (const { id, ...data } of products) {
    const { categoryId, ...fields } = product.parse(data);
    if (!(await Product.exists({ _id: id })))
      await Product.create({ _id: id, ...fields, category: categoryId });
  }
  for (const role of roles) {
    const email = role + "@freshnest.test";
    if (!(await User.exists({ email })))
      await User.create({
        email,
        name: "Demo " + role,
        passwordHash: await bcrypt.hash(password, 12),
        role,
      });
  }
}
