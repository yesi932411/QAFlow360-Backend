'use strict';

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const config = require('./config/env');
const routes = require('./routes');
const notFound = require('./middlewares/notFound');
const errorHandler = require('./middlewares/errorHandler');

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1); // detrás de Nginx (local) o API Gateway (AWS)
app.use(helmet());
app.use(cors({
  origin(origin, cb) {
    // Sin Origin = herramientas como Postman o curl. CORS no sustituye la autenticación.
    if (!origin || config.corsOrigins.includes(origin)) return cb(null, true);
    return cb(null, false);
  },
  credentials: true,
}));
app.use(express.json({ limit: config.limits.jsonBody }));
if (config.env !== 'test') {
  app.use(rateLimit({ windowMs: config.limits.rateWindowMs, limit: config.limits.rateMax, standardHeaders: 'draft-7', legacyHeaders: false }));
}

routes.prefijo = config.apiPrefix; // para la sincronización de permisos (routes/montar.js)
app.use(config.apiPrefix, routes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
