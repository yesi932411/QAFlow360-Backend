'use strict';

// Antes de las pruebas de integración: migra la base de pruebas (DATABASE_URL apunta a qaflow_test),
// separada de los datos de desarrollo.
module.exports = async () => {
  const db = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL).pathname.slice(1) : '';
  if (!db.includes('test')) {
    throw new Error('Las pruebas de integración requieren una base de pruebas (ej. qaflow_test). Usa: docker compose run --rm test');
  }
  await require('../../scripts/migrate').migrate({ log: () => {} });
  // Bucket de imágenes de pruebas en S3Mock (S3_BUCKET=qaflow-test-imagenes).
  await require('../../scripts/create-bucket').ensureBucket({ log: () => {} });
  // Catálogo de permisos del RBAC desde los endpoints (como en db:migrate).
  await require('../../scripts/sync-permisos').main({ log: () => {} });
};
