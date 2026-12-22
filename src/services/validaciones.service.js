'use strict';

const crypto = require('node:crypto');
const repos = require('../repositories');
const { requireProyecto, requireRecurso } = require('./access.service');
const codigos = require('./codigos.service');
const comparador = require('./comparador.service');
const AppError = require('../utils/AppError');

const numero = (x) => Number(String(x.codigo).split('-')[1]);
const archivo = (f) => ({ nombre: f.originalname, bytes: f.size });

// Paso 1 de la pantalla: leer encabezados para elegir la columna clave.
exports.columnas = async (files) => {
  const [a, b] = await Promise.all([
    comparador.leer(files.archivoA[0].buffer, 'archivoA'),
    comparador.leer(files.archivoB[0].buffer, 'archivoB'),
  ]);
  return {
    archivoA: { ...archivo(files.archivoA[0]), hoja: a.hoja, filas: a.filas.length, columnas: a.columnas },
    archivoB: { ...archivo(files.archivoB[0]), hoja: b.hoja, filas: b.filas.length, columnas: b.columnas },
    comunes: a.columnas.filter((c) => b.columnas.includes(c)),
  };
};

// RF06: compara y guarda el resumen como evidencia de la validación (los archivos no se guardan).
exports.comparar = async (user, { proyectoId, clave, casoPruebaId }, files) => {
  await requireProyecto(user, proyectoId, 'validaciones:comparar');
  if (casoPruebaId) {
    const caso = await repos.casos.get(casoPruebaId);
    if (!caso || caso.proyectoId !== proyectoId) {
      throw AppError.badRequest('Datos inválidos', [{ campo: 'casoPruebaId', mensaje: 'El caso no existe en este proyecto' }]);
    }
  }
  const [a, b] = await Promise.all([
    comparador.leer(files.archivoA[0].buffer, 'archivoA'),
    comparador.leer(files.archivoB[0].buffer, 'archivoB'),
  ]);
  const resultado = comparador.comparar(a, b, clave);
  return repos.validaciones.put({
    id: crypto.randomUUID(),
    proyectoId,
    ...(casoPruebaId ? { casoPruebaId } : {}),
    codigo: await codigos.siguiente(proyectoId, 'val'),
    archivoA: { ...archivo(files.archivoA[0]), hoja: a.hoja },
    archivoB: { ...archivo(files.archivoB[0]), hoja: b.hoja },
    ...resultado,
    ejecutadoPor: { id: user.sub, nombre: user.nombre },
    creadoEn: new Date().toISOString(),
  });
};

// El historial devuelve solo el resumen; el detalle se pide por id.
exports.list = async (user, proyectoId) => {
  await requireProyecto(user, proyectoId, 'validaciones:ver');
  return (await repos.validaciones.findBy('proyectoId', proyectoId))
    .sort((x, y) => numero(y) - numero(x))
    .map(({ detalle, ...rest }) => rest);
};

exports.get = async (user, id) => (await requireRecurso(user, repos.validaciones, id, 'validaciones:ver')).item;

exports.remove = async (user, id) => {
  await requireRecurso(user, repos.validaciones, id, 'validaciones:eliminar');
  await repos.validaciones.remove(id);
};
