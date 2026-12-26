# FreshNest · P01

Shared MERN foundation for a responsive Bangladeshi grocery store. The homepage and Smart Basket use live database reads. P02–P05 integrations are pending. [AGENTS.md](AGENTS.md) assigns ownership and dependencies. [API and data contracts](docs/api.md) define module handoffs. [Operations](docs/operations.md) covers recovery and performance.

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

3. Run `npm run seed`. The guard requires NODE_ENV=development and the exact database freshnest_dev, on loopback or an explicitly approved mongodb+srv Atlas host. Never approve a production cluster. The seed rejects missing names, other databases and unsupported connection options. Atlas supports appName, retryWrites, w, authSource, tls=true, readPreference and maxPoolSize. Inserts missing fixtures without resetting modified stock, existing passwords or other records. Six categories, nine products and two accounts (customer@freshnest.test and admin@freshnest.test, both use the development SEED_PASSWORD). Passwords must be at least 12 characters and at most 72 UTF-8 bytes. Authentication screens and routes belong to P03.
4. Restart the backend after changing .env. Start `npm run dev -w server` and `npm run dev -w client` in separate terminals. Open http://localhost:5173/api/v1/health through Vite to check the database connection. Vite proxies /api and /socket.io. Rebuild shared after changes with `npm run build -w shared` and restart consumers.

## Verification

- `npm run build` compiles shared declarations, server and the Vite client. `npm test` builds shared then runs Vitest, Supertest, React Testing Library and a disposable real MongoDB replica set. First run downloads MongoDB 8.2.11 and needs temporary loopback ports. For offline use set MONGOMS_SYSTEM_BINARY to the matching installed mongod executable. `npm test -- foundation ui` selects database-independent checks.
- After building, run `npx playwright install chromium` once or set `$env:PW_CHANNEL='msedge'` for installed Edge. Run `npm run e2e` with port 5174 free. The test starts and closes its own Vite server.
- P01 uses original generated grocery artwork (OpenAI image generation, created for FreshNest) encoded as local WebP files in client/public/images. Known sample slugs map to this artwork only when the database specifies fallback.svg. Other products keep their supplied image with fallback.svg on error. For real assets use owned or explicitly licensed free photos, record author/source/license, strip metadata, resize, compress to WebP/AVIF and serve locally under /images/. Use ProductImage with meaningful alt text, fixed dimensions and lazy loading except above the fold. Manrope is bundled locally.
- Shared paths are client/src (UI, providers, HTTP), server/src (app, security, db, models, fixtures and seed), shared/src (Zod contracts and public samples), server/test, client/test and e2e. Keep test secrets ephemeral. No paid infrastructure is required.

## Member 1 · Homepage and Smart Basket

Open http://localhost:5173/ for the homepage or http://localhost:5173/basket to plan groceries. Use this exact hostname for browser writes so the configured origin matches. The homepage plus buttons add one pack to the starting selection. A check mark opens the basket. Edit plan restores the original starting lines. Basket state lasts for this page session. The UI uses live MongoDB data, including any local demo records you seeded. No fixture fallback runs on API failure.

- P01 owns client/src/features/home, client/src/features/basket, server/src/modules/basket and shared/src/planning.ts. Rebuild shared and restart consumers after changes. The planner reads active P00 records through a temporary adapter. Search and department links narrow the homepage selection in memory. P02 should connect its paged catalog, category navigation and search when ready. Replace the unpaged reads before scaling the catalog.
- P03 will provide the sign-in flow. Transfer calls P04's authenticated POST /cart/transfer after a live check. A 404 leaves the selection intact and shows pending integration. Only P04 can merge the user's existing cart, enforce transactional replay protection and verify the final stock and price. P05 owns catalog maintenance, including accurate diet tags and stock. Verify packaging before relying on sample diet metadata.
- npm test covers live disposable MongoDB routes, ranking and transfer retry behavior. npm run e2e uses isolated HTTP intercepts with the shared test fixtures and real planner logic at 390, 768 and 1440 pixels. It does not exercise an authenticated cart.
