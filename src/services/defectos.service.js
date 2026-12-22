'use strict';

const crypto = require('node:crypto');
const repos = require('../repositories');
const { requireProyecto, requireRecurso, exigir } = require('./access.service');
const codigos = require('./codigos.service');
const imagenes = require('./imagenes.service');
const ejecuciones = require('./ejecuciones.service');
const AppError = require('../utils/AppError');
const { TRANSICIONES_DEFECTO } = require('../utils/catalogos');

const now = () => new Date().toISOString();
const numero = (x) => Number(String(x.codigo).split('-')[1]);
const autor = (user) => ({ id: user.sub, nombre: user.nombre });
const RANGO_SEVERIDAD = { critica: 0, alta: 1, media: 2, baja: 3 };

exports.list = async (user, { proyectoId, estado, severidad, versionId, casoPruebaId }) => {
  await requireProyecto(user, proyectoId, 'defectos:ver');
  const items = await repos.defectos.findBy('proyectoId', proyectoId);
  return items
    .filter((d) => (!estado || d.estado === estado) && (!severidad || d.severidad === severidad)
      && (!versionId || d.versionId === versionId) && (!casoPruebaId || d.casoPruebaId === casoPruebaId))
    .sort((a, b) => (RANGO_SEVERIDAD[a.severidad] - RANGO_SEVERIDAD[b.severidad]) || (numero(b) - numero(a)));
};

exports.get = async (user, id) => {
  const { item } = await requireRecurso(user, repos.defectos, id, 'defectos:ver');
  const [ejecucion, caso] = await Promise.all([repos.ejecuciones.get(item.ejecucionId), repos.casos.get(item.casoPruebaId)]);
  return {
    ...item,
    ejecucion: ejecucion ? { id: ejecucion.id, codigo: ejecucion.codigo, resultado: ejecucion.resultado, fecha: ejecucion.fecha } : null,
    caso: caso ? { id: caso.id, codigo: caso.codigo, titulo: caso.titulo } : null,
  };
};

// RF05: el defecto nace de una ejecución fallida o bloqueada, con severidad y prioridad.
exports.create = async (user, data) => {
  const ejecucion = await repos.ejecuciones.get(data.ejecucionId);
  if (!ejecucion) throw AppError.badRequest('Datos inválidos', [{ campo: 'ejecucionId', mensaje: 'La ejecución no existe' }]);
  await requireProyecto(user, ejecucion.proyectoId, 'defectos:crear');
  if (ejecucion.resultado === 'aprobado') {
    throw AppError.badRequest('Datos inválidos', [{ campo: 'ejecucionId', mensaje: 'Solo se registran defectos sobre ejecuciones fallidas o bloqueadas' }]);
  }
  const idsImagenes = await imagenes.asegurar(data.imagenes, ejecucion.proyectoId);
  const t = now();
  return repos.defectos.put({
    id: crypto.randomUUID(),
    proyectoId: ejecucion.proyectoId,
    ejecucionId: ejecucion.id,
    casoPruebaId: ejecucion.casoPruebaId,
    requerimientoId: ejecucion.requerimientoId,
    versionId: ejecucion.versionId,
    codigo: await codigos.siguiente(ejecucion.proyectoId, 'def'),
    titulo: data.titulo,
    descripcion: data.descripcion || '',
    severidad: data.severidad,
    prioridad: data.prioridad,
    imagenes: idsImagenes,
    estado: 'abierto',
    historial: [{ de: null, a: 'abierto', fecha: t, por: autor(user), comentario: 'Defecto registrado' }],
    reportadoPor: autor(user),
    creadoEn: t,
    actualizadoEn: t,
  });
};

// El cambio de estado sigue el flujo de ADR-005 y queda en el historial.
exports.update = async (user, id, { estado, comentario, ...campos }) => {
  const acceso = await requireRecurso(user, repos.defectos, id, 'defectos:ver');
  const { item } = acceso;
  // El permiso depende de lo que cambia: estado, datos del defecto o solo un comentario.
  const cambiaEstado = Boolean(estado && estado !== item.estado);
  if (cambiaEstado) exigir(acceso, 'defectos:cambiar_estado');
  if (Object.values(campos).some((v) => v !== undefined)) exigir(acceso, 'defectos:editar');
  if (!cambiaEstado && comentario) exigir(acceso, 'defectos:comentar');
  if (campos.imagenes) campos.imagenes = await imagenes.asegurar(campos.imagenes, item.proyectoId);
  const t = now();
  const cambios = { ...campos, actualizadoEn: t };
  if (estado && estado !== item.estado) {
    const permitidos = TRANSICIONES_DEFECTO[item.estado] || [];
    if (!permitidos.includes(estado)) {
      throw AppError.conflict(`No se puede pasar de "${item.estado}" a "${estado}"`, { permitidos });
    }
    cambios.estado = estado;
    cambios.historial = [...(item.historial || []), { de: item.estado, a: estado, fecha: t, por: autor(user), ...(comentario ? { comentario } : {}) }];
  } else if (comentario) {
    cambios.historial = [...(item.historial || []), { de: item.estado, a: item.estado, fecha: t, por: autor(user), comentario }];
  }
  return repos.defectos.update(id, cambios);
};

// Reprueba desde el defecto resuelto: registra una ejecución nueva del caso.
// Aprobada → el defecto se cierra (lo hace ejecuciones.create); fallida → se reabre.
exports.reprueba = async (user, id, data) => {
  const { item } = await requireRecurso(user, repos.defectos, id, 'ejecuciones:registrar');
  if (item.estado !== 'resuelto') {
    throw AppError.conflict('Solo se registra la reprueba de un defecto resuelto', { estado: item.estado });
  }
  const ejecucion = await ejecuciones.create(user, {
    casoPruebaId: item.casoPruebaId,
    versionId: data.versionId || item.versionId,
    resultado: data.resultado,
    observaciones: data.observaciones,
    evidencia: data.evidencia,
    imagenes: data.imagenes,
  });
  if (data.resultado === 'fallido') {
    const t = now();
    await repos.defectos.update(id, {
      estado: 'abierto',
      actualizadoEn: t,
      historial: [...(item.historial || []), {
        de: 'resuelto', a: 'abierto', fecha: t, por: autor(user),
        comentario: `Reabierto: la reprueba ${ejecucion.codigo} falló`,
      }],
    });
  }
  return { ejecucion, defecto: await exports.get(user, id) };
};

exports.remove = async (user, id) => {
  await requireRecurso(user, repos.defectos, id, 'defectos:eliminar');
  await repos.defectos.remove(id);
};
