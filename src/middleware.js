const { ApiError, fail, validate } = require('./lib');
const { one } = require('./db');

// 429: не более limit запросов с одного IP за окно windowMs
function rateLimit(limit = Number(process.env.RATE_LIMIT) || 100, windowMs = Number(process.env.RATE_WINDOW_MS) || 60000) {
  const hits = new Map();
  setInterval(() => {
    for (const [ip, h] of hits) if (h.reset <= Date.now()) hits.delete(ip);
  }, windowMs).unref();
  return (req, res, next) => {
    const now = Date.now();
    let h = hits.get(req.ip);
    if (!h || h.reset <= now) hits.set(req.ip, (h = { count: 0, reset: now + windowMs }));
    if (++h.count > limit) {
      res.set('Retry-After', String(Math.ceil((h.reset - now) / 1000)));
      return next(new ApiError('TOO_MANY_REQUESTS'));
    }
    next();
  };
}

// Определяет текущую учётную запись по X-User-Id
async function loadUser(req) {
  const id = req.get('X-User-Id');
  if (!id) return null;
  try { validate({ id }, { id: { type: 'string', format: 'uuid' } }); } catch { return null; }
  const user = await one(`SELECT a.id, a.is_logged_in, a.is_blocked, r.code AS role
    FROM accounts a JOIN "AccountRole" r ON r.id = a.role_id WHERE a.id = $1`, [id]);
  return user || null;
}

// 403 FORBIDDEN: доступ только перечисленным ролям
const forbidden = (roles) => (req, res, next) =>
  next(roles.includes(req.user.role) ? undefined : new ApiError('FORBIDDEN'));

// Проверка входа (401), блокировки и гостевых операций (403)
const authenticate = (mode) => async (req, res, next) => {
  try {
    const user = await loadUser(req);
    const active = user && user.is_logged_in && !user.is_blocked;
    if (mode === 'guest' && user && user.is_logged_in) fail('ALREADY_AUTHENTICATED');
    if (mode === 'user') {
      if (user && user.is_blocked) fail('ACCOUNT_BLOCKED');
      if (!active) fail('UNAUTHORIZED');
    }
    req.user = active ? user : null;
    next();
  } catch (e) { next(e); }
};

module.exports = { rateLimit, forbidden, authenticate };
