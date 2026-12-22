'use strict';

// Declaración de permisos en las rutas del tenant (RBAC, ADR-006).
// Cada endpoint de /t/{slug} declara qué permiso exige; este middleware:
//   1. lo exige con el rol del usuario en el proyecto (req.tenant, del middleware tenant), y
//   2. deja la declaración en la función (fn.rbac) para que la sincronización (scripts/sync-permisos.js)
//      lea los endpoints y arme el catálogo de permisos de la tabla Permisos.
// Los servicios vuelven a validar el permiso (defensa en profundidad).
//
//   permiso('casos:crear', 'Crear casos de prueba')            un permiso (con su descripción)
//   permiso.algunoDe(['casos:ver', 'Ver casos'], 'validaciones:comparar')   basta uno de ellos
//   permiso.miembro()        cualquier miembro del proyecto (no el admin de plataforma)
//   permiso.verProyecto()    cualquier miembro y el admin de plataforma
//   permiso.plataforma()     solo el admin de plataforma (no es asignable)
const { cumple, VER_PROYECTO, ELIMINAR_PROYECTO } = require('../services/access.service');

const CLAVE_RE = /^[a-z]+:[a-z_]+$/;
const normalizar = (p) => {
  const [clave, descripcion] = Array.isArray(p) ? p : [p];
  if (!CLAVE_RE.test(clave)) throw new Error(`Permiso mal escrito: "${clave}" (formato modulo:accion)`);
  return { clave, ...(descripcion ? { descripcion } : {}) };
};

function declarar(tipo, permisos, exigido) {
  const fn = (req, _res, next) => {
    cumple(req.tenant, exigido);
    next();
  };
  fn.rbac = { tipo, permisos };
  return fn;
}

function permiso(clave, descripcion) {
  const p = normalizar([clave, descripcion]);
  return declarar('permiso', [p], p.clave);
}
permiso.algunoDe = (...lista) => {
  const ps = lista.map(normalizar);
  return declarar('algunoDe', ps, ps.map((p) => p.clave));
};
permiso.miembro = () => declarar('miembro', [], undefined);
permiso.verProyecto = () => declarar('verProyecto', [], VER_PROYECTO);
permiso.plataforma = () => declarar('plataforma', [], ELIMINAR_PROYECTO);

module.exports = { permiso };
