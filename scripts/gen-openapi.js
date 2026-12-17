const fs = require('fs');
const path = require('path');
const spec = require('../src/openapi');

// Простой вывод в YAML: строки в кавычках совместимы с YAML
function yaml(value, indent = '') {
  return Object.entries(value).map(([key, v]) => {
    const head = indent + (Array.isArray(value) ? '-' : `${JSON.stringify(key)}:`);
    if (v !== null && typeof v === 'object') {
      if (!Object.keys(v).length) return `${head} ${Array.isArray(v) ? '[]' : '{}'}`;
      return `${head}\n${yaml(v, `${indent}  `)}`;
    }
    return `${head} ${JSON.stringify(v)}`;
  }).join('\n');
}
fs.writeFileSync(path.join(__dirname, '..', 'openapi.yaml'), `${yaml(spec)}\n`);
console.log('openapi.yaml создан');
