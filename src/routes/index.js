'use strict';

const { Router } = require('express');
const healthRoutes = require('./health.routes');
const dominio = require('./dominio.routes');
const rbac = require('./roles.routes');
const { montar } = require('./montar');

const router = Router();

// Globales
montar(router, '/health', healthRoutes);
montar(router, '/auth', require('./auth.routes'));          // M01
montar(router, '/usuarios', require('./usuarios.routes'));    // M01
montar(router, '/proyectos', dominio.proyectos);              // M02: listar y crear
montar(router, '/plataforma', dominio.plataforma);            // M06: tablero del admin de plataforma
montar(router, '/permisos', rbac.permisos);                  // RBAC: catálogo de permisos
montar(router, '/roles', rbac.roles);                        // RBAC: roles del sistema y globales

// Tenant (multi-tenant por proyecto, ADR-004): /t/{slug}/versiones, /t/{slug}/casos, ...
montar(router, '/t/:slug', dominio.proyecto);                 // M02–M06

module.exports = router;
