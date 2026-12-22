'use strict';

// Monta un router hijo y recuerda su prefijo: Express 5 no lo guarda en sus capas, y la
// sincronización de permisos lo necesita para listar cada endpoint con su ruta completa.
function montar(padre, prefijo, hijo) {
  hijo.prefijo = prefijo;
  padre.use(prefijo, hijo);
  return hijo;
}

module.exports = { montar };
