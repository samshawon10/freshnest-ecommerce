import type { ProductDTO } from "./index.js";
export const categories = [
  "Rice & grains",
  "Fresh produce",
  "Dairy",
  "Pantry",
  "Bakery",
  "Beverages",
].map((name, i) => ({
  name,
  slug: ["grains", "produce", "dairy", "pantry", "bakery", "beverages"][i],
  id: String(i + 1).padStart(24, "0"),
}));
export const products: ProductDTO[] = (
  [
    ["Miniket Rice", "miniket", 0, 5, "kg", 425, 25, 45],
    ["Nazirshail Rice", "nazirshail", 0, 1, "kg", 98, 0, 30],
    ["Bogura Potato", "potato", 1, 1, "kg", 48, 3, 90],
    ["Sagor Banana", "banana", 1, 1, "piece", 12, 0, 150],
    ["Red Lentils", "masoor", 3, 500, "g", 85, 5, 60],
    ["Pasteurised Milk", "milk", 2, 1, "litre", 105, 0, 20],
    ["Mustard Oil", "mustard-oil", 3, 500, "ml", 175, 10, 25],
    ["Whole Wheat Roti", "roti", 4, 1, "pack", 90, 0, 15],
    ["Green Coconut", "coconut", 5, 1, "piece", 110, 10, 0],
  ] as const
).map(([name, slug, c, size, unit, price, discount, stock], i) => ({
  id: String(i + 101).padStart(24, "0"),
  name,
  slug,
  categoryId: categories[c].id,
  size,
  unit,
  price,
  discount,
  stock,
  active: true,
  image: "/images/fallback.svg",
  diet:
    c === 2 || c === 4
      ? ["vegetarian"]
      : ["vegetarian", "vegan", "dairy-free", "gluten-free"],
}));
