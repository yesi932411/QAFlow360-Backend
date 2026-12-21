'use strict';

const crypto = require('node:crypto');
const repos = require('../repositories');
const { requireRecurso, SOLO_ADMIN_PROYECTO } = require('./access.service');

exports.list = async (user, ejecucionId) => {
  await requireRecurso(user, repos.ejecuciones, ejecucionId);
  return (await repos.evidencias.findBy('ejecucionId', ejecucionId)).sort((a, b) => a.creadoEn.localeCompare(b.creadoEn));
};

exports.create = async (user, data) => {
  const { item: ejecucion } = await requireRecurso(user, repos.ejecuciones, data.ejecucionId);
  return repos.evidencias.put({
    id: crypto.randomUUID(),
    proyectoId: ejecucion.proyectoId,
    ejecucionId: ejecucion.id,
    tipo: data.tipo,
    contenido: data.contenido,
    creadoPor: { id: user.sub, nombre: user.nombre },
    creadoEn: new Date().toISOString(),
  });
};

exports.remove = async (user, id) => {
  await requireRecurso(user, repos.evidencias, id, SOLO_ADMIN_PROYECTO);
  await repos.evidencias.remove(id);
};
