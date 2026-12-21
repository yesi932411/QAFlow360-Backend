'use strict';

const crypto = require('node:crypto');
const repos = require('../repositories');
const { requireProyecto, requireRecurso, SOLO_ADMIN_PROYECTO } = require('./access.service');
const codigos = require('./codigos.service');
const AppError = require('../utils/AppError');
const { TRANSICIONES_DEFECTO } = require('../utils/catalogos');

const now = () => new Date().toISOString();
const numero = (x) => Number(String(x.codigo).split('-')[1]);
const autor = (user) => ({ id: user.sub, nombre: user.nombre });
const RANGO_SEVERIDAD = { critica: 0, alta: 1, media: 2, baja: 3 };

exports.list = async (user, { proyectoId, estado, severidad, versionId, casoPruebaId }) => {
  await requireProyecto(user, proyectoId);
  const items = await repos.defectos.findBy('proyectoId', proyectoId);
  return items
    .filter((d) => (!estado || d.estado === estado) && (!severidad || d.severidad === severidad)
      && (!versionId || d.versionId === versionId) && (!casoPruebaId || d.casoPruebaId === casoPruebaId))
    .sort((a, b) => (RANGO_SEVERIDAD[a.severidad] - RANGO_SEVERIDAD[b.severidad]) || (numero(b) - numero(a)));
};

exports.get = async (user, id) => {
  const { item } = await requireRecurso(user, repos.defectos, id);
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
  await requireProyecto(user, ejecucion.proyectoId);
  if (ejecucion.resultado === 'aprobado') {
    throw AppError.badRequest('Datos inválidos', [{ campo: 'ejecucionId', mensaje: 'Solo se registran defectos sobre ejecuciones fallidas o bloqueadas' }]);
  }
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
    estado: 'abierto',
    historial: [{ de: null, a: 'abierto', fecha: t, por: autor(user), comentario: 'Defecto registrado' }],
    reportadoPor: autor(user),
    creadoEn: t,
    actualizadoEn: t,
  });
};

// El cambio de estado sigue el flujo de ADR-005 y queda en el historial.
exports.update = async (user, id, { estado, comentario, ...campos }) => {
  const { item } = await requireRecurso(user, repos.defectos, id);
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

exports.remove = async (user, id) => {
  await requireRecurso(user, repos.defectos, id, SOLO_ADMIN_PROYECTO);
  await repos.defectos.remove(id);
};
