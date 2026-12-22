'use strict';

// Sincroniza el catálogo de permisos del RBAC con los endpoints (ADR-006): lee lo que declara
// cada ruta de /t/{slug}, lo guarda en la tabla Permisos y quita de los roles los que ya no existen.
// Corre en npm run db:migrate (al levantar Docker y en cada despliegue) y a mano:
//   docker compose exec web npm run permisos:sync
const { sincronizar } = require('../src/services/permisos.service');

async function main({ log = console.log } = {}) {
  const resumen = await sincronizar({ log });
  if (resumen.sinDeclarar.length) log(`! ${resumen.sinDeclarar.length} endpoint(s) del tenant sin permiso declarado`);
  return resumen;
}

module.exports = { main };

if (require.main === module) {
  main().catch((err) => {
    console.error('Error al sincronizar permisos:', err.message);
    process.exit(1);
  });
}
