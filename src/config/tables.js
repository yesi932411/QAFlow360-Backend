'use strict';

// Tablas del esquema core (db/migrations). Una tabla por entidad; toda tabla hija lleva
// proyecto_id, que usa el RLS para aislar los proyectos (ADR-004, ADR-009).
//   key:     clave primaria (una columna o varias), en camelCase como la usa la API.
//   columns: columnas en camelCase; el repositorio las traduce a snake_case.
//   json:    columnas jsonb (listas y objetos anidados).
const definitions = {
  usuarios: {
    table: 'usuarios',
    columns: ['id', 'nombre', 'correo', 'passwordHash', 'rol', 'activo', 'tokenVersion', 'creadoEn', 'actualizadoEn'],
  },
  proyectos: {
    table: 'proyectos',
    columns: ['id', 'nombre', 'descripcion', 'slug', 'responsableId', 'contadores', 'creadoPor', 'creadoEn', 'actualizadoEn'],
    json: ['contadores'],
  },
  // Membresía y rol dentro de cada proyecto (id de un rol: admin_proyecto, qa o uno de roles).
  proyectoMiembros: {
    table: 'proyecto_miembros',
    key: ['proyectoId', 'usuarioId'],
    columns: ['proyectoId', 'usuarioId', 'rol', 'agregadoPor', 'agregadoEn'],
  },
  versiones: {
    table: 'versiones',
    columns: ['id', 'proyectoId', 'nombre', 'descripcion', 'estado', 'fechaObjetivo', 'creadoPor', 'creadoEn', 'actualizadoEn'],
  },
  requerimientos: {
    table: 'requerimientos',
    columns: ['id', 'proyectoId', 'versionId', 'codigo', 'titulo', 'historia', 'criterios', 'prioridad', 'revision',
      'creadoPor', 'creadoEn', 'actualizadoEn'],
    json: ['criterios', 'revision'],
  },
  casosPrueba: {
    table: 'casos_prueba',
    columns: ['id', 'proyectoId', 'requerimientoId', 'codigo', 'titulo', 'precondiciones', 'pasos', 'resultadoEsperado',
      'prioridad', 'creadoPor', 'creadoEn', 'actualizadoEn'],
    json: ['pasos'],
  },
  ejecuciones: {
    table: 'ejecuciones',
    columns: ['id', 'proyectoId', 'casoPruebaId', 'requerimientoId', 'versionId', 'codigo', 'resultado', 'fecha',
      'observaciones', 'ejecutadoPor', 'creadoEn'],
    json: ['ejecutadoPor'],
  },
  defectos: {
    table: 'defectos',
    columns: ['id', 'proyectoId', 'ejecucionId', 'casoPruebaId', 'requerimientoId', 'versionId', 'codigo', 'titulo',
      'descripcion', 'severidad', 'prioridad', 'imagenes', 'estado', 'historial', 'reportadoPor', 'creadoEn', 'actualizadoEn'],
    json: ['imagenes', 'historial', 'reportadoPor'],
  },
  // Ejecución 1:N Evidencias (texto, enlace o imagen).
  evidencias: {
    table: 'evidencias',
    columns: ['id', 'proyectoId', 'ejecucionId', 'tipo', 'contenido', 'creadoPor', 'creadoEn'],
    json: ['creadoPor'],
  },
  validaciones: {
    table: 'validaciones',
    columns: ['id', 'proyectoId', 'casoPruebaId', 'codigo', 'archivoA', 'archivoB', 'resultado', 'resumen', 'columnas',
      'detalle', 'detalleTruncado', 'ejecutadoPor', 'creadoEn'],
    json: ['archivoA', 'archivoB', 'resumen', 'columnas', 'detalle', 'ejecutadoPor'],
  },
  // Metadatos de las imágenes (el archivo vive en S3): evidencias tipo "imagen" y defectos.
  imagenes: {
    table: 'imagenes',
    columns: ['id', 'proyectoId', 'clave', 'tipo', 'tamano', 'nombre', 'creadoPor', 'creadoEn'],
    json: ['creadoPor'],
  },
  // RBAC (ADR-006): roles globales (proyectoId = '_global') y de cada proyecto.
  roles: {
    table: 'roles',
    columns: ['id', 'proyectoId', 'nombre', 'descripcion', 'permisos', 'creadoEn', 'actualizadoEn'],
    json: ['permisos'],
  },
  // Catálogo de permisos sincronizado desde los endpoints (npm run permisos:sync).
  permisos: {
    table: 'permisos',
    key: 'clave',
    columns: ['clave', 'modulo', 'accion', 'descripcion', 'endpoints', 'orden', 'creadoEn', 'actualizadoEn'],
    json: ['endpoints'],
  },
};

const SCHEMA = 'core';
const tableName = (key) => `${SCHEMA}.${definitions[key].table}`;
// casoPruebaId → caso_prueba_id
const columna = (campo) => campo.replace(/[A-Z]/g, (l) => `_${l.toLowerCase()}`);
// caso_prueba_id → casoPruebaId
const campo = (col) => col.replace(/_([a-z])/g, (_, l) => l.toUpperCase());

module.exports = { definitions, tableName, columna, campo, SCHEMA };
