'use strict';

// Diseño físico NoSQL (propuesta, sección 9): una tabla por entidad, GSI por padre.
// Aislamiento por proyecto: todo registro hijo lleva proyectoId (índice proyectoId) para validar
// la pertenencia en una sola consulta. Ver docs/architecture/ADR-004-aislamiento-por-proyecto.md.
const { tablePrefix } = require('./env').dynamo;

// key: clave de partición (por defecto 'id'); sortKey: clave de ordenamiento opcional.
const definitions = {
  usuarios: { name: 'Usuarios', indexes: ['correo'] },
  // Unicidad de correo: una fila por correo, escrita en la misma transacción que el usuario.
  correos: { name: 'UsuariosCorreos', key: 'correo', indexes: [] },
  proyectos: { name: 'Proyectos', indexes: ['responsableId'] },
  // Unicidad del slug (tenant en la URL /t/{slug}): una fila por slug, como UsuariosCorreos.
  slugs: { name: 'ProyectosSlugs', key: 'slug', indexes: [] },
  // Membresía y rol dentro de cada proyecto (admin_proyecto | qa).
  proyectoMiembros: { name: 'ProyectoMiembros', key: 'proyectoId', sortKey: 'usuarioId', indexes: ['usuarioId'] },
  versiones: { name: 'Versiones', indexes: ['proyectoId'] },
  requerimientos: { name: 'Requerimientos', indexes: ['proyectoId', 'versionId'] },
  casosPrueba: { name: 'CasosPrueba', indexes: ['requerimientoId', 'proyectoId'] },
  ejecuciones: { name: 'Ejecuciones', indexes: ['casoPruebaId', 'versionId', 'proyectoId'] },
  defectos: { name: 'Defectos', indexes: ['ejecucionId', 'proyectoId', 'casoPruebaId'] },
  // Ejecución 1:N Evidencias (texto o enlace).
  evidencias: { name: 'Evidencias', indexes: ['ejecucionId', 'proyectoId'] },
  validaciones: { name: 'Validaciones', indexes: ['proyectoId'] },
};

const tableName = (key) => `${tablePrefix}${definitions[key].name}`;
const indexName = (attr) => `${attr}-index`;

module.exports = { definitions, tableName, indexName };
