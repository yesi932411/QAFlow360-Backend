'use strict';

const { S3Client } = require('@aws-sdk/client-s3');
const config = require('./env');

const { endpoint, region } = config.storage;
const opciones = { region };
if (endpoint) {
  // S3Mock en local: rutas tipo /bucket/clave y credenciales de desarrollo.
  // En AWS no se define S3_ENDPOINT y se usan las credenciales del rol IAM de Lambda.
  opciones.endpoint = endpoint;
  opciones.forcePathStyle = true;
  opciones.credentials = {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID || 'local',
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || 'local',
  };
}

module.exports = { s3: new S3Client(opciones), bucket: config.storage.bucket };
