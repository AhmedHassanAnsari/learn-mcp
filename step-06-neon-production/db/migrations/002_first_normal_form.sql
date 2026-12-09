DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM staging.flat_sales AS source
    WHERE cardinality(string_to_array(source.product_name, ';'))
            <> cardinality(string_to_array(source.category_name, ';'))
       OR (
         cardinality(string_to_array(source.product_name, ';')) > 1
         AND (
           cardinality(source.component_prices)
             <> cardinality(string_to_array(source.product_name, ';'))
           OR cardinality(source.component_quantities)
             <> cardinality(string_to_array(source.product_name, ';'))
         )
       )
       OR (
         cardinality(string_to_array(source.product_name, ';')) = 1
         AND cardinality(source.component_prices) <> 0
       )
       OR (
         cardinality(source.component_prices) > 0
         AND (
           SELECT coalesce(sum(parts.price * parts.quantity), 0)
           FROM unnest(source.component_prices, source.component_quantities)
             AS parts(price, quantity)
         ) <> source.unit_price * source.quantity
       )
  ) THEN
    RAISE EXCEPTION 'flat_sales has product, category, price, or quantity cells that cannot be split in parallel';
  END IF;
END;
$$;

CREATE TABLE staging.sales_1nf (
  org_id text NOT NULL CHECK (btrim(org_id) <> ''),
  order_id integer NOT NULL CHECK (order_id > 0),
  order_date date NOT NULL,
  customer_name text NOT NULL CHECK (btrim(customer_name) <> ''),
  customer_email text NOT NULL CHECK (btrim(customer_email) <> ''),
  customer_city text NOT NULL CHECK (btrim(customer_city) <> ''),
  product_name text NOT NULL CHECK (btrim(product_name) <> ''),
  category_name text NOT NULL CHECK (btrim(category_name) <> ''),
  unit_price numeric(10, 2) NOT NULL CHECK (unit_price >= 0),
  quantity integer NOT NULL CHECK (quantity > 0),
  source_row_id bigint NOT NULL,
  PRIMARY KEY (org_id, order_id, product_name),
  FOREIGN KEY (org_id, source_row_id)
    REFERENCES staging.flat_sales (org_id, row_id)
);

WITH exploded AS (
  SELECT
    source.org_id,
    source.order_id,
    source.order_date,
    source.customer_name,
    source.customer_email,
    source.customer_city,
    btrim(product.value) AS product_name,
    btrim(category.value) AS category_name,
    CASE
      WHEN cardinality(source.component_prices) = 0 THEN source.unit_price
      ELSE source.component_prices[product.ordinality::integer]
    END AS unit_price,
    CASE
      WHEN cardinality(source.component_quantities) = 0 THEN source.quantity
      ELSE source.component_quantities[product.ordinality::integer]
    END AS quantity,
    source.row_id AS source_row_id
  FROM staging.flat_sales AS source
  CROSS JOIN LATERAL regexp_split_to_table(source.product_name, '\s*;\s*')
    WITH ORDINALITY AS product(value, ordinality)
  JOIN LATERAL regexp_split_to_table(source.category_name, '\s*;\s*')
    WITH ORDINALITY AS category(value, ordinality)
    ON category.ordinality = product.ordinality
)
INSERT INTO staging.sales_1nf (
  org_id,
  order_id,
  order_date,
  customer_name,
  customer_email,
  customer_city,
  product_name,
  category_name,
  unit_price,
  quantity,
  source_row_id
)
SELECT
  org_id,
  order_id,
  order_date,
  customer_name,
  customer_email,
  customer_city,
  product_name,
  category_name,
  unit_price,
  quantity,
  source_row_id
FROM exploded;
