'use strict';

// RBAC (ADR-006).
//   GET  /permisos       catálogo de permisos (cualquier sesión: el front arma las casillas)
//   /roles               roles del sistema y globales (solo el admin de plataforma)
// Los roles de cada proyecto van en /t/{slug}/roles (dominio.routes.js).
const { Router } = require('express');
const C = require('../controllers/roles.controller');
const { authenticate, authorize } = require('../middlewares/auth');
const { ROLES } = require('../utils/roles');

const permisos = Router();
permisos.get('/', authenticate, C.catalogo);

const roles = Router();
roles.use(authenticate, authorize(ROLES.ADMIN));
roles.get('/', C.globales.list);
roles.post('/', C.globales.create);
roles.patch('/:id', C.globales.update);
roles.delete('/:id', C.globales.remove);

module.exports = { permisos, roles };
