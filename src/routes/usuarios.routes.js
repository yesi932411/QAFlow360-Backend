'use strict';

const { Router } = require('express');
const controller = require('../controllers/usuarios.controller');
const { authenticate, authorize } = require('../middlewares/auth');
const { ROLES } = require('../utils/roles');

const router = Router();

// RF01: solo el administrador de plataforma administra usuarios.
// El admin de cada proyecto crea cuentas para su proyecto desde /t/{slug}/miembros (M02).
router.use(authenticate, authorize(ROLES.ADMIN));
router.get('/', controller.list);
router.post('/', controller.create);
router.patch('/:id', controller.update);

module.exports = router;
