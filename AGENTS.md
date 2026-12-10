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
- `npx prisma migrate dev --name <name>` — after editing `prisma/schema.prisma`, applies to the
  real DB and regenerates the client. `npx prisma studio` to browse data; DBeaver works the same
  way, connecting directly to Postgres — Prisma never sits between DBeaver and the database.
- `node --env-file=.env scripts/create-admin-user.mjs <email> <password> ["Business Name"] ["Owner Name"]`
  — bootstraps (or updates the password of) a `Tenant`+`Outlet`+`User`. There is no separate
  "migrate the old account" script — the old frontend schema's `users` table was checked and is
  empty, so there was nothing to carry over when this was last needed; re-check before assuming
  that's still true.

## Environment variables (`.env`, never committed)

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Superuser/DDL connection (`restaurant_cafe_management` db) — Prisma Migrate only. |
| `RUNTIME_DATABASE_URL` | `restro_app` role (`NOBYPASSRLS`) — every runtime query. Never swap these two. |
| `REDIS_URL` | Rate limiting + cache, shared Redis instance with the frontend. |
| `PORT` | Default 3010. |
| `JWT_ACCESS_SECRET` | Signs the Electron/API-client access tokens (`TokenService`). Dev-only value committed to local `.env` only — rotate for any real deployment. |
| `CORS_ORIGIN` | Allowed origin for direct browser/Electron calls to this service. Defaults to `http://localhost:3002` (the frontend's dev port) if unset. |

See `/Users/tushargupta/.claude/plans/replicated-singing-hopper.md` ("Stage: Electron ↔ Next.js
↔ NestJS integration") for how the cookie (web) and JWT (Electron) auth strategies relate.
