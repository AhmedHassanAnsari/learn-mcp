DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM staging.sales_1nf
    GROUP BY org_id, order_id
    HAVING count(DISTINCT order_date) > 1
       OR count(DISTINCT customer_name) > 1
       OR count(DISTINCT customer_email) > 1
       OR count(DISTINCT customer_city) > 1
  ) THEN
    RAISE EXCEPTION 'an order has conflicting date or customer details; review the flat rows before decomposing them';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM staging.sales_1nf
    GROUP BY org_id, product_name
    HAVING count(DISTINCT category_name) > 1
       OR count(DISTINCT unit_price) > 1
  ) THEN
    RAISE EXCEPTION 'a product has conflicting category or catalog prices; review the flat rows before decomposing them';
  END IF;
END;
$$;

CREATE TABLE staging.orders_2nf (
  org_id text NOT NULL CHECK (btrim(org_id) <> ''),
  order_id integer NOT NULL CHECK (order_id > 0),
  order_date date NOT NULL,
  customer_name text NOT NULL CHECK (btrim(customer_name) <> ''),
  customer_email text NOT NULL CHECK (btrim(customer_email) <> ''),
  customer_city text NOT NULL CHECK (btrim(customer_city) <> ''),
  PRIMARY KEY (org_id, order_id)
);

CREATE TABLE staging.products_2nf (
  org_id text NOT NULL CHECK (btrim(org_id) <> ''),
  product_name text NOT NULL CHECK (btrim(product_name) <> ''),
  category_name text NOT NULL CHECK (btrim(category_name) <> ''),
  list_price numeric(10, 2) NOT NULL CHECK (list_price >= 0),
  PRIMARY KEY (org_id, product_name)
);

CREATE TABLE staging.order_items_2nf (
  org_id text NOT NULL CHECK (btrim(org_id) <> ''),
  order_id integer NOT NULL CHECK (order_id > 0),
  product_name text NOT NULL CHECK (btrim(product_name) <> ''),
  unit_price numeric(10, 2) NOT NULL CHECK (unit_price >= 0),
  quantity integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (org_id, order_id, product_name),
  FOREIGN KEY (org_id, order_id)
    REFERENCES staging.orders_2nf (org_id, order_id),
  FOREIGN KEY (org_id, product_name)
    REFERENCES staging.products_2nf (org_id, product_name)
);

INSERT INTO staging.orders_2nf (
  org_id, order_id, order_date, customer_name, customer_email, customer_city
)
SELECT
  org_id,
  order_id,
  min(order_date),
  min(customer_name),
  min(customer_email),
  min(customer_city)
FROM staging.sales_1nf
GROUP BY org_id, order_id;

INSERT INTO staging.products_2nf (
  org_id, product_name, category_name, list_price
)
SELECT
  org_id,
  product_name,
  min(category_name),
  min(unit_price)
FROM staging.sales_1nf
GROUP BY org_id, product_name;

INSERT INTO staging.order_items_2nf (
  org_id, order_id, product_name, unit_price, quantity
)
SELECT org_id, order_id, product_name, unit_price, quantity
FROM staging.sales_1nf;
