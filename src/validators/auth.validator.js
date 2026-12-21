'use strict';

const { validate } = require('../utils/validate');

exports.login = (body) => validate(body)
  .only(['correo', 'password'])
  .email('correo', { required: true })
  // En el login no se aplica la regla de composición: solo se compara contra el hash.
  .string('password', { required: true, max: 72, trim: false })
  .result();

exports.refresh = (body) => validate(body)
  .only(['refreshToken'])
  .string('refreshToken', { required: true, max: 2048 })
  .result();
