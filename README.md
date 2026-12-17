# SportRent: прокат спортивного инвентаря (ТРПО, лабораторная №4)

Нужны Node.js 18+ и PostgreSQL 13+.

```bash
psql -U postgres -f db/01_create_db.sql
psql -U postgres -d sportrent -f db/02_schema.sql
psql -U postgres -d sportrent -f db/03_seed.sql
npm install
npm start
```

В Windows перед psql выполните `export PGCLIENTENCODING=UTF8` (Git Bash).
Другой пароль PostgreSQL задаётся переменной `DATABASE_URL` (пример в `.env.example`, файл сам не загружается).

- API: http://localhost:3000/api/v1
- Swagger UI: http://localhost:3000/docs
- Обновить openapi.yaml: `npm run docs`

Администратор: `admin@sportrent.example` / `User12345!`, X-User-Id `00000000-0000-4000-8000-000000000001`.

## Docker (лабораторная №5)

```bash
docker compose up --build -d     # запуск приложения и БД
docker compose down -v           # остановка и удаление данных
```
