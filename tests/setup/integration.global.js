'use strict';

// Antes de las pruebas de integración: crea las tablas en DynamoDB Local con el prefijo de pruebas
// (TABLE_PREFIX=qaflow-test-), separado de los datos de desarrollo.
module.exports = async () => {
  if (!process.env.TABLE_PREFIX || !process.env.TABLE_PREFIX.includes('test')) {
    throw new Error('Las pruebas de integración requieren TABLE_PREFIX de pruebas (ej. qaflow-test-). Usa: docker compose run --rm test');
  }
  const { ensureTables } = require('../../scripts/create-tables');
  await ensureTables({ log: () => {} });
};
