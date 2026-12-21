'use strict';

// Rol global (plataforma):
//   admin  administrador de plataforma, ÚNICO (lo crea la seed). Gobierna los proyectos: los crea,
//          edita y elimina, asigna su líder y sus miembros, y administra cuentas. No participa en
//          ellos: no es miembro ni líder y no entra a sus módulos de calidad.
//   qa     cualquier otra cuenta. Trabaja solo en los proyectos donde es miembro.
const ROLES = Object.freeze({ ADMIN: 'admin', QA: 'qa' });

// Rol dentro de cada proyecto (tabla ProyectoMiembros).
const ROLES_PROYECTO = Object.freeze({ ADMIN_PROYECTO: 'admin_proyecto', QA: 'qa' });

module.exports = { ROLES, ROLES_PROYECTO };
