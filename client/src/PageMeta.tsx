import { Helmet } from "react-helmet-async";
import { useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { categoryOptions, productOptions } from "./features/catalog/queries";

function publicOrigin() {
  try {
    const url = new URL(import.meta.env.VITE_PUBLIC_ORIGIN);
    if (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password
    )
      return url.origin;
  } catch {
    /* Local development can use the current host. */
  }
  return window.location.origin;
}

type Meta = {
  title: string;
  description: string;
  path?: string;
  image?: string;
};
function Metadata({ title, description, path, image }: Meta) {
  const origin = publicOrigin();
  const canonical = path && origin + path;
  const photo =
    image && /^\/images\/[a-z0-9_-]+\.(webp|jpg|png|jpeg|avif)$/i.test(image)
      ? origin + image
      : undefined;
  const label = title + " · FreshNest";
  return (
    <Helmet>
      <title>{label}</title>
      <meta name="description" content={description} />
      <meta
        name="robots"
        content={canonical ? "index, follow" : "noindex, nofollow"}
      />
      {canonical && <link rel="canonical" href={canonical} />}
      {canonical && <meta property="og:url" content={canonical} />}
      <meta property="og:title" content={label} />
      <meta property="og:description" content={description} />
      <meta property="og:type" content="website" />
      <meta
        name="twitter:card"
        content={photo ? "summary_large_image" : "summary"}
      />
      <meta name="twitter:title" content={label} />
      <meta name="twitter:description" content={description} />
      {photo && <meta property="og:image" content={photo} />}
      {photo && <meta name="twitter:image" content={photo} />}
    </Helmet>
  );
}

// Subscribe to the catalog's existing queries without initiating additional reads.
export function PageMeta() {
  const { pathname, search } = useLocation();
  const slug = pathname.split("/")[2];
  const category = new URLSearchParams(search).get("category");
  const product = useQuery({
    ...productOptions(pathname.startsWith("/products/") ? (slug ?? "") : ""),
    enabled: false,
  });
  const categories = useQuery({ ...categoryOptions, enabled: false });
  if (/^\/products\/[^/]+$/.test(pathname)) {
    const p = product.data?.data;
    if (!p || product.isError)
      return (
        <Metadata
          title={product.isPending ? "Loading product" : "Product unavailable"}
          description="Product details are currently unavailable."
        />
      );
    return (
      <Metadata
        title={p.name}
        description={
          p.description ||
          p.name + " · " + p.size + " " + p.unit + " at FreshNest Bangladesh."
        }
        path={"/products/" + encodeURIComponent(p.slug)}
        image={p.image}
      />
    );
  }
  if (pathname === "/products" && category) {
    const c = categories.data?.data.find(
      (c) => c.slug === category || c.id === category,
    );
    if (!c || categories.isError)
      return (
        <Metadata
          title={
            categories.isPending ? "Loading category" : "Category unavailable"
          }
          description="Category details are currently unavailable."
        />
      );
    return (
      <Metadata
        title={c.name}
        description={"Browse " + c.name + " groceries at FreshNest Bangladesh."}
        path={"/products?category=" + encodeURIComponent(c.slug)}
      />
    );
  }
  const pages: Record<string, [string, string]> = {
    "/": [
      "Fresh groceries in Bangladesh",
      "Explore fresh produce, daily essentials and grocery deals in Bangladesh.",
    ],
    "/products": [
      "Shop groceries",
      "Find groceries by category, price and availability at FreshNest.",
    ],
    "/basket": [
      "Smart Basket",
      "Plan groceries for your household, preferences and budget.",
    ],
  };
  const page = pages[pathname];
  if (page)
    return <Metadata title={page[0]} description={page[1]} path={pathname} />;
  if (pathname === "/account/security")
    return (
      <Metadata
        title="Account security"
        description="Review your FreshNest sign-in methods and manage your password."
      />
    );
  const area = pathname.split("/")[1]!;
  const privatePages: Record<string, string> = {
    login: "Sign in",
    register: "Create account",
    wishlist: "Wishlist",
    account: "Your account",
    admin: "Administration",
  };
  const section =
    slug &&
    /^(profile|addresses|orders|security|support|notifications|products|categories|inventory|stock-history|payments|promotions)$/.test(
      slug,
    )
      ? " · " + slug.replace("-", " ")
      : "";
  const title = privatePages[area];
  return title ? (
    <Metadata
      title={title + section}
      description={title + section + " on FreshNest."}
    />
  ) : (
    <Metadata title="Page not found" description="This page is unavailable." />
  );
}
