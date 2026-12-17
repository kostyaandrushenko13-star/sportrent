module.exports = [
  ...require('./auth').routes,
  ...require('./inventory'),
  ...require('./rentals'),
  ...require('./transactions'),
  ...require('./accounts'),
];
