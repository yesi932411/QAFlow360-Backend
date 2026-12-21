'use strict';

// Rol global (plataforma): admin administra usuarios y proyectos y ve todo; qa trabaja solo en
// los proyectos donde es miembro.
const ROLES = Object.freeze({ ADMIN: 'admin', QA: 'qa' });

// Rol dentro de cada proyecto (tabla ProyectoMiembros).
const ROLES_PROYECTO = Object.freeze({ ADMIN_PROYECTO: 'admin_proyecto', QA: 'qa' });

module.exports = { ROLES, ROLES_PROYECTO };
