# FreshNest engineering agreement

Build a responsive Bangladesh grocery store. Use Node 24, npm workspaces, TypeScript ESM, React/Vite, Tailwind, Lucide, React Router, TanStack Query, React Hook Form with Zod, Express REST, Socket.IO and Mongoose/MongoDB. Keep one API process. No Supabase, PostgreSQL, paid APIs/services or extra microservices. Use local or free resources and sandbox payments only.

## Responsibilities

Each member independently prompts, implements and tests their own module against docs/api.md. Keep P00 limited to shared infrastructure. No placeholder feature endpoints. No pushes, deployment, conversation logging or report generation as part of foundation work.

| Phase | Owner and scope | Dependencies and required interfaces |
|---|---|---|
| P01 | Member 1 owns architecture, MERN foundation, MongoDB design, global design system, homepage, navigation, footer, advanced Smart Grocery Basket, P01.1 authentication, P01.2 Admin Dashboard, shared UI/UX refinement, security audit, final integration and performance optimization | Extend client/src/main.tsx and theme.css. Use ProductDTO, Basket, basket, transfer, Transfer, Product and Category. Consume P02 reads and P04 transfer with P01.1 identity. |
| P02 | Member 2 owns customer catalog, categories, product details, search, filtering, sorting, pagination, wishlist, ratings and reviews | Product, Category, Review, User and delivered Order reads; consume P04 cart APIs when available. |
| P03.1 | Member 3 owns customer dashboard, profile and shipping addresses | User, Address, Profile, authenticated customer identity and authorize. |
| P03.2A | Member 1 owns Account Security, password changes, session revocation and socket security | Reuse passwordChange, sessionService, activeSession and secureSockets. See docs/api.md. |
| P03.2B | Member 2 owns customer/admin support, conversations, messages, Socket.IO support and notifications | Reuse P01.1 identity, the shared account shell and P03.2A sockets.deliverPrivate after membership checks. |
| P04 | Member 4 owns cart, checkout, SSLCOMMERZ sandbox, COD, order processing and delivery tracking | Cart, Order, Payment, Address, InventoryMovement, lines, transfer, orderFlow, paymentFlow and server/src/db.ts deductStock. Consume P02 catalog and P01.1 identity. |
| P05 | Member 5 extends the P01.2 dashboard and owns product CRUD, category management, inventory, coupons and promotions | Product, Category, InventoryMovement and authenticated admin role. Reuse P04 order transitions. |
| P06 | All five, coordinated by Member 1 | Integrate P01–05, verify complete journeys, accessibility, security, recovery and performance. |

## Common files and boundaries

- P01.2 supplies /admin, the shared admin layout and GET /api/v1/admin/summary. Register pages in client/src/features/admin/AdminLayout.tsx using the sections registry. See README.md for the Member 3–5 handoff.

- Import public schemas, Result, id, formatBDT and timeZone from @freshnest/shared (shared/src/index.ts). Use categories and products from shared/src/fixtures.ts via that entry point for development mocks. Never use fixtures as live data. Models live only in server/src/models.ts. Rebuild shared after edits.
- Put features in client/src/features/<domain>/ and server/src/modules/<domain>/. PascalCase components and models, camelCase functions/fields, kebab-case routes and directories. Use .js local import extensions in server/shared. Mount routers in server/src/app.ts before the 404. Keep controllers thin, enforce business rules in services. No server imports in client. Use client/src/api.ts api<T>, client/src/ui.tsx primitives and client/src/theme.css tokens. Prefix query keys by domain, invalidate affected reads on writes and clear private caches on sign-out.
- Use server/src/security.ts authorize, validate and ApiError. Parse strict allowlisted Zod objects for each input source, read parsed res.locals values only, scope by res.locals.user.id. Never spread raw requests into queries, accept client roles/prices, use arbitrary operators or expose hashes/secrets. Enforce docs/api.md transitions, access and transaction rules.
- Coordinate shared contract changes with Member 1 and affected owners before merging. Update specs, schemas, fixtures and tests together, plan migrations before changing indexes. No duplicate types/models, blind index drops or shared database test writes.
- Revised customer ownership: P02 owns ratings and reviews; P03 owns customer account/profile capabilities. P02 review creation must verify a real delivered P04 Order for the authenticated customer and product. Wishlist is customer-scoped by authenticated identity.
- Each module supplies Vitest unit and Supertest integration tests covering valid, invalid, unauthorized, cross-user and retry paths, RTL for UI states, Playwright for key journeys. Run npm run build, npm test and npm run e2e. See README.md and docs/operations.md for setup and verification. Never commit credentials, backups, customer data or chat transcripts.
