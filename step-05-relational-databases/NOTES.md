Live MCP URL: https://learn-mcp-step-05.ahmed-stockroom.workers.dev/mcp

# Step 05 notes: normalize Stockroom sales

## Flat-table anomaly demonstration

Migration `001_flat_sales.sql` loads a year of example order lines into `staging.flat_sales` for `demo-org`. It deliberately repeats customer and product facts and includes four rows where multiple products/categories occupy one cell. The component price and quantity arrays make each bundle's split explicit and reconcile to its row total.

The following examples were run against the isolated `dev` branch. Each transaction was rolled back, so they show the anomaly without leaving changed data behind.

### Update anomaly

Rule: one customer fact should have one authoritative value. Ava Patel's city is repeated on seven rows, so updating only one order produces conflicting customer facts:

```sql
SELECT customer_city, count(*) AS rows
FROM staging.flat_sales
WHERE org_id = 'demo-org' AND customer_email = 'ava.patel@example.com'
GROUP BY customer_city;

UPDATE staging.flat_sales
SET customer_city = 'Ottawa'
WHERE org_id = 'demo-org' AND order_id = 504;
```

Before: `Toronto = 7`. After: `Ottawa = 1`, `Toronto = 6`. The update was rolled back.

### Insert anomaly

The table requires an order and product on every row, so a new customer cannot be recorded until an order line exists:

```sql
INSERT INTO staging.flat_sales
  (org_id, customer_name, customer_email, customer_city)
VALUES
  ('demo-org', 'New Customer', 'new.customer@example.com', 'Boston');
```

Postgres rejects this with SQLSTATE `23502` because `order_id` is `NOT NULL`. This failed insert was rolled back to a savepoint.

### Delete anomaly

The only flat row containing the `Bamboo Monitor Stand` also carries its category and price evidence. Deleting the order line loses that product evidence:

```sql
DELETE FROM staging.flat_sales
WHERE org_id = 'demo-org'
  AND product_name = 'Brass Desk Lamp; Bamboo Monitor Stand';
```

Before: one row with `Lighting; Office Supplies` and a bundle total of `$68.00`. The statement deleted one row; afterward the matching row count was zero. The transaction was rolled back.

## Normalization, one stage at a time

### First normal form (1NF)

**Rule:** every cell contains one value from its column's domain, with one item per row.

**Violating columns:** `staging.flat_sales.product_name` and `category_name` contain semicolon-separated lists in orders 506, 512, 524 and 532. Those cells cannot be treated as one product or one category. The migration also checks that component arrays have matching cardinality and that `sum(component_prices[i] * component_quantities[i])` equals the original bundle total; it refuses to guess or duplicate a total.

**Next migration:** `002_first_normal_form.sql` splits the product/category tokens by position and pairs them with the explicit component price and quantity arrays. Scalar rows retain their scalar price and quantity. `staging.sales_1nf` uses `(org_id, order_id, product_name)` as its candidate and primary key; the sample has no duplicate product within one order.

```sql
SELECT org_id, order_id, product_name, category_name, unit_price, quantity
FROM staging.sales_1nf
ORDER BY org_id, order_id, product_name;
```

### Second normal form (2NF)

**Rule:** be in 1NF, and every non-key fact must depend on the whole candidate key, not only part of a composite key.

**Violating columns in `sales_1nf`:** the key is `(org_id, order_id, product_name)`. `order_date`, `customer_name`, `customer_email` and `customer_city` depend only on `(org_id, order_id)`. `category_name` and the imported catalog `list_price` depend on `(org_id, product_name)`. `unit_price` (the sale-time price) and `quantity` depend on the whole order-line key.

**Next migration:** `003_second_normal_form.sql` decomposes those facts into `staging.orders_2nf`, `staging.products_2nf` and `staging.order_items_2nf`, with organization-prefixed primary and foreign keys. `products_2nf.list_price` is the catalog price observed on import; `order_items_2nf.unit_price` is the price charged for that particular sale. They start equal in this sample, but have different owners and meanings.

```sql
SELECT i.org_id, i.order_id, i.product_name,
       i.unit_price AS sale_price, p.list_price, i.quantity
FROM staging.order_items_2nf AS i
JOIN staging.products_2nf AS p
  USING (org_id, product_name)
ORDER BY i.org_id, i.order_id, i.product_name;
```

### Third normal form (3NF)

**Rule:** be in 2NF, and non-key facts must depend on the key, the whole key and nothing but the key. A non-key fact must not determine another non-key fact.

**Remaining transitive dependency:** in `orders_2nf`, `(org_id, order_id)` identifies `customer_email`, and the email identifies the customer's name and city. In `products_2nf`, `(org_id, product_name)` identifies `category_name`, and category name identifies the category record. Keeping those facts on every order or product would repeat customer and category details.

**Next migration:** `004_third_normal_form.sql` creates `customers`, `categories`, `products`, `orders` and `order_items`, then moves the staged sample into them. Every business table has `org_id`; each primary key and every foreign key includes it, so a row cannot reference another organization's row. The schema adds `NOT NULL`, nonnegative price / positive quantity / nonblank-value `CHECK`s, and tenant-scoped `UNIQUE` constraints. `order_items.unit_price` intentionally remains as a historical copy: it records the price charged at purchase time even if `products.list_price` later changes.

```sql
SELECT o.org_id, o.order_id, c.name AS customer, p.name AS product,
       i.unit_price AS sale_price, p.list_price, i.quantity
FROM orders AS o
JOIN customers AS c USING (org_id, customer_id)
JOIN order_items AS i USING (org_id, order_id)
JOIN products AS p USING (org_id, product_id)
ORDER BY o.org_id, o.order_id, p.name;
```

### Final entity relationship diagram

```mermaid
erDiagram
  CUSTOMERS {
    text org_id PK
    text customer_id PK
    text name
    text email UK
    text city
  }
  CATEGORIES {
    text org_id PK
    text category_id PK
    text name UK
  }
  PRODUCTS {
    text org_id PK
    text product_id PK
    text name UK
    text category_id FK
    numeric list_price
  }
  ORDERS {
    text org_id PK
    integer order_id PK
    date order_date
    text customer_id FK
  }
  ORDER_ITEMS {
    text org_id PK, FK
    integer order_id PK, FK
    text product_id PK, FK
    numeric unit_price
    integer quantity
  }
  CUSTOMERS ||--o{ ORDERS : places
  CATEGORIES ||--o{ PRODUCTS : classifies
  ORDERS ||--|{ ORDER_ITEMS : contains
  PRODUCTS ||--o{ ORDER_ITEMS : sold_as
```

## Copy sample sales into my company

The migration seeds shared demo data under `org_id = 'demo-org'`. To copy it into an empty company after signing in through this step's verified step-4 organization session, run:

```sh
npm run seed:demo -- --org-id <org-id-from-your-verified-session>
```

Use only the `org_id` shown by your verified signed-in session. The script rejects `demo-org`, refuses any target company that already has business rows, and copies all five entity sets in one transaction. This standalone setup script cannot validate Better Auth membership itself; it is not an MCP tool and no business tool accepts an organization ID. The script logs copied row counts, not connection details.

## Reflection

میں نے سیکھا کہ relational databases میں tables کو primary اور foreign keys سے link کرتے ہیں تاکہ data consistent رہے، اور normalization سے ہر fact کو درست جگہ رکھنے میں مدد ملتی ہے۔
میرے لیے normalization سمجھنا سب سے مشکل تھا؛ میں نے پڑھ کر بہتر سمجھنے کی کوشش کی، کچھ سمجھ آیا، اور اب YouTube videos اور lectures سے مزید سیکھوں گا۔
اگلے قدم میں Neon کو production level پر deploy کرنا سیکھوں گا اور normalization forms کو revise کر کے انہیں زیادہ اچھی طرح سمجھوں گا۔
