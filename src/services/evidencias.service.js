'use strict';

const crypto = require('node:crypto');
const repos = require('../repositories');
const { requireRecurso } = require('./access.service');
const imagenes = require('./imagenes.service');

exports.list = async (user, ejecucionId) => {
  await requireRecurso(user, repos.ejecuciones, ejecucionId, 'casos:ver');
  return (await repos.evidencias.findBy('ejecucionId', ejecucionId)).sort((a, b) => a.creadoEn.localeCompare(b.creadoEn));
};

exports.create = async (user, data) => {
  const { item: ejecucion } = await requireRecurso(user, repos.ejecuciones, data.ejecucionId, 'evidencias:agregar');
  // Evidencia de imagen: el contenido es el id de una imagen ya subida al proyecto.
  if (data.tipo === 'imagen') await imagenes.asegurar([data.contenido], ejecucion.proyectoId);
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
  const { item } = await requireRecurso(user, repos.evidencias, id, 'evidencias:eliminar');
  await repos.evidencias.remove(id);
  if (item.tipo === 'imagen') await imagenes.eliminar(item.contenido);
};
