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
  // Membresía y rol dentro de cada proyecto (id de un rol: admin_proyecto, qa o uno de Roles).
  proyectoMiembros: { name: 'ProyectoMiembros', key: 'proyectoId', sortKey: 'usuarioId', indexes: ['usuarioId'] },
  versiones: { name: 'Versiones', indexes: ['proyectoId'] },
  requerimientos: { name: 'Requerimientos', indexes: ['proyectoId', 'versionId'] },
  casosPrueba: { name: 'CasosPrueba', indexes: ['requerimientoId', 'proyectoId'] },
  ejecuciones: { name: 'Ejecuciones', indexes: ['casoPruebaId', 'versionId', 'proyectoId'] },
  defectos: { name: 'Defectos', indexes: ['ejecucionId', 'proyectoId', 'casoPruebaId'] },
  // Ejecución 1:N Evidencias (texto, enlace o imagen).
  evidencias: { name: 'Evidencias', indexes: ['ejecucionId', 'proyectoId'] },
  validaciones: { name: 'Validaciones', indexes: ['proyectoId'] },
  // Metadatos de las imágenes (el archivo vive en S3): evidencias tipo "imagen" y defectos.
  imagenes: { name: 'Imagenes', indexes: ['proyectoId'] },
  // RBAC (ADR-006): roles globales (proyectoId = '_global') y de cada proyecto.
  roles: { name: 'Roles', indexes: ['proyectoId'] },
  // Catálogo de permisos sincronizado desde los endpoints (npm run permisos:sync).
  permisos: { name: 'Permisos', key: 'clave', indexes: [] },
};

const tableName = (key) => `${tablePrefix}${definitions[key].name}`;
const indexName = (attr) => `${attr}-index`;

module.exports = { definitions, tableName, indexName };
