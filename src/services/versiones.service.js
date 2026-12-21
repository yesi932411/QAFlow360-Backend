'use strict';

const crypto = require('node:crypto');
const repos = require('../repositories');
const { requireProyecto, requireRecurso, SOLO_ADMIN_PROYECTO } = require('./access.service');
const AppError = require('../utils/AppError');

const now = () => new Date().toISOString();

exports.list = async (user, proyectoId) => {
  await requireProyecto(user, proyectoId);
  return (await repos.versiones.findBy('proyectoId', proyectoId)).sort((a, b) => a.creadoEn.localeCompare(b.creadoEn));
};

exports.get = async (user, id) => (await requireRecurso(user, repos.versiones, id)).item;

exports.create = async (user, data) => {
  await requireProyecto(user, data.proyectoId, SOLO_ADMIN_PROYECTO);
  const t = now();
  return repos.versiones.put({
    id: crypto.randomUUID(),
    proyectoId: data.proyectoId,
    nombre: data.nombre,
    descripcion: data.descripcion || '',
    estado: data.estado || 'planificada',
    ...(data.fechaObjetivo ? { fechaObjetivo: data.fechaObjetivo } : {}),
    creadoPor: user.sub,
    creadoEn: t,
    actualizadoEn: t,
  });
};

exports.update = async (user, id, data) => {
  await requireRecurso(user, repos.versiones, id, SOLO_ADMIN_PROYECTO);
  return repos.versiones.update(id, { ...data, actualizadoEn: now() });
};

exports.remove = async (user, id) => {
  await requireRecurso(user, repos.versiones, id, SOLO_ADMIN_PROYECTO);
  const [conEjecuciones, conHistorias] = await Promise.all([
    repos.ejecuciones.existsBy('versionId', id),
    repos.requerimientos.existsBy('versionId', id),
  ]);
  if (conEjecuciones || conHistorias) throw AppError.conflict('La versión tiene historias o ejecuciones asociadas');
  await repos.versiones.remove(id);
};

// Valida que una versión exista y pertenezca al proyecto indicado.
exports.assertDelProyecto = async (versionId, proyectoId, campo = 'versionId') => {
  const v = await repos.versiones.get(versionId);
  if (!v || v.proyectoId !== proyectoId) {
    throw AppError.badRequest('Datos inválidos', [{ campo, mensaje: 'La versión no existe en este proyecto' }]);
  }
  return v;
};
