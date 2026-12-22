'use strict';

const { createRepository } = require('./base.repository');

module.exports = {
  proyectos: createRepository('proyectos', { notFoundMessage: 'Proyecto no encontrado' }),
  miembros: createRepository('proyectoMiembros', { notFoundMessage: 'Miembro no encontrado' }),
  versiones: createRepository('versiones', { notFoundMessage: 'Versión no encontrada' }),
  requerimientos: createRepository('requerimientos', { notFoundMessage: 'Historia de usuario no encontrada' }),
  casos: createRepository('casosPrueba', { notFoundMessage: 'Caso de prueba no encontrado' }),
  ejecuciones: createRepository('ejecuciones', { notFoundMessage: 'Ejecución no encontrada' }),
  evidencias: createRepository('evidencias', { notFoundMessage: 'Evidencia no encontrada' }),
  defectos: createRepository('defectos', { notFoundMessage: 'Defecto no encontrado' }),
  validaciones: createRepository('validaciones', { notFoundMessage: 'Validación no encontrada' }),
  imagenes: createRepository('imagenes', { notFoundMessage: 'Imagen no encontrada' }),
  slugs: createRepository('slugs', { notFoundMessage: 'Proyecto no encontrado' }),
  roles: createRepository('roles', { notFoundMessage: 'Rol no encontrado' }),
  permisos: createRepository('permisos', { notFoundMessage: 'Permiso no encontrado' }),
};
