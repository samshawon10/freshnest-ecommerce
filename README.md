# FreshNest · P01.2

Shared MERN foundation for a responsive Bangladeshi grocery store. The homepage and Smart Basket use live database reads. P02 adds MongoDB-backed product discovery, detail and review reads, and customer wishlist/review endpoints. P04 cart integration and P05 catalog write integration remain handoffs. [AGENTS.md](AGENTS.md) assigns ownership and dependencies. [API and data contracts](docs/api.md) define module handoffs. [Operations](docs/operations.md) covers recovery and performance.

## Local setup

Use Node 24.x with npm 11, MongoDB Atlas Free Tier or local MongoDB Community 8.x with mongosh, and optionally MongoDB Database Tools. Commands run from the workspace root in PowerShell. On Windows use npm.cmd and npx.cmd if script execution is restricted.

1. Run `npm ci` and `npm run build`. Copy `.env.example` to `.env` once. Generate two independent values with `node -p "require('node:crypto').randomBytes(32).toString('hex')"` twice. Put one in JWT_SECRET and the other in SEED_PASSWORD. Never commit them. Only the server reads this file. Keep NODE_ENV=development, PORT=4000 and CLIENT_ORIGIN=http://localhost:5173 (no trailing slash). If changing ports, align client/vite.config.ts proxy and origin.
2. Choose Atlas or local MongoDB. For Atlas, skip the local commands below.

**Atlas Free Tier**

Use a dedicated development cluster. Grant a database user readWrite only on `freshnest_dev`, allow your current IP in Atlas Network Access and keep TLS enabled. In the private root `.env`, put the complete driver URI on the `MONGODB_URI=` line with the explicit path `/freshnest_dev` before any query string. Percent-encode username and password components. Set `SEED_ATLAS_HOST` separately to the exact approved Atlas hostname only (for example `cluster0.example.mongodb.net`). Never put credentials in .env.example, shell commands, screenshots or logs. Rotate exposed credentials. The Atlas database password is separate from SEED_PASSWORD.

**Local MongoDB**

Start a dedicated local single-node replica set for transactions. Use an unused port and directory. Keep it loopback-only. In a separate terminal run

```powershell
New-Item -ItemType Directory -Force .cache/db
mongod --dbpath .cache/db --replSet rs0 --bind_ip 127.0.0.1 --port 27017
```

On first setup initialize once in another terminal. Wait until rs.status() reports PRIMARY.

```powershell
mongosh --eval 'rs.initiate({_id:"rs0",members:[{_id:0,host:"localhost:27017"}]})'
mongosh --eval 'rs.status()'
```

Keep MONGODB_URI as shown in .env.example and leave SEED_ATLAS_HOST blank.

**Both configurations**

3. Run `npm run seed`. The guard requires NODE_ENV=development and the exact database freshnest_dev, on loopback or an explicitly approved mongodb+srv Atlas host. Never approve a production cluster. The seed rejects missing names, other databases and unsupported connection options. Atlas supports appName, retryWrites, w, authSource, tls=true, readPreference and maxPoolSize. Inserts missing fixtures without resetting modified stock, existing passwords or other records. Six categories, nine products and two accounts (customer@freshnest.test and admin@freshnest.test, both use the development SEED_PASSWORD). Passwords must be at least 12 characters and at most 72 UTF-8 bytes. Open /login to use either seeded account. Never run the development seed on production.
4. Restart the backend after changing .env. Start `npm run dev -w server` and `npm run dev -w client` in separate terminals. Open http://localhost:5173/api/v1/health through Vite to check the database connection. Vite proxies /api and /socket.io. Rebuild shared after changes with `npm run build -w shared` and restart consumers.

## Verification

- `npm run build` compiles shared declarations, server and the Vite client. `npm test` builds shared then runs Vitest, Supertest, React Testing Library and a disposable real MongoDB replica set. First run downloads MongoDB 8.2.11 and needs temporary loopback ports. For offline use set MONGOMS_SYSTEM_BINARY to the matching installed mongod executable. `npm test -- foundation ui` selects database-independent checks.
- After building, run `npx playwright install chromium` once or set `$env:PW_CHANNEL='msedge'` for installed Edge. Run `npm run e2e` with port 5174 free. Playwright starts and closes its own Vite server and API, using a disposable loopback MongoDB replica set. Set MONGOMS_SYSTEM_BINARY as for Vitest if offline.
- P01 uses original generated grocery artwork (OpenAI image generation, created for FreshNest) encoded as local WebP files in client/public/images. Known sample slugs map to this artwork only when the database specifies fallback.svg. Other products keep their supplied image with fallback.svg on error. For real assets use owned or explicitly licensed free photos, record author/source/license, strip metadata, resize, compress to WebP/AVIF and serve locally under /images/. Use ProductImage with meaningful alt text, fixed dimensions and lazy loading except above the fold. Manrope is bundled locally.
- Shared paths are client/src (UI, providers, HTTP), server/src (app, security, db, models, fixtures and seed), shared/src (Zod contracts and public samples), server/test, client/test and e2e. Keep test secrets ephemeral. No paid infrastructure is required.

## Member 1 · Homepage and Smart Basket

Open http://localhost:5173/ for the homepage or http://localhost:5173/basket to plan groceries. Use this exact hostname for browser writes so the configured origin matches. The homepage plus buttons add one pack to the starting selection. A check mark opens the basket. Edit plan restores the original starting lines. Basket state lasts for this page session. The UI uses live MongoDB data, including any local demo records you seeded. No fixture fallback runs on API failure.

- P01 owns client/src/features/home, client/src/features/basket, server/src/modules/basket and shared/src/planning.ts. Rebuild shared and restart consumers after changes. The planner reads active P00 records through a temporary adapter. Search and department links narrow the homepage selection in memory. P02 should connect its paged catalog, category navigation and search when ready. Replace the unpaged reads before scaling the catalog.
- P01.1 supplies authentication. P03 reuses this session for profile and address work. Transfer calls P04's authenticated POST /cart/transfer after a live check. A 404 leaves the selection intact and shows pending integration. Only P04 can merge the user's existing cart, enforce transactional replay protection and verify the final stock and price. P05 owns catalog maintenance, including accurate diet tags and stock. Verify packaging before relying on sample diet metadata.
- npm test covers live disposable MongoDB routes, ranking and transfer retry behavior. The basket portion of npm run e2e uses isolated HTTP intercepts with the shared test fixtures and real planner logic at 390, 768 and 1440 pixels. It does not exercise an authenticated cart.

## P01.1 · Authentication

From the repository root, run `npm ci` and `npm run build`. Follow the database setup above and set a strong independent JWT_SECRET. Run `npm run dev -w server` and `npm run dev -w client` separately. Open http://localhost:5173/register or http://localhost:5173/login using the exact configured origin. Password login works without Google configuration. Public users are customers. Grant admin only through trusted out-of-band provisioning. Customers use /account. Admins land on /admin and can manage Google linking at /admin/profile.

### Optional Google setup

1. In [Google Cloud Console](https://console.cloud.google.com/), create or select a project. Open Google Auth Platform and configure branding, support contact, audience and consent. For external testing, add the Google accounts that will test the flow. Request only openid, email and profile.
2. Under Clients create a **Web application** OAuth client. Add the JavaScript origin `http://localhost:5173` and the exact authorized redirect URI `http://localhost:4000/api/v1/auth/google/callback` (no trailing slash). The callback goes directly to Express. Use localhost consistently because the host-only cookies are shared across these local ports.
3. Put GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in the private root .env and set GOOGLE_REDIRECT_URI to that exact callback. Keep CLIENT_ORIGIN=http://localhost:5173 and PORT=4000 for these settings. Restart Express. An absent client ID, absent secret or mismatched redirect disables the button. Never expose secrets via VITE_ variables or paste authentication URLs or callback query strings into logs.
4. Choose Continue with Google from either form, sign in with a permitted test account, check the account screen, reload, then sign out. For an existing password email, sign in by password first, choose Link Google account and confirm the same verified address. A different subject cannot replace an existing link. Changed provider addresses are rejected for manual review. A failed or expired attempt must be started again.

The backend follows [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect) and [OAuth security best practices](https://www.rfc-editor.org/rfc/rfc9700.html). Five-minute state, nonce and browser binding are generated for each transaction. The server derives the PKCE verifier with a domain-separated HMAC of random inputs and sends the S256 challenge. It consumes the transaction before exchanging a code, verifies the signed ID token through Google JWKS and keeps no provider tokens. No offline or refresh grant is requested.

FreshNest uses a host-only HttpOnly SameSite=Lax cookie, with Secure on HTTPS. Session lifetime is 15 minutes across reloads. Expiration requires a new login. Logout removes only the current session record. Existing JWTs from before P01.1 lack a session ID and require signing in again. Startup adds indexes for sessions, OAuth attempts and a sparse unique Google subject. No existing password account needs rewriting.

For production set NODE_ENV=production, serve the UI and /api under one HTTPS origin, and register that origin plus its exact /api/v1/auth/google/callback URL with a separate OAuth client. Keep proxy logs free of callback queries, cookies and request bodies. Keep secrets in private server configuration, rotate exposed keys, preserve the Origin header and configure only trusted proxy hops. Throttles are per API process. Review shared rate limiting before running multiple replicas.

Run `npm test` and `npm run e2e` after building. Both test runners create isolated databases with names prefixed freshnest_test_ and check loopback host, port and database name. Neither reads a shared Atlas URI for tests. OAuth tests use local signed fixtures and controlled token/JWKS responses. Perform the manual Google steps separately with a real configured test client to verify the provider integration.

## P01.2 · Admin analytics

Run `npm ci` to install the lockfile including Recharts, then `npm run build` and start both development processes as above. No new environment variables or migrations. Sign in as a provisioned administrator at http://localhost:5173/login. Open http://localhost:5173/admin to see current database results. Do not seed shared data to populate charts. The default is 30 Dhaka dates through today. Choose 7 or 90 days, switch between collected revenue and gross sales, or open Daily figures for exact amounts. Refresh rereads the selected range. See [metric definitions](docs/api.md#admin-summary).

### Admin integration

- Member 1 maintains authentication, `useAccount(true)`, `signOut` and AuthPage in client/src/features/auth/AuthPage.tsx. The protected profile at /admin/profile preserves Google linking. Member 3 owns the customer account shell at /account, profile and addresses. Member 1 owns P03.2A Account Security, password changes and session revocation. Member 2 owns P03.2B support, conversations, messages, Socket.IO support and notifications; integrate those pages through the customer navigation without duplicating the account shell. The old /account/admin bookmark redirects to /admin. Keep admin login and OAuth success redirects consistent.
- Members 4 and 5 should add a page component under client/src/features/<domain> and set Page on the matching entry in the exported sections registry in client/src/features/admin/AdminLayout.tsx. Use a unique single kebab-case segment relative to /admin, a title, Lucide icon and group. The shared layout handles authentication, responsive navigation, profile and logout. An omitted Page renders a coming-soon message. Unknown /admin/* destinations return to the overview. Use the sheet class for content panels and admin-prefixed query keys. Each API still requires authorize(config, "admin") before input validation and reads.
- Member 4 owns /admin/orders and /admin/payments. Persist immutable item snapshots, authoritative order states, confirmed COD payments and gateway validation IDs. Member 5 owns /admin/products, /admin/categories, /admin/inventory and /admin/stock-history. Member 2 owns customer and admin support, including /admin/support, conversations, messages and Socket.IO support. /admin/promotions reserves a destination for coupons and promotions. No management actions are wired here. After future writes invalidate ['admin','summary'] so all ranges refresh.

### P03.2B support and notifications

Member 2 owns `/account/support`, `/admin/support`, and both account notification pages. Support persistence requires MongoDB transaction support; startup runs a non-destructive support-data preflight/backfill before verifying required indexes. Local integration and E2E suites use disposable loopback replica sets. Customer/admin support messages are written through REST and delivered after commit through the P03.2A authenticated `sockets.deliverPrivate()` service. Reconnect synchronization reads the durable REST history. See [docs/api.md](docs/api.md#p032b-support-and-notifications-member-2) for endpoint, access, event, and Member 4 order-notification contracts.
- The browser suite uses a disposable replica set with test-only orders and checks empty and populated views. The dashboard never imports fixture orders. Run npm test and npm run e2e as above.

## Frontend refinement

Set the optional public build variable `VITE_PUBLIC_ORIGIN` to the site's public HTTPS origin before building the client. During local development the browser origin is sufficient. Never put credentials in Vite public variables. PageMeta uses the catalog query cache and generates canonical links from public paths and validated category slugs only. Private, unknown and unresolved detail pages have no canonical and request no indexing or link following. Client-rendered SPA metadata requires a JavaScript-capable crawler. Link preview bots that only fetch initial HTML may miss these tags. The server still handles authorization and security headers.

Use client/src/Drawer.tsx for dashboard navigation and client/src/feedback.ts for text-only confirmation and server-confirmed notifications. Keep validation and actionable errors in the form. Dashboard destinations stay in the existing administration registry and customer account navigation. The Playwright suite writes refinement screenshots under the ignored .cache/refined directory.

## Account security

Open /account/security from the customer dashboard. Local passwords can be changed even with Google linked. Google-only users manage passwords through Google. A successful change signs out every session and requires a fresh login. Signing out normally affects just that session.

Session issuance and password changes require the existing MongoDB replica set or Atlas. No new environment variables or schema migration are required. Run npm install for the Socket.IO test client. See docs/api.md and docs/operations.md for the private delivery contract and isolated tests.
