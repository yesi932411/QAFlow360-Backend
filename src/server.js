'use strict';

// Punto de entrada para desarrollo local y contenedor Docker.
const app = require('./app');
const config = require('./config/env');

const server = app.listen(config.port, () => {
  console.log(`QAFlow 360 API escuchando en http://localhost:${config.port}${config.apiPrefix} (${config.env})`);
});

const shutdown = (signal) => {
  console.log(`${signal} recibido, cerrando servidor...`);
  server.close(() => process.exit(0));
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
