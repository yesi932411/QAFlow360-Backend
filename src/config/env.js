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
  // PostgreSQL (ADR-009). La API se conecta con un usuario sin privilegios de dueño, para que el
  // RLS le aplique; las migraciones usan DATABASE_ADMIN_URL (scripts/migrate.js).
  db: {
    url: process.env.DATABASE_URL || 'postgres://qaflow_core:core_dev@localhost:5433/qaflow',
    poolMax: Number(process.env.DB_POOL_MAX) || 10,
  },
  // Imágenes de evidencias y defectos (S3). En local, S3Mock (S3_ENDPOINT); en AWS, el bucket real con IAM.
  storage: {
    bucket: process.env.S3_BUCKET || 'qaflow-dev-imagenes',
    endpoint: process.env.S3_ENDPOINT || undefined,
    region: process.env.AWS_REGION || 'us-east-1',
  },
  security: {
    // Costo de bcrypt: 10 en uso normal; las pruebas usan un valor bajo para ir rápido.
    bcryptRounds: Number(process.env.BCRYPT_ROUNDS) || 10,
    loginRateMax: Number(process.env.LOGIN_RATE_MAX) || 10,
  },
  limits: {
    jsonBody: process.env.JSON_BODY_LIMIT || '1mb',
    // Tope por imagen: con la codificación base64 de API Gateway queda bajo los 6 MB de Lambda.
    imagenBytes: Number(process.env.IMAGEN_MAX_BYTES) || 4 * 1024 * 1024,
    rateWindowMs: Number(process.env.RATE_WINDOW_MS) || 15 * 60 * 1000,
    rateMax: Number(process.env.RATE_MAX) || 300,
  },
};

if (config.isProduction && (!config.jwt.secret || config.jwt.secret.length < 32)) {
  throw new Error('JWT_SECRET es obligatorio en producción y debe tener al menos 32 caracteres');
}
if (config.isProduction && !process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL es obligatoria en producción');
}
if (!config.jwt.secret) {
  config.jwt.secret = 'dev-only-insecure-secret-change-me-0000000000';
}

module.exports = config;
