-- Основные операции с данными
INSERT INTO "Inventory"(inventory_number, name, category_id, condition, daily_rate, status_id)
VALUES ('DEMO-001', 'Самокат', 1, 'новый', 10, 1);
SELECT inventory_number, name, daily_rate FROM "Inventory" ORDER BY inventory_number;
UPDATE "Inventory" SET daily_rate = 11 WHERE inventory_number = 'DEMO-001';
SELECT inventory_number, daily_rate FROM "Inventory" WHERE inventory_number = 'DEMO-001';
DELETE FROM "Inventory" WHERE inventory_number = 'DEMO-001';
SELECT count(*) FROM "Inventory";
