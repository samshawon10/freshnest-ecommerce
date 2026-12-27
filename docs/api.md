# FreshNest v1 contracts

P01.2 mounts the admin summary, authentication, GET /me, health, basket options and recommendations. Other rows define integration contracts. Prefix every path with /api/v1. M is the member responsible. Public reads show active records only. Self means authenticated and scoped to the current user. Admin means server-verified admin. Participant means owning customer or assigned support admin. Deny by default. Conceal inaccessible object IDs with 404.

Use UTF-8 JSON, ISO UTC timestamps displayed in Asia/Dhaka, lowercase 24-hex IDs, UUID requestId, integer BDT (৳), no floating money. All writes from browsers require exact configured Origin, session cookie where authenticated, application/json and X-FreshNest header value 1. Send {} for empty writes. The single-use Google provider callback is the only GET that establishes a session. Query fields follow ? below, all others are JSON. A dash means no fields. Optional fields end in ?. Reject unknown fields. PATCH requires at least one allowed field.

Return 200 (201 on creation) with {data:T}. Page<T> means {data:T[],meta:{page,limit,total}}. P expands to page? and limit? (1 and 20 by default, limit ≤100), stable sort with id tie-breaker. Done means {ok:true}. Errors use {error:{code,message,fields?}} with stable uppercase code and optional field-to-string-array map. Use 400 validation, 401 missing/expired session, 403 role/CSRF, 404 missing, 409 stock/duplicate/state conflict, 413 size, 415 format, 429 throttling, 500 generic failure, 503 unavailable. No raw exceptions. See Result<T>.

## DTO fields

Use explicit projections. Map _id to id and refs to <name>Id. Never return full database documents.

- Profile {id,name,email,role}. PATCH /me accepts only a non-empty trimmed name; email, role and credentials are immutable through this endpoint. AddressInput {recipient,phone,street,area,district,postcode}; phone uses the Bangladesh mobile-number pattern already enforced by Address. Address adds id and isDefault. Address reads are private and return the caller's complete address list with total metadata. Address writes scope ownership to the authenticated customer; PATCH accepts address fields and optional isDefault. For customers with saved addresses exactly one isDefault is true. Address mutations serialize through a transaction write on the owning User record; first creation sets default, deleting the default promotes the oldest remaining address. Legacy address sets are normalized on first list or mutation, retaining an existing default by deterministic createdAt/id order, or promoting the oldest row if none was default. Checkout delivery snapshots remain AddressInput and never contain isDefault.
- Line {productId,quantity}. Snapshot adds name,unit,size,unitPrice (net). Cart {id,items:Snapshot[],subtotal}. Basket and Transfer use shared schemas. Recommendation {items:Snapshot[],total,remainingBudget}. Order {id,items:Snapshot[],delivery:AddressInput,deliveryFee,total,status,method,createdAt,updatedAt}. Payment {id,orderId,transactionId,amount,currency,method,status}. Checkout {order:Order,payment:Payment,redirectUrl?:string}.
- Review {id,productId,rating,body,createdAt}. Movement {id,productId,actorId,orderId?,kind,delta,key,createdAt}. Conversation {id,userId,agentId?,status,updatedAt}. Message {id,conversationId,senderId,body,createdAt}.

| Method and path | M | Access | Input | Data |
|---|---|---|---|---|
| GET /health | 1 | Public | — | {status:"ok"} |
| POST /auth/register | 1 | Public | name,email,password | Profile + session cookie |
| POST /auth/login | 1 | Public | email,password | Profile + session cookie |
| GET /auth/security | 1 | Customer | — | SecurityMethods {localPassword,google} |
| POST /auth/password/change | 1 | Customer | currentPassword,newPassword | Done + clear cookie |
| POST /auth/logout | 1 | Self | — | Done + clear cookie |
| GET /me | 3 | Self | — | Profile |
| GET /auth/admin-session | 1 | Admin | — | Profile |
| GET /auth/google/status | 1 | Public | — | {enabled,linked} |
| POST /auth/google/start | 1 | Public or self for linking | link? (boolean, default false) | {url} + five-minute HttpOnly attempt cookie |
| GET /auth/google/callback | 1 | Browser-bound Google redirect | ?state,code,iss? | 303 to fixed account or login path |
| PATCH /me | 3 | Self | name | Profile |
| GET /addresses | 3 | Self | â€” | {data:Address[],meta:{page,limit,total}} |
| POST /addresses | 3 | Self | AddressInput | Address |
| PATCH /addresses/:id | 3 | Self | partial AddressInput or isDefault | Address |
| DELETE /addresses/:id | 3 | Self | — | Done |
| GET /categories | 2 | Public | ?P | Page<Category> |
| GET /products | 2 | Public | ?P,q?,categoryId?,diet?,inStock?,minPrice?,maxPrice?,sort? (name,price,-price,newest) | Page<Product> |
| GET /products/:id | 2 | Public | — | Product |
| GET /basket/options | 1 | Public | — | Options {categories:Category[],products:Product[]} |
| POST /basket/recommendations | 1 | Public | Basket body, ?household?,days?,mode? | Recommendation |
| GET /cart | 4 | Self | — | Cart |
| POST /cart/transfer | 4 | Self | Transfer | Cart |
| PUT /cart/items/:productId | 4 | Self | quantity (absolute) | Cart |
| DELETE /cart/items/:productId | 4 | Self | — | Cart |
| POST /checkout | 4 | Self | addressId,method,requestId | Checkout |
| GET /orders | 4 | Self | ?P | Page<Order> |
| GET /orders/:id | 4 | Self | — | Order |
| POST /orders/:id/cancel | 4 | Self | — | Order |
| GET /orders/:id/payments | 4 | Self | ?P | Page<Payment> |
| POST /payments/sslcommerz/ipn | 4 | Verified gateway | form tran_id,val_id,status,amount,currency | Done |
| GET /products/:id/reviews | 2 | Public | ?P | Page<Review> |
| POST /products/:id/reviews | 2 | Self, delivered buyer | orderId,rating,body | Review |
| PATCH /reviews/:id | 2 | Self | rating?,body? | Review |
| DELETE /reviews/:id | 2 | Self | — | Done |
| GET /admin/summary | 5 | Admin | ?days=7, 30 or 90 (default 30) | AdminSummary |
| GET /admin/products | 5 | Admin | ?P,q?,active? | Page<Product> |
| POST /admin/categories | 5 | Admin | name,slug | Category |
| PATCH /admin/categories/:id | 5 | Admin | name?,slug? | Category |
| POST /admin/products | 5 | Admin | ProductInput | Product |
| PATCH /admin/products/:id | 5 | Admin | partial ProductInput | Product |
| DELETE /admin/products/:id | 5 | Admin | — | Done (deactivate) |
| GET /admin/inventory | 5 | Admin | ?P,productId? | Page<Movement> |
| POST /admin/inventory | 5 | Admin | productId,delta,kind,key | Movement |
| GET /admin/orders | 4 | Admin | ?P,status? | Page<Order> |
| PATCH /admin/orders/:id | 4 | Admin | status | Order |
| POST /conversations | 2 | Self | — | Conversation |
| GET /conversations | 2 | Self or admin queue | ?P,status? | Page<Conversation> |
| PATCH /conversations/:id | 2 | Admin claim or participant close | action (claim,close) | Conversation |
| GET /conversations/:id/messages | 2 | Participant | ?P | Page<Message> |
| POST /conversations/:id/messages | 2 | Participant, open | body | Message |

## Invariants and access

- shared/src/index.ts owns enum values and allowed edges. Units kg, g, litre, ml, piece, pack describe positive pack size. Quantity and stock count whole packs. Diet tags vegetarian, vegan, gluten-free and dairy-free describe products. Verify real labels before publication. Search/filter/sort by net price with safe bounded literal search. Check referenced category and product activity. Use document validation on edits and conditional version updates to avoid conflicting writes.
- Basket is editable client state (budget, dietary constraints and lines, initially empty). Recompute on edits. Send selected lines only to transfer once per click. In one transaction load the unique user cart, check requestId against transferKeys, merge by productId by adding quantities, validate final counts (1–999, ≤100 distinct), activity and stock, refresh server snapshots and persist key with cart. Return current cart on replay. Retry version collisions with a fresh read. Keep keys for the retry window (24h minimum, rotate with a dated ledger before high volume). Reject entire invalid transfer with 409. No reservation. Never trust displayed totals.
- Checkout deduplicates by user and requestId. Within mongoose.connection.transaction, re-read owned address, cart and active products, reject changed prices for reconfirmation, call deductStock sequentially per distinct line with same session, throw on null to abort all. It conditionally decrements stock and records unique sale movement. Use returned prices, validated safe integer sums and server fee, persist frozen snapshots, order and pending payment and clear cart items together. Never do external calls inside retries. P05 uses guarded increments with bounds and unique movement key in same transaction. Receipt positive, adjustment signed nonzero, sale negative, release positive exactly once per cancelled order line. No direct stock edits.
- Orders pending → confirmed → packed → shipped → delivered. Only pending/confirmed may cancel. Conditional writes must match prior status. COD may confirm unpaid, collect at delivery. Online orders confirm only on verified payment. Expire unpaid orders transactionally with stock release. Payments pending → paid or failed, paid → refunded after verified refund. Separate attempts have unique merchant transaction IDs. Prevent a second settlement by conditional order update within settlement transaction. Reconcile late or conflicting events before fulfillment.
- P04 alone may mount the exact IPN POST before browser CSRF middleware, with bounded form parser, throttling and strict validation. No cookie authentication there. Verify against SSLCOMMERZ sandbox validation API over TLS using server-only store credentials. Match merchant, transaction, success status, currency BDT and exact amount (parse decimal strings losslessly). Unique validationId and conditional pending transition in same transaction. Return success for verified identical retries, reject mismatches. Browser redirects never settle payments. Do not store card information.
- Roles customer/admin. P01.1 sets customer at registration, normalizes email, hashes with bcrypt cost 12 (12+ characters, ≤72 UTF-8 bytes), uses generic login errors and additional IP/account throttling. Set session via issueToken and cookieOptions. HS256, issuer/audience checked, 15 minutes, HTTP-only, SameSite Lax, Secure on HTTPS. Await issueToken to create a Session and sign its id as jti. On logout delete only that Session and clear the same-path cookie. Increment sessionVersion for global revocation on password or privilege changes. Load current active account and role each time. Keep secrets server-side. Terminate HTTPS at trusted proxy, preserve Origin, configure exact trusted proxy hops only for known topology.
- P03.2B (Member 2) owns support and uses Socket.IO default namespace with same cookie and exact origin. Conversation open → closed. Claim atomically when unassigned. Client conversation:join {conversationId} requires fresh membership check. Write through REST only, emit message:created Message after persistence to authorized recipients. Recheck membership and session before private broadcasts, disconnect expired/revoked sockets and remove rooms on closure. Bound event rates and text length. Never log messages or tokens.

## P01 planning context

Basket and Transfer bodies are unchanged. Household and duration are separate optional query fields because the P00 Basket is strict. household accepts 1–20 (default 2), days 1–30 (default 7). mode defaults to plan. check returns exact selected lines with current snapshots, without adding products. Options is a temporary read-only projection of active categories and products for the planner and homepage until P02 delivers catalog reads. Stock zero may appear as sold out. Only active in-stock lines matching every dietary tag qualify.

shared/src/planning.ts defines person-day estimates by stable category slug and pack dimension. For example grains use 150 g per person-day. Kilograms and litres normalize to grams and millilitres respectively. Pieces and packs have independent targets. Category coverage sums shares of their respective targets, never raw amounts of different dimensions. Missing or unsupported categories are reported in the review. The estimates are shopping heuristics. They do not establish nutritional equivalence.

Honor existing quantities first. Return 409 UNAVAILABLE_ITEM for stale, incompatible or insufficient stock and 409 BUDGET_EXCEEDED when starting lines exceed the budget. Fill empty categories in target order, then top up one pack per category per round. Rank by useful remaining target share per net BDT (integer cross products at millionth-share precision), then lower price, more available stock and stable ID. Never exceed stock, budget or the shared line limits. This deterministic greedy approach may leave money unspent. Savings compare selected lines to current list prices, not prior purchases.

Before transfer, recheck the unchanged selection using mode=check. Discard stale prices, reject changed availability and require another review. Send only Transfer to P04. Reuse the requestId on retries of the same selection. The check does not reserve stock, authenticate a user, mutate a cart or replace P04's atomic validation.

## Authentication handoff

P01.1 implements the Member 1 authentication foundation. Member 3 owns P03.1 customer dashboard, profile and addresses. Member 1 owns P03.2A Account Security, password changes and session revocation. Member 2 owns P03.2B customer/admin support, conversations, messages, Socket.IO support and persistent notifications. The /account page is the shared customer shell; P03.2B pages should use its navigation and avoid duplicating authentication or account layout. P04 owns /account/orders and order details; these destinations remain clearly unavailable until P04 supplies them. Registration and login accept only shared registration and login schemas. Public registration and new Google identities receive customer. Profile is the public projection. Use authorize(config) or authorize(config, "admin") before protected handlers. The middleware checks expiration, signature, audience, issuer, server-side session, active user and sessionVersion, then provides id, role and sessionId in res.locals.user. Keep sessionId internal. principal still returns only id and role for sockets. JWTs live for 900 seconds without refresh.

## P03.2B support and notifications (Member 2)

All endpoints below require the current authenticated session and use private `no-store` responses. Mutations retain the shared CSRF middleware. Input objects are strict, reject unknown fields, and use authenticated identity from the server session. Inaccessible conversation and notification IDs return 404.

| Method and path | Access | Contract |
| --- | --- | --- |
| `POST /support/conversations` | customer | Empty body. Starts or returns the customer's single open conversation; `201` on create, `200` when returned. |
| `GET /support/conversations?page=1&limit=20&view=...` | customer/admin | `view` is admin-only: `unassigned`, `mine`, `closed`. Page 1–10000; limit 1–50. Unassigned results contain only ID, status, activity, unread indicator, and assignment flag; no customer identity or sequence/history. Customers receive their own open and closed conversations. |
| `PATCH /support/conversations/:id` | participant/admin | `{ "action": "claim" }` is admin-only and atomically claims an open unassigned conversation; conflict is `409`. `{ "action": "close" }` is allowed to its owner or assigned admin. |
| `GET /support/conversations/:id/messages?before=<sequence>&limit=50` | owner or assigned admin | Sequence-ascending page, limit 1–100; optional exclusive `before` cursor. Response is `{ data, meta: { hasMore, nextBefore } }`. Unassigned admins receive 404. |
| `POST /support/conversations/:id/messages` | owner or assigned admin | `{ "body": string, "clientMessageId": UUID }`; body trims to 1–2000 characters. Same sender/key/body returns the original record; same key with a different body returns `409 IDEMPOTENCY_CONFLICT`. Closed conversations return `409 CONVERSATION_CLOSED`. |
| `PATCH /support/conversations/:id/read` | owner or assigned admin | `{ "sequence": integer }`. Sequence must identify a persisted message in this conversation; cursor only moves forward. |
| `GET /support/unread-counts` | authenticated | `{ data: { notifications, conversations } }`; counts are derived from persisted notification read timestamps and per-user conversation cursors. |
| `GET /support/notifications?page=1&limit=20&unread=true` | authenticated | Page 1–10000, limit 1–50, optional `unread=true|false`; returns safe notification DTOs and total metadata. |
| `PATCH /support/notifications/:id/read` | authenticated | Empty body; marks only the caller's notification read. |
| `PATCH /support/notifications/read-all` | authenticated | Empty body; marks the caller's unread notifications read. |

Messages, sequence allocation, conversation activity, and recipient notification records are committed in one MongoDB transaction. The database must support transactions (replica set or sharded cluster); there is no non-transactional fallback. Socket delivery occurs only after commit through P03.2A `sockets.deliverPrivate()`. REST is the durable recovery source after disconnect, process restart, or failed delivery. Client writes always use REST; socket events are notifications to refetch/merge persisted data by ID and sequence.

Socket clients may send `conversation:join { conversationId }` and `conversation:leave { conversationId }`. A join checks fresh ownership or current assignment; room names never grant access. Private events are `message:created`, `conversation:updated`, `conversation:read`, `notification:created`, `notification:read`, and `notifications:read-all`. `support:queue-updated` is metadata-only. Before claim, active admins can see only an unassigned queue entry with conversation ID, status, latest activity and unread indicator. A generic `New support request` notification may be persisted/delivered to eligible active admins; it contains no customer identity, message body, or private preview. Only the winning admin can read history after atomic claim. Assignment/closure changes are checked again before private delivery.

Delivery topology: Socket.IO authorization and live-client tracking use the single API process's in-memory client map and default adapter. Run one API process for cross-user live delivery. Multiple workers/instances do not share rooms, session revocations, or private event fanout; MongoDB persistence does not make those in-memory socket maps cluster-aware. Active support conversation, message and notification views reconcile from REST every 15 seconds while visible, and reconnect triggers an immediate REST sync. Before scaling the API horizontally, add and validate a shared Socket.IO adapter and cross-process revocation/delivery handling while retaining `deliverPrivate()` authorization checks. Do not rely on adapter room membership as authorization.

P04 integration boundary: `NotificationDTO` reserves `type: "order_update"` and `related: { type: "order", id }`. No order event producer exists here. When P04 provides its customer order-history/eligibility contract, it must supply authenticated customer-scoped order events and stable deduplication keys; the notification service must verify `Order.user` against the recipient before persistence/delivery. Clients must not submit order identity as proof, and this module never creates orders or fabricates purchase/order notices. `Conversation.relatedOrderId` is optional metadata only and is not populated without a verified P04 contract.

POST /auth/google/start uses the normal CSRF headers. link=true requires a valid session and binds the attempt to that session. A verified matching email alone cannot link an account. The unique Google subject identifies returning users. Unlinked matching emails redirect to /login?google=link. Other failures use /login?google=failed. Success rotates any initiating session and redirects to /account or /admin. No user-supplied redirect URL is accepted. No callback code, provider token or session token appears in a frontend response body.

## Admin summary

GET /api/v1/admin/summary returns {data: AdminSummary} as exported from shared/src/index.ts. This extends the original orders, products and lowStockCount fields. No database model changes. Requires an active admin session (401 for missing/invalid/revoked, 403 for non-admin). Response caching is disabled. The only optional query is days, exactly 7, 30 or 90. Unknown, repeated and malformed inputs return 400. Each database query has an eight-second time limit.

- days includes today up to request time, starting at midnight Asia/Dhaka on the first date. Order.createdAt determines the reporting date. This measures current outcomes for orders placed in that period. There is no settlement timestamp or historical balance ledger. Later refunds or cancellations revise earlier order-date figures.
- orders counts all orders in the window, including pending and cancelled. statuses maps all six orderFlow states to counts. gross sums non-cancelled order totals before collection checks and refunds. Both gross and revenue include delivery charges after line discounts, in integer BDT.
- revenue counts each eligible order once. Require a paid Payment with matching order, method, full amount and BDT currency. SSLCOMMERZ also requires a nonblank validationId and confirmed, packed, shipped or delivered status. COD requires both delivery and payment confirmation. Pending, failed, unverified and cancelled transactions do not contribute. A matching fully refunded attempt overrides paid attempts. Partial refunds are unsupported by the existing schema. P04 remains responsible for gateway verification and COD collection records.
- daily contains {date,orders,gross,revenue} in ascending YYYY-MM-DD order with zero counts for empty days. previous is {orders,revenue} for the preceding equal number of complete calendar dates or null unless both periods have orders on at least two distinct dates. Comparisons use absolute differences, suppressed for zero baselines.
- recent lists at most five {id,createdAt,status,total,method,settled} rows newest first with descending ID tie-breaker. settled uses the revenue rule. top ranks up to five {id,name,units} products from settled order snapshots by quantity descending then ID ascending. Names use the most recent matching snapshot. Units count purchased sale packs. No customer contact data, addresses or payment identifiers are returned.
- customers is the current all-time count of customer-role accounts, including inactive accounts. products counts all catalog records. active counts active products. available sums active product stock in sale units across SKUs, not weight, reservations or a historical balance. lowStockCount counts active products from one through threshold (5), excluding zero. outOfStock counts active zero-stock products. These snapshots ignore days. Member 5 owns stock updates.
- The pipeline uses the order status/creation and payment order indexes. It groups payment attempts per order before aggregating daily totals and rankings. There is no client-side collection scan. Empty upstream collections yield zero or empty lists. A database failure returns an error rather than synthetic analytics.

## P02 product discovery and engagement

All routes below are mounted under `/api/v1`. Public product and category reads include active records only. Hidden/inactive products return 404, and inactive categories cannot be used as filters. Product prices are integer BDT: `price` is list price, `discount` is a fixed BDT amount (zero means no discount), and `effectivePrice = price - discount`. Price filters and price sorting use this value before pagination. Stable ID tie-breakers are used for every sort. Query objects reject unknown and repeated fields.

- `GET /categories` returns `{data:[{id,name,slug}]}` sorted by name and ID.
- `GET /products?q=&category=&minPrice=&maxPrice=&minRating=&available=&sort=&page=&limit=` returns `{data:Product[],meta:{page,limit,total}}`. Category accepts active slug or ObjectId. Sort is `price`, `-price`, `newest`, `rating`, `name`, or `-name`; availability is `true` or `false`; page defaults to 1 and limit to 12 (maximum 60). Search matches name, description and slug. Price bounds are inclusive and must be ordered. Ratings are aggregated from Review records before filtering/sorting/paging. Products include `effectivePrice`, `averageRating`, and `reviewCount`.
- `GET /products/:productId` accepts a product ObjectId or slug and returns the public product projection, active category `{id,name,slug}`, effective price, average, count and a 1–5 rating distribution. It never returns inactive products.
- `GET /products/:productId/related` accepts an ObjectId or slug, returns up to four active products in the same category, excludes the current product in MongoDB, and orders available products first with a stable ID tie-breaker. Missing/inactive source products return 404.
- `GET /products/:productId/reviews?page=&limit=` returns paginated review content and customer display name. `verifiedPurchase` is derived from the linked real Order's current `delivered` state, not request data. `canEdit` is computed from the active session owner; only that owner receives the linked `orderId` needed to edit without weakening purchase verification.
- `GET /wishlist` requires an active customer session and returns current active product snapshots with `Cache-Control: private, no-store`. `PUT /wishlist/:productId` adds idempotently; `DELETE /wishlist/:productId` removes. Customer ownership always comes from the session. Both mutations keep the normal Origin, JSON and `X-FreshNest: 1` CSRF checks.
- `PUT /products/:productId/review` requires a customer session and strict `{rating,body,orderId}` body. It accepts ratings 1–5 and text 1–1000 characters only when that real order belongs to the session customer, is delivered, and contains the active product. It creates or edits that customer's single review under the existing unique `{user,product}` constraint. Missing eligibility is 403 `PURCHASE_NOT_VERIFIED`; inactive/missing product is 404. `DELETE /products/:productId/review` deletes only the current customer's review. Mutations preserve existing CSRF protections.

P02 adds optional `Product.description` and `Product.images`; existing single `image` records remain valid and are used as the gallery fallback. P02 adds `Wishlist(user,product)` with unique customer/product and customer/date indexes. No existing Review or Order indexes are removed. P05 should preserve `price` as integer list BDT, `discount` as fixed integer BDT less than price, `stock` as integer sale units, active category ObjectId relationships, and local `/images/...` assets. P04 can integrate cart buttons by exposing its authenticated customer cart write contract; current P02 UI explicitly reports that this API is pending. Review verification depends on the P04 Order shape already present in the shared model (`user`, `status`, `items.product`); P04 must preserve those fields and use `delivered` as the completed eligible state. For review order selection, P04 should add customer-authenticated `GET /api/v1/orders/review-eligible?productId=<ObjectId>` returning `{data:[{id,createdAt,productName}]}` for only the caller's delivered orders containing the active product and not already reviewed by that caller. It must scope by session identity, return no other order/address/payment data, validate the ObjectId, and return an empty list when none qualify. P02 treats a missing route as unavailable and never asks customers to discover database IDs. P03 owns account/profile APIs; P02 uses only shared authentication middleware and customer identity. Logout clears the complete TanStack Query cache; successful login removes private query keys before installing the new profile.

## P03.2A account and socket security

Both /api/v1/auth/security and /api/v1/auth/password/change reject query parameters and return no-store responses. The flags describe available credentials, not which one authenticated this session. Only submit currentPassword and newPassword. Use the shared strict passwordChange schema, at least 12 characters and at most 72 UTF-8 bytes each. Confirmation stays in the browser. The POST requires the same exact Origin and X-FreshNest header as login. The customer limit is five attempts per 15 minutes in addition to global limits.

Success returns {"data":{"ok":true}} after commit and clears the session cookie. Clients must clear private state and require login. Errors use the standard envelope. Invalid input, INCORRECT_PASSWORD and PASSWORD_UNCHANGED return 400. UNAUTHORIZED returns 401, GOOGLE_ONLY, role and CSRF failures return 403, STALE_SESSION returns 409 and RATE_LIMIT returns 429. Never log bodies, password hashes, JWTs or session IDs.

bcrypt cost remains 12. Verification and hashing precede the transaction. The update matches the authenticated active customer, original hash and JWT sessionVersion, increments sessionVersion and replaces the hash. Deletion must find the active initiating session or everything rolls back. All remaining sessions for that account are deleted in the same transaction. Session issuance conditionally increments the existing Mongoose document revision under the expected sessionVersion in its own transaction, serializing against revocation. A login validated before a change cannot issue a valid token for the new version.

In the single API process, use createApp's sessions.logout(identity) for one session and sessions.revokeAll(userId, expectedVersion) for trusted global revocation. Never directly delete sessions or change versions to implement logout. After commit, sockets disconnect by session ID or through the revoked version. Newer versions are preserved. External database edits cannot signal idle clients immediately. Inbound checks and private delivery fail closed.

### P03.2B delivery contract

Use the existing default namespace and authenticated socket.data.user. Ignore handshake identity fields. The server tracks sessions privately, rechecks the handshake after registration, validates packets and sets a timer for the earlier of JWT and database expiry. Resolve recipients and check current conversation or resource membership on the server. For every private recipient await sockets.deliverPrivate(userId, event, payload) from createApp. It verifies the signed token, active unexpired session, active account, current version and unchanged role before emitting to matching connections. Invalid connections disconnect. Never send private data with direct emits, room broadcasts or unchecked acknowledgements. Recheck business authorization after asynchronous work. Horizontal scaling would require coordinated revocation before adding API processes.
