// Автогенерация OpenAPI из тех же описаний, по которым работают маршруты и проверки
const { ERRORS } = require('./lib');
const routes = require('./routes');

function schema(fields) {
  const properties = {};
  for (const [name, { required, money, password, ...rest }] of Object.entries(fields)) properties[name] = rest;
  const required = Object.keys(fields).filter((k) => fields[k].required);
  return { type: 'object', properties, ...(required.length && { required }) };
}
const json = (s, example) => ({ 'application/json': { schema: s, ...(example && { examples: example }) } });

function errorCodes(r) {
  const codes = new Set(r.errors || []);
  if (r.body || r.query || r.path.includes('{id}')) codes.add('VALIDATION_ERROR');
  if (r.auth === 'guest') codes.add('ALREADY_AUTHENTICATED');
  if (r.auth === 'user') { codes.add('UNAUTHORIZED'); codes.add('ACCOUNT_BLOCKED'); }
  if (r.roles) codes.add('FORBIDDEN');
  codes.add('TOO_MANY_REQUESTS');
  codes.add('INTERNAL_ERROR');
  return [...codes];
}

function operation(r) {
  const parameters = [];
  if (r.path.includes('{id}')) parameters.push({ name: 'id', in: 'path', required: true, description: 'Идентификатор записи', schema: { type: 'string', format: 'uuid' } });
  if (r.auth !== 'guest') parameters.push({ name: 'X-User-Id', in: 'header', required: r.auth === 'user', description: 'UUID вошедшей учётной записи', schema: { type: 'string', format: 'uuid' } });
  for (const [name, { required, description, ...s }] of Object.entries(r.query || {})) parameters.push({ name, in: 'query', required: !!required, description, schema: s });

  const item = schema(r.out);
  const data = r.list ? { type: 'array', items: item } : item;
  const responses = { [r.status || 200]: { description: 'Успешно', content: json({ type: 'object', properties: { data } }) } };
  const byStatus = {};
  for (const code of errorCodes(r)) (byStatus[ERRORS[code][0]] ||= []).push(code);
  for (const [status, codes] of Object.entries(byStatus)) {
    const examples = Object.fromEntries(codes.map((code) => [code, { value: { error: { code, message: ERRORS[code][1], details: [] } } }]));
    responses[status] = { description: codes.join(', '), content: json({ $ref: '#/components/schemas/Error' }, examples) };
  }
  return {
    summary: r.summary,
    description: r.roles ? `Доступ: ${r.roles.join(', ')}` : { guest: 'Доступ: гость', optional: 'Доступ: все', user: 'Доступ: вошедшие пользователи' }[r.auth],
    tags: [r.path.split('/')[1]],
    ...(parameters.length && { parameters }),
    ...(r.body && { requestBody: { required: true, content: json(schema(r.body)) } }),
    responses,
  };
}

const paths = {};
for (const r of routes) (paths[r.path] ||= {})[r.method] = operation(r);

module.exports = {
  openapi: '3.0.3',
  info: { title: 'SportRent API', version: '1.0.0', description: 'Прокат спортивного инвентаря' },
  servers: [{ url: '/api/v1' }],
  paths,
  components: { schemas: { Error: { type: 'object', properties: { error: { type: 'object', properties: {
    code: { type: 'string', description: 'Код ошибки' },
    message: { type: 'string', description: 'Описание' },
    details: { type: 'array', description: 'Ошибки по полям', items: { type: 'object', properties: { field: { type: 'string' }, message: { type: 'string' } } } },
  } } } } } },
};
