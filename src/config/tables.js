'use strict';

// Diseño físico NoSQL (propuesta, sección 9): una tabla por entidad, PK = id, GSI por padre.
const { tablePrefix } = require('./env').dynamo;

const definitions = {
  usuarios: { name: 'Usuarios', indexes: ['correo'] },
  proyectos: { name: 'Proyectos', indexes: ['responsableId'] },
  versiones: { name: 'Versiones', indexes: ['proyectoId'] },
  requerimientos: { name: 'Requerimientos', indexes: ['proyectoId', 'versionId'] },
  casosPrueba: { name: 'CasosPrueba', indexes: ['requerimientoId'] },
  ejecuciones: { name: 'Ejecuciones', indexes: ['casoPruebaId', 'versionId'] },
  defectos: { name: 'Defectos', indexes: ['ejecucionId'] },
  validaciones: { name: 'Validaciones', indexes: ['proyectoId'] },
};

const tableName = (key) => `${tablePrefix}${definitions[key].name}`;
const indexName = (attr) => `${attr}-index`;

module.exports = { definitions, tableName, indexName };
