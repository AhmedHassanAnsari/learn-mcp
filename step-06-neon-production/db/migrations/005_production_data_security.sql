-- The owner role applies migrations. The Worker connects as this restricted role.
-- Set its password out of band; never put a database password in a migration.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockroom_connector') THEN
    CREATE ROLE stockroom_connector
      LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockroom_connector' AND rolbypassrls) THEN
    RAISE EXCEPTION 'stockroom_connector must not have BYPASSRLS';
  END IF;
END
$$;

DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO stockroom_connector', current_database());
END
$$;

GRANT USAGE ON SCHEMA staging, public TO stockroom_connector;
REVOKE CREATE ON SCHEMA staging, public FROM PUBLIC;
REVOKE CREATE ON SCHEMA staging, public FROM stockroom_connector;
REVOKE ALL ON ALL TABLES IN SCHEMA staging, public FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA staging, public FROM stockroom_connector;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA staging, public FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA staging, public FROM stockroom_connector;

GRANT SELECT ON
  staging.flat_sales,
  staging.sales_1nf,
  staging.orders_2nf,
  staging.products_2nf,
  staging.order_items_2nf
TO stockroom_connector;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.customers,
  public.categories,
  public.products,
  public.orders,
  public.order_items
TO stockroom_connector;

REVOKE TRUNCATE ON
  staging.flat_sales,
  staging.sales_1nf,
  staging.orders_2nf,
  staging.products_2nf,
  staging.order_items_2nf,
  public.customers,
  public.categories,
  public.products,
  public.orders,
  public.order_items
FROM stockroom_connector;

ALTER DEFAULT PRIVILEGES IN SCHEMA staging REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA staging REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- FORCE also subjects table owners to RLS during reads and writes. Missing
-- app.tenant_id evaluates to NULL, which denies the row by default.
DO $$
DECLARE
  target record;
BEGIN
  FOR target IN
    SELECT schemaname, tablename
    FROM (VALUES
      ('staging', 'flat_sales'),
      ('staging', 'sales_1nf'),
      ('staging', 'orders_2nf'),
      ('staging', 'products_2nf'),
      ('staging', 'order_items_2nf'),
      ('public', 'customers'),
      ('public', 'categories'),
      ('public', 'products'),
      ('public', 'orders'),
      ('public', 'order_items')
    ) AS business_tables(schemaname, tablename)
  LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', target.schemaname, target.tablename);
    EXECUTE format('ALTER TABLE %I.%I FORCE ROW LEVEL SECURITY', target.schemaname, target.tablename);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I.%I', target.schemaname, target.tablename);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I.%I FOR ALL TO PUBLIC USING (org_id = current_setting(''app.tenant_id'', true)) WITH CHECK (org_id = current_setting(''app.tenant_id'', true))',
      target.schemaname, target.tablename
    );
  END LOOP;
END
$$;

CREATE INDEX IF NOT EXISTS orders_org_date_id_desc_idx
  ON public.orders (org_id, order_date DESC, order_id DESC);
CREATE INDEX IF NOT EXISTS order_items_org_product_order_idx
  ON public.order_items (org_id, product_id, order_id);
