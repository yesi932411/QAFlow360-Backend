'use strict';

const crypto = require('node:crypto');
const repos = require('../repositories');
const { requireProyecto, requireRecurso } = require('./access.service');
const versiones = require('./versiones.service');
const codigos = require('./codigos.service');
const imagenes = require('./imagenes.service');
const AppError = require('../utils/AppError');

const now = () => new Date().toISOString();
const numero = (x) => Number(String(x.codigo).split('-')[1]);
const autor = (user) => ({ id: user.sub, nombre: user.nombre });

exports.list = async (user, { proyectoId, casoPruebaId, versionId }) => {
  let pid = proyectoId;
  if (casoPruebaId) pid = (await requireRecurso(user, repos.casos, casoPruebaId, 'casos:ver')).item.proyectoId;
  else await requireProyecto(user, proyectoId, 'casos:ver');
  const items = casoPruebaId
    ? await repos.ejecuciones.findBy('casoPruebaId', casoPruebaId)
    : await repos.ejecuciones.findBy('proyectoId', pid);
  return items.filter((e) => !versionId || e.versionId === versionId).sort((a, b) => numero(b) - numero(a));
};

exports.get = async (user, id) => {
  const { item } = await requireRecurso(user, repos.ejecuciones, id, 'casos:ver');
  const [evidencias, defectos, caso] = await Promise.all([
    repos.evidencias.findBy('ejecucionId', id),
    repos.defectos.findBy('ejecucionId', id),
    repos.casos.get(item.casoPruebaId),
  ]);
  return {
    ...item,
    caso: caso ? { id: caso.id, codigo: caso.codigo, titulo: caso.titulo } : null,
    evidencias: evidencias.sort((a, b) => a.creadoEn.localeCompare(b.creadoEn)),
    defectos,
  };
};

// RF04: cada ejecución es un registro nuevo (las reprubas conservan el historial).
// Si una reprueba sale aprobada, los defectos "resuelto" del caso se cierran solos.
exports.create = async (user, data) => {
  const caso = await repos.casos.get(data.casoPruebaId);
  if (!caso) throw AppError.badRequest('Datos inválidos', [{ campo: 'casoPruebaId', mensaje: 'El caso de prueba no existe' }]);
  await requireProyecto(user, caso.proyectoId, 'ejecuciones:registrar');
  await versiones.assertDelProyecto(data.versionId, caso.proyectoId);
  const idsImagenes = await imagenes.asegurar(data.imagenes, caso.proyectoId);

  const t = now();
  const ejecucion = await repos.ejecuciones.put({
    id: crypto.randomUUID(),
    proyectoId: caso.proyectoId,
    casoPruebaId: caso.id,
    requerimientoId: caso.requerimientoId,
    versionId: data.versionId,
    codigo: await codigos.siguiente(caso.proyectoId, 'ej'),
    resultado: data.resultado,
    fecha: data.fecha || t,
    observaciones: data.observaciones || '',
    ejecutadoPor: autor(user),
    creadoEn: t,
  });

  // Evidencias del mismo registro: el texto y las imágenes pegadas en el formulario.
  const evidencias = [
    ...(data.evidencia ? [{ tipo: 'texto', contenido: data.evidencia }] : []),
    ...idsImagenes.map((id) => ({ tipo: 'imagen', contenido: id })),
  ];
  await Promise.all(evidencias.map((ev) => repos.evidencias.put({
    id: crypto.randomUUID(),
    proyectoId: caso.proyectoId,
    ejecucionId: ejecucion.id,
    ...ev,
    creadoPor: autor(user),
    creadoEn: t,
  })));

  let defectosCerrados = [];
  if (data.resultado === 'aprobado') {
    const resueltos = (await repos.defectos.findBy('casoPruebaId', caso.id)).filter((d) => d.estado === 'resuelto');
    defectosCerrados = await Promise.all(resueltos.map((d) => repos.defectos.update(d.id, {
      estado: 'cerrado',
      actualizadoEn: t,
      historial: [...(d.historial || []), {
        de: 'resuelto', a: 'cerrado', fecha: t, por: autor(user),
        comentario: `Cerrado automáticamente: la reprueba ${ejecucion.codigo} fue aprobada`,
      }],
    })));
  }
  return { ...ejecucion, defectosCerrados: defectosCerrados.map((d) => ({ id: d.id, codigo: d.codigo })) };
};
