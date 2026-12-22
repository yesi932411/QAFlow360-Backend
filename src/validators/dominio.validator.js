'use strict';

// Validaciones de entrada de M02–M05. Cada función devuelve solo los campos permitidos.
const { validate } = require('../utils/validate');
const AppError = require('../utils/AppError');
const C = require('../utils/catalogos');
const { MAX_IMAGENES } = C;

const noVacio = (data) => {
  if (!Object.keys(data).length) throw AppError.badRequest('No hay campos para actualizar');
  return data;
};

exports.proyecto = {
  create: (b) => validate(b).only(['nombre', 'descripcion', 'responsableId'])
    .string('nombre', { required: true, min: 3, max: 100 })
    .string('descripcion', { max: 1000 })
    .id('responsableId')
    .result(),
  update: (b) => noVacio(validate(b).only(['nombre', 'descripcion', 'responsableId'])
    .string('nombre', { min: 3, max: 100 })
    .string('descripcion', { max: 1000 })
    .id('responsableId')
    .result()),
};

exports.miembro = {
  add: (b) => validate(b).only(['correo', 'rol', 'nombre', 'password'])
    .email('correo', { required: true })
    // Id de un rol del proyecto (admin_proyecto, qa, global o propio): el servicio lo resuelve.
    .rolId('rol', { required: true })
    // Solo si la cuenta no existe: el admin del proyecto la crea (rol global qa).
    .string('nombre', { min: 2, max: 100 })
    .password('password')
    .result(),
  update: (b) => validate(b).only(['rol']).rolId('rol', { required: true }).result(),
};

exports.version = {
  create: (b) => validate(b).only(['proyectoId', 'nombre', 'descripcion', 'estado', 'fechaObjetivo'])
    .id('proyectoId', { required: true })
    .string('nombre', { required: true, min: 1, max: 60 })
    .string('descripcion', { max: 1000 })
    .oneOf('estado', C.ESTADOS_VERSION)
    .isoDate('fechaObjetivo')
    .result(),
  update: (b) => noVacio(validate(b).only(['nombre', 'descripcion', 'estado', 'fechaObjetivo'])
    .string('nombre', { min: 1, max: 60 })
    .string('descripcion', { max: 1000 })
    .oneOf('estado', C.ESTADOS_VERSION)
    .isoDate('fechaObjetivo', { allowNull: true })
    .result()),
};

const HU_CAMPOS = ['titulo', 'historia', 'criterios', 'prioridad', 'versionId'];
exports.requerimiento = {
  // El auditor (no la validación) señala historia o criterios vacíos: RF03.
  create: (b) => validate(b).only(['proyectoId', ...HU_CAMPOS])
    .id('proyectoId', { required: true })
    .string('titulo', { required: true, min: 3, max: 150 })
    .string('historia', { max: 2000 })
    .stringArray('criterios')
    .oneOf('prioridad', C.PRIORIDADES)
    .id('versionId', { allowNull: true })
    .result(),
  update: (b) => noVacio(validate(b).only(HU_CAMPOS)
    .string('titulo', { min: 3, max: 150 })
    .string('historia', { max: 2000 })
    .stringArray('criterios')
    .oneOf('prioridad', C.PRIORIDADES, { allowNull: true })
    .id('versionId', { allowNull: true })
    .result()),
  revision: (b) => validate(b).only(['comentario']).string('comentario', { max: 500 }).result(),
};

const CASO_CAMPOS = ['titulo', 'precondiciones', 'pasos', 'resultadoEsperado', 'prioridad'];
exports.caso = {
  // RF04: caso asociado a una HU válida, con pasos y resultado esperado.
  create: (b) => validate(b).only(['requerimientoId', ...CASO_CAMPOS])
    .id('requerimientoId', { required: true })
    .string('titulo', { required: true, min: 3, max: 150 })
    .string('precondiciones', { max: 1000 })
    .pasos('pasos', { required: true })
    .string('resultadoEsperado', { required: true, max: 1000 })
    .oneOf('prioridad', C.PRIORIDADES)
    .result(),
  update: (b) => noVacio(validate(b).only(CASO_CAMPOS)
    .string('titulo', { min: 3, max: 150 })
    .string('precondiciones', { max: 1000 })
    .pasos('pasos')
    .string('resultadoEsperado', { max: 1000 })
    .oneOf('prioridad', C.PRIORIDADES)
    .result()),
};

exports.ejecucion = {
  create: (b) => validate(b).only(['casoPruebaId', 'versionId', 'resultado', 'fecha', 'observaciones', 'evidencia', 'imagenes'])
    .id('casoPruebaId', { required: true })
    .id('versionId', { required: true })
    .oneOf('resultado', C.RESULTADOS, { required: true })
    .isoDate('fecha')
    .string('observaciones', { max: 2000 })
    // Evidencia textual básica en el mismo registro (opcional).
    .string('evidencia', { max: 5000 })
    // Imágenes pegadas (ids de POST /imagenes): quedan como evidencias de la ejecución.
    .idArray('imagenes', { maxItems: MAX_IMAGENES })
    .result(),
};

exports.evidencia = {
  create: (b) => {
    const data = validate(b).only(['ejecucionId', 'tipo', 'contenido'])
      .id('ejecucionId', { required: true })
      .oneOf('tipo', C.TIPOS_EVIDENCIA, { required: true })
      .string('contenido', { required: true, max: 5000 })
      .result();
    if (data.tipo === 'enlace') validate({ contenido: data.contenido }).url('contenido', { required: true }).result();
    if (data.tipo === 'imagen') validate({ contenido: data.contenido }).idArray('contenido').result();
    return data;
  },
};

exports.defecto = {
  create: (b) => validate(b).only(['ejecucionId', 'titulo', 'descripcion', 'severidad', 'prioridad', 'imagenes'])
    .id('ejecucionId', { required: true })
    .string('titulo', { required: true, min: 3, max: 150 })
    .string('descripcion', { max: 3000 })
    .oneOf('severidad', C.SEVERIDADES, { required: true })
    .oneOf('prioridad', C.PRIORIDADES, { required: true })
    .idArray('imagenes', { maxItems: MAX_IMAGENES })
    .result(),
  update: (b) => noVacio(validate(b).only(['titulo', 'descripcion', 'severidad', 'prioridad', 'estado', 'comentario', 'imagenes'])
    .string('titulo', { min: 3, max: 150 })
    .string('descripcion', { max: 3000 })
    .oneOf('severidad', C.SEVERIDADES)
    .oneOf('prioridad', C.PRIORIDADES)
    .oneOf('estado', C.ESTADOS_DEFECTO)
    .string('comentario', { max: 500 })
    .idArray('imagenes', { maxItems: MAX_IMAGENES })
    .result()),
  // Reprueba desde el defecto resuelto (la versión es opcional: por defecto, la del defecto).
  reprueba: (b) => validate(b).only(['resultado', 'versionId', 'observaciones', 'evidencia', 'imagenes'])
    .oneOf('resultado', ['aprobado', 'fallido'], { required: true })
    .id('versionId')
    .string('observaciones', { max: 2000 })
    .string('evidencia', { max: 5000 })
    .idArray('imagenes', { maxItems: MAX_IMAGENES })
    .result(),
};

exports.comparacion = (b) => validate(b).only(['proyectoId', 'clave', 'casoPruebaId'])
  .id('proyectoId', { required: true })
  .string('clave', { required: true, max: 100 })
  .id('casoPruebaId')
  .result();

exports.query = (q, campos) => {
  const out = {};
  campos.forEach((c) => {
    if (typeof q[c] === 'string' && q[c].trim()) out[c] = q[c].trim();
  });
  return out;
};
