'use strict';

// Configuración centralizada. Las variables se leen una sola vez y se validan aquí.
require('dotenv').config({ quiet: true });

const env = process.env.NODE_ENV || 'development';

const config = {
  env,
  isProduction: env === 'production',
  port: Number(process.env.PORT) || 3000,
  apiPrefix: '/api/v1',
  corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:5173,http://localhost:8080')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
  jwt: {
    secret: process.env.JWT_SECRET,
    expiresIn: process.env.JWT_EXPIRES_IN || '15m',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  },
  dynamo: {
    region: process.env.AWS_REGION || 'us-east-1',
    // Solo se define en desarrollo (DynamoDB Local). En Lambda queda vacío y se usa el endpoint real con IAM.
    endpoint: process.env.DYNAMODB_ENDPOINT || undefined,
    tablePrefix: process.env.TABLE_PREFIX || 'qaflow-dev-',
  },
  limits: {
    jsonBody: process.env.JSON_BODY_LIMIT || '1mb',
    rateWindowMs: Number(process.env.RATE_WINDOW_MS) || 15 * 60 * 1000,
    rateMax: Number(process.env.RATE_MAX) || 300,
  },
};

if (config.isProduction && (!config.jwt.secret || config.jwt.secret.length < 32)) {
  throw new Error('JWT_SECRET es obligatorio en producción y debe tener al menos 32 caracteres');
}
if (!config.jwt.secret) {
  config.jwt.secret = 'dev-only-insecure-secret-change-me-0000000000';
}

module.exports = config;
