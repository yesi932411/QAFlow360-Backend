'use strict';

const crypto = require('node:crypto');
const request = require('supertest');
const app = require('../src/app');
const usuarios = require('../src/services/usuarios.service');

const PASSWORD = 'clave12345';

const uniqueEmail = (prefix = 'user') => `${prefix}-${crypto.randomUUID().slice(0, 8)}@test.qaflow360`;

// Crea un usuario directamente con el servicio y devuelve sus tokens tras el login real.
async function createUserAndLogin(rol = 'qa', overrides = {}) {
  const correo = overrides.correo || uniqueEmail(rol);
  const usuario = await usuarios.create({ nombre: `Usuario ${rol}`, correo, password: PASSWORD, rol, ...overrides });
  const res = await request(app).post('/api/v1/auth/login').send({ correo, password: PASSWORD });
  return { usuario, ...res.body };
}

module.exports = { app, request, PASSWORD, uniqueEmail, createUserAndLogin };
