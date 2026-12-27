import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Navigate } from "react-router-dom";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
} from "recharts";
import {
  CalendarDays,
  ChartSpline,
  Package,
  RefreshCw,
  ShoppingBag,
  Users,
  Wallet,
  Boxes,
} from "lucide-react";
import {
  formatBDT,
  timeZone,
  type AdminSummary,
  type SummaryDays,
} from "@freshnest/shared";
import { api } from "../../api";
import { Empty, ErrorState } from "../../ui";

const colors = [
  "#eab650",
  "#609c91",
  "#9e8dc3",
  "#6094ce",
  "#186445",
  "#dc786a",
];
const day = (iso: string) =>
  new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone,
  });
const count = (n: number) => n.toLocaleString("en-BD");
function Chart({ data: d }: { data: AdminSummary }) {
  const [metric, setMetric] = useState<"revenue" | "gross">("revenue");
  const name = metric === "revenue" ? "Collected revenue" : "Gross sales";
  return (
    <section className="sheet trend">
      <div className="sheetHead">
        <h3>Sales performance</h3>
        <select
          aria-label="Chart metric"
          value={metric}
          onChange={(e) =>
            setMetric(e.target.value === "gross" ? "gross" : "revenue")
          }
        >
          <option value="revenue">Collected revenue</option>
          <option value="gross">Gross sales</option>
        </select>
      </div>
      <div className="chartAmount">{formatBDT(d[metric])}</div>
      {d[metric] === 0 ? (
        <div className="noSales">
          <ChartSpline size={34} />
          <b>
            {d.orders
              ? "No " + name.toLowerCase() + " in this period."
              : "No orders in this period."}
          </b>
          <p>
            {d.orders
              ? "Try a different metric or date range."
              : "Sales will appear here when orders are recorded."}
          </p>
        </div>
      ) : (
        <div
          className="plot"
          role="group"
          aria-label={
            name + " in BDT by order date. Use arrow keys to explore."
          }
        >
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <AreaChart
              accessibilityLayer
              data={d.daily}
              margin={{ right: 22, top: 10, left: 0, bottom: 0 }}
            >
              <defs>
                <linearGradient id="salesFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#51a66a" stopOpacity={0.32} />
                  <stop offset="100%" stopColor="#51a66a" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid
                vertical={false}
                strokeDasharray="3 5"
                stroke="#dfe7df"
              />
              <XAxis
                dataKey="date"
                tick={{ fill: "#53685d", fontSize: 12 }}
                tickFormatter={day}
                axisLine={false}
                tickLine={false}
                minTickGap={26}
                tickMargin={9}
              />
              <YAxis
                tick={{ fill: "#53685d", fontSize: 12 }}
                width={55}
                allowDecimals={false}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) =>
                  "৳" +
                  Intl.NumberFormat("en", { notation: "compact" }).format(v)
                }
              />
              <Tooltip
                labelFormatter={(date) => day(String(date))}
                formatter={(value) => formatBDT(Number(value))}
                contentStyle={{ borderRadius: 12 }}
              />
              <Area
                type="linear"
                isAnimationActive={false}
                name={name}
                dataKey={metric}
                stroke="#17643e"
                strokeWidth={2.5}
                fill="url(#salesFill)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
      <details>
        <summary>Daily figures</summary>
        <div className="figures">
          {d.daily.map((row) => (
            <p key={row.date}>
              {day(row.date)} <b>{formatBDT(row[metric])}</b>
            </p>
          ))}
        </div>
      </details>
    </section>
  );
}
function Status({ data: d }: { data: AdminSummary }) {
  let angle = 0;
  const rows = Object.entries(d.statuses);
  const stops = rows.map(([, n], i) => {
    const start = angle;
    angle += d.orders ? (360 * n) / d.orders : 0;
    return colors[i] + " " + start + "deg " + angle + "deg";
  });
  return (
    <section className="sheet breakdown">
      <h3>Order status</h3>
      <div
        className="statusRing"
        aria-hidden
        style={{
          background: d.orders
            ? "conic-gradient(" + stops.join(",") + ")"
            : "#edf1ec",
        }}
      >
        <div>
          <strong>{count(d.orders)}</strong>Orders
        </div>
      </div>
      <ul>
        {rows.map(([status, n], i) => (
          <li key={status}>
            <i style={{ background: colors[i] }} />
            {status}
            <b>{count(n)}</b>
          </li>
        ))}
      </ul>
    </section>
  );
}
function trend(
  current: number,
  previous: number | undefined,
  currency = false,
) {
  if (!previous) return "Selected period";
  const diff = current - previous;
  return (
    (diff > 0 ? "+" : diff < 0 ? "−" : "") +
    (currency ? formatBDT : count)(Math.abs(diff)) +
    " vs prior period"
  );
}
function Metrics({ data: d }: { data: AdminSummary }) {
  const cards = [
    {
      title: "Collected revenue",
      value: formatBDT(d.revenue),
      Icon: Wallet,
      note: trend(d.revenue, d.previous?.revenue, true),
    },
    {
      title: "Total orders",
      value: count(d.orders),
      Icon: ShoppingBag,
      note: trend(d.orders, d.previous?.orders),
    },
    {
      title: "Total customers",
      value: count(d.customers),
      Icon: Users,
      note: "All time",
    },
    {
      title: "Total products",
      value: count(d.products),
      Icon: Package,
      note: count(d.active) + " active · All time",
    },
  ];
  return (
    <>
      <div className="metrics">
        {cards.map(({ title, value, Icon, note }) => (
          <article className="sheet" key={title}>
            <div>
              <Icon size={20} />
              {title}
            </div>
            <strong>{value}</strong>
            <small>{note}</small>
          </article>
        ))}
      </div>
      <div className="analytics">
        <Chart data={d} />
        <Status data={d} />
      </div>
      <section className="sheet stock">
        <h3>
          <Boxes size={21} />
          Inventory <small>Current</small>
        </h3>
        <div>
          <b>{count(d.available)}</b> available units
        </div>
        <div>
          <b>{count(d.lowStockCount)}</b> low stock (1–{d.threshold})
        </div>
        <div>
          <b>{count(d.outOfStock)}</b> out of stock
        </div>
      </section>
      <div className="analytics">
        <section className="sheet">
          <h3>Recent orders</h3>
          {d.recent.length ? (
            <div
              className="orderTable"
              role="region"
              aria-label="Recent orders"
              tabIndex={0}
            >
              <table>
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Date</th>
                    <th>Status</th>
                    <th>Order total</th>
                  </tr>
                </thead>
                <tbody>
                  {d.recent.map((r) => (
                    <tr key={r.id}>
                      <td title={r.id}>
                        #{r.id.slice(-6).toUpperCase()}
                        <small>{r.method === "cod" ? "COD" : "Online"}</small>
                      </td>
                      <td>
                        {new Date(r.createdAt).toLocaleDateString("en-GB", {
                          timeZone,
                          month: "short",
                          day: "numeric",
                        })}
                      </td>
                      <td>
                        <span className={"pill " + r.status}>{r.status}</span>
                      </td>
                      <td>
                        {formatBDT(r.total)}
                        <small>
                          {r.settled ? "Collected" : "Not collected"}
                        </small>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>No orders have been placed in this period.</Empty>
          )}
        </section>
        <section className="sheet">
          <h3>Top-selling products</h3>
          {d.top.length ? (
            <ol>
              {d.top.map((p) => (
                <li key={p.id}>
                  <span>{p.name}</span>
                  <b>{count(p.units)} sold</b>
                </li>
              ))}
            </ol>
          ) : (
            <Empty>No collected orders to rank yet.</Empty>
          )}
        </section>
      </div>
      <p className="explain">
        Orders and sales use the order date in Dhaka. Gross sales include all
        non-cancelled orders. Collected revenue requires confirmed payment,
        excludes refunds and counts COD only after delivery. Both include
        delivery fees.
      </p>
    </>
  );
}
export function Overview() {
  const [days, setDays] = useState<SummaryDays>(30);
  const results = useQuery({
    queryKey: ["admin", "summary", days],
    queryFn: async ({ signal }) =>
      (
        await api<AdminSummary>(
          "admin/summary?days=" + days,
          "GET",
          undefined,
          signal,
        )
      ).data,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const status = (results.error as { status?: number } | null)?.status;
  if (status === 401 || status === 403)
    return <Navigate replace to={status === 401 ? "/login" : "/account"} />;
  const data = results.data;
  return (
    <>
      <div className="overviewHeading">
        <div>
          <h2>Store overview</h2>
          <p>
            {data
              ? day(data.daily[0].date) +
                " – " +
                day(data.daily.at(-1)!.date) +
                " · "
              : ""}
            Asia/Dhaka
          </p>
        </div>
        <div>
          <label>
            <CalendarDays size={17} />
            <select
              aria-label="Date range"
              value={days}
              onChange={(e) => setDays(Number(e.target.value) as SummaryDays)}
            >
              {[7, 30, 90].map((n) => (
                <option key={n} value={n}>
                  Last {n} days
                </option>
              ))}
            </select>
          </label>
          <button
            aria-label="Refresh dashboard"
            disabled={results.isFetching}
            onClick={() => void results.refetch()}
          >
            <RefreshCw
              className={results.isFetching ? "motion-safe:animate-spin" : ""}
              size={17}
            />
          </button>
        </div>
      </div>
      {results.isError ? (
        <ErrorState retry={() => void results.refetch()}>
          Unable to load analytics.{" "}
        </ErrorState>
      ) : !data ? (
        <div
          role="status"
          aria-label="Loading analytics"
          className="metrics skeleton"
        >
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="sheet motion-safe:animate-pulse" />
          ))}
        </div>
      ) : (
        <Metrics data={data} />
      )}
    </>
  );
}
