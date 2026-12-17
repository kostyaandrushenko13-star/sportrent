CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE "AccountRole" (id smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, code varchar(20) NOT NULL UNIQUE, name varchar(100) NOT NULL UNIQUE);
CREATE TABLE "InventoryCategory" (LIKE "AccountRole" INCLUDING ALL);
CREATE TABLE "InventoryStatus" (LIKE "AccountRole" INCLUDING ALL);
CREATE TABLE "RentalStatus" (LIKE "AccountRole" INCLUDING ALL);
CREATE TABLE "TransactionType" (LIKE "AccountRole" INCLUDING ALL);
CREATE TABLE "TransactionStatus" (LIKE "AccountRole" INCLUDING ALL);

INSERT INTO "AccountRole"(code,name) VALUES ('USER','Пользователь'),('OPERATOR','Оператор'),('ADMIN','Администратор');
INSERT INTO "InventoryCategory"(code,name) VALUES ('BIKES','Велосипеды'),('SKIS','Лыжи'),('BALLS','Мячи');
INSERT INTO "InventoryStatus"(code,name) VALUES ('AVAILABLE','Доступен'),('RESERVED','Зарезервирован'),('RENTED','Выдан'),('MAINTENANCE','На обслуживании'),('WRITTEN_OFF','Списан');
INSERT INTO "RentalStatus"(code,name) VALUES ('REQUESTED','Заявка'),('CONFIRMED','Подтверждена'),('ACTIVE','Активна'),('COMPLETED','Завершена'),('CANCELLED','Отменена');
INSERT INTO "TransactionType"(code,name) VALUES ('CHARGE','Начисление'),('PAYMENT','Оплата'),('REFUND','Возврат');
INSERT INTO "TransactionStatus"(code,name) VALUES ('CREATED','Создана'),('POSTED','Проведена'),('CANCELLED','Отменена');

CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email varchar(320) NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  full_name varchar(200) NOT NULL CHECK (trim(full_name) <> ''),
  role_id smallint NOT NULL REFERENCES "AccountRole" ON DELETE RESTRICT,
  email_confirmed boolean NOT NULL DEFAULT false,
  is_logged_in boolean NOT NULL DEFAULT false,
  is_blocked boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE "Inventory" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inventory_number varchar(50) NOT NULL UNIQUE CHECK (trim(inventory_number) <> ''),
  name varchar(200) NOT NULL CHECK (trim(name) <> ''),
  category_id smallint NOT NULL REFERENCES "InventoryCategory" ON DELETE RESTRICT,
  description text NOT NULL DEFAULT '',
  characteristics text NOT NULL DEFAULT '',
  condition varchar(200) NOT NULL CHECK (trim(condition) <> ''),
  daily_rate numeric(12,2) NOT NULL CHECK (daily_rate >= 0),
  status_id smallint NOT NULL REFERENCES "InventoryStatus" ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE "Rental" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts ON DELETE RESTRICT,
  inventory_id uuid NOT NULL REFERENCES "Inventory" ON DELETE RESTRICT,
  status_id smallint NOT NULL REFERENCES "RentalStatus" ON DELETE RESTRICT,
  planned_start_at timestamptz NOT NULL,
  planned_end_at timestamptz NOT NULL CHECK (planned_end_at > planned_start_at),
  actual_start_at timestamptz,
  actual_end_at timestamptz CHECK (actual_end_at > actual_start_at),
  fixed_daily_rate numeric(12,2) NOT NULL CHECK (fixed_daily_rate >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- одна незавершённая аренда на единицу инвентаря (REQUESTED, CONFIRMED, ACTIVE)
CREATE UNIQUE INDEX rental_one_open ON "Rental"(inventory_id) WHERE status_id IN (1,2,3);

CREATE TABLE "Transaction" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rental_id uuid NOT NULL REFERENCES "Rental" ON DELETE RESTRICT,
  type_id smallint NOT NULL REFERENCES "TransactionType" ON DELETE RESTRICT,
  amount numeric(12,2) NOT NULL CHECK (amount >= 0 AND (type_id = 1 OR amount > 0)),
  status_id smallint NOT NULL REFERENCES "TransactionStatus" ON DELETE RESTRICT,
  comment text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- одно начисление на аренду
CREATE UNIQUE INDEX transaction_one_charge ON "Transaction"(rental_id) WHERE type_id = 1;

CREATE FUNCTION touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
CREATE TRIGGER t BEFORE UPDATE ON accounts FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER t BEFORE UPDATE ON "Inventory" FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER t BEFORE UPDATE ON "Rental" FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER t BEFORE UPDATE ON "Transaction" FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
