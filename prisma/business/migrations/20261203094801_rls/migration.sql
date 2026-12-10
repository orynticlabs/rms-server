-- Helper RLS reads: set per-transaction by PrismaService#withTenant via
-- SELECT set_config('app.tenant_id', $1, true). Mirrors
-- restaurant-cafe-frontend/scripts/local-schema-setup.sql exactly.
CREATE OR REPLACE FUNCTION public.app_current_tenant_id() RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')
$$;

-- Module 01: outlet-level RLS infra + the one-open-session-per-table constraint Prisma schema
-- syntax can't express. See the plan ("Module 01 §6") for the full reasoning.

-- Mirrors public.app_current_tenant_id() exactly, for the outlet dimension. Set per-transaction
-- by PrismaService#withOutlet alongside app.tenant_id — see that function.
CREATE OR REPLACE FUNCTION public.app_current_outlet_id() RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.outlet_id', true), '')
$$;

-- One open TableSession per primary table — the exact proven mechanism ported from
-- restaurant-cafe-frontend's table_sessions_one_open index.
CREATE UNIQUE INDEX table_sessions_one_open ON "table_sessions" ("primary_table_id") WHERE "closed_at" IS NULL;

-- Outlet-scoped RLS: every table below checks BOTH tenant_id and outlet_id, unlike
-- outlets/subscriptions (tenant_id only) — this is the first genuinely outlet-scoped data.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'floors', 'dining_areas', 'dining_tables', 'table_sessions',
    'table_qr_codes', 'table_transfers'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_outlet_isolation ON %I
         USING (tenant_id = public.app_current_tenant_id()::uuid AND outlet_id = public.app_current_outlet_id()::uuid)
         WITH CHECK (tenant_id = public.app_current_tenant_id()::uuid AND outlet_id = public.app_current_outlet_id()::uuid)',
      t
    );
  END LOOP;
END $$;

-- table_session_tables has no tenant_id/outlet_id of its own (pure join table) — reached only
-- via a join to table_sessions/dining_tables, which already enforce isolation. Same reasoning
-- the earlier RLS migration used for sessions/refresh_tokens/devices/user_outlet_roles.
ALTER TABLE "table_session_tables" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "table_session_tables" FORCE ROW LEVEL SECURITY;
CREATE POLICY reachable_via_session ON "table_session_tables"
  USING (EXISTS (SELECT 1 FROM "table_sessions" s WHERE s.id = "table_session_tables".session_id))
  WITH CHECK (EXISTS (SELECT 1 FROM "table_sessions" s WHERE s.id = "table_session_tables".session_id));

-- Module 02 Phase 1: tenant-scoped RLS for the product catalog — same tenant_isolation pattern
-- already used by outlets/subscriptions (tenant_id only, no outlet_id — catalog is shared
-- across a tenant's outlets, per the user's decision).
--
-- product_modifier_groups has no tenant_id of its own (pure join table) — reached only via a
-- join to products/modifier_groups, which already enforce isolation. Same reasoning as
-- table_session_tables in the earlier RLS migration.

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['categories', 'products', 'product_variants', 'modifier_groups', 'modifiers']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (tenant_id = public.app_current_tenant_id()::uuid)
         WITH CHECK (tenant_id = public.app_current_tenant_id()::uuid)',
      t
    );
  END LOOP;
END $$;

ALTER TABLE "product_modifier_groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "product_modifier_groups" FORCE ROW LEVEL SECURITY;
CREATE POLICY reachable_via_product ON "product_modifier_groups"
  USING (EXISTS (SELECT 1 FROM "products" p WHERE p.id = "product_modifier_groups".product_id))
  WITH CHECK (EXISTS (SELECT 1 FROM "products" p WHERE p.id = "product_modifier_groups".product_id));

-- Module 02 Phase 2: outlet-scoped RLS for orders — same two-predicate pattern as Module 01's
-- floors/dining_tables/table_sessions (tenant_id AND outlet_id, via withOutlet).
--
-- order_items and order_status_history have their own tenant_id/outlet_id (order_items) or none
-- at all (order_status_history — pure audit log reached only via a join to orders, which already
-- enforces isolation; order_item_modifiers similarly reached only via order_items).

ALTER TABLE "orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "orders" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_outlet_isolation ON "orders"
  USING (tenant_id = public.app_current_tenant_id()::uuid AND outlet_id = public.app_current_outlet_id()::uuid)
  WITH CHECK (tenant_id = public.app_current_tenant_id()::uuid AND outlet_id = public.app_current_outlet_id()::uuid);

ALTER TABLE "order_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "order_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_outlet_isolation ON "order_items"
  USING (tenant_id = public.app_current_tenant_id()::uuid AND outlet_id = public.app_current_outlet_id()::uuid)
  WITH CHECK (tenant_id = public.app_current_tenant_id()::uuid AND outlet_id = public.app_current_outlet_id()::uuid);

ALTER TABLE "order_item_modifiers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "order_item_modifiers" FORCE ROW LEVEL SECURITY;
CREATE POLICY reachable_via_order_item ON "order_item_modifiers"
  USING (EXISTS (SELECT 1 FROM "order_items" oi WHERE oi.id = "order_item_modifiers".order_item_id))
  WITH CHECK (EXISTS (SELECT 1 FROM "order_items" oi WHERE oi.id = "order_item_modifiers".order_item_id));

ALTER TABLE "order_status_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "order_status_history" FORCE ROW LEVEL SECURITY;
CREATE POLICY reachable_via_order ON "order_status_history"
  USING (EXISTS (SELECT 1 FROM "orders" o WHERE o.id = "order_status_history".order_id))
  WITH CHECK (EXISTS (SELECT 1 FROM "orders" o WHERE o.id = "order_status_history".order_id));

-- Module 02 Phase 3: outlet-scoped RLS for KDS stations/tickets — same two-predicate pattern as
-- orders/dining_tables. product_stations keyed by (outlet_id, product_id) PK, same predicate.
-- kitchen_ticket_items is a pure join (no tenant_id/outlet_id) — reached only via a join to
-- kitchen_tickets, which already enforces isolation.

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['kds_stations', 'product_stations', 'kitchen_tickets']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_outlet_isolation ON %I
         USING (tenant_id = public.app_current_tenant_id()::uuid AND outlet_id = public.app_current_outlet_id()::uuid)
         WITH CHECK (tenant_id = public.app_current_tenant_id()::uuid AND outlet_id = public.app_current_outlet_id()::uuid)',
      t
    );
  END LOOP;
END $$;

ALTER TABLE "kitchen_ticket_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "kitchen_ticket_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY reachable_via_ticket ON "kitchen_ticket_items"
  USING (EXISTS (SELECT 1 FROM "kitchen_tickets" t WHERE t.id = "kitchen_ticket_items".ticket_id))
  WITH CHECK (EXISTS (SELECT 1 FROM "kitchen_tickets" t WHERE t.id = "kitchen_ticket_items".ticket_id));

-- Module 02 Phase 4: RLS for billing. TaxRule/ServiceChargeRule are tenant-wide (like the
-- catalog) — tenant_isolation only. Bill is outlet-scoped (like orders) — tenant+outlet.

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tax_rules', 'service_charge_rules']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (tenant_id = public.app_current_tenant_id()::uuid)
         WITH CHECK (tenant_id = public.app_current_tenant_id()::uuid)',
      t
    );
  END LOOP;
END $$;

ALTER TABLE "bills" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "bills" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_outlet_isolation ON "bills"
  USING (tenant_id = public.app_current_tenant_id()::uuid AND outlet_id = public.app_current_outlet_id()::uuid)
  WITH CHECK (tenant_id = public.app_current_tenant_id()::uuid AND outlet_id = public.app_current_outlet_id()::uuid);

-- Module 02 Phase 5: RLS for payments/refunds/cashier shifts. All three are outlet-scoped
-- (a payment is collected at one outlet's counter, a shift belongs to one outlet), same
-- tenant+outlet two-predicate policy as bills/orders.

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['payments', 'refunds', 'cashier_shifts']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_outlet_isolation ON %I
         USING (tenant_id = public.app_current_tenant_id()::uuid AND outlet_id = public.app_current_outlet_id()::uuid)
         WITH CHECK (tenant_id = public.app_current_tenant_id()::uuid AND outlet_id = public.app_current_outlet_id()::uuid)',
      t
    );
  END LOOP;
END $$;
