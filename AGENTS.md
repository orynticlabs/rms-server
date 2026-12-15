## restaurant-cafe-backend

**Desktop-only product now.** This service is spawned by the Electron app
(`../restaurant-cafe-frontend/electron/server-manager.ts`) in the installed/packaged app — see
that repo's `electron/README.md` and the plan's "Desktop-only packaging" stage. It still runs as
a plain NestJS HTTP server on localhost (nothing here changes to know about Electron), but
there's no supported path that involves a customer hitting this service from a browser directly.
`RESTAURANT_CAFE_WEBHOOK_SECRET`/`provisioning` (below/elsewhere in this file) is the one
legitimate exception — that's `orynticlabs-web` calling in, not a browser.

NestJS backend for the Restaurant & Cafe Management OS, migrating feature-by-feature off
`../restaurant-cafe-frontend/app/api/**`. See
`/Users/tushargupta/.claude/plans/replicated-singing-hopper.md` for the full migration plan,
phased build order, and the architectural decisions (Prisma + per-request RLS tenant scoping,
Next.js rewrite-based incremental cutover, cookie-session contract to preserve).

Ground truth for schema/behavior is the frontend's existing code
(`orycms/lib/*.ts`, `scripts/migrations/*.sql`, `app/api/**`), not `../restaurant-cafe-frontend/AGENTS.md`,
which documents an older, since-removed architecture (shared Neon identity, plan gating).

## Development commands

- `npm run start:dev` — dev server, port from `.env` (`PORT`, default 3010), watches for changes.
- `npm run build` — compiles to `dist/`.
- `npx prisma migrate dev --name <name>` — after editing `prisma/business/schema.prisma` or
  `prisma/auth/schema.prisma`, applies to the real DB and regenerates the matching client
  (`generated/prisma-business`/`generated/prisma-auth`). `npx prisma studio` to browse data;
  DBeaver works the same way, connecting directly to Postgres — Prisma never sits between DBeaver
  and the database.
- `node --env-file=.env scripts/create-admin-user.mjs <email> <password> ["Business Name"] ["Owner Name"]`
  — bootstraps (or updates the password of) a `Tenant`+`Outlet`+`User` **in the auth database
  only**. It does **not** provision that tenant's physical business database
  (`Tenant.businessDatabaseName` stays `null`) — any Catalog/Orders/Kitchen/Floor-plan call 500s
  until you also call `TenantDatabaseService.provisionTenantDatabase()` and set
  `businessDatabaseName` on the tenant yourself (no CLI wrapper for this exists yet — a real gap,
  confirmed while verifying the KDS/Floor-plan screens, not a misunderstanding). Also run
  `node --env-file=.env scripts/seed-permissions.mjs` at least once per database, or a freshly
  created user has no "Owner" role and every permission-gated write 403s.
- There is no separate "migrate the old account" script — the old frontend schema's `users` table
  was checked and is empty, so there was nothing to carry over when this was last needed; re-check
  before assuming that's still true.
- **`prisma/business/migrations/*.sql` is stale and NOT what provisions a real tenant database.**
  Those two migrations predate the "physical database per tenant" decision (they still have
  `tenant_id` columns and tenant+outlet RLS policies that no longer exist on any real tenant DB).
  `TenantDatabaseService.provisionTenantDatabase()` (`src/provisioning/tenant-database.service.ts`)
  never touches them — it replays `prisma/business-tenant-template/01_init.sql` then `02_rls.sql`
  directly against the freshly-created database. **Any schema change (new model, new column, new
  RLS policy) must be made in THREE places to actually reach a real tenant**: `prisma/business/
  schema.prisma` (so `prisma generate` produces a matching client), `01_init.sql` (CREATE TYPE/
  CREATE TABLE/AddForeignKey, hand-written in the same style, no tenant_id column), and `02_rls.sql`
  (add the table name to the `outlet_isolation` loop's array, or write a `reachable_via_*` policy
  for a pure join/audit table with no `outlet_id` of its own). Confirmed the hard way while adding
  the `Reservation` model — `schema.prisma` alone would've silently left every newly-provisioned
  tenant without the table at all, a 500 that'd only surface at verification time, not at build time.
- **`prisma migrate dev` is interactive-only and fails outright in this environment** ("Prisma
  Migrate has detected that the environment is non-interactive"), including with `--create-only`.
  For the `prisma/auth/schema.prisma` changes adding business-settings/theme/storefront fields to
  `Outlet`, used `prisma db push --accept-data-loss` instead (safe only because the table was
  confirmed empty first — check row counts before ever doing this against real data) and did not
  fully reconcile `prisma/auth/migrations/`. **Before any production deploy, run `prisma migrate
  diff` properly and write a real migration file** — the live schema and the committed migration
  history have drifted for this one change.

## What's actually built vs. just modeled

Catalog (categories/products/variants/modifier groups), Orders (+ status history), KOT/KDS
(stations, auto-split tickets), Billing (GST-compliant tax engine), Payments (split-tender,
refunds, cashier shifts), and Floor/Table/Session (+ transfer/merge/split, race-proof concurrency)
are **fully built and verified**. See `../rms-web/AGENTS.md`'s "Two backends coexist right now"
table for exactly which frontend screens are wired to which of these.

**Reservations, inventory/stock, staff management, and business settings/storefront have no
model here at all** — only the old frontend's own Postgres schema has them. Adding admin UI for
any of these means designing and building a real new module here first (schema + service +
controller + RLS/outlet-scoping, same shape as `src/floor-plan/` or `src/catalog/`), not just a
new screen on the frontend.

RBAC (`Role`/`Permission`/`UserOutletRole`) is enforced on write actions in `src/floor-plan/`,
`src/catalog/`, `src/kitchen/` (station config only — ticket status updates stay open to any
staff), `src/billing/`, and `src/payments/` — reads are open to any authenticated user in the
tenant. Extend `scripts/seed-permissions.mjs`'s `PERMISSION_KEYS` (and re-run it) whenever a new
module adds a permission-gated action, or the Owner role silently won't have it.

## Environment variables (`.env`, never committed)

Two **completely separate** Postgres databases, each with its own superuser/DDL pair and
`restro_app`-role runtime pair — never cross-wire these four:

| Variable | Purpose |
|---|---|
| `AUTH_DATABASE_URL` | Superuser/DDL connection to the one shared auth database (`Tenant`, `Outlet`, `User`, `Role`, `Session`, `RefreshToken`, `Device`, `Plan`, `Subscription`, ...) — Prisma Migrate only. |
| `AUTH_RUNTIME_DATABASE_URL` | `restro_app` role (`NOBYPASSRLS`) against that same auth database — every runtime query (`AuthPrismaService`). |
| `BUSINESS_DATABASE_URL` | Superuser connection used only to `CREATE DATABASE`/replay the tenant template when provisioning a new tenant (`TenantDatabaseService`) — never points at one tenant's actual data. |
| `BUSINESS_RUNTIME_DATABASE_URL` | A **template** `restro_app`-role connection string — `PrismaService` swaps its database name per tenant at runtime (`Tenant.businessDatabaseName`), never used as-is. |
| `REDIS_URL` | Rate limiting + cache, shared Redis instance with the frontend. |
| `PORT` | Default 3010. |
| `JWT_ACCESS_SECRET` | Signs the Electron/API-client access tokens (`TokenService`). Dev-only value committed to local `.env` only — rotate for any real deployment. |
| `CORS_ORIGIN` | Allowed origin for direct browser/Electron calls to this service. Defaults to `http://localhost:3002` (the frontend's dev port) if unset. |
| `RESTAURANT_CAFE_WEBHOOK_SECRET` | Shared secret guarding `POST /provisioning/tenants` — `orynticlabs-web`'s Catalog 360 calls in with this (service-to-service, never a browser). Must match that repo's own copy exactly. |
| `CONSOLE_SERVICE_TOKEN` | Alternate shared secret accepted by the same provisioning guard, for Catalog Console's own service-to-service calls. |

**This table was stale until 2026-12-12** (it previously described a single `DATABASE_URL`/
`RUNTIME_DATABASE_URL` pair, from before the auth/business database split) — if you're reading an
older copy of this note, re-verify against `src/prisma/*.service.ts`'s actual `process.env.*`
reads rather than trusting either version from memory.

See `/Users/tushargupta/.claude/plans/replicated-singing-hopper.md` ("Stage: Electron ↔ Next.js
↔ NestJS integration") for how the cookie (web) and JWT (Electron) auth strategies relate.
