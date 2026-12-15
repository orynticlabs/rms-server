-- Per-tenant-database RLS template. Tenant-level isolation is now physical (database-per-tenant,
-- see PrismaService) — every tenant_isolation / tenant_outlet_isolation policy that previously
-- checked tenant_id has been dropped or reduced to outlet_id-only; app_current_tenant_id() no
-- longer exists in this database at all. Adapted from prisma/business/migrations/
-- 20261203094801_rls/migration.sql — see that file's own comments for the original per-table
-- reasoning (join-table "reachable_via_*" policies below are unchanged from there, since they
-- never referenced tenant_id).

-- Set per-transaction by PrismaService#withOutlet via SELECT set_config('app.outlet_id', $1, true).
CREATE OR REPLACE FUNCTION public.app_current_outlet_id() RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.outlet_id', true), '')
$$;

-- One open TableSession per primary table.
CREATE UNIQUE INDEX table_sessions_one_open ON "table_sessions" ("primary_table_id") WHERE "closed_at" IS NULL;

-- Outlet-scoped RLS (was tenant+outlet two-predicate; tenant predicate dropped — physical now).
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'floors', 'dining_areas', 'dining_tables', 'table_sessions',
    'table_qr_codes', 'table_transfers',
    'orders', 'order_items',
    'kds_stations', 'product_stations', 'kitchen_tickets',
    'bills',
    'payments', 'refunds', 'cashier_shifts',
    'reservations',
    'ingredient_categories', 'ingredients', 'product_ingredients', 'stock_movements'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY outlet_isolation ON %I
         USING (outlet_id = public.app_current_outlet_id()::uuid)
         WITH CHECK (outlet_id = public.app_current_outlet_id()::uuid)',
      t
    );
  END LOOP;
END $$;

-- Pure join/audit tables — no tenant_id/outlet_id of their own, reached only via a join to a
-- table that already enforces isolation above. Unchanged from the original migration.

ALTER TABLE "table_session_tables" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "table_session_tables" FORCE ROW LEVEL SECURITY;
CREATE POLICY reachable_via_session ON "table_session_tables"
  USING (EXISTS (SELECT 1 FROM "table_sessions" s WHERE s.id = "table_session_tables".session_id))
  WITH CHECK (EXISTS (SELECT 1 FROM "table_sessions" s WHERE s.id = "table_session_tables".session_id));

ALTER TABLE "product_modifier_groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "product_modifier_groups" FORCE ROW LEVEL SECURITY;
CREATE POLICY reachable_via_product ON "product_modifier_groups"
  USING (EXISTS (SELECT 1 FROM "products" p WHERE p.id = "product_modifier_groups".product_id))
  WITH CHECK (EXISTS (SELECT 1 FROM "products" p WHERE p.id = "product_modifier_groups".product_id));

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

ALTER TABLE "kitchen_ticket_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "kitchen_ticket_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY reachable_via_ticket ON "kitchen_ticket_items"
  USING (EXISTS (SELECT 1 FROM "kitchen_tickets" t WHERE t.id = "kitchen_ticket_items".ticket_id))
  WITH CHECK (EXISTS (SELECT 1 FROM "kitchen_tickets" t WHERE t.id = "kitchen_ticket_items".ticket_id));

-- categories/products/product_variants/modifier_groups/modifiers and tax_rules/service_charge_rules
-- had TENANT-ONLY RLS before (no outlet_id column at all) — now redundant (physical isolation),
-- intentionally NOT recreated here. product_channel_prices (added later, no outletId, same
-- isolation as Product) is intentionally RLS-free for the same reason.
