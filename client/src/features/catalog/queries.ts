import type { CategoryDTO } from "@freshnest/shared";
import { queryOptions } from "@tanstack/react-query";
import { api } from "../../api";

export type Product = {
  id: string;
  name: string;
  slug: string;
  categoryId: string;
  category?: { id: string; name: string; slug: string } | null;
  unit: string;
  size: number;
  price: number;
  discount: number;
  stock: number;
  image: string;
  images?: string[];
  description?: string;
  effectivePrice?: number;
  averageRating?: number;
  reviewCount?: number;
  ratingDistribution?: Record<string, number>;
};

export const categoryOptions = queryOptions({
  queryKey: ["catalog", "categories"],
  queryFn: () => api<CategoryDTO[]>("categories"),
});

export function productOptions(slug: string) {
  return queryOptions({
    queryKey: ["catalog", "product", slug],
    queryFn: () => api<Product>("products/" + encodeURIComponent(slug)),
  });
}
