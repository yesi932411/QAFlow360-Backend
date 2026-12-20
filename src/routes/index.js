'use strict';

const { Router } = require('express');
const healthRoutes = require('./health.routes');

const router = Router();

router.use('/health', healthRoutes);
// Próximos módulos (propuesta, sección 5):
// router.use('/auth', require('./auth.routes'));                 // M01
// router.use('/usuarios', require('./usuarios.routes'));         // M01
// router.use('/proyectos', require('./proyectos.routes'));       // M02
// router.use('/requerimientos', require('./requerimientos.routes'));
// router.use('/casos', require('./casos.routes'));               // M03
// router.use('/ejecuciones', require('./ejecuciones.routes'));
// router.use('/defectos', require('./defectos.routes'));         // M04
// router.use('/validaciones', require('./validaciones.routes')); // M05
// router.use('/versiones', require('./versiones.routes'));       // M06

module.exports = router;
