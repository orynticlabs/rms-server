-- Helper RLS reads: set per-transaction by PrismaService#withTenant via
-- SELECT set_config('app.tenant_id', $1, true). Mirrors
-- restaurant-cafe-frontend/scripts/local-schema-setup.sql exactly.
CREATE OR REPLACE FUNCTION public.app_current_tenant_id() RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')
$$;
-- RLS for tenant-scoped tables, same pattern as restaurant-cafe-frontend's
-- scripts/local-schema-setup.sql / AGENTS.md "Per-product schema + RLS": every tenant-scoped
-- table gets ENABLE + FORCE ROW LEVEL SECURITY and a tenant_isolation policy checking
-- tenant_id = public.app_current_tenant_id() (set per-transaction by PrismaService#withTenant).
-- tenant_id columns here are uuid (unlike the old schema's freeform text) — cast the function's
-- text result to uuid to compare.
--
-- tenants/users/roles(system-wide)/permissions/plans/feature_entitlements are NOT included here
-- — same reasoning as the old users/sessions/rate_limits tables: tenants is the root of the
-- tenant hierarchy itself (no tenant_id to check against), users/roles/permissions/plans are
-- either cluster-wide reference data or filtered by an explicit tenant_id join in application
-- code rather than RLS. outlets, subscriptions, sessions, refresh_tokens, devices,
-- user_outlet_roles, role_permissions are all reached only via a join to a table a user already
-- owns, so RLS on tenants/users is the right place to add isolation once outlet/order-level
-- tables arrive in Phase 2 — revisit then.

ALTER TABLE "outlets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "outlets" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "outlets"
  USING (tenant_id = public.app_current_tenant_id()::uuid)
  WITH CHECK (tenant_id = public.app_current_tenant_id()::uuid);

ALTER TABLE "subscriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "subscriptions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "subscriptions"
  USING (tenant_id = public.app_current_tenant_id()::uuid)
  WITH CHECK (tenant_id = public.app_current_tenant_id()::uuid);
