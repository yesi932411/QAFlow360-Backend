'use strict';

// Punto de entrada para AWS Lambda (API Gateway HTTP API -> Lambda -> Express).
const serverlessExpress = require('@codegenie/serverless-express');
const app = require('./app');

exports.handler = serverlessExpress({ app });
