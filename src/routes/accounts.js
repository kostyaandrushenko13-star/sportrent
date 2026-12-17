const { fail, str, bool, uuid } = require('../lib');
const { query, one } = require('../db');
const { createAccount, fullName, email, password } = require('./auth');

const SELECT = `SELECT a.id, a.email, a.full_name AS "fullName", r.code AS role,
  a.email_confirmed AS "emailConfirmed", a.is_blocked AS "isBlocked"
  FROM accounts a JOIN "AccountRole" r ON r.id = a.role_id`;
const out = { id: uuid('Идентификатор'), email: str('Email'), fullName: str('ФИО'), role: str('Роль'),
  emailConfirmed: bool('Email подтверждён'), isBlocked: bool('Заблокирована') };
const visible = (user) => (user.role === 'ADMIN' ? ['USER', 'OPERATOR', 'ADMIN'] : ['USER']);
const manageable = (user) => (user.role === 'ADMIN' ? ['USER', 'OPERATOR'] : ['USER']);

async function find(user, id) {
  const a = await one(`${SELECT} WHERE a.id = $1`, [id]);
  if (!a) fail('NOT_FOUND');
  if (!manageable(user).includes(a.role)) fail('FORBIDDEN');
  return a;
}
const staff = ['OPERATOR', 'ADMIN'];

module.exports = [
  { method: 'get', path: '/accounts', summary: 'Список учётных записей', auth: 'user', roles: staff,
    query: { role: str('Фильтр по роли', { enum: ['USER', 'OPERATOR', 'ADMIN'] }) }, out, list: true,
    handler: ({ user, query: q }) => {
      if (q.role && !visible(user).includes(q.role)) fail('FORBIDDEN');
      return query(`${SELECT} WHERE r.code = ANY($1) ORDER BY a.email`, [q.role ? [q.role] : visible(user)]);
    } },
  { method: 'get', path: '/accounts/{id}', summary: 'Карточка учётной записи', auth: 'user', roles: staff, out,
    errors: ['NOT_FOUND', 'FORBIDDEN'], handler: ({ user, params }) => find(user, params.id) },
  { method: 'patch', path: '/accounts/{id}', summary: 'Редактирование учётной записи', auth: 'user', roles: staff,
    body: { fullName: { ...fullName, required: false }, isBlocked: bool('Блокировка') }, out,
    errors: ['NOT_FOUND'],
    handler: async ({ user, params, body }) => {
      await find(user, params.id);
      await query(`UPDATE accounts SET full_name = COALESCE($2, full_name), is_blocked = COALESCE($3, is_blocked),
        is_logged_in = CASE WHEN $3 THEN false ELSE is_logged_in END WHERE id = $1`,
        [params.id, body.fullName ?? null, body.isBlocked ?? null]);
      return find(user, params.id);
    } },
  { method: 'post', path: '/accounts', summary: 'Создание оператора', auth: 'user', roles: ['ADMIN'], status: 201,
    body: { email, password: password('Пароль оператора'), fullName }, out, errors: ['EMAIL_ALREADY_EXISTS'],
    handler: async ({ user, body }) => find(user, await createAccount(body, 'OPERATOR', true)) },
];
