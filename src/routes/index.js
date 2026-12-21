'use strict';

const { Router } = require('express');
const healthRoutes = require('./health.routes');
const dominio = require('./dominio.routes');

const router = Router();

// Globales
router.use('/health', healthRoutes);
router.use('/auth', require('./auth.routes'));            // M01
router.use('/usuarios', require('./usuarios.routes'));    // M01
router.use('/proyectos', dominio.proyectos);              // M02: listar y crear
router.use('/plataforma', dominio.plataforma);            // M06: tablero del admin de plataforma

// Tenant (multi-tenant por proyecto, ADR-004): /t/{slug}/versiones, /t/{slug}/casos, ...
router.use('/t/:slug', dominio.proyecto);                 // M02–M06

module.exports = router;
