const { fail, str, num, uuid, date, req } = require('../lib');
const { query, one, tx } = require('../db');

const SELECT = `SELECT t.id, t.rental_id AS "rentalId", r.account_id AS "accountId", tt.code AS type, s.code AS status,
  t.amount, t.comment, t.created_at AS "createdAt", t.updated_at AS "updatedAt"
  FROM "Transaction" t JOIN "Rental" r ON r.id = t.rental_id
  JOIN "TransactionType" tt ON tt.id = t.type_id JOIN "TransactionStatus" s ON s.id = t.status_id`;
const out = { id: uuid('Идентификатор'), rentalId: uuid('Аренда'), accountId: uuid('Владелец аренды'), type: str('Тип'),
  status: str('Статус'), amount: num('Сумма'), comment: str('Комментарий', { nullable: true }),
  createdAt: date('Создано'), updatedAt: date('Изменено') };
const staff = ['OPERATOR', 'ADMIN'];

async function find(user, id) {
  const t = await one(`${SELECT} WHERE t.id = $1`, [id]);
  if (!t) fail('NOT_FOUND');
  if (user.role === 'USER' && t.accountId !== user.id) fail('FORBIDDEN');
  return t;
}

// Суммы проведённых операций по аренде, в копейках
async function totals(q, rentalId) {
  const rows = await q(`SELECT type_id, sum(amount) AS total FROM "Transaction" WHERE rental_id = $1 AND status_id = 2 GROUP BY type_id`, [rentalId]);
  const get = (type) => Math.round((rows.find((r) => r.type_id === type)?.total ?? 0) * 100);
  return { payment: get(2), refund: get(3) };
}

module.exports = [
  { method: 'get', path: '/transactions', summary: 'Список транзакций', auth: 'user', out, list: true,
    query: { type: str('Тип', { enum: ['CHARGE', 'PAYMENT', 'REFUND'] }), status: str('Статус', { enum: ['CREATED', 'POSTED', 'CANCELLED'] }),
      dateFrom: date('Начало интервала'), dateTo: date('Конец интервала') },
    handler: ({ user, query: f }) => query(`${SELECT}
      WHERE ($1::uuid IS NULL OR r.account_id = $1) AND ($2::text IS NULL OR tt.code = $2) AND ($3::text IS NULL OR s.code = $3)
        AND ($4::timestamptz IS NULL OR t.created_at >= $4) AND ($5::timestamptz IS NULL OR t.created_at <= $5)
      ORDER BY t.created_at`, [user.role === 'USER' ? user.id : null, f.type ?? null, f.status ?? null, f.dateFrom ?? null, f.dateTo ?? null]) },
  { method: 'get', path: '/transactions/{id}', summary: 'Карточка транзакции', auth: 'user', out, errors: ['NOT_FOUND', 'FORBIDDEN'],
    handler: ({ user, params }) => find(user, params.id) },
  { method: 'post', path: '/transactions', summary: 'Создание оплаты или возврата', auth: 'user', roles: staff, status: 201,
    body: { rentalId: req(uuid('Аренда')), type: req(str('Тип операции', { enum: ['PAYMENT', 'REFUND'] })),
      amount: req(num('Сумма больше 0', { minimum: 0.01, money: true })), comment: str('Комментарий', { maxLength: 500 }) },
    out, errors: ['NOT_FOUND', 'FINANCIAL_CONFLICT'],
    handler: async ({ user, body }) => {
      const id = await tx(async (q) => {
        const [r] = await q('SELECT id FROM "Rental" WHERE id = $1 FOR UPDATE', [body.rentalId]);
        if (!r) fail('NOT_FOUND');
        const sum = await totals(q, r.id);
        if (body.type === 'REFUND' && sum.refund + Math.round(body.amount * 100) > sum.payment) fail('FINANCIAL_CONFLICT');
        const [row] = await q(`INSERT INTO "Transaction"(rental_id, type_id, amount, status_id, comment)
          VALUES ($1, (SELECT id FROM "TransactionType" WHERE code = $2), $3, 1, $4) RETURNING id`,
          [r.id, body.type, body.amount, body.comment ?? null]);
        return row.id;
      });
      return find(user, id);
    } },
  { method: 'patch', path: '/transactions/{id}/status', summary: 'Изменение статуса транзакции', auth: 'user', roles: staff,
    body: { status: req(str('Новый статус', { enum: ['POSTED', 'CANCELLED'] })) }, out,
    errors: ['NOT_FOUND', 'STATE_CONFLICT', 'FINANCIAL_CONFLICT'],
    handler: async ({ user, params, body }) => {
      const found = await find(user, params.id);
      await tx(async (q) => {
        await q('SELECT id FROM "Rental" WHERE id = $1 FOR UPDATE', [found.rentalId]);
        const [t] = await q(`${SELECT} WHERE t.id = $1`, [params.id]);
        if (t.status === 'CANCELLED' || t.status === body.status) fail('STATE_CONFLICT');
        const sum = await totals(q, t.rentalId);
        const amount = Math.round(t.amount * 100) * (body.status === 'POSTED' ? 1 : -1);
        if (t.type === 'PAYMENT') sum.payment += amount;
        if (t.type === 'REFUND') sum.refund += amount;
        if (sum.refund > sum.payment) fail('FINANCIAL_CONFLICT');
        if (t.type === 'CHARGE' && body.status === 'CANCELLED' && (sum.payment || sum.refund)) fail('FINANCIAL_CONFLICT');
        await q('UPDATE "Transaction" SET status_id = (SELECT id FROM "TransactionStatus" WHERE code = $2) WHERE id = $1', [params.id, body.status]);
      });
      return find(user, params.id);
    } },
];
