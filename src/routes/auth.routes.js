'use strict';

const { Router } = require('express');
const { rateLimit } = require('express-rate-limit');
const config = require('../config/env');
const controller = require('../controllers/auth.controller');
const { authenticate } = require('../middlewares/auth');

const router = Router();

// Límite estricto para el login (fuerza bruta): por IP, ventana de 15 minutos.
const loginLimiter = config.env === 'test'
  ? (_req, _res, next) => next()
  : rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.security.loginRateMax,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Demasiados intentos de inicio de sesión. Intenta más tarde.' } },
  });

router.post('/login', loginLimiter, controller.login);
router.post('/refresh', controller.refresh);
router.get('/me', authenticate, controller.me);

module.exports = router;
