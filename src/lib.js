// Ошибки, описание полей и проверка входных данных (без внешних библиотек)
const ERRORS = {
  VALIDATION_ERROR: [400, 'Переданные данные не прошли проверку'],
  INVALID_CREDENTIALS: [401, 'Неверная пара email и пароль'],
  UNAUTHORIZED: [401, 'Требуется вход в систему'],
  FORBIDDEN: [403, 'Недостаточно прав'],
  ALREADY_AUTHENTICATED: [403, 'Вход уже выполнен'],
  EMAIL_NOT_CONFIRMED: [403, 'Email не подтверждён'],
  ACCOUNT_BLOCKED: [403, 'Учётная запись заблокирована'],
  ACCOUNT_NOT_FOUND: [404, 'Учётная запись не найдена'],
  NOT_FOUND: [404, 'Запись не найдена'],
  EMAIL_ALREADY_EXISTS: [409, 'Email уже зарегистрирован'],
  EMAIL_ALREADY_CONFIRMED: [409, 'Email уже подтверждён'],
  DUPLICATE_INVENTORY_NUMBER: [409, 'Инвентарный номер занят'],
  INVENTORY_UNAVAILABLE: [409, 'Инвентарь недоступен'],
  STATE_CONFLICT: [409, 'Операция недопустима в текущем состоянии'],
  HAS_RELATED_RECORDS: [409, 'Есть связанные записи'],
  FINANCIAL_CONFLICT: [409, 'Нарушен баланс начислений, оплат и возвратов'],
  TOO_MANY_REQUESTS: [429, 'Слишком много запросов'],
  INTERNAL_ERROR: [500, 'Внутренняя ошибка сервера'],
};

class ApiError extends Error {
  constructor(code, details = []) {
    super(ERRORS[code][1]);
    this.code = code;
    this.status = ERRORS[code][0];
    this.details = details;
  }
}
const fail = (code, details) => { throw new ApiError(code, details); };

const field = (type, description, extra = {}) => ({ type, description, ...extra });
const str = (d, x) => field('string', d, x);
const num = (d, x) => field('number', d, x);
const int = (d, x) => field('integer', d, x);
const bool = (d, x) => field('boolean', d, x);
const uuid = (d, x) => str(d, { format: 'uuid', ...x });
const date = (d, x) => str(d, { format: 'date-time', ...x });
const req = (f) => ({ ...f, required: true });

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function check(value, f) {
  if (f.type === 'boolean') return typeof value === 'boolean' ? null : 'Ожидается boolean';
  if (f.type === 'number' || f.type === 'integer') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return 'Ожидается число';
    if (f.type === 'integer' && !Number.isInteger(value)) return 'Ожидается целое число';
    if (f.minimum !== undefined && value < f.minimum) return `Не меньше ${f.minimum}`;
    if (f.maximum !== undefined && value > f.maximum) return `Не больше ${f.maximum}`;
    if (f.money && (Math.abs(value * 100 - Math.round(value * 100)) > 1e-6 || value >= 1e10)) return 'Не более двух знаков после запятой, меньше 10^10';
    return null;
  }
  if (typeof value !== 'string') return 'Ожидается строка';
  if (value.includes('\u0000')) return 'Недопустимый символ';
  if (f.minLength && value.trim().length < f.minLength) return `Минимум ${f.minLength} символов`;
  if (f.maxLength && value.length > f.maxLength) return `Максимум ${f.maxLength} символов`;
  if (f.enum && !f.enum.includes(value)) return `Допустимо: ${f.enum.join(', ')}`;
  if (f.format === 'uuid' && !UUID_RE.test(value)) return 'Ожидается UUID';
  if (f.format === 'date-time' && (!DATE_RE.test(value) || Number.isNaN(Date.parse(value)))) return 'Ожидается дата ISO 8601 с часовым поясом';
  if (f.format === 'email' && !EMAIL_RE.test(value)) return 'Некорректный формат email';
  if (f.password && !(/\p{L}/u.test(value) && /\d/.test(value))) return 'Нужны минимум одна буква и одна цифра';
  return null;
}

// Неизвестные поля отклоняются; в query числа приходят строками
function validate(data, schema = {}, fromQuery = false) {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) fail('VALIDATION_ERROR', [{ field: 'body', message: 'Ожидается JSON-объект' }]);
  const details = [];
  const out = {};
  for (const key of Object.keys(data)) {
    if (!Object.hasOwn(schema, key)) details.push({ field: key, message: 'Неизвестное поле' });
  }
  for (const [key, f] of Object.entries(schema)) {
    let value = data[key];
    if (value === undefined) {
      if (f.required) details.push({ field: key, message: 'Обязательное поле' });
      continue;
    }
    if (fromQuery && f.type === 'integer' && /^\d+$/.test(value)) value = Number(value);
    const message = check(value, f);
    if (message) details.push({ field: key, message });
    else out[key] = f.format === 'email' ? value.toLowerCase() : value;
  }
  if (details.length) fail('VALIDATION_ERROR', details);
  return out;
}

const normalize = (s) => s.toLowerCase().replace(/ё/g, 'е').trim().replace(/\s+/g, ' ');

// Поиск из лабораторной работы №2: подстрока или совпадение начала слова
function matchesSearch(item, search) {
  const words = normalize(search).split(' ').filter((w) => w.length >= 2);
  const fields = [item.name, item.category, item.characteristics, item.description, item.inventoryNumber].map(normalize);
  const fieldWords = fields.join(' ').split(/[^\p{L}\p{N}]+/u);
  return words.every((w) =>
    fields.some((f) => f.includes(w)) ||
    fieldWords.some((fw) => Math.min(w.length, fw.length) >= 3 && (fw.startsWith(w) || w.startsWith(fw))));
}

function rentalCost(start, end, rate) {
  const days = Math.max(1, Math.ceil((new Date(end) - new Date(start)) / 86400000));
  return { durationDays: days, cost: Math.round(days * rate * 100) / 100 };
}

module.exports = { ERRORS, ApiError, fail, field, str, num, int, bool, uuid, date, req, validate, matchesSearch, rentalCost };
