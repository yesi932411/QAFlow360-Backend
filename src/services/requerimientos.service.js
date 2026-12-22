'use strict';

const crypto = require('node:crypto');
const repos = require('../repositories');
const { requireProyecto, requireRecurso } = require('./access.service');

// Las historias también las leen quienes diseñan casos (la HU de cada caso).
const LEER = ['historias:ver', 'casos:ver'];
const { auditar } = require('./auditor.service');
const versiones = require('./versiones.service');
const codigos = require('./codigos.service');
const AppError = require('../utils/AppError');

const now = () => new Date().toISOString();

// Cada respuesta incluye el resultado del auditor y si el QA ya revisó los hallazgos.
const conAuditoria = (hu) => ({ ...hu, auditoria: { ...auditar(hu), ...(hu.revision || { revisada: false }) } });

const ordenar = (a, b) => (Number(a.codigo.split('-')[1]) - Number(b.codigo.split('-')[1]));

exports.list = async (user, { proyectoId, versionId }) => {
  await requireProyecto(user, proyectoId, LEER);
  const items = await repos.requerimientos.findBy('proyectoId', proyectoId);
  return items.filter((h) => !versionId || h.versionId === versionId).sort(ordenar).map(conAuditoria);
};

exports.get = async (user, id) => conAuditoria((await requireRecurso(user, repos.requerimientos, id, LEER)).item);

exports.create = async (user, data) => {
  await requireProyecto(user, data.proyectoId, 'historias:crear');
  if (data.versionId) await versiones.assertDelProyecto(data.versionId, data.proyectoId);
  const t = now();
  const hu = await repos.requerimientos.put({
    id: crypto.randomUUID(),
    proyectoId: data.proyectoId,
    codigo: await codigos.siguiente(data.proyectoId, 'hu'),
    titulo: data.titulo,
    historia: data.historia || '',
    criterios: data.criterios || [],
    ...(data.prioridad ? { prioridad: data.prioridad } : {}),
    ...(data.versionId ? { versionId: data.versionId } : {}),
    creadoPor: user.sub,
    creadoEn: t,
    actualizadoEn: t,
  });
  return conAuditoria(hu);
};

exports.update = async (user, id, data) => {
  const { item } = await requireRecurso(user, repos.requerimientos, id, 'historias:editar');
  if (data.versionId) await versiones.assertDelProyecto(data.versionId, item.proyectoId);
  // Si cambia el contenido auditado, la revisión anterior deja de valer.
  const cambiaContenido = ['titulo', 'historia', 'criterios', 'versionId', 'prioridad'].some((k) => data[k] !== undefined);
  return conAuditoria(await repos.requerimientos.update(id, {
    ...data,
    ...(cambiaContenido ? { revision: null } : {}),
    actualizadoEn: now(),
  }));
};

// El QA marca como revisados los hallazgos del auditor (RF03).
exports.revisar = async (user, id, { comentario }) => {
  const { item } = await requireRecurso(user, repos.requerimientos, id, 'historias:revisar');
  const { hallazgos } = auditar(item);
  return conAuditoria(await repos.requerimientos.update(id, {
    revision: {
      revisada: true,
      revisadoPor: user.sub,
      revisadoPorNombre: user.nombre,
      revisadoEn: now(),
      hallazgosAlRevisar: hallazgos.length,
      ...(comentario ? { comentario } : {}),
    },
  }));
};

exports.remove = async (user, id) => {
  await requireRecurso(user, repos.requerimientos, id, 'historias:eliminar');
  if (await repos.casos.existsBy('requerimientoId', id)) throw AppError.conflict('La historia tiene casos de prueba asociados');
  await repos.requerimientos.remove(id);
};
