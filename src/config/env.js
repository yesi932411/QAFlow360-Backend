'use strict';

// Configuración centralizada. Las variables se leen una sola vez y se validan aquí.
require('dotenv').config({ quiet: true });

const env = process.env.NODE_ENV || 'development';

const config = {
  env,
  isProduction: env === 'production',
  port: Number(process.env.PORT) || 8000,
  apiPrefix: '/api/v1',
  corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:3000,http://localhost:8080')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
  jwt: {
    secret: process.env.JWT_SECRET,
    expiresIn: process.env.JWT_EXPIRES_IN || '15m',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
    issuer: 'qaflow360',
    audience: 'qaflow360-api',
  },
  dynamo: {
    region: process.env.AWS_REGION || 'us-east-1',
    // Solo se define en desarrollo (DynamoDB Local). En Lambda queda vacío y se usa el endpoint real con IAM.
    endpoint: process.env.DYNAMODB_ENDPOINT || undefined,
    tablePrefix: process.env.TABLE_PREFIX || 'qaflow-dev-',
  },
  security: {
    // Costo de bcrypt: 10 en uso normal; las pruebas usan un valor bajo para ir rápido.
    bcryptRounds: Number(process.env.BCRYPT_ROUNDS) || 10,
    loginRateMax: Number(process.env.LOGIN_RATE_MAX) || 10,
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
