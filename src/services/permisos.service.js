'use strict';

// Catálogo de permisos del RBAC (ADR-006), sincronizado desde los endpoints.
// Cada ruta de /t/{slug} declara su permiso (middlewares/permiso.js). La sincronización:
//   1. recorre las rutas de Express y reúne cada permiso declarado con su descripción y endpoints;
//   2. lo guarda en la tabla Permisos (nuevos y cambiados);
//   3. borra los que ya no declara ningún endpoint, también de los roles que los tenían.
// Un permiso nuevo solo lo tiene el admin del proyecto (que siempre tiene todos): a QA y a los demás
// roles se les asigna a mano. Corre en npm run db:migrate (al levantar Docker) y con npm run permisos:sync.
const repos = require('../repositories');
const { MODULOS } = require('../utils/permisos');

const CACHE_MS = 60_000;
let cache = null;

// ---------- Descubrimiento desde las rutas ----------
function recorrer(stack, prefijo, out) {
  for (const layer of stack) {
    if (layer.route) {
      const ruta = `${prefijo}${layer.route.path === '/' ? '' : layer.route.path}` || '/';
      const metodos = Object.keys(layer.route.methods).map((m) => m.toUpperCase());
      const rbac = layer.route.stack.map((l) => l.handle?.rbac).find(Boolean) || null;
      metodos.forEach((metodo) => out.push({ metodo, ruta, rbac }));
    } else if (layer.handle?.stack) {
      recorrer(layer.handle.stack, `${prefijo}${layer.handle.prefijo || ''}`, out);
    }
  }
  return out;
}

// { permisos[], sinDeclarar[], sinDescripcion[] } a partir de la app de Express.
function descubrir(app) {
  const endpoints = recorrer((app.router || app._router).stack, '', []);
  const porClave = new Map();
  const sinDeclarar = [];
  for (const e of endpoints) {
    const endpoint = `${e.metodo} ${e.ruta}`;
    if (!e.ruta.includes('/t/:slug')) continue; // el RBAC es por proyecto
    if (!e.rbac) { sinDeclarar.push(endpoint); continue; }
    for (const { clave, descripcion } of e.rbac.permisos) {
      const p = porClave.get(clave) || { clave, modulo: clave.split(':')[0], accion: clave.split(':')[1], descripcion: '', endpoints: [] };
      if (!p.descripcion && descripcion) p.descripcion = descripcion;
      if (!p.endpoints.includes(endpoint)) p.endpoints.push(endpoint);
      porClave.set(clave, p);
    }
  }
  const orden = Object.keys(MODULOS);
  const posicion = (m) => (orden.includes(m) ? orden.indexOf(m) : orden.length);
  const permisos = [...porClave.values()]
    .sort((a, b) => posicion(a.modulo) - posicion(b.modulo) || a.modulo.localeCompare(b.modulo))
    .map((p, i) => ({ ...p, orden: i, descripcion: p.descripcion || p.clave }));
  const sinDescripcion = [...porClave.values()].filter((p) => !p.descripcion).map((p) => p.clave);
  return { permisos, sinDeclarar, sinDescripcion };
}
exports.descubrir = descubrir;

// ---------- Sincronización con la base ----------
const igual = (a, b) => a.descripcion === b.descripcion && a.orden === b.orden
  && JSON.stringify(a.endpoints) === JSON.stringify(b.endpoints);

exports.sincronizar = async ({ app = require('../app'), log = () => {} } = {}) => {
  const { permisos, sinDeclarar, sinDescripcion } = descubrir(app);
  const guardados = new Map((await repos.permisos.listAll()).map((p) => [p.clave, p]));
  const vigentes = new Set(permisos.map((p) => p.clave));
  const t = new Date().toISOString();

  const nuevos = permisos.filter((p) => !guardados.has(p.clave));
  const cambiados = permisos.filter((p) => guardados.has(p.clave) && !igual(p, guardados.get(p.clave)));
  const eliminados = [...guardados.keys()].filter((c) => !vigentes.has(c));

  for (const p of [...nuevos, ...cambiados]) {
    await repos.permisos.put({ ...p, creadoEn: guardados.get(p.clave)?.creadoEn || t, actualizadoEn: t });
  }
  for (const clave of eliminados) await repos.permisos.remove(clave);

  // Los permisos que ya no existen salen de todos los roles (incluido el QA editado).
  const rolesAjustados = [];
  if (eliminados.length) {
    for (const rol of await repos.roles.listAll()) {
      const quedan = (rol.permisos || []).filter((p) => vigentes.has(p));
      if (quedan.length !== (rol.permisos || []).length) {
        await repos.roles.update(rol.id, { permisos: quedan, actualizadoEn: t });
        rolesAjustados.push(rol.nombre || rol.id);
      }
    }
  }
  cache = null;

  nuevos.forEach((p) => log(`+ permiso ${p.clave} (${p.endpoints.join(', ')})`));
  cambiados.forEach((p) => log(`~ permiso ${p.clave} actualizado`));
  eliminados.forEach((c) => log(`- permiso ${c} eliminado`));
  rolesAjustados.forEach((r) => log(`~ rol ${r}: se quitaron permisos que ya no existen`));
  sinDeclarar.forEach((e) => log(`! ${e} no declara permiso (middlewares/permiso.js)`));
  sinDescripcion.forEach((c) => log(`! ${c} no tiene descripción en ninguna ruta`));
  log(`= ${permisos.length} permisos: ${nuevos.length} nuevos, ${cambiados.length} actualizados, ${eliminados.length} eliminados`);

  return {
    total: permisos.length,
    nuevos: nuevos.map((p) => p.clave),
    actualizados: cambiados.map((p) => p.clave),
    eliminados,
    rolesAjustados,
    sinDeclarar,
  };
};

// ---------- Lectura (con caché corta) ----------
// Si la tabla aún no se sincronizó, se usa lo que declaran las rutas.
async function catalogo() {
  if (cache && Date.now() - cache.en < CACHE_MS) return cache.permisos;
  let permisos = await repos.permisos.listAll();
  if (!permisos.length) permisos = descubrir(require('../app')).permisos;
  permisos.sort((a, b) => a.orden - b.orden);
  cache = { en: Date.now(), permisos };
  return permisos;
}
exports.catalogo = catalogo;

exports.claves = async () => (await catalogo()).map((p) => p.clave);

// Agrupado por módulo, para las casillas del front.
exports.porModulo = async () => {
  const grupos = new Map();
  for (const p of await catalogo()) {
    if (!grupos.has(p.modulo)) grupos.set(p.modulo, { modulo: p.modulo, nombre: MODULOS[p.modulo] || p.modulo, permisos: [] });
    grupos.get(p.modulo).permisos.push({ clave: p.clave, descripcion: p.descripcion, endpoints: p.endpoints });
  }
  return [...grupos.values()];
};

exports.limpiarCache = () => { cache = null; };
