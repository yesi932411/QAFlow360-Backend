'use strict';

// Controladores de M02–M06: traducen HTTP ↔ servicio. La validación vive en validators/,
// el aislamiento por proyecto y las reglas de negocio en services/.
// Rutas de tenant (/t/{slug}/...): el proyecto sale de la URL (req.tenant, middleware tenant)
// y los servicios reciben req.actor, que responde 404 a recursos de otro proyecto.
const V = require('../validators/dominio.validator');
const proyectos = require('../services/proyectos.service');
const versiones = require('../services/versiones.service');
const requerimientos = require('../services/requerimientos.service');
const casos = require('../services/casos.service');
const ejecuciones = require('../services/ejecuciones.service');
const evidencias = require('../services/evidencias.service');
const defectos = require('../services/defectos.service');
const validaciones = require('../services/validaciones.service');
const indicadores = require('../services/indicadores.service');
const imagenes = require('../services/imagenes.service');
const importador = require('../services/importador.service');

const pid = (req) => req.tenant.proyecto.id;
// Filtros de consulta + el proyecto del tenant (un proyectoId en la query se ignora).
const q = (req, campos) => ({ ...V.query(req.query, campos), proyectoId: pid(req) });
// Cuerpo + el proyecto del tenant (un proyectoId en el cuerpo se reemplaza).
const conProyecto = (req) => ({ ...(req.body || {}), proyectoId: pid(req) });
const ok = (fn) => async (req, res) => res.json(await fn(req));
const created = (fn) => async (req, res) => res.status(201).json(await fn(req));
const noContent = (fn) => async (req, res) => { await fn(req); res.status(204).end(); };

// Tablero del administrador de plataforma: cifras agregadas de todos los proyectos.
exports.plataforma = { resumen: ok(() => indicadores.plataforma()) };

// Globales (fuera del tenant): listar y crear proyectos.
exports.proyectos = {
  list: ok((req) => proyectos.list(req.user)),
  create: created((req) => proyectos.create(req.user, V.proyecto.create(req.body))),
};

// /t/{slug}: el proyecto, sus miembros e indicadores.
exports.tenant = {
  get: ok((req) => proyectos.get(req.actor, pid(req))),
  update: ok((req) => proyectos.update(req.actor, pid(req), V.proyecto.update(req.body))),
  remove: noContent((req) => proyectos.remove(req.actor, pid(req))),
  listMiembros: ok((req) => proyectos.listMiembros(req.actor, pid(req))),
  addMiembro: created((req) => proyectos.addMiembro(req.actor, pid(req), V.miembro.add(req.body))),
  updateMiembro: ok((req) => proyectos.updateMiembro(req.actor, pid(req), req.params.usuarioId, V.miembro.update(req.body))),
  removeMiembro: noContent((req) => proyectos.removeMiembro(req.actor, pid(req), req.params.usuarioId)),
  trazabilidad: ok((req) => indicadores.trazabilidad(req.actor, pid(req), V.query(req.query, ['versionId']).versionId)),
  resumen: ok((req) => indicadores.resumen(req.actor, pid(req))),
};

exports.versiones = {
  list: ok((req) => versiones.list(req.actor, pid(req))),
  get: ok((req) => versiones.get(req.actor, req.params.id)),
  create: created((req) => versiones.create(req.actor, V.version.create(conProyecto(req)))),
  update: ok((req) => versiones.update(req.actor, req.params.id, V.version.update(req.body))),
  remove: noContent((req) => versiones.remove(req.actor, req.params.id)),
  qualityGate: ok((req) => indicadores.qualityGate(req.actor, req.params.id)),
};

exports.requerimientos = {
  list: ok((req) => requerimientos.list(req.actor, q(req, ['versionId']))),
  get: ok((req) => requerimientos.get(req.actor, req.params.id)),
  create: created((req) => requerimientos.create(req.actor, V.requerimiento.create(conProyecto(req)))),
  update: ok((req) => requerimientos.update(req.actor, req.params.id, V.requerimiento.update(req.body))),
  revisar: ok((req) => requerimientos.revisar(req.actor, req.params.id, V.requerimiento.revision(req.body || {}))),
  remove: noContent((req) => requerimientos.remove(req.actor, req.params.id)),
};

exports.casos = {
  list: ok((req) => casos.list(req.actor, q(req, ['requerimientoId', 'versionId']))),
  get: ok((req) => casos.get(req.actor, req.params.id)),
  create: created((req) => casos.create(req.actor, V.caso.create(req.body))),
  update: ok((req) => casos.update(req.actor, req.params.id, V.caso.update(req.body))),
  remove: noContent((req) => casos.remove(req.actor, req.params.id)),
};

exports.ejecuciones = {
  list: ok((req) => ejecuciones.list(req.actor, q(req, ['casoPruebaId', 'versionId']))),
  get: ok((req) => ejecuciones.get(req.actor, req.params.id)),
  create: created((req) => ejecuciones.create(req.actor, V.ejecucion.create(req.body))),
};

// Imágenes (S3): se suben una a una y se sirven por la API, con sesión y permisos.
exports.imagenes = {
  subir: created((req) => imagenes.subir(req.actor, pid(req), req.imagen)),
  ver: async (req, res) => {
    const { tipo, bytes } = await imagenes.obtener(req.actor, req.params.id);
    res.set({ 'Content-Type': tipo, 'Cache-Control': 'private, max-age=86400', 'Content-Disposition': 'inline' }).send(bytes);
  },
};

exports.evidencias = {
  list: ok((req) => evidencias.list(req.actor, V.query(req.query, ['ejecucionId']).ejecucionId)),
  create: created((req) => evidencias.create(req.actor, V.evidencia.create(req.body))),
  remove: noContent((req) => evidencias.remove(req.actor, req.params.id)),
};

exports.defectos = {
  list: ok((req) => defectos.list(req.actor, q(req, ['estado', 'severidad', 'versionId', 'casoPruebaId']))),
  get: ok((req) => defectos.get(req.actor, req.params.id)),
  create: created((req) => defectos.create(req.actor, V.defecto.create(req.body))),
  update: ok((req) => defectos.update(req.actor, req.params.id, V.defecto.update(req.body))),
  remove: noContent((req) => defectos.remove(req.actor, req.params.id)),
  reprueba: created((req) => defectos.reprueba(req.actor, req.params.id, V.defecto.reprueba(req.body))),
};

// Importación desde un documento: solo lee y devuelve la vista previa (no guarda nada).
exports.importar = (tipo) => ok((req) => importador.leer(req.actor, pid(req), tipo, req.documento));

exports.validaciones = {
  columnas: ok((req) => validaciones.columnas(req.files)),
  comparar: created((req) => validaciones.comparar(req.actor, V.comparacion(conProyecto(req)), req.files)),
  list: ok((req) => validaciones.list(req.actor, pid(req))),
  get: ok((req) => validaciones.get(req.actor, req.params.id)),
  remove: noContent((req) => validaciones.remove(req.actor, req.params.id)),
};
