const { fail, str, num, int, bool, uuid, date, req, rentalCost } = require('../lib');
const { query, one, tx } = require('../db');

const SELECT = `SELECT r.id, r.account_id AS "accountId", r.inventory_id AS "inventoryId", s.code AS status,
  r.planned_start_at AS "plannedStartAt", r.planned_end_at AS "plannedEndAt",
  r.actual_start_at AS "actualStartAt", r.actual_end_at AS "actualEndAt",
  r.fixed_daily_rate AS "fixedDailyRate", r.created_at AS "createdAt", r.updated_at AS "updatedAt"
  FROM "Rental" r JOIN "RentalStatus" s ON s.id = r.status_id`;
const out = { id: uuid('Идентификатор'), accountId: uuid('Владелец аренды'), inventoryId: uuid('Инвентарь'),
  status: str('Статус'), plannedStartAt: date('Плановое начало'), plannedEndAt: date('Плановый конец'),
  actualStartAt: date('Фактическая выдача', { nullable: true }), actualEndAt: date('Фактический возврат', { nullable: true }),
  fixedDailyRate: num('Тариф на момент заявки'), durationDays: int('Начатых суток'), cost: num('Стоимость'),
  createdAt: date('Создано'), updatedAt: date('Изменено') };
const dates = { plannedStartAt: req(date('Начало, не в прошлом')), plannedEndAt: req(date('Конец, позже начала')) };
const staff = ['OPERATOR', 'ADMIN'];

const view = (r) => ({ ...r, ...rentalCost(r.actualStartAt && r.actualEndAt ? r.actualStartAt : r.plannedStartAt,
  r.actualStartAt && r.actualEndAt ? r.actualEndAt : r.plannedEndAt, r.fixedDailyRate) });

function checkDates(b) {
  const start = Date.parse(b.plannedStartAt);
  if (start < Date.now()) fail('VALIDATION_ERROR', [{ field: 'plannedStartAt', message: 'Начало не может быть в прошлом' }]);
  if (Date.parse(b.plannedEndAt) <= start) fail('VALIDATION_ERROR', [{ field: 'plannedEndAt', message: 'Конец должен быть позже начала' }]);
}

async function find(user, id) {
  const r = await one(`${SELECT} WHERE r.id = $1`, [id]);
  if (!r) fail('NOT_FOUND');
  if (user.role === 'USER' && r.accountId !== user.id) fail('FORBIDDEN');
  return view(r);
}

const setRental = (q, id, code) => q('UPDATE "Rental" SET status_id = (SELECT id FROM "RentalStatus" WHERE code = $2) WHERE id = $1', [id, code]);
const setItem = (q, id, code) => q('UPDATE "Inventory" SET status_id = (SELECT id FROM "InventoryStatus" WHERE code = $2) WHERE id = $1', [id, code]);

// Блокирует строку аренды, проверяет владельца и статус, выполняет действие
async function change(user, id, allowed, action) {
  await tx(async (q) => {
    const [r] = await q(`${SELECT} WHERE r.id = $1 FOR UPDATE OF r`, [id]);
    if (!r) fail('NOT_FOUND');
    if (user.role === 'USER' && r.accountId !== user.id) fail('FORBIDDEN');
    if (!allowed.includes(r.status)) fail('STATE_CONFLICT');
    await action(q, r);
  });
  return find(user, id);
}

const action = (name, summary, roles, handler, extra = {}) =>
  ({ method: 'post', path: `/rentals/{id}/${name}`, summary, auth: 'user', roles, out, errors: ['NOT_FOUND', 'STATE_CONFLICT'], handler, ...extra });

module.exports = [
  { method: 'post', path: '/rentals', summary: 'Оформление заявки', auth: 'user', roles: ['USER'], status: 201,
    body: { inventoryId: req(uuid('Инвентарь')), ...dates }, out, errors: ['NOT_FOUND', 'INVENTORY_UNAVAILABLE'],
    handler: async ({ user, body }) => {
      checkDates(body);
      const id = await tx(async (q) => {
        const [item] = await q(`SELECT i.daily_rate, s.code FROM "Inventory" i JOIN "InventoryStatus" s ON s.id = i.status_id
          WHERE i.id = $1 FOR UPDATE OF i`, [body.inventoryId]);
        if (!item || item.code === 'WRITTEN_OFF') fail('NOT_FOUND');
        if (item.code !== 'AVAILABLE') fail('INVENTORY_UNAVAILABLE');
        const [row] = await q(`INSERT INTO "Rental"(account_id, inventory_id, status_id, planned_start_at, planned_end_at, fixed_daily_rate)
          VALUES ($1, $2, 1, $3, $4, $5) RETURNING id`, [user.id, body.inventoryId, body.plannedStartAt, body.plannedEndAt, item.daily_rate]);
        await setItem(q, body.inventoryId, 'RESERVED');
        return row.id;
      });
      return find(user, id);
    } },
  { method: 'get', path: '/rentals', summary: 'Список аренд', auth: 'user', out, list: true,
    query: { status: str('Статус', { enum: ['REQUESTED', 'CONFIRMED', 'ACTIVE', 'COMPLETED', 'CANCELLED'] }),
      dateFrom: date('Начало интервала'), dateTo: date('Конец интервала') },
    handler: async ({ user, query: f }) => (await query(`${SELECT}
      WHERE ($1::uuid IS NULL OR r.account_id = $1) AND ($2::text IS NULL OR s.code = $2)
        AND ($3::timestamptz IS NULL OR r.planned_end_at >= $3) AND ($4::timestamptz IS NULL OR r.planned_start_at <= $4)
      ORDER BY r.planned_start_at`, [user.role === 'USER' ? user.id : null, f.status ?? null, f.dateFrom ?? null, f.dateTo ?? null])).map(view) },
  { method: 'get', path: '/rentals/{id}', summary: 'Карточка аренды', auth: 'user', out, errors: ['NOT_FOUND', 'FORBIDDEN'],
    handler: ({ user, params }) => find(user, params.id) },
  { method: 'patch', path: '/rentals/{id}', summary: 'Изменение дат аренды', auth: 'user', roles: ['USER', 'ADMIN'],
    body: dates, out, errors: ['NOT_FOUND', 'STATE_CONFLICT'],
    handler: ({ user, params, body }) => {
      checkDates(body);
      return change(user, params.id, user.role === 'USER' ? ['REQUESTED'] : ['REQUESTED', 'CONFIRMED'], (q) =>
        q('UPDATE "Rental" SET planned_start_at = $2, planned_end_at = $3 WHERE id = $1', [params.id, body.plannedStartAt, body.plannedEndAt]));
    } },
  action('cancel', 'Отмена заявки', ['USER', 'OPERATOR', 'ADMIN'], ({ user, params }) =>
    change(user, params.id, user.role === 'USER' ? ['REQUESTED'] : ['REQUESTED', 'CONFIRMED'], async (q, r) => {
      await setRental(q, r.id, 'CANCELLED');
      await setItem(q, r.inventoryId, 'AVAILABLE');
    })),
  action('confirm', 'Подтверждение заявки', staff, ({ user, params }) =>
    change(user, params.id, ['REQUESTED'], (q, r) => setRental(q, r.id, 'CONFIRMED'))),
  action('issue', 'Выдача инвентаря', staff, ({ user, params }) =>
    change(user, params.id, ['CONFIRMED'], async (q, r) => {
      await q('UPDATE "Rental" SET actual_start_at = now() WHERE id = $1', [r.id]);
      await setRental(q, r.id, 'ACTIVE');
      await setItem(q, r.inventoryId, 'RENTED');
    })),
  action('return', 'Приём инвентаря', staff, ({ user, params, body }) =>
    change(user, params.id, ['ACTIVE'], async (q, r) => {
      const [{ actual_end_at: end }] = await q('UPDATE "Rental" SET actual_end_at = clock_timestamp() WHERE id = $1 RETURNING actual_end_at', [r.id]);
      await setRental(q, r.id, 'COMPLETED');
      await setItem(q, r.inventoryId, body.inventoryStatus);
      await q('UPDATE "Inventory" SET condition = $2 WHERE id = $1', [r.inventoryId, body.condition]);
      const { cost } = rentalCost(r.actualStartAt, end, r.fixedDailyRate);
      await q('INSERT INTO "Transaction"(rental_id, type_id, amount, status_id) VALUES ($1, 1, $2, 2)', [r.id, cost]);
    }), { body: { condition: req(str('Состояние после возврата', { minLength: 1, maxLength: 200 })),
      inventoryStatus: req(str('Статус инвентаря', { enum: ['AVAILABLE', 'MAINTENANCE'] })) } }),
  { method: 'delete', path: '/rentals/{id}', summary: 'Удаление отменённой аренды', auth: 'user', roles: ['ADMIN'],
    out: { deleted: bool('Признак удаления') }, errors: ['NOT_FOUND', 'STATE_CONFLICT', 'HAS_RELATED_RECORDS'],
    handler: async ({ user, params }) => {
      await tx(async (q) => {
        const [r] = await q(`${SELECT} WHERE r.id = $1 FOR UPDATE OF r`, [params.id]);
        if (!r) fail('NOT_FOUND');
        if (r.status !== 'CANCELLED' || r.actualStartAt) fail('STATE_CONFLICT');
        const [t] = await q('SELECT 1 FROM "Transaction" WHERE rental_id = $1', [params.id]);
        if (t) fail('HAS_RELATED_RECORDS');
        await q('DELETE FROM "Rental" WHERE id = $1', [params.id]);
      });
      return { deleted: true };
    } },
];
