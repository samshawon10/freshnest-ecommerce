import { categoryOptions } from "../catalog/queries";
import { AuthPage, AccountLink } from "../auth/AuthPage";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Navigate, Link, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  ChevronDown,
  Grid2X2,
  Heart,
  MapPin,
  Menu,
  Search,
  ShoppingBasket,
  Sparkles,
  Tag,
  Plus,
  Check,
  Leaf,
  ChevronRight,
  X,
} from "lucide-react";
import { formatBDT, net, type Basket } from "@freshnest/shared";
import { ProductImage, Empty, Loading, ErrorState } from "../../ui";
import { photo, handoff, loadOptions } from "../basket/service";
import { Planner } from "../basket/Planner";
import { Discovery, ProductDetails, WishlistPage } from "../catalog/Discovery";
const AccountPage = lazy(() => import("../account/AccountPage"));

const Admin = lazy(() => import("../admin/AdminLayout"));
export function Brand() {
  return (
    <Link to="/" className="brand" aria-label="FreshNest home">
      <svg aria-hidden viewBox="0 0 46 46" width="44" height="44">
        <path
          fill="#4f8a45"
          d="M22 18Q8 17 6 4Q20 3 22 18M24 16Q23 2 41 1Q38 16 24 16"
        />
        <path
          fill="currentColor"
          d="M2 19Q22 26 44 17L40 33Q37 44 24 44Q10 44 7 34Z"
        />
        <path
          stroke="white"
          strokeWidth="2.6"
          strokeLinecap="round"
          fill="none"
          d="M14 28Q24 33 34 27M18 35Q24 38 30 34"
        />
      </svg>
      Fresh<span>Nest</span>
    </Link>
  );
}
export function Store() {
  const location = useLocation(),
    navigate = useNavigate();
  const auth = ["/login", "/register", "/account/admin"].includes(
    location.pathname,
  );
  const admin =
    location.pathname === "/admin" || location.pathname.startsWith("/admin/");
  const planning = location.pathname === "/basket";
  const catalog = location.pathname === "/products";
  const detail = /^\/products\/[^/]+$/.test(location.pathname);
  const wishlist = location.pathname === "/wishlist";
  const [menu, setMenu] = useState(false),
    [search, setSearch] = useState("");
  const [input, setInput] = useState<Basket>({
    budget: 1500,
    diet: [],
    items: [],
  });
  const [suggested, setSuggested] = useState<Basket["items"]>([]);
  const [original, setOriginal] = useState<Basket["items"]>([]);
  const [review, setReview] = useState(false);
  const [household, setHousehold] = useState(2),
    [days, setDays] = useState(7);
  const [send, setSend] = useState(() => handoff());
  const [sent, setSent] = useState(false);
  const data = useQuery({
    queryKey: ["basket", "options"],
    queryFn: loadOptions,
    enabled: !admin,
    refetchOnWindowFocus: false,
  });
  const options = data.data;
  const params = new URLSearchParams(location.search);
  const term = params.get("q") ?? "",
    category = params.get("category"),
    deals = params.has("deals");
  const cats = options?.categories ?? [];
  const list = (options?.products ?? []).filter(
    (p) =>
      p.active &&
      (!!category || !!term || p.stock > 0) &&
      (!category || category === p.categoryId) &&
      (!deals || p.discount > 0) &&
      p.name.toLowerCase().includes(term.toLowerCase()),
  );
  const mobileTrigger = useRef<HTMLButtonElement>(null);
  const browse = useRef<HTMLElement>(null);
  const categories = useQuery({
    ...categoryOptions,
    enabled: menu,
  });
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!menu) return;
    const dismiss = (e: Event) => {
      const target = e.target as Node;
      if (
        ![browse, trigger, mobileTrigger].some((ref) =>
          ref.current?.contains(target),
        )
      )
        setMenu(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [menu]);
  useEffect(() => {
    setMenu(false);
  }, [location]);
  useEffect(() => {
    setSearch(term);
    if (location.hash)
      document.getElementById(location.hash.slice(1))?.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [location, auth, planning, term, !!options, catalog, detail, wishlist]);
  if (location.pathname === "/account/admin")
    return <Navigate replace to="/admin" />;
  if (admin)
    return (
      <Suspense fallback={<Loading />}>
        <Admin />
      </Suspense>
    );
  const categoryLink = (slug: string) =>
    "/products?" + new URLSearchParams({ category: slug });
  const update = (b: Basket) => {
    if (sent) setSend(() => handoff());
    setInput(b);
    setSent(false);
  };
  const nav = (
    <>
      <Link to="/">Home</Link>
      <Link to="/#categories">Categories</Link>
      <Link to="/?deals=1#featured">
        <Tag size={17} />
        Today's deals
      </Link>
      <Link to="/wishlist">Wishlist</Link>
      <Link to="/basket">
        <Sparkles size={17} />
        Smart Basket
      </Link>
    </>
  );
  const status = data.isError ? (
    <ErrorState retry={() => void data.refetch()}>
      Groceries are unavailable. Check your connection.{" "}
    </ErrorState>
  ) : (
    <Loading />
  );
  return (
    <div
      className="store"

      onKeyDown={(e) => {
        if (e.key === "Escape" && menu) {
          setMenu(false);
          (trigger.current?.offsetWidth
            ? trigger
            : mobileTrigger
          ).current?.focus();
        }
      }}
    >
      <a href="#main" className="sr-only focus:not-sr-only">
        Skip to content
      </a>
      <header>
        <div className="shell top">
          <button
            ref={mobileTrigger}
            aria-label="Menu"
            aria-controls={menu ? "category-menu" : undefined}
            aria-expanded={menu}
            className="mobile"
            onClick={() => setMenu(!menu)}
          >
            <Menu />
          </button>
          <Brand />
          <form
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              navigate(
                "/?q=" + encodeURIComponent(search.trim()) + "#featured",
              );
            }}
          >
            <Search size={21} />
            <input
              type="search"
              maxLength={100}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search groceries"
              placeholder="Search for rice, milk, fruits and more…"
            />
            <button aria-label="Submit search">
              <ArrowRight size={19} />
            </button>
          </form>
          <div className="city">
            <MapPin size={22} />
            <div>
              <small>Shopping in</small>Dhaka, BD
            </div>
          </div>
          <AccountLink />
          <Link
            aria-label={"My basket, " + input.items.length + " products"}
            className="action basketLink"
            to="/basket"
          >
            <ShoppingBasket size={21} />
            <span>My basket</span>
            <b>{input.items.length}</b>
          </Link>
        </div>
        <div className="navBar">
          <nav className="shell" aria-label="Main">
            <button
              ref={trigger}
              aria-controls={menu ? "category-menu" : undefined}
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              <Grid2X2 size={18} />
              All categories <ChevronDown size={16} />
            </button>
            <Link
              className={location.pathname === "/" && !deals ? "current" : ""}
              to="/"
            >
              Home
            </Link>
            <Link to="/products">Shop groceries</Link>
            <Link to="/wishlist">
              <Heart size={16} /> Wishlist
            </Link>
            <Link className={deals ? "current" : ""} to="/?deals=1#featured">
              <Tag size={16} />
              Today's deals
            </Link>
            <Link
              className={"smartNav " + (planning ? "current" : "")}
              to="/basket"
            >
              <Sparkles size={17} />
              Smart Basket
            </Link>
          </nav>
        </div>
        {menu && (
          <nav
            id="category-menu"
            ref={browse}
            className="shell popover"
            aria-label="Browse"
          >
            <button
              autoFocus
              aria-label="Close menu"
              onClick={() => {
                setMenu(false);
                (trigger.current?.offsetWidth
                  ? trigger
                  : mobileTrigger
                ).current?.focus();
              }}
            >
              <X />
            </button>
            <div className="mobileNav">{nav}</div>
            <strong>All categories</strong>
            <div className="categoryChoices">
              {categories.isPending ? (
                <Loading />
              ) : categories.isError ? (
                <ErrorState retry={() => void categories.refetch()}>
                  Categories unavailable.
                </ErrorState>
              ) : categories.data.data.length ? (
                categories.data.data.map((c) => (
                  <Link
                    key={c.id}
                    to={categoryLink(c.slug)}
                    onClick={() => setMenu(false)}
                  >
                    <Leaf size={17} aria-hidden />
                    {c.name}
                    <ChevronRight size={15} aria-hidden />
                  </Link>
                ))
              ) : (
                <p>No categories available.</p>
              )}
            </div>
            <Link
              className="allProducts"
              to="/products"
              onClick={() => setMenu(false)}
            >
              View all products <ArrowRight size={17} />
            </Link>
          </nav>
        )}
      </header>
      <main id="main" aria-label="FreshNest" className="shell">
        {location.pathname === "/account" ||
        location.pathname.startsWith("/account/") ? (
          <Suspense fallback={<Loading />}>
            <AccountPage key={location.pathname} />
          </Suspense>
        ) : auth ? (
          <AuthPage key={location.pathname} />
        ) : catalog ? (
          <Discovery />
        ) : detail ? (
          <ProductDetails />
        ) : wishlist ? (
          <WishlistPage />
        ) : planning ? (
          options ? (
            <Planner
              {...{
                input,
                update,
                suggested,
                setSuggested,
                original,
                setOriginal,
                review,
                setReview,
                household,
                setHousehold,
                days,
                setDays,
                options,
                send,
                sent,
                setSent,
              }}
            />
          ) : (
            <div className="blockSpace">{status}</div>
          )
        ) : location.pathname !== "/" ? (
          <section className="blockSpace">
            <h1>Page not found</h1>
            <Link to="/">Return home</Link>
          </section>
        ) : (
          <>
            <section className="hero">
              <ProductImage
                className="heroPhoto"
                src="/images/market.webp"
                loading="eager"
                fetchPriority="high"
                alt="Woven market basket filled with fresh vegetables"
              />
              <div className="heroCopy">
                <div className="eyebrow">
                  <Leaf size={16} />
                  Fresh from the market
                </div>
                <h1>
                  Fresh groceries,
                  <br />
                  <span>smarter shopping.</span>
                </h1>
                <p>
                  From farm-fresh produce to everyday essentials, get everything
                  you need in one basket.
                </p>
                <div className="actions">
                  <Link className="action" to="/products">
                    Shop now <ArrowRight size={19} />
                  </Link>
                  <Link to="/basket" className="action light">
                    <Sparkles size={19} />
                    Smart Basket
                  </Link>
                </div>
              </div>
            </section>
            <section id="categories">
              <div className="sectionTitle">
                <h2>Shop by category</h2>
                <Link to="/#featured">
                  View all products <ArrowRight size={17} />
                </Link>
              </div>
              <div className="tiles">
                {cats.map((c) => (
                  <Link key={c.id} to={categoryLink(c.slug)}>
                    <ProductImage src={"/images/" + c.slug + ".webp"} alt="" />
                    {c.name}
                  </Link>
                ))}
              </div>
              {!options && status}
            </section>
            <section id="featured">
              <div className="sectionTitle">
                <h2>
                  {term
                    ? "Results for “" + term + "”"
                    : category
                      ? (cats.find((c) => c.id === category)?.name ??
                        "Category")
                      : deals
                        ? "Today's deals"
                        : "Featured groceries"}
                </h2>
                <Link
                  to={
                    term || category || deals
                      ? "/#featured"
                      : "/?deals=1#featured"
                  }
                >
                  {term || category || deals ? "Clear filters" : "View deals"}{" "}
                  <ArrowRight size={17} />
                </Link>
              </div>
              {!options && location.hash === "#featured" && status}
              {options && !list.length && (
                <Empty>
                  No matching groceries. Try another category or search.
                </Empty>
              )}
              <div className="cards">
                {list.map((p) => {
                  const added =
                    !sent && input.items.some((i) => i.productId === p.id);
                  return (
                    <article key={p.id}>
                      {p.discount > 0 && (
                        <small>Save {formatBDT(p.discount)}</small>
                      )}
                      <Link
                        to={`/products/${p.slug}`}
                        aria-label={`View ${p.name}`}
                      >
                        <ProductImage src={photo(p)} alt={p.name} />
                      </Link>
                      <h3>
                        <Link to={`/products/${p.slug}`}>{p.name}</Link>
                      </h3>
                      <p>
                        {p.size} {p.unit}
                      </p>
                      <div>
                        <strong>{formatBDT(net(p))}</strong>
                        {p.discount > 0 && <s>{formatBDT(p.price)}</s>}
                        <button
                          disabled={
                            !p.stock ||
                            (!sent && input.items.length >= 100 && !added)
                          }
                          aria-label={(added ? "Review " : "Add ") + p.name}
                          onClick={() => {
                            if (added) navigate("/basket");
                            else {
                              update({
                                ...input,
                                items: [
                                  ...(sent ? [] : input.items),
                                  { productId: p.id, quantity: 1 },
                                ],
                              });
                              setReview(false);
                            }
                          }}
                        >
                          {added ? <Check /> : p.stock ? <Plus /> : "Sold out"}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
            <section className="promo">
              <Sparkles size={32} />
              <div>
                <h2>Make your budget go further</h2>
                <p>
                  Plan a grocery basket around your household, diet and budget.
                </p>
              </div>
              <Link className="action light" to="/basket">
                Plan my basket <ArrowRight size={18} />
              </Link>
            </section>
          </>
        )}
      </main>
      <footer>
        <div className="shell">
          <div>
            <Brand />
            <p>Everyday groceries for homes in Bangladesh.</p>
            <p>Dhaka, Bangladesh · Prices in BDT (৳)</p>
          </div>
          <nav aria-label="Footer">
            <h3>Explore</h3>
            {nav}
          </nav>
          <nav aria-label="Departments">
            <h3>Departments</h3>
            {cats.map((c) => (
              <Link key={c.id} to={categoryLink(c.slug)}>
                {c.name}
              </Link>
            ))}
          </nav>
        </div>
        <div className="shell fine">© {new Date().getFullYear()} FreshNest</div>
      </footer>
    </div>
  );
}
