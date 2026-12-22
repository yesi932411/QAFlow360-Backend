'use strict';

// Punto de entrada para AWS Lambda (API Gateway HTTP API -> Lambda -> Express).
const serverlessExpress = require('@codegenie/serverless-express');
const app = require('./app');

// Las imágenes (GET /t/{slug}/imagenes/{id}) viajan en base64 por API Gateway.
exports.handler = serverlessExpress({ app, binarySettings: { contentTypes: ['image/*'] } });
