'use strict';

// RBAC por proyecto (ADR-006): cada miembro tiene un rol y cada rol, un conjunto de permisos
// "modulo:accion". El catálogo NO se escribe aquí: lo declaran las rutas del tenant
// (middlewares/permiso.js) y la sincronización lo guarda en la tabla Permisos
// (services/permisos.service.js, npm run permisos:sync).
//   admin_proyecto  rol del sistema, fijo: todos los permisos del catálogo.
//   qa              rol del sistema; sus permisos los edita el admin de plataforma.
//   roles nuevos    globales (los crea el admin de plataforma) o de un proyecto (con tope).

// Nombre visible de cada módulo y orden en que se muestran.
const MODULOS = {
  historias: 'Historias de usuario',
  versiones: 'Versiones',
  casos: 'Casos de prueba',
  ejecuciones: 'Ejecuciones',
  evidencias: 'Evidencias',
  defectos: 'Defectos',
  validaciones: 'Comparación Excel',
  trazabilidad: 'Trazabilidad e indicadores',
  proyecto: 'Proyecto',
  miembros: 'Miembros',
  roles: 'Roles',
};

// Permisos del rol QA mientras el admin de plataforma no los cambie (lo que hacía antes del RBAC).
// Solo cuentan los que existan en el catálogo sincronizado.
const QA_POR_DEFECTO = [
  'historias:ver', 'historias:crear', 'historias:editar', 'historias:revisar',
  'casos:ver', 'casos:crear', 'casos:editar',
  'ejecuciones:registrar', 'evidencias:agregar',
  'defectos:ver', 'defectos:crear', 'defectos:editar', 'defectos:cambiar_estado', 'defectos:comentar',
  'validaciones:ver', 'validaciones:comparar',
  'trazabilidad:ver',
];

// Lo que puede el admin de plataforma dentro de un proyecto (no participa en el trabajo de calidad).
// Estos dos no son del catálogo (no se asignan a ningún rol).
const VER_PROYECTO = 'proyecto:ver';
const ELIMINAR_PROYECTO = 'proyecto:eliminar';
const PLATAFORMA = [VER_PROYECTO, ELIMINAR_PROYECTO, 'proyecto:editar', 'miembros:gestionar', 'roles:gestionar'];

module.exports = { MODULOS, QA_POR_DEFECTO, PLATAFORMA, VER_PROYECTO, ELIMINAR_PROYECTO };
