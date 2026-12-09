CREATE SCHEMA IF NOT EXISTS staging;

CREATE TABLE staging.flat_sales (
  row_id bigint GENERATED ALWAYS AS IDENTITY,
  org_id text NOT NULL,
  order_id integer NOT NULL,
  order_date date NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  product_name text NOT NULL,
  category_name text NOT NULL,
  unit_price numeric(10, 2) NOT NULL CHECK (unit_price >= 0),
  quantity integer NOT NULL CHECK (quantity > 0),
  component_prices numeric(10, 2)[] NOT NULL DEFAULT '{}',
  component_quantities integer[] NOT NULL DEFAULT '{}',
  CHECK (cardinality(component_prices) = cardinality(component_quantities)),
  PRIMARY KEY (org_id, row_id)
);

INSERT INTO staging.flat_sales (
  org_id, order_id, order_date, customer_name, customer_email, customer_city,
  product_name, category_name, unit_price, quantity
) VALUES
  ('demo-org', 501, '2025-01-08', 'Ava Patel', 'ava.patel@example.com', 'Toronto', 'Stackable Storage Bins', 'Storage', 24.50, 4),
  ('demo-org', 501, '2025-01-08', 'Ava Patel', 'ava.patel@example.com', 'Toronto', 'Label Maker Tape', 'Office Supplies', 8.99, 3),
  ('demo-org', 502, '2025-01-19', 'Theo Martin', 'theo.martin@example.com', 'Portland', 'Countertop Receipt Printer', 'Checkout', 189.00, 1),
  ('demo-org', 503, '2025-02-04', 'Amara Okafor', 'amara.okafor@example.com', 'Chicago', 'Thermal Paper Rolls', 'Checkout', 16.00, 5),
  ('demo-org', 504, '2025-02-21', 'Ava Patel', 'ava.patel@example.com', 'Toronto', 'Metal Shelf Labels', 'Store Fixtures', 12.75, 6),
  ('demo-org', 505, '2025-03-03', 'Omar Ruiz', 'omar.ruiz@example.com', 'Austin', 'Handheld Barcode Scanner', 'Checkout', 79.95, 2),
  ('demo-org', 506, '2025-03-18', 'Theo Martin', 'theo.martin@example.com', 'Portland', 'Cedar Drawer Organizer; Linen Storage Bins', 'Storage; Storage', 43.50, 1),
  ('demo-org', 507, '2025-04-07', 'Marta Chen', 'marta.chen@example.com', 'Seattle', 'Shipping Scale', 'Shipping', 54.00, 1),
  ('demo-org', 508, '2025-04-24', 'Ava Patel', 'ava.patel@example.com', 'Toronto', 'Packing Tape Dispenser', 'Shipping', 14.25, 2),
  ('demo-org', 509, '2025-05-05', 'Amara Okafor', 'amara.okafor@example.com', 'Chicago', 'Foldable Display Crate', 'Storage', 31.00, 3),
  ('demo-org', 509, '2025-05-05', 'Amara Okafor', 'amara.okafor@example.com', 'Chicago', 'Shelf Edge Price Strips', 'Store Fixtures', 9.50, 4),
  ('demo-org', 510, '2025-05-26', 'Mei Tan', 'mei.tan@example.com', 'Vancouver', 'Cash Drawer', 'Checkout', 119.00, 1),
  ('demo-org', 511, '2025-06-02', 'Omar Ruiz', 'omar.ruiz@example.com', 'Austin', 'Thermal Paper Rolls', 'Checkout', 16.00, 8),
  ('demo-org', 512, '2025-06-17', 'Marta Chen', 'marta.chen@example.com', 'Seattle', 'Brass Desk Lamp; Bamboo Monitor Stand', 'Lighting; Office Supplies', 68.00, 1),
  ('demo-org', 513, '2025-07-09', 'Sam Rivera', 'sam.rivera@example.com', 'Phoenix', 'Hand Truck', 'Shipping', 92.00, 1),
  ('demo-org', 514, '2025-07-28', 'Ava Patel', 'ava.patel@example.com', 'Toronto', 'Stackable Storage Bins', 'Storage', 24.50, 6),
  ('demo-org', 515, '2025-08-06', 'Priya Shah', 'priya.shah@example.com', 'Denver', 'Digital Price Gun', 'Store Fixtures', 47.50, 2),
  ('demo-org', 516, '2025-08-22', 'Amara Okafor', 'amara.okafor@example.com', 'Chicago', 'Countertop Receipt Printer', 'Checkout', 189.00, 1),
  ('demo-org', 517, '2025-09-03', 'Omar Ruiz', 'omar.ruiz@example.com', 'Austin', 'Barcode Scanner Stand', 'Checkout', 22.00, 2),
  ('demo-org', 518, '2025-09-18', 'Lee Park', 'lee.park@example.com', 'San Diego', 'Cotton Produce Bags', 'Packaging', 11.25, 10),
  ('demo-org', 519, '2025-10-08', 'Theo Martin', 'theo.martin@example.com', 'Portland', 'Shelf Edge Price Strips', 'Store Fixtures', 9.50, 12),
  ('demo-org', 520, '2025-10-23', 'Sam Rivera', 'sam.rivera@example.com', 'Phoenix', 'Shipping Scale', 'Shipping', 54.00, 2),
  ('demo-org', 521, '2025-11-04', 'Mei Tan', 'mei.tan@example.com', 'Vancouver', 'Cash Drawer', 'Checkout', 119.00, 1),
  ('demo-org', 522, '2025-11-20', 'Ava Patel', 'ava.patel@example.com', 'Toronto', 'Label Maker Tape', 'Office Supplies', 8.99, 10),
  ('demo-org', 523, '2025-12-02', 'Amara Okafor', 'amara.okafor@example.com', 'Chicago', 'Foldable Display Crate', 'Storage', 31.00, 4),
  ('demo-org', 524, '2025-12-17', 'Priya Shah', 'priya.shah@example.com', 'Denver', 'Cedar Drawer Organizer; Brass Desk Lamp', 'Storage; Lighting', 64.50, 1),
  ('demo-org', 525, '2025-01-12', 'Marta Chen', 'marta.chen@example.com', 'Seattle', 'Stackable Storage Bins', 'Storage', 24.50, 2),
  ('demo-org', 526, '2025-02-15', 'Sam Rivera', 'sam.rivera@example.com', 'Phoenix', 'Packing Tape Dispenser', 'Shipping', 14.25, 3),
  ('demo-org', 527, '2025-03-25', 'Lee Park', 'lee.park@example.com', 'San Diego', 'Cotton Produce Bags', 'Packaging', 11.25, 8),
  ('demo-org', 528, '2025-04-12', 'Priya Shah', 'priya.shah@example.com', 'Denver', 'Digital Price Gun', 'Store Fixtures', 47.50, 1),
  ('demo-org', 529, '2025-05-14', 'Theo Martin', 'theo.martin@example.com', 'Portland', 'Handheld Barcode Scanner', 'Checkout', 79.95, 1),
  ('demo-org', 530, '2025-06-26', 'Omar Ruiz', 'omar.ruiz@example.com', 'Austin', 'Hand Truck', 'Shipping', 92.00, 2),
  ('demo-org', 531, '2025-07-16', 'Mei Tan', 'mei.tan@example.com', 'Vancouver', 'Metal Shelf Labels', 'Store Fixtures', 12.75, 8),
  ('demo-org', 532, '2025-08-30', 'Sam Rivera', 'sam.rivera@example.com', 'Phoenix', 'Cedar Drawer Organizer; Linen Storage Bins', 'Storage; Storage', 43.50, 1),
  ('demo-org', 533, '2025-09-26', 'Ava Patel', 'ava.patel@example.com', 'Toronto', 'Packing Tape Dispenser', 'Shipping', 14.25, 5),
  ('demo-org', 534, '2025-10-14', 'Marta Chen', 'marta.chen@example.com', 'Seattle', 'Countertop Receipt Printer', 'Checkout', 189.00, 1),
  ('demo-org', 535, '2025-11-27', 'Lee Park', 'lee.park@example.com', 'San Diego', 'Foldable Display Crate', 'Storage', 31.00, 2),
  ('demo-org', 536, '2025-12-28', 'Omar Ruiz', 'omar.ruiz@example.com', 'Austin', 'Thermal Paper Rolls', 'Checkout', 16.00, 12),
  ('demo-org', 537, '2025-12-30', 'Nora Bell', 'nora.bell@example.com', 'Atlanta', 'Barcode Scanner Stand', 'Checkout', 22.00, 1);

-- The source cells still contain lists; these allocation arrays make the
-- training conversion deterministic without hiding the 1NF violation.
UPDATE staging.flat_sales SET
  component_prices = ARRAY[24.50, 19.00]::numeric(10, 2)[],
  component_quantities = ARRAY[1, 1]::integer[]
WHERE org_id = 'demo-org' AND order_id IN (506, 532);

UPDATE staging.flat_sales SET
  component_prices = ARRAY[40.00, 28.00]::numeric(10, 2)[],
  component_quantities = ARRAY[1, 1]::integer[]
WHERE org_id = 'demo-org' AND order_id = 512;

UPDATE staging.flat_sales SET
  component_prices = ARRAY[24.50, 40.00]::numeric(10, 2)[],
  component_quantities = ARRAY[1, 1]::integer[]
WHERE org_id = 'demo-org' AND order_id = 524;
