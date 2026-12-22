'use strict';

// Catálogos del dominio (ADR-005). Un solo lugar para backend, validaciones y pruebas.
const SEVERIDADES = ['critica', 'alta', 'media', 'baja'];
const PRIORIDADES = ['alta', 'media', 'baja'];
const RESULTADOS = ['aprobado', 'fallido', 'bloqueado'];
// Una ejecución "finalizada" (indicador de avance) es la que tiene veredicto.
const RESULTADOS_FINALIZADOS = ['aprobado', 'fallido'];
const ESTADOS_VERSION = ['planificada', 'en_pruebas', 'liberada'];
const ESTADOS_DEFECTO = ['abierto', 'en_progreso', 'resuelto', 'cerrado', 'rechazado'];
// "Abierto" para el Quality Gate: todo lo que no está verificado como cerrado o descartado.
const ESTADOS_DEFECTO_ABIERTOS = ['abierto', 'en_progreso', 'resuelto'];
const TRANSICIONES_DEFECTO = {
  abierto: ['en_progreso', 'resuelto', 'rechazado'],
  en_progreso: ['abierto', 'resuelto', 'rechazado'],
  resuelto: ['cerrado', 'abierto'],
  cerrado: ['abierto'],
  rechazado: ['abierto'],
};
const TIPOS_EVIDENCIA = ['texto', 'enlace', 'imagen'];
// Imágenes por registro (ejecución, defecto o reprueba).
const MAX_IMAGENES = 10;

module.exports = {
  SEVERIDADES,
  PRIORIDADES,
  RESULTADOS,
  RESULTADOS_FINALIZADOS,
  ESTADOS_VERSION,
  ESTADOS_DEFECTO,
  ESTADOS_DEFECTO_ABIERTOS,
  TRANSICIONES_DEFECTO,
  TIPOS_EVIDENCIA,
  MAX_IMAGENES,
};
