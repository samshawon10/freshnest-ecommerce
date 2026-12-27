import { notify } from "../../feedback";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  ChevronLeft,
  Minus,
  Plus,
  ShoppingBasket,
  Sparkles,
  Trash2,
  Check,
} from "lucide-react";
import { Link } from "react-router-dom";
import {
  basket,
  compatible,
  coverage,
  demand,
  diets,
  formatBDT,
  net,
  planningQuery,
  totals,
  type Basket,
  type Options,
} from "@freshnest/shared";
import { Button, Form, Input, ProductImage, Notice, Empty } from "../../ui";

import {
  photo,
  generate,
  loadOptions,
  matches,
  message,
  type handoff,
} from "./service";

type Props = {
  suggested: Basket["items"];
  setSuggested: (items: Basket["items"]) => void;
  original: Basket["items"];
  setOriginal: (items: Basket["items"]) => void;
  input: Basket;
  update: (b: Basket) => void;
  options: Options;
  review: boolean;
  setReview: (b: boolean) => void;
  household: number;
  setHousehold: (n: number) => void;
  days: number;
  setDays: (n: number) => void;
  send: ReturnType<typeof handoff>;
  sent: boolean;
  setSent: (b: boolean) => void;
};
export function Planner({
  suggested,
  setSuggested,
  original,
  setOriginal,
  input,
  update,
  options,
  review,
  setReview,
  household,
  setHousehold,
  days,
  setDays,
  send,
  sent,
  setSent,
}: Props) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);

  const cache = useQueryClient();
  const heading = useRef<HTMLHeadingElement>(null);
  const { items, budget, diet } = input;
  const valid =
    basket.safeParse(input).success &&
    planningQuery.safeParse({ household, days }).success;
  const peopleDays = household * days;
  const groups = coverage(options, items, peopleDays, diet);
  const productFor = (id: string) => options.products.find((p) => p.id === id);
  const eligible = (id: string, q: number) => {
    const p = productFor(id);
    return p && compatible(p, diet) && p.stock >= q;
  };
  const invalid = items.some((i) => !eligible(i.productId, i.quantity));
  const amounts = (() => {
    if (
      !Number.isSafeInteger(budget) ||
      budget < 1 ||
      items.some((i) => !productFor(i.productId))
    )
      return null;
    try {
      return totals(items, options.products, budget);
    } catch {
      return null;
    }
  })();
  const remaining = amounts?.remainingBudget ?? 0;
  const edit = (patch: Partial<Basket>) => {
    update({ ...input, ...patch });
    setError("");
  };
  function change(id: string, q: number) {
    edit({
      items: q
        ? items.map((i) => (i.productId === id ? { ...i, quantity: q } : i))
        : items.filter((i) => i.productId !== id),
    });
  }
  const refresh = async () => {
    const latest = await loadOptions();
    cache.setQueryData(["basket", "options"], latest);
    return latest;
  };
  async function submit() {
    if (busy || !valid || invalid || !amounts || remaining < 0) return;
    setBusy(true);
    setError("");
    try {
      if (review) {
        await send(input, options, household, days);
        setSent(true);
        notify("Basket added to cart.");
        void cache.invalidateQueries({ queryKey: ["cart"] });
      } else {
        const plan = await generate(input, household, days);
        const latest = await refresh();
        if (!matches(plan, latest)) throw { code: "PRICE_CHANGED" };
        setOriginal(items);
        const next = plan.items.map(({ productId, quantity }) => ({
          productId,
          quantity,
        }));
        setSuggested(next);
        edit({ items: next });
        setReview(true);
        heading.current?.focus();
      }
    } catch (e) {
      setError(message(e));
      await refresh().catch(() => {});
    } finally {
      setBusy(false);
    }
  }
  const incomplete = groups.filter((g) => g.share < 1 - 1e-10);
  const missing = incomplete.filter((g) => !g.candidates.length);
  const limited = incomplete.filter((g) => g.candidates.length);
  return (
    <section className="planner">
      <Link to="/#featured" className="back">
        <ChevronLeft size={16} />
        Back to groceries
      </Link>
      <div className="planHeading">
        <div>
          <div className="eyebrow">
            <Sparkles size={16} />
            Smart Basket
          </div>
          <h1 ref={heading} tabIndex={-1}>
            {review ? "Review your basket" : "Plan your groceries"}
          </h1>
          <p>
            {review
              ? "Adjust quantities before sending your selection to the cart."
              : "Tell us who you’re shopping for. We’ll suggest a basket within your budget."}
          </p>
        </div>
        <div className="steps">
          <b>1</b> Plan <ArrowRight size={16} />
          <b className={review ? "" : "inactive"}>2</b> Review
        </div>
      </div>
      <Form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        className="planGrid"
      >
        <fieldset disabled={busy || sent} className="settings">
          {!review && (
            <div className="panel">
              <h2>Household details</h2>
              <div className="inputs">
                {(
                  [
                    ["People", household, 20, setHousehold],
                    ["Days", days, 30, setDays],
                    [
                      "Budget (৳)",
                      budget,
                      Number.MAX_SAFE_INTEGER,
                      (n: number) => edit({ budget: n }),
                    ],
                  ] as const
                ).map(([label, value, max, set]) => (
                  <Input
                    key={label}
                    label={label}
                    type="number"
                    inputMode="numeric"
                    required
                    min={1}
                    max={max}
                    step={1}
                    value={Number.isNaN(value) ? "" : value}
                    onChange={(e) => {
                      set(e.target.valueAsNumber);
                      setError("");
                    }}
                  />
                ))}
              </div>
              <fieldset>
                <legend>
                  Diet preferences <small>Optional</small>
                </legend>
                <div className="choices">
                  {diets.map((tag) => (
                    <label key={tag}>
                      <input
                        type="checkbox"
                        checked={diet.includes(tag)}
                        onChange={(e) =>
                          edit({
                            diet: e.target.checked
                              ? [...diet, tag]
                              : diet.filter((t) => t !== tag),
                          })
                        }
                      />
                      {tag}
                    </label>
                  ))}
                </div>
              </fieldset>
              <p>
                Only products matching every selected tag will be suggested.
                Check labels for allergens.
              </p>
            </div>
          )}
          <div className="panel">
            <div className="row">
              <h2>{review ? "Your selection" : "Starting items"}</h2>
              {review && (
                <button
                  type="button"
                  onClick={() => {
                    edit({ items: original });
                    setReview(false);
                  }}
                  title="Restore starting items and change preferences"
                >
                  Edit plan
                </button>
              )}
            </div>
            {!review && (
              <p>Optional. We’ll count these first and top up any gaps.</p>
            )}
            <select
              aria-label="Add a grocery"
              value=""
              disabled={items.length >= 100}
              onChange={(e) => {
                if (e.target.value)
                  edit({
                    items: [
                      ...items,
                      { productId: e.target.value, quantity: 1 },
                    ],
                  });
              }}
            >
              <option value="">+ Add a grocery</option>
              {options.products
                .filter(
                  (p) =>
                    compatible(p, diet) &&
                    !items.some((i) => i.productId === p.id),
                )
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {p.size} {p.unit} · {formatBDT(net(p))}
                  </option>
                ))}
            </select>
            {review && !items.length && (
              <Empty>
                {groups.some((g) => g.candidates.length)
                  ? "No items selected. Check your budget or add a grocery."
                  : "No matching stock. Try changing your preferences."}
              </Empty>
            )}
            {items.map(({ productId: id, quantity: q }) => {
              const p = productFor(id);
              const group = groups.find((g) =>
                g.candidates.some((c) => c.id === id),
              );
              const d =
                valid && p && group ? demand(p, group.slug, peopleDays) : null;
              const planned =
                suggested.find((i) => i.productId === id)?.quantity ?? 0;
              const initial =
                original.find((i) => i.productId === id)?.quantity ?? 0;
              return (
                <article className="planLine" key={id}>
                  {p && <ProductImage src={photo(p)} alt="" />}
                  <div className="description">
                    <h3>{p?.name ?? "Unavailable item"}</h3>
                    {p && (
                      <p>
                        {p.size} {p.unit} · {formatBDT(net(p))} each
                      </p>
                    )}
                    {!eligible(id, q) && (
                      <Notice error>
                        Unavailable for this diet or quantity. Adjust or remove.
                      </Notice>
                    )}
                  </div>
                  <div className="counter">
                    <button
                      type="button"
                      aria-label={"Decrease " + p?.name}
                      disabled={q === 1}
                      onClick={() => change(id, q - 1)}
                    >
                      <Minus size={15} />
                    </button>
                    {q}
                    <button
                      type="button"
                      aria-label={"Increase " + p?.name}
                      disabled={!p || q >= Math.min(999, p.stock)}
                      onClick={() => change(id, q + 1)}
                    >
                      <Plus size={15} />
                    </button>
                  </div>
                  <strong>{p && amounts ? formatBDT(net(p) * q) : "—"}</strong>
                  <button
                    className="remove"
                    aria-label={"Remove " + p?.name}
                    type="button"
                    onClick={() => change(id, 0)}
                  >
                    <Trash2 size={17} />
                  </button>
                  {review && p && (
                    <p className="why">
                      {initial ? "You selected " + initial + ". " : ""}
                      {d && group
                        ? group.label +
                          " · " +
                          (q * d.amount).toLocaleString("en-BD") +
                          " " +
                          d.unit +
                          " selected. Target " +
                          d.target.toLocaleString("en-BD") +
                          " " +
                          d.unit +
                          " for " +
                          household +
                          (household === 1 ? " person" : " people") +
                          " over " +
                          days +
                          (days === 1 ? " day. " : " days. ") +
                          (planned > initial
                            ? "Suggested " +
                              planned +
                              " × " +
                              p.size +
                              " " +
                              p.unit +
                              (group.candidates.length === 1
                                ? " as the only matching option. "
                                : " for the best target coverage per taka at selection. ")
                            : "") +
                          (q >= p.stock
                            ? "Stock limit reached."
                            : group.share < 1 && remaining < net(p)
                              ? "Another pack exceeds your budget."
                              : "")
                        : "Your choice."}
                    </p>
                  )}
                </article>
              );
            })}
          </div>
          {review && (
            <div className="panel">
              <h2>Category coverage</h2>
              <div className="choices">
                {groups.map((g) => (
                  <span key={g.slug}>
                    {g.label} ·{" "}
                    {Math.min(100, Math.floor(g.share * 100 + 1e-8))}%
                  </span>
                ))}
              </div>
              {!!missing.length && (
                <p>
                  No compatible stock or supported size for{" "}
                  {missing.map((g) => g.label).join(", ")}.
                </p>
              )}
              {!!limited.length && (
                <p>
                  {limited.some((g) =>
                    g.candidates.some((p) => net(p) > remaining),
                  )
                    ? "Budget is limited. "
                    : ""}
                  Below target due to budget, edits or stock limits for{" "}
                  {limited.map((g) => g.label).join(", ")}.
                </p>
              )}
            </div>
          )}
        </fieldset>
        <aside className="panel summary">
          <h2>
            <ShoppingBasket size={22} /> Basket summary
          </h2>
          <p>
            {household || "–"} {household === 1 ? "person" : "people"} ·{" "}
            {days || "–"} {days === 1 ? "day" : "days"} · {items.length}{" "}
            {items.length === 1 ? "product" : "products"}
          </p>
          <div className="row">
            Budget <strong>{valid ? formatBDT(budget) : "—"}</strong>
          </div>
          <div className="row">
            Basket total{" "}
            <strong>{amounts ? formatBDT(amounts.total) : "—"}</strong>
          </div>
          <progress
            max={valid ? budget : 1}
            value={amounts?.total ?? 0}
            aria-label="Budget used"
          />
          <div className="row balance" aria-live="polite">
            {remaining < 0 ? "Over budget" : "Remaining"}{" "}
            <strong>
              {amounts && valid ? formatBDT(Math.abs(remaining)) : "—"}
            </strong>
          </div>
          {amounts && amounts.savings > 0 && (
            <p className="saving">
              Estimated savings · {formatBDT(amounts.savings)} vs list prices
            </p>
          )}
          {!valid ? (
            <Notice error>
              Enter 1–20 people, 1–30 days and a positive whole taka budget.
            </Notice>
          ) : invalid || !amounts ? (
            <Notice error>Check unavailable items and quantities.</Notice>
          ) : remaining < 0 ? (
            <Notice error>Reduce quantities or increase your budget.</Notice>
          ) : null}
          {error && <Notice error>{error}</Notice>}
          {sent ? (
            <Notice>
              <Check /> Basket sent to cart.{" "}
              <Button
                onClick={() => {
                  edit({ items: [] });
                  setReview(false);
                }}
              >
                Start another basket
              </Button>
            </Notice>
          ) : (
            <Button
              type="submit"
              disabled={
                busy ||
                !amounts ||
                !valid ||
                invalid ||
                remaining < 0 ||
                (review && !items.length)
              }
            >
              {busy
                ? "Checking availability…"
                : review
                  ? "Transfer to cart"
                  : "Generate basket"}
              {review ? <ArrowRight size={18} /> : <Sparkles size={18} />}
            </Button>
          )}
          <details>
            <summary>How suggestions work</summary>
            <p>
              We fill missing categories first, then add one pack per round. We
              favour the most useful quantity per taka, then lower prices and
              more available stock. Alternatives share a category target. Your
              edits take priority.
            </p>
            <p>
              Shopping estimates only. Prices and availability are checked again
              before transfer. Savings are final only after purchase.
            </p>
          </details>
        </aside>
      </Form>
    </section>
  );
}
