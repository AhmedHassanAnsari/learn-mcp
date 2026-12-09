DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM staging.orders_2nf
    GROUP BY org_id, lower(customer_email)
    HAVING count(DISTINCT customer_name) > 1
       OR count(DISTINCT customer_city) > 1
  ) THEN
    RAISE EXCEPTION 'a customer has conflicting name or city values; reconcile the customer facts before 3NF';
  END IF;
END;
$$;

CREATE TABLE public.customers (
  org_id text NOT NULL CHECK (btrim(org_id) <> ''),
  customer_id text NOT NULL CHECK (btrim(customer_id) <> ''),
  name text NOT NULL CHECK (btrim(name) <> ''),
  email text NOT NULL CHECK (email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  city text NOT NULL CHECK (btrim(city) <> ''),
  PRIMARY KEY (org_id, customer_id),
  UNIQUE (org_id, email)
);

CREATE TABLE public.categories (
  org_id text NOT NULL CHECK (btrim(org_id) <> ''),
  category_id text NOT NULL CHECK (btrim(category_id) <> ''),
  name text NOT NULL CHECK (btrim(name) <> ''),
  PRIMARY KEY (org_id, category_id),
  UNIQUE (org_id, name)
);

CREATE TABLE public.products (
  org_id text NOT NULL CHECK (btrim(org_id) <> ''),
  product_id text NOT NULL CHECK (btrim(product_id) <> ''),
  name text NOT NULL CHECK (btrim(name) <> ''),
  category_id text NOT NULL CHECK (btrim(category_id) <> ''),
  list_price numeric(10, 2) NOT NULL CHECK (list_price >= 0),
  PRIMARY KEY (org_id, product_id),
  UNIQUE (org_id, name),
  FOREIGN KEY (org_id, category_id)
    REFERENCES public.categories (org_id, category_id)
    ON DELETE RESTRICT
);

CREATE TABLE public.orders (
  org_id text NOT NULL CHECK (btrim(org_id) <> ''),
  order_id integer NOT NULL CHECK (order_id > 0),
  order_date date NOT NULL,
  customer_id text NOT NULL CHECK (btrim(customer_id) <> ''),
  PRIMARY KEY (org_id, order_id),
  FOREIGN KEY (org_id, customer_id)
    REFERENCES public.customers (org_id, customer_id)
    ON DELETE RESTRICT
);

CREATE TABLE public.order_items (
  org_id text NOT NULL CHECK (btrim(org_id) <> ''),
  order_id integer NOT NULL CHECK (order_id > 0),
  product_id text NOT NULL CHECK (btrim(product_id) <> ''),
  unit_price numeric(10, 2) NOT NULL CHECK (unit_price >= 0),
  quantity integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (org_id, order_id, product_id),
  FOREIGN KEY (org_id, order_id)
    REFERENCES public.orders (org_id, order_id)
    ON DELETE RESTRICT,
  FOREIGN KEY (org_id, product_id)
    REFERENCES public.products (org_id, product_id)
    ON DELETE RESTRICT
);

INSERT INTO public.customers (org_id, customer_id, name, email, city)
SELECT
  org_id,
  'customer-' || md5(lower(customer_email)),
  min(customer_name),
  lower(customer_email),
  min(customer_city)
FROM staging.orders_2nf
GROUP BY org_id, lower(customer_email);

INSERT INTO public.categories (org_id, category_id, name)
SELECT DISTINCT
  org_id,
  'category-' || regexp_replace(lower(category_name), '[^a-z0-9]+', '-', 'g'),
  category_name
FROM staging.products_2nf;

INSERT INTO public.products (org_id, product_id, name, category_id, list_price)
SELECT
  product.org_id,
  'product-' || regexp_replace(lower(product.product_name), '[^a-z0-9]+', '-', 'g'),
  product.product_name,
  'category-' || regexp_replace(lower(product.category_name), '[^a-z0-9]+', '-', 'g'),
  product.list_price
FROM staging.products_2nf AS product;

INSERT INTO public.orders (org_id, order_id, order_date, customer_id)
SELECT
  order_row.org_id,
  order_row.order_id,
  order_row.order_date,
  'customer-' || md5(lower(order_row.customer_email))
FROM staging.orders_2nf AS order_row;

INSERT INTO public.order_items (org_id, order_id, product_id, unit_price, quantity)
SELECT
  sale.org_id,
  sale.order_id,
  'product-' || regexp_replace(lower(sale.product_name), '[^a-z0-9]+', '-', 'g'),
  sale.unit_price,
  sale.quantity
FROM staging.order_items_2nf AS sale;
