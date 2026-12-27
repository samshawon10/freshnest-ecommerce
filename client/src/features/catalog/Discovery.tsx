import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  Heart,
  Search,
  ShoppingBasket,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { formatBDT } from "@freshnest/shared";
import { api } from "../../api";
import {
  Button,
  Empty,
  ErrorState,
  Loading,
  Notice,
  ProductImage,
} from "../../ui";
import { useAccount } from "../auth/AuthPage";
import "./catalog.css";
import "./catalog-extra.css";
import "./catalog-interactions.css";
import "./catalog-responsive-fix.css";

type Product = {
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
type Category = { id: string; name: string; slug: string };
type Review = {
  id: string;
  rating: number;
  body: string;
  createdAt: string;
  customer: string;
  verifiedPurchase: boolean;
  canEdit: boolean;
  orderId?: string;
};
type EligibleOrder = { id: string; createdAt: string; productName: string };
type Filters = {
  category: string;
  minPrice: string;
  maxPrice: string;
  minRating: string;
  available: string;
  sort: string;
};
const read = <T,>(path: string) => api<T>(path);
const effective = (p: Product) => p.effectivePrice ?? p.price - p.discount;
const money = (p: Product) => formatBDT(effective(p));
const blankFilters: Filters = {
  category: "",
  minPrice: "",
  maxPrice: "",
  minRating: "",
  available: "",
  sort: "name",
};
const filterKeys = Object.keys(blankFilters) as (keyof Filters)[];

function ProductCard({ p, remove = false }: { p: Product; remove?: boolean }) {
  const cache = useQueryClient();
  const wish = useMutation({
    mutationFn: () => api<void>(`wishlist/${p.id}`, remove ? "DELETE" : "PUT"),
    onSuccess: () => cache.invalidateQueries({ queryKey: ["wishlist"] }),
  });
  return (
    <article className="catalogCard">
      <Link to={`/products/${p.slug}`}>
        <ProductImage src={p.image} alt={p.name} />
        <h2>{p.name}</h2>
      </Link>
      <p>
        {p.size} {p.unit} · {p.stock > 0 ? "In stock" : "Sold out"}
      </p>
      <div className="priceLine">
        <strong>{money(p)}</strong>
        {p.discount > 0 && <s>{formatBDT(p.price)}</s>}
        <span aria-label={`${p.averageRating ?? 0} out of 5 stars`}>
          ★ {(p.averageRating ?? 0).toFixed(1)} ({p.reviewCount ?? 0})
        </span>
      </div>
      <div className="cardActions">
        <Button disabled>
          <ShoppingBasket size={17} /> Cart unavailable
        </Button>
        <button
          className="iconAction"
          aria-label={`${remove ? "Remove" : "Add"} ${p.name} ${remove ? "from" : "to"} wishlist`}
          onClick={() => wish.mutate()}
          disabled={wish.isPending}
        >
          <Heart size={19} />
        </button>
      </div>
      <small>P04 cart connection is pending.</small>
      {wish.isSuccess && (
        <Notice>{remove ? "Removed from" : "Saved to"} wishlist.</Notice>
      )}
      {wish.isError && (
        <Notice error>Sign in as a customer to update your wishlist.</Notice>
      )}
    </article>
  );
}

function FilterFields({
  value,
  change,
  categories,
}: {
  value: Filters;
  change: (key: keyof Filters, value: string) => void;
  categories: Category[];
}) {
  return (
    <>
      <label>
        Category
        <select
          aria-label="Category"
          value={value.category}
          onChange={(e) => change("category", e.target.value)}
        >
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.slug}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Sort
        <select
          aria-label="Sort products"
          value={value.sort}
          onChange={(e) => change("sort", e.target.value)}
        >
          <option value="name">Name</option>
          <option value="-name">Name Z–A</option>
          <option value="price">Price: low to high</option>
          <option value="-price">Price: high to low</option>
          <option value="newest">Newest</option>
          <option value="rating">Top rated</option>
        </select>
      </label>
      <label>
        Min BDT
        <input
          aria-label="Minimum price"
          type="number"
          min="0"
          value={value.minPrice}
          onChange={(e) => change("minPrice", e.target.value)}
        />
      </label>
      <label>
        Max BDT
        <input
          aria-label="Maximum price"
          type="number"
          min="0"
          value={value.maxPrice}
          onChange={(e) => change("maxPrice", e.target.value)}
        />
      </label>
      <label className="checkFilter">
        <input
          type="checkbox"
          checked={value.available === "true"}
          onChange={(e) => change("available", e.target.checked ? "true" : "")}
        />{" "}
        In stock
      </label>
      <label>
        Minimum rating
        <select
          value={value.minRating}
          onChange={(e) => change("minRating", e.target.value)}
        >
          <option value="">Any rating</option>
          {[3, 4, 4.5].map((x) => (
            <option key={x} value={x}>
              {x}+ stars
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

export function Discovery() {
  const location = useLocation(),
    navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const current: Filters = Object.fromEntries(
    filterKeys.map((k) => [k, params.get(k) ?? blankFilters[k]]),
  ) as Filters;
  const [draft, setDraft] = useState<Filters>(current),
    [drawerOpen, setDrawerOpen] = useState(false),
    [searchText, setSearchText] = useState(params.get("q") ?? "");
  const dialog = useRef<HTMLDialogElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  const query = params.get("q") ?? "";
  const categories = useQuery({
    queryKey: ["catalog", "categories"],
    queryFn: () => read<Category[]>("categories"),
  });
  const products = useQuery({
    queryKey: ["catalog", "products", location.search],
    queryFn: () => read<Product[]>(`products${location.search}`),
  });
  const data = products.data as any;
  useEffect(() => {
    setDraft(current);
  }, [location.search]);
  useEffect(() => {
    setSearchText(params.get("q") ?? "");
  }, [location.search]);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = new URLSearchParams(location.search);
      if (searchText.trim()) next.set("q", searchText.trim());
      else next.delete("q");
      next.delete("page");
      const queryString = next.toString();
      if (queryString !== location.search.replace(/^\?/, ""))
        navigate(`/products${queryString ? "?" + queryString : ""}`, {
          replace: true,
        });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchText, location.search, navigate]);
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (drawerOpen && !node.open) node.showModal();
    if (!drawerOpen && node.open) node.close();
  }, [drawerOpen]);
  const setParam = (key: string, value: string, resetPage = true) => {
    const next = new URLSearchParams(location.search);
    if (value) next.set(key, value);
    else next.delete(key);
    if (resetPage && key !== "page") next.delete("page");
    navigate(`/products${next.size ? "?" + next.toString() : ""}`);
  };
  const changeDraft = (key: keyof Filters, value: string) =>
    setDraft((x) => ({ ...x, [key]: value }));
  const apply = (filters: Filters) => {
    const next = new URLSearchParams(location.search);
    for (const key of filterKeys) {
      if (filters[key]) next.set(key, filters[key]);
      else next.delete(key);
    }
    next.delete("page");
    navigate(`/products${next.size ? "?" + next.toString() : ""}`);
    setDrawerOpen(false);
    trigger.current?.focus();
  };
  const reset = () => {
    setDraft(blankFilters);
    apply(blankFilters);
  };
  const cats = categories.data?.data ?? [];
  return (
    <section className="discovery">
      <div className="discoveryHead">
        <div>
          <p className="eyebrow">FreshNest market</p>
          <h1>Find your groceries</h1>
          <p>Browse fresh finds and everyday essentials.</p>
        </div>
        <label className="catalogSearch">
          <Search />
          <input
            aria-label="Search products"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Search groceries"
          />
        </label>
      </div>
      <div className="filters desktopFilters">
        <FilterFields
          value={current}
          change={(k, v) => setParam(k, v)}
          categories={cats}
        />
      </div>
      <div className="mobileFilterBar">
        <button
          ref={trigger}
          className="openFilters"
          onClick={() => {
            setDraft(current);
            setDrawerOpen(true);
          }}
          aria-haspopup="dialog"
          aria-expanded={drawerOpen}
        >
          <SlidersHorizontal size={18} /> Filters
        </button>
        {filterKeys.some((k) => current[k] !== blankFilters[k]) && (
          <button
            className="resetQuick"
            onClick={() => {
              const next = new URLSearchParams(location.search);
              filterKeys.forEach((k) => next.delete(k));
              next.delete("page");
              navigate(`/products${next.size ? "?" + next : ""}`);
            }}
          >
            Clear filters
          </button>
        )}
      </div>
      <dialog
        ref={dialog}
        className="filterDrawer"
        aria-labelledby="filterTitle"
        onCancel={(e) => {
          e.preventDefault();
          setDrawerOpen(false);
          trigger.current?.focus();
        }}
        onClose={() => {
          setDrawerOpen(false);
          trigger.current?.focus();
        }}
      >
        <header>
          <h2 id="filterTitle">Filter groceries</h2>
          <button
            aria-label="Close filters"
            onClick={() => {
              setDrawerOpen(false);
              trigger.current?.focus();
            }}
          >
            <X />
          </button>
        </header>
        <div className="filters">
          <FilterFields value={draft} change={changeDraft} categories={cats} />
        </div>
        <footer>
          <Button className="filterReset" onClick={reset}>
            Reset
          </Button>
          <Button onClick={() => apply(draft)}>Apply filters</Button>
        </footer>
      </dialog>
      {products.isPending ? (
        <Loading />
      ) : products.isError ? (
        <ErrorState retry={() => void products.refetch()}>
          Could not load products.
        </ErrorState>
      ) : !data?.data?.length ? (
        <Empty>No products match these filters.</Empty>
      ) : (
        <>
          <p className="resultsCount">
            {data.meta?.total ?? data.data.length} products
          </p>
          <div className="catalogGrid">
            {data.data.map((p: Product) => (
              <ProductCard key={p.id} p={p} />
            ))}
          </div>
          <div className="pagination">
            <Button
              disabled={(data.meta?.page ?? 1) <= 1}
              onClick={() =>
                setParam("page", String(data.meta.page - 1), false)
              }
            >
              <ChevronLeft /> Previous
            </Button>
            <span>
              Page {data.meta.page} of{" "}
              {Math.max(1, Math.ceil(data.meta.total / data.meta.limit))}
            </span>
            <Button
              disabled={data.meta.page * data.meta.limit >= data.meta.total}
              onClick={() =>
                setParam("page", String(data.meta.page + 1), false)
              }
            >
              Next <ChevronRight />
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

export function ProductDetails() {
  const slug = useLocation().pathname.split("/").at(-1) ?? "",
    cache = useQueryClient();
  const [image, setImage] = useState(0),
    [quantity, setQuantity] = useState(1);
  const [orderId, setOrderId] = useState(""),
    [reviewBody, setReviewBody] = useState(""),
    [rating, setRating] = useState(5),
    [editing, setEditing] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["catalog", "product", slug],
    queryFn: () => read<Product>(`products/${encodeURIComponent(slug)}`),
  });
  const p = q.data?.data;
  const account = useAccount();
  const reviews = useQuery({
    queryKey: ["reviews", slug],
    queryFn: () =>
      read<Review[]>(`products/${encodeURIComponent(slug)}/reviews`),
    enabled: !!p,
  });
  const related = useQuery({
    queryKey: ["catalog", "related", slug],
    queryFn: () =>
      read<Product[]>(`products/${encodeURIComponent(slug)}/related`),
    enabled: !!p,
  });
  const wish = useMutation({
    mutationFn: () => api<void>(`wishlist/${p?.id}`, "PUT"),
    onSuccess: () => cache.invalidateQueries({ queryKey: ["wishlist"] }),
  });
  const eligible = useQuery({
    queryKey: ["orders", "review-eligible", p?.id],
    queryFn: () =>
      read<EligibleOrder[]>(
        `orders/review-eligible?productId=${encodeURIComponent(p!.id)}`,
      ),
    enabled: !!p && account.data?.role === "customer" && !editing,
    retry: false,
  });
  const reviewWrite = useMutation({
    mutationFn: () =>
      api(`products/${p?.id}/review`, "PUT", {
        rating,
        body: reviewBody,
        orderId,
      }),
    onSuccess: () => {
      setReviewBody("");
      setEditing(null);
      void cache.invalidateQueries({ queryKey: ["reviews", slug] });
      void cache.invalidateQueries({ queryKey: ["catalog", "product", slug] });
    },
  });
  const reviewDelete = useMutation({
    mutationFn: (_id: string) =>
      api<void>(`products/${p?.id}/review`, "DELETE"),
    onSuccess: () => {
      void cache.invalidateQueries({ queryKey: ["reviews", slug] });
      void cache.invalidateQueries({ queryKey: ["catalog", "product", slug] });
    },
  });
  if (q.isPending) return <Loading />;
  if (q.isError || !p)
    return (
      <ErrorState>Product is unavailable or could not be loaded.</ErrorState>
    );
  const images = [...new Set([p.image, ...(p.images ?? [])])];
  const ownReview = reviews.data?.data.find((r) => r.canEdit);
  const startEdit = (r: Review) => {
    setEditing(r.id);
    setOrderId(r.orderId ?? "");
    setRating(r.rating);
    setReviewBody(r.body);
  };
  return (
    <section className="productDetail">
      <Link to="/products">← All groceries</Link>
      <div className="detailGrid">
        <div>
          <ProductImage
            className="detailImage"
            src={images[image]}
            alt={p.name}
          />
          <div className="thumbs">
            {images.map((src, i) => (
              <button
                key={src}
                aria-label={`Show image ${i + 1}`}
                aria-pressed={image === i}
                onClick={() => setImage(i)}
              >
                <ProductImage src={src} alt="" />
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="eyebrow">
            {p.category?.name ?? "Groceries"} ·{" "}
            {p.stock ? "Available now" : "Currently sold out"}
          </p>
          <h1>{p.name}</h1>
          <p>
            {p.size} {p.unit}
          </p>
          {p.description && <p>{p.description}</p>}
          <p className="detailPrice">
            {money(p)} {p.discount > 0 && <s>{formatBDT(p.price)}</s>}
          </p>
          <p>
            ★ {(p.averageRating ?? 0).toFixed(1)} · {p.reviewCount ?? 0} reviews
          </p>
          <label>
            Quantity{" "}
            <input
              type="number"
              min="1"
              max={Math.max(1, p.stock)}
              value={quantity}
              onChange={(e) =>
                setQuantity(
                  Math.min(p.stock, Math.max(1, Number(e.target.value) || 1)),
                )
              }
            />
          </label>
          <div className="cardActions">
            <Button disabled>
              <ShoppingBasket /> Cart unavailable
            </Button>
            <Button onClick={() => wish.mutate()} disabled={wish.isPending}>
              <Heart /> Save
            </Button>
          </div>
          <Notice>P04 cart connection is pending.</Notice>
          {wish.isSuccess && <Notice>Saved to wishlist.</Notice>}
          {wish.isError && (
            <Notice error>Sign in as a customer to save this product.</Notice>
          )}
          <h2>Ratings & reviews</h2>
          {Object.entries(p.ratingDistribution ?? {})
            .reverse()
            .map(([stars, count]) => (
              <p key={stars}>
                {stars} stars · {count}
              </p>
            ))}
          {ownReview && !editing ? (
            <Notice>
              Your review is shown below. You can edit or delete it there.
            </Notice>
          ) : (
            <form
              className="reviewForm"
              onSubmit={(e) => {
                e.preventDefault();
                reviewWrite.mutate();
              }}
            >
              <h3>{editing ? "Edit your review" : "Write a review"}</h3>
              {editing ? (
                <p>Your review remains tied to its verified delivered order.</p>
              ) : (
                <p>
                  Review writing opens when P04 connects eligible delivered
                  orders for this customer.
                </p>
              )}
              {!editing &&
                (account.data?.role !== "customer" ? (
                  <Notice>
                    Sign in with a customer account to review a delivered
                    purchase.
                  </Notice>
                ) : eligible.isError ? (
                  <Notice error>
                    Order selection is not connected yet. Your order history
                    remains private.
                  </Notice>
                ) : (
                  <label>
                    Eligible delivered order
                    <select
                      required
                      value={orderId}
                      onChange={(e) => setOrderId(e.target.value)}
                    >
                      <option value="">Select an order</option>
                      {eligible.data?.data.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.productName} ·{" "}
                          {new Date(o.createdAt).toLocaleDateString()}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              <label>
                Rating
                <select
                  value={rating}
                  onChange={(e) => setRating(Number(e.target.value))}
                >
                  {[5, 4, 3, 2, 1].map((n) => (
                    <option key={n} value={n}>
                      {n} stars
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Your review
                <textarea
                  required
                  minLength={1}
                  maxLength={1000}
                  value={reviewBody}
                  onChange={(e) => setReviewBody(e.target.value)}
                />
              </label>
              {reviewWrite.isError && (
                <Notice error>
                  Could not save the review. Confirm the eligible order and try
                  again.
                </Notice>
              )}
              {reviewWrite.isSuccess && <Notice>Review saved.</Notice>}
              <div className="reviewFormActions">
                <Button
                  type="submit"
                  disabled={
                    reviewWrite.isPending ||
                    (!editing && (!eligible.data?.data.length || !orderId))
                  }
                >
                  {reviewWrite.isPending
                    ? "Saving…"
                    : editing
                      ? "Save changes"
                      : "Submit review"}
                </Button>
                {editing && (
                  <Button
                    onClick={() => {
                      setEditing(null);
                      setOrderId("");
                      setReviewBody("");
                    }}
                  >
                    Cancel edit
                  </Button>
                )}
              </div>
            </form>
          )}
          {reviews.isPending ? (
            <Loading />
          ) : reviews.isError ? (
            <ErrorState>Reviews are unavailable.</ErrorState>
          ) : reviews.data?.data.length ? (
            reviews.data.data.map((r) => (
              <article className="review" key={r.id}>
                <strong>{r.customer}</strong> · {"★".repeat(r.rating)}
                {r.verifiedPurchase && <small>Verified purchase</small>}
                <p>{r.body}</p>
                {r.canEdit && (
                  <div className="reviewOwnerActions">
                    <Button onClick={() => startEdit(r)}>Edit review</Button>
                    <Button
                      disabled={reviewDelete.isPending}
                      onClick={() => {
                        if (
                          window.confirm(
                            "Delete your review? This cannot be undone.",
                          )
                        )
                          reviewDelete.mutate(r.id);
                      }}
                    >
                      Delete review
                    </Button>
                  </div>
                )}
              </article>
            ))
          ) : (
            <Empty>No reviews yet.</Empty>
          )}
          {reviewDelete.isSuccess && <Notice>Your review was deleted.</Notice>}
          {reviewDelete.isError && (
            <Notice error>Your review could not be deleted. Try again.</Notice>
          )}
          <section className="relatedSection">
            <h2>More in this category</h2>
            {related.isPending ? (
              <Loading />
            ) : related.isError ? (
              <ErrorState>Related products are unavailable.</ErrorState>
            ) : related.data?.data.length ? (
              <div className="catalogGrid">
                {related.data.data.map((x) => (
                  <ProductCard key={x.id} p={x} />
                ))}
              </div>
            ) : (
              <Empty>No related products are available.</Empty>
            )}
          </section>
        </div>
      </div>
    </section>
  );
}

export function WishlistPage() {
  const q = useQuery({
    queryKey: ["wishlist"],
    queryFn: () => read<Product[]>("wishlist"),
  });
  return (
    <section className="discovery">
      <h1>Your wishlist</h1>
      <p>Saved groceries for your next shop.</p>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState>Sign in as a customer to view your wishlist.</ErrorState>
      ) : q.data?.data.length ? (
        <div className="catalogGrid">
          {q.data.data.map((p) => (
            <ProductCard key={p.id} p={p} remove />
          ))}
        </div>
      ) : (
        <Empty>
          Your wishlist is empty. <Link to="/products">Explore groceries</Link>
        </Empty>
      )}
    </section>
  );
}
