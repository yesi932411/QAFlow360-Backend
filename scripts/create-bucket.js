'use strict';

// Crea el bucket de imágenes si no existe (idempotente). En local apunta a S3Mock (S3_ENDPOINT);
// en AWS el bucket lo crea la infraestructura, con acceso privado y cifrado, y aquí solo se verifica.
const { CreateBucketCommand, HeadBucketCommand } = require('@aws-sdk/client-s3');
const { s3, bucket } = require('../src/config/s3');
const config = require('../src/config/env');

async function ensureBucket({ log = console.log } = {}) {
  try {
    await s3.send(new HeadBucketCommand({ Bucket: bucket }));
    log(`Bucket ${bucket}: ya existe`);
  } catch (err) {
    const noExiste = err.name === 'NotFound' || err.$metadata?.httpStatusCode === 404;
    if (!noExiste || !config.storage.endpoint) throw err;
    await s3.send(new CreateBucketCommand({ Bucket: bucket }));
    log(`Bucket ${bucket}: creado`);
  }
}

if (require.main === module) {
  ensureBucket().catch((err) => {
    console.error(`No se pudo preparar el bucket de imágenes: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { ensureBucket };
