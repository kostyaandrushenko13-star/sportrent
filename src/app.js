const express = require('express');
const swaggerUi = require('swagger-ui-express');
const { ApiError, fail, validate } = require('./lib');
const { rateLimit, forbidden, authenticate } = require('./middleware');
const routes = require('./routes');
const spec = require('./openapi');

const app = express();
// за прокси хостинга IP клиента берётся из X-Forwarded-For (нужно для 429)
app.set('trust proxy', Number(process.env.TRUST_PROXY) || 0);
app.use('/docs', swaggerUi.serve, swaggerUi.setup(spec));

const api = express.Router();
api.use(rateLimit());
api.use(express.json({ limit: '100kb' }));

for (const r of routes) {
  const chain = [authenticate(r.auth)];
  if (r.roles) chain.push(forbidden(r.roles));
  chain.push(async (req, res, next) => {
    try {
      const params = req.params.id === undefined ? {} : validate(req.params, { id: { type: 'string', format: 'uuid' } });
      if (r.body && !req.is('application/json')) fail('VALIDATION_ERROR', [{ field: 'Content-Type', message: 'Ожидается application/json' }]);
      const body = validate(req.body ?? {}, r.body);
      const query = validate({ ...req.query }, r.query, true);
      const data = await r.handler({ user: req.user, params, body, query });
      res.status(r.status || 200).json({ data });
    } catch (e) { next(e); }
  });
  api[r.method](r.path.replace('{id}', ':id'), ...chain);
}
api.use((req, res, next) => next(new ApiError('NOT_FOUND')));
app.use('/api/v1', api);

app.use((err, req, res, next) => {
  let e = err;
  if (!(e instanceof ApiError)) {
    if (e.type && e.status < 500) e = new ApiError('VALIDATION_ERROR', [{ field: 'body', message: 'Некорректный JSON' }]);
    else if (e.code === '23505') e = new ApiError('STATE_CONFLICT');
    else { console.error(err); e = new ApiError('INTERNAL_ERROR'); }
  }
  res.status(e.status).json({ error: { code: e.code, message: e.message, details: e.details } });
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`API: http://localhost:${port}/api/v1, документация: http://localhost:${port}/docs`));
