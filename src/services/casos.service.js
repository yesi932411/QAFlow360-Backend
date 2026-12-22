'use strict';

const crypto = require('node:crypto');
const repos = require('../repositories');
const { requireProyecto, requireRecurso } = require('./access.service');

// Los casos también los listan quienes asocian una validación de Excel a un caso.
const LEER = ['casos:ver', 'validaciones:comparar'];
const codigos = require('./codigos.service');
const AppError = require('../utils/AppError');

const now = () => new Date().toISOString();
const numero = (c) => Number(String(c.codigo).split('-')[1]);

// Última ejecución por caso (opcionalmente solo de una versión).
exports.ultimasPorCaso = (ejecuciones, versionId) => {
  const ultima = {};
  ejecuciones
    .filter((e) => !versionId || e.versionId === versionId)
    .forEach((e) => {
      const prev = ultima[e.casoPruebaId];
      if (!prev || e.fecha > prev.fecha || (e.fecha === prev.fecha && e.creadoEn > prev.creadoEn)) ultima[e.casoPruebaId] = e;
    });
  return ultima;
};

// Pendiente de reprueba: la última ejecución no fue aprobada, hay defectos ya resueltos y
// ninguno sigue abierto. La ejecución fallida se conserva tal cual (historial, RF04).
exports.pendienteReprueba = (ultima, defectosCaso) => Boolean(ultima && ultima.resultado !== 'aprobado'
  && defectosCaso.some((d) => d.estado === 'resuelto')
  && !defectosCaso.some((d) => d.estado === 'abierto' || d.estado === 'en_progreso'));

exports.list = async (user, { proyectoId, requerimientoId, versionId }) => {
  let pid = proyectoId;
  if (requerimientoId) pid = (await requireRecurso(user, repos.requerimientos, requerimientoId, LEER)).item.proyectoId;
  else await requireProyecto(user, proyectoId, LEER);

  const [casos, ejecuciones, hus, defectos] = await Promise.all([
    requerimientoId ? repos.casos.findBy('requerimientoId', requerimientoId) : repos.casos.findBy('proyectoId', pid),
    repos.ejecuciones.findBy('proyectoId', pid),
    repos.requerimientos.findBy('proyectoId', pid),
    repos.defectos.findBy('proyectoId', pid),
  ]);
  const ultimas = exports.ultimasPorCaso(ejecuciones, versionId);
  const huPor = Object.fromEntries(hus.map((h) => [h.id, { id: h.id, codigo: h.codigo, titulo: h.titulo }]));
  return casos.sort((a, b) => numero(a) - numero(b)).map((c) => ({
    ...c,
    requerimiento: huPor[c.requerimientoId] || null,
    ultimaEjecucion: ultimas[c.id] || null,
    pendienteReprueba: exports.pendienteReprueba(ultimas[c.id], defectos.filter((d) => d.casoPruebaId === c.id)),
    totalEjecuciones: ejecuciones.filter((e) => e.casoPruebaId === c.id).length,
  }));
};

exports.get = async (user, id) => {
  const { item } = await requireRecurso(user, repos.casos, id, LEER);
  const [hu, ejecuciones, defectos] = await Promise.all([
    repos.requerimientos.get(item.requerimientoId),
    repos.ejecuciones.findBy('casoPruebaId', id),
    repos.defectos.findBy('casoPruebaId', id),
  ]);
  return {
    ...item,
    requerimiento: hu ? { id: hu.id, codigo: hu.codigo, titulo: hu.titulo } : null,
    pendienteReprueba: exports.pendienteReprueba(exports.ultimasPorCaso(ejecuciones)[id], defectos),
    ejecuciones: ejecuciones.sort((a, b) => b.fecha.localeCompare(a.fecha)),
  };
};

// RF04: el caso se asocia a una HU válida; el proyecto se toma de la HU.
exports.create = async (user, data) => {
  const hu = await repos.requerimientos.get(data.requerimientoId);
  if (!hu) throw AppError.badRequest('Datos inválidos', [{ campo: 'requerimientoId', mensaje: 'La historia de usuario no existe' }]);
  await requireProyecto(user, hu.proyectoId, 'casos:crear');
  const t = now();
  return repos.casos.put({
    id: crypto.randomUUID(),
    proyectoId: hu.proyectoId,
    requerimientoId: hu.id,
    codigo: await codigos.siguiente(hu.proyectoId, 'cp'),
    titulo: data.titulo,
    precondiciones: data.precondiciones || '',
    pasos: data.pasos,
    resultadoEsperado: data.resultadoEsperado,
    prioridad: data.prioridad || 'media',
    creadoPor: user.sub,
    creadoEn: t,
    actualizadoEn: t,
  });
};

exports.update = async (user, id, data) => {
  await requireRecurso(user, repos.casos, id, 'casos:editar');
  if (data.pasos && !data.pasos.length) throw AppError.badRequest('Datos inválidos', [{ campo: 'pasos', mensaje: 'Debe tener al menos un paso' }]);
  return repos.casos.update(id, { ...data, actualizadoEn: now() });
};

// DELETE protegido: un caso con ejecuciones conserva su historial (409).
exports.remove = async (user, id) => {
  await requireRecurso(user, repos.casos, id, 'casos:eliminar');
  if (await repos.ejecuciones.existsBy('casoPruebaId', id)) throw AppError.conflict('El caso tiene ejecuciones registradas');
  await repos.casos.remove(id);
};
