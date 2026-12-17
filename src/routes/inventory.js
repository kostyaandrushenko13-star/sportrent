const { fail, str, num, int, uuid, date, req, matchesSearch } = require('../lib');
const { query, one, tx } = require('../db');

const SELECT = `SELECT i.id, i.inventory_number AS "inventoryNumber", i.name, c.name AS category, i.description,
  i.characteristics, i.condition, i.daily_rate AS "dailyRate", s.code AS status,
  i.created_at AS "createdAt", i.updated_at AS "updatedAt"
  FROM "Inventory" i JOIN "InventoryCategory" c ON c.id = i.category_id JOIN "InventoryStatus" s ON s.id = i.status_id`;
const STATUSES = ['AVAILABLE', 'RESERVED', 'RENTED', 'MAINTENANCE', 'WRITTEN_OFF'];
const out = { id: uuid('Идентификатор'), inventoryNumber: str('Инвентарный номер'), name: str('Название'),
  category: str('Категория'), description: str('Описание'), characteristics: str('Характеристики'),
  condition: str('Техническое состояние'), dailyRate: num('Тариф за сутки'), status: str('Статус'),
  createdAt: date('Создано'), updatedAt: date('Изменено') };
const fields = {
  inventoryNumber: str('Уникальный инвентарный номер', { minLength: 1, maxLength: 50 }),
  name: str('Название', { minLength: 1, maxLength: 200 }),
  category: str('Название существующей категории', { maxLength: 100 }),
  description: str('Описание', { maxLength: 2000 }),
  characteristics: str('Характеристики', { maxLength: 2000 }),
  condition: str('Техническое состояние', { minLength: 1, maxLength: 200 }),
  dailyRate: num('Тариф за сутки', { minimum: 0, money: true }),
};
const createFields = { ...fields };
for (const k of ['inventoryNumber', 'name', 'category', 'condition', 'dailyRate']) createFields[k] = req(fields[k]);
const columns = { inventoryNumber: 'inventory_number', name: 'name', category: 'category_id', description: 'description',
  characteristics: 'characteristics', condition: 'condition', dailyRate: 'daily_rate' };

const isStaff = (user) => !!user && user.role !== 'USER';
const find = (id) => one(`${SELECT} WHERE i.id = $1`, [id]);

async function save(body, id) {
  const data = { ...body };
  if (data.category !== undefined) {
    const c = await one('SELECT id FROM "InventoryCategory" WHERE name = $1', [data.category]);
    if (!c) fail('VALIDATION_ERROR', [{ field: 'category', message: 'Неизвестная категория' }]);
    data.category = c.id;
  }
  const keys = Object.keys(data);
  const cols = keys.map((k) => columns[k]);
  const values = keys.map((k) => data[k]);
  try {
    if (!id) {
      const row = await one(`INSERT INTO "Inventory"(${cols.join(',')}, status_id)
        VALUES (${values.map((_, i) => `$${i + 1}`).join(',')}, 1) RETURNING id`, values);
      return find(row.id);
    }
    if (keys.length) await query(`UPDATE "Inventory" SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(',')} WHERE id = $1`, [id, ...values]);
    return find(id);
  } catch (e) {
    if (e.code === '23505') fail('DUPLICATE_INVENTORY_NUMBER');
    throw e;
  }
}

module.exports = [
  { method: 'get', path: '/inventory', summary: 'Каталог инвентаря', auth: 'optional', out, list: true,
    query: {
      category: str('Код категории', { enum: ['BIKES', 'SKIS', 'BALLS'] }),
      status: str('Статус', { enum: STATUSES }),
      characteristics: str('Подстрока в характеристиках', { maxLength: 200 }),
      search: str('Поисковая строка', { maxLength: 100 }),
      limit: int('Размер страницы, по умолчанию 50', { minimum: 1, maximum: 200 }),
      offset: int('Смещение, по умолчанию 0', { minimum: 0 }),
    },
    handler: async ({ user, query: q }) => {
      let rows = await query(`${SELECT}
        WHERE ($1::text IS NULL OR c.code = $1) AND ($2::text IS NULL OR s.code = $2)
          AND ($3::text IS NULL OR strpos(lower(i.characteristics), lower($3)) > 0)
          AND ($4 OR s.code <> 'WRITTEN_OFF')
        ORDER BY i.inventory_number`, [q.category ?? null, q.status ?? null, q.characteristics ?? null, isStaff(user)]);
      if (q.search) rows = rows.filter((r) => matchesSearch(r, q.search));
      const offset = q.offset ?? 0;
      return rows.slice(offset, offset + (q.limit ?? 50));
    } },
  { method: 'get', path: '/inventory/{id}', summary: 'Карточка инвентаря', auth: 'optional', out, errors: ['NOT_FOUND'],
    handler: async ({ user, params }) => {
      const item = await find(params.id);
      if (!item || (item.status === 'WRITTEN_OFF' && !isStaff(user))) fail('NOT_FOUND');
      return item;
    } },
  { method: 'post', path: '/inventory', summary: 'Добавление инвентаря', auth: 'user', roles: ['ADMIN'], status: 201,
    body: createFields, out, errors: ['DUPLICATE_INVENTORY_NUMBER'], handler: ({ body }) => save(body) },
  { method: 'patch', path: '/inventory/{id}', summary: 'Редактирование инвентаря', auth: 'user', roles: ['ADMIN'],
    body: fields, out, errors: ['NOT_FOUND', 'DUPLICATE_INVENTORY_NUMBER'],
    handler: async ({ body, params }) => {
      if (!(await find(params.id))) fail('NOT_FOUND');
      return save(body, params.id);
    } },
  { method: 'patch', path: '/inventory/{id}/status', summary: 'Изменение статуса инвентаря', auth: 'user', roles: ['OPERATOR', 'ADMIN'],
    body: { status: req(str('Новый статус', { enum: ['AVAILABLE', 'MAINTENANCE', 'WRITTEN_OFF'] })) }, out,
    errors: ['NOT_FOUND', 'STATE_CONFLICT'],
    handler: async ({ body, params }) => {
      await tx(async (q) => {
        const [item] = await q('SELECT id FROM "Inventory" WHERE id = $1 FOR UPDATE', [params.id]);
        if (!item) fail('NOT_FOUND');
        const [open] = await q('SELECT 1 FROM "Rental" WHERE inventory_id = $1 AND status_id IN (1,2,3)', [params.id]);
        if (open) fail('STATE_CONFLICT');
        await q('UPDATE "Inventory" SET status_id = (SELECT id FROM "InventoryStatus" WHERE code = $2) WHERE id = $1', [params.id, body.status]);
      });
      return find(params.id);
    } },
  { method: 'delete', path: '/inventory/{id}', summary: 'Удаление инвентаря', auth: 'user', roles: ['ADMIN'],
    out: { deleted: { type: 'boolean', description: 'Признак удаления' } }, errors: ['NOT_FOUND', 'HAS_RELATED_RECORDS'],
    handler: async ({ params }) => {
      try {
        const row = await one('DELETE FROM "Inventory" WHERE id = $1 RETURNING id', [params.id]);
        if (!row) fail('NOT_FOUND');
      } catch (e) {
        if (e.code === '23503') fail('HAS_RELATED_RECORDS');
        throw e;
      }
      return { deleted: true };
    } },
];
