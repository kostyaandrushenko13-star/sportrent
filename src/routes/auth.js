const { fail, str, bool, uuid, req } = require('../lib');
const { query, one } = require('../db');
const bcrypt = () => require('bcryptjs');

const email = req(str('Email, приводится к нижнему регистру', { format: 'email', maxLength: 320 }));
const password = (d) => req(str(d, { minLength: 8, maxLength: 128, password: true }));
const fullName = req(str('ФИО', { minLength: 1, maxLength: 200 }));
const byEmail = (e) => one('SELECT * FROM accounts WHERE email = $1', [e]);
const profile = (id) => one(`SELECT a.id, a.email, a.full_name AS "fullName", r.code AS role, a.email_confirmed AS "emailConfirmed"
  FROM accounts a JOIN "AccountRole" r ON r.id = a.role_id WHERE a.id = $1`, [id]);

async function createAccount(body, roleCode, confirmed) {
  const hash = await bcrypt().hash(body.password, 10);
  const row = await one(`INSERT INTO accounts(email, password_hash, full_name, role_id, email_confirmed)
    VALUES ($1, $2, $3, (SELECT id FROM "AccountRole" WHERE code = $4), $5)
    ON CONFLICT (email) DO NOTHING RETURNING id`, [body.email, hash, body.fullName, roleCode, confirmed]);
  if (!row) fail('EMAIL_ALREADY_EXISTS');
  return row.id;
}

const routes = [
  { method: 'post', path: '/auth/register', summary: 'Регистрация', auth: 'guest', status: 201,
    body: { email, password: password('Пароль: буква и цифра'), fullName },
    out: { accountId: uuid('Идентификатор новой учётной записи'), email: str('Email') },
    errors: ['EMAIL_ALREADY_EXISTS'],
    handler: async ({ body }) => ({ accountId: await createAccount(body, 'USER', false), email: body.email }) },

  { method: 'post', path: '/auth/confirm-email', summary: 'Подтверждение email', auth: 'guest',
    body: { email }, out: { emailConfirmed: bool('true после подтверждения') },
    errors: ['ACCOUNT_NOT_FOUND', 'EMAIL_ALREADY_CONFIRMED'],
    handler: async ({ body }) => {
      const a = await byEmail(body.email);
      if (!a) fail('ACCOUNT_NOT_FOUND');
      if (a.email_confirmed) fail('EMAIL_ALREADY_CONFIRMED');
      await query('UPDATE accounts SET email_confirmed = true WHERE id = $1', [a.id]);
      return { emailConfirmed: true };
    } },

  { method: 'post', path: '/auth/login', summary: 'Авторизация', auth: 'guest',
    body: { email, password: req(str('Пароль', { maxLength: 128 })) },
    out: { id: uuid('Значение для X-User-Id'), email: str('Email'), fullName: str('ФИО'), role: str('USER, OPERATOR или ADMIN') },
    errors: ['INVALID_CREDENTIALS', 'EMAIL_NOT_CONFIRMED', 'ACCOUNT_BLOCKED'],
    handler: async ({ body }) => {
      const a = await byEmail(body.email);
      if (!a || !(await bcrypt().compare(body.password, a.password_hash))) fail('INVALID_CREDENTIALS');
      if (!a.email_confirmed) fail('EMAIL_NOT_CONFIRMED');
      if (a.is_blocked) fail('ACCOUNT_BLOCKED');
      await query('UPDATE accounts SET is_logged_in = true WHERE id = $1', [a.id]);
      const { emailConfirmed, ...data } = await profile(a.id);
      return data;
    } },

  { method: 'post', path: '/auth/password-reset', summary: 'Восстановление пароля', auth: 'guest',
    body: { email, newPassword: password('Новый пароль') },
    out: { passwordChanged: bool('true') },
    errors: ['ACCOUNT_NOT_FOUND', 'EMAIL_NOT_CONFIRMED'],
    handler: async ({ body }) => {
      const a = await byEmail(body.email);
      if (!a) fail('ACCOUNT_NOT_FOUND');
      if (!a.email_confirmed) fail('EMAIL_NOT_CONFIRMED');
      await query('UPDATE accounts SET password_hash = $2, is_logged_in = false WHERE id = $1',
        [a.id, await bcrypt().hash(body.newPassword, 10)]);
      return { passwordChanged: true };
    } },

  { method: 'post', path: '/auth/logout', summary: 'Выход', auth: 'user',
    out: { loggedOut: bool('true') },
    handler: async ({ user }) => {
      await query('UPDATE accounts SET is_logged_in = false WHERE id = $1', [user.id]);
      return { loggedOut: true };
    } },

  { method: 'get', path: '/account', summary: 'Своя учётная запись', auth: 'user',
    out: { id: uuid('Идентификатор'), email: str('Email'), fullName: str('ФИО'), role: str('Роль'), emailConfirmed: bool('Email подтверждён') },
    handler: ({ user }) => profile(user.id) },
];
module.exports = { routes, createAccount, fullName, email, password };
