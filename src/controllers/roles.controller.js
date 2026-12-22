'use strict';

// RBAC (ADR-006): catálogo de permisos, roles globales (admin de plataforma) y roles de cada
// proyecto (/t/{slug}/roles, con el permiso roles:gestionar y el tope de quien actúa).
const roles = require('../services/roles.service');
const { requireProyecto } = require('../services/access.service');
const permisos = require('../services/permisos.service');
const V = require('../validators/roles.validator');

const ok = (fn) => async (req, res) => res.json(await fn(req));
const created = (fn) => async (req, res) => res.status(201).json(await fn(req));
const noContent = (fn) => async (req, res) => { await fn(req); res.status(204).end(); };

// Catálogo sincronizado desde los endpoints, agrupado por módulo (con los endpoints de cada permiso).
exports.catalogo = ok(() => permisos.porModulo());

exports.globales = {
  list: ok(() => roles.listGlobales()),
  create: created((req) => roles.crearGlobal(V.create(req.body))),
  update: ok((req) => roles.actualizarGlobal(req.params.id, V.update(req.body))),
  remove: noContent((req) => roles.eliminarGlobal(req.params.id)),
};

const pid = (req) => req.tenant.proyecto.id;
// Ver los roles: quien gestiona miembros (para asignarlos) o roles.
const acceso = (req, permiso = ['miembros:gestionar', 'roles:gestionar']) => requireProyecto(req.actor, pid(req), permiso);

exports.proyecto = {
  list: ok(async (req) => roles.listDeProyecto(await acceso(req), pid(req))),
  create: created(async (req) => roles.crearEnProyecto(await acceso(req, 'roles:gestionar'), pid(req), V.create(req.body))),
  update: ok(async (req) => roles.actualizarEnProyecto(await acceso(req, 'roles:gestionar'), pid(req), req.params.id, V.update(req.body))),
  remove: noContent(async (req) => roles.eliminarEnProyecto(await acceso(req, 'roles:gestionar'), pid(req), req.params.id)),
};
