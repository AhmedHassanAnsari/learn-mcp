// Reviewed fixed SQL shared by the Worker tools and the real-Postgres integration suite.

export const questions = [
  "monthly_revenue",
  "top_products",
  "best_customers",
  "revenue_by_month",
  "orders_by_city",
  "average_order_value",
  "sales_by_category",
  "repeat_customers",
  "daily_revenue",
  "order_count",
] as const;

export type Question = (typeof questions)[number];

export type BusinessRow = Record<string, string | number | null>;

// All SQL is fixed in this module. Tenant identity is supplied only by the
// verified Better Auth token, never by a model-controlled tool argument.
export const flatQuestionSql: Record<Question, string> = {
  monthly_revenue: `SELECT round(coalesce(sum(unit_price * quantity), 0), 2)::text AS revenue
    FROM staging.flat_sales
    WHERE org_id = $1 AND order_date >= $2::date AND order_date < $3::date
    LIMIT $4`,
  top_products: `WITH expanded AS (
      SELECT btrim(p.product_name) AS product_name,
        CASE WHEN cardinality(f.component_prices) > 0
          THEN f.component_prices[p.position::integer] ELSE f.unit_price END AS unit_price,
        CASE WHEN cardinality(f.component_quantities) > 0
          THEN f.component_quantities[p.position::integer] ELSE f.quantity END AS quantity
      FROM staging.flat_sales f
      CROSS JOIN LATERAL unnest(string_to_array(f.product_name, ';'))
        WITH ORDINALITY AS p(product_name, position)
      WHERE f.org_id = $1 AND f.order_date >= $2::date AND f.order_date < $3::date
    )
    SELECT product_name, round(sum(unit_price * quantity), 2)::text AS revenue,
      sum(quantity)::text AS units
    FROM expanded
    GROUP BY product_name
    ORDER BY sum(unit_price * quantity) DESC, product_name
    LIMIT $4`,
  best_customers: `SELECT customer_name, customer_email,
      round(sum(unit_price * quantity), 2)::text AS revenue
    FROM staging.flat_sales
    WHERE org_id = $1 AND order_date >= $2::date AND order_date < $3::date
    GROUP BY customer_name, customer_email
    ORDER BY sum(unit_price * quantity) DESC, customer_name
    LIMIT $4`,
  revenue_by_month: `SELECT to_char(date_trunc('month', order_date), 'YYYY-MM') AS month,
      round(sum(unit_price * quantity), 2)::text AS revenue
    FROM staging.flat_sales
    WHERE org_id = $1 AND order_date >= $2::date AND order_date < $3::date
    GROUP BY 1
    ORDER BY 1
    LIMIT $4`,
  orders_by_city: `SELECT customer_city,
      count(DISTINCT order_id)::text AS orders,
      round(sum(unit_price * quantity), 2)::text AS revenue
    FROM staging.flat_sales
    WHERE org_id = $1 AND order_date >= $2::date AND order_date < $3::date
    GROUP BY customer_city
    ORDER BY count(DISTINCT order_id) DESC, customer_city
    LIMIT $4`,
  average_order_value: `SELECT round(
      coalesce(sum(unit_price * quantity), 0) / nullif(count(DISTINCT order_id), 0), 2
    )::text AS average_order_value
    FROM staging.flat_sales
    WHERE org_id = $1 AND order_date >= $2::date AND order_date < $3::date
    LIMIT $4`,
  sales_by_category: `WITH expanded AS (
      SELECT btrim(c.category_name) AS category_name,
        CASE WHEN cardinality(f.component_prices) > 0
          THEN f.component_prices[c.position::integer] ELSE f.unit_price END AS unit_price,
        CASE WHEN cardinality(f.component_quantities) > 0
          THEN f.component_quantities[c.position::integer] ELSE f.quantity END AS quantity
      FROM staging.flat_sales f
      CROSS JOIN LATERAL unnest(string_to_array(f.category_name, ';'))
        WITH ORDINALITY AS c(category_name, position)
      WHERE f.org_id = $1 AND f.order_date >= $2::date AND f.order_date < $3::date
    )
    SELECT category_name, round(sum(unit_price * quantity), 2)::text AS revenue
    FROM expanded
    GROUP BY category_name
    ORDER BY sum(unit_price * quantity) DESC, category_name
    LIMIT $4`,
  repeat_customers: `SELECT customer_name, customer_email,
      count(DISTINCT order_id)::text AS orders
    FROM staging.flat_sales
    WHERE org_id = $1 AND order_date >= $2::date AND order_date < $3::date
    GROUP BY customer_name, customer_email
    HAVING count(DISTINCT order_id) > 1
    ORDER BY count(DISTINCT order_id) DESC, customer_name
    LIMIT $4`,
  daily_revenue: `SELECT order_date::text AS day,
      round(sum(unit_price * quantity), 2)::text AS revenue
    FROM staging.flat_sales
    WHERE org_id = $1 AND order_date >= $2::date AND order_date < $3::date
    GROUP BY order_date
    ORDER BY order_date
    LIMIT $4`,
  order_count: `SELECT count(DISTINCT order_id)::text AS orders,
      coalesce(sum(cardinality(string_to_array(product_name, ';'))), 0)::text AS order_lines
    FROM staging.flat_sales
    WHERE org_id = $1 AND order_date >= $2::date AND order_date < $3::date
    LIMIT $4`,
};

export const normalizedQuestionSql: Record<Question, string> = {
  monthly_revenue: `SELECT round(coalesce(sum(i.unit_price * i.quantity), 0), 2)::text AS revenue
    FROM public.orders o
    JOIN public.order_items i USING (org_id, order_id)
    WHERE o.org_id = $1 AND o.order_date >= $2::date AND o.order_date < $3::date
    LIMIT $4`,
  top_products: `SELECT p.name AS product_name,
      round(sum(i.unit_price * i.quantity), 2)::text AS revenue,
      sum(i.quantity)::text AS units
    FROM public.orders o
    JOIN public.order_items i USING (org_id, order_id)
    JOIN public.products p USING (org_id, product_id)
    WHERE o.org_id = $1 AND o.order_date >= $2::date AND o.order_date < $3::date
    GROUP BY p.name
    ORDER BY sum(i.unit_price * i.quantity) DESC, p.name
    LIMIT $4`,
  best_customers: `SELECT c.name AS customer_name, c.email AS customer_email,
      round(sum(i.unit_price * i.quantity), 2)::text AS revenue
    FROM public.orders o
    JOIN public.order_items i USING (org_id, order_id)
    JOIN public.customers c USING (org_id, customer_id)
    WHERE o.org_id = $1 AND o.order_date >= $2::date AND o.order_date < $3::date
    GROUP BY c.name, c.email
    ORDER BY sum(i.unit_price * i.quantity) DESC, c.name
    LIMIT $4`,
  revenue_by_month: `SELECT to_char(date_trunc('month', o.order_date), 'YYYY-MM') AS month,
      round(sum(i.unit_price * i.quantity), 2)::text AS revenue
    FROM public.orders o
    JOIN public.order_items i USING (org_id, order_id)
    WHERE o.org_id = $1 AND o.order_date >= $2::date AND o.order_date < $3::date
    GROUP BY 1
    ORDER BY 1
    LIMIT $4`,
  orders_by_city: `SELECT c.city AS customer_city,
      count(DISTINCT o.order_id)::text AS orders,
      round(sum(i.unit_price * i.quantity), 2)::text AS revenue
    FROM public.orders o
    JOIN public.customers c USING (org_id, customer_id)
    JOIN public.order_items i USING (org_id, order_id)
    WHERE o.org_id = $1 AND o.order_date >= $2::date AND o.order_date < $3::date
    GROUP BY c.city
    ORDER BY count(DISTINCT o.order_id) DESC, c.city
    LIMIT $4`,
  average_order_value: `SELECT round(
      coalesce(sum(i.unit_price * i.quantity), 0) / nullif(count(DISTINCT o.order_id), 0), 2
    )::text AS average_order_value
    FROM public.orders o
    JOIN public.order_items i USING (org_id, order_id)
    WHERE o.org_id = $1 AND o.order_date >= $2::date AND o.order_date < $3::date
    LIMIT $4`,
  sales_by_category: `SELECT c.name AS category_name,
      round(sum(i.unit_price * i.quantity), 2)::text AS revenue
    FROM public.orders o
    JOIN public.order_items i USING (org_id, order_id)
    JOIN public.products p USING (org_id, product_id)
    JOIN public.categories c USING (org_id, category_id)
    WHERE o.org_id = $1 AND o.order_date >= $2::date AND o.order_date < $3::date
    GROUP BY c.name
    ORDER BY sum(i.unit_price * i.quantity) DESC, c.name
    LIMIT $4`,
  repeat_customers: `SELECT c.name AS customer_name, c.email AS customer_email,
      count(DISTINCT o.order_id)::text AS orders
    FROM public.orders o
    JOIN public.customers c USING (org_id, customer_id)
    WHERE o.org_id = $1 AND o.order_date >= $2::date AND o.order_date < $3::date
    GROUP BY c.name, c.email
    HAVING count(DISTINCT o.order_id) > 1
    ORDER BY count(DISTINCT o.order_id) DESC, c.name
    LIMIT $4`,
  daily_revenue: `SELECT o.order_date::text AS day,
      round(sum(i.unit_price * i.quantity), 2)::text AS revenue
    FROM public.orders o
    JOIN public.order_items i USING (org_id, order_id)
    WHERE o.org_id = $1 AND o.order_date >= $2::date AND o.order_date < $3::date
    GROUP BY o.order_date
    ORDER BY o.order_date
    LIMIT $4`,
  order_count: `SELECT count(DISTINCT o.order_id)::text AS orders,
      count(i.product_id)::text AS order_lines
    FROM public.orders o
    LEFT JOIN public.order_items i USING (org_id, order_id)
    WHERE o.org_id = $1 AND o.order_date >= $2::date AND o.order_date < $3::date
    LIMIT $4`,
};

export const listOrdersSql = `SELECT o.order_id, o.order_date::text AS order_date,
    c.customer_id, c.name AS customer_name,
    count(i.product_id)::int AS line_count,
    coalesce(sum(i.unit_price * i.quantity), 0)::text AS total
  FROM public.orders o
  JOIN public.customers c USING (org_id, customer_id)
  LEFT JOIN public.order_items i USING (org_id, order_id)
  WHERE o.org_id = $1
    AND ($2::date IS NULL OR o.order_date >= $2::date)
    AND ($3::date IS NULL OR o.order_date < $3::date)
    AND ($4::text IS NULL OR o.customer_id = $4::text)
    AND ($5::text IS NULL OR EXISTS (
      SELECT 1 FROM public.order_items filter_item
      WHERE filter_item.org_id = o.org_id
        AND filter_item.order_id = o.order_id
        AND filter_item.product_id = $5::text
    ))
    AND ($6::date IS NULL OR (o.order_date, o.order_id) < ($6::date, $7::integer))
  GROUP BY o.org_id, o.order_id, o.order_date, c.customer_id, c.name
  ORDER BY o.order_date DESC, o.order_id DESC
  LIMIT $8`;

export const nextOrderIdSql = `SELECT coalesce(max(order_id), 0)::integer + 1 AS order_id
  FROM public.orders
  WHERE org_id = $1`;

export const customerExistsSql = `SELECT 1
  FROM public.customers
  WHERE org_id = $1 AND customer_id = $2`;

export const productsForOrderSql = `SELECT product_id, list_price::text AS list_price
  FROM public.products
  WHERE org_id = $1 AND product_id = ANY($2::text[])
  ORDER BY product_id`;

export const insertOrderSql = `INSERT INTO public.orders (org_id, order_id, order_date, customer_id)
  VALUES ($1, $2, $3::date, $4)`;

export const insertOrderItemSql = `INSERT INTO public.order_items (org_id, order_id, product_id, unit_price, quantity)
  VALUES ($1, $2, $3, $4::numeric, $5)`;
