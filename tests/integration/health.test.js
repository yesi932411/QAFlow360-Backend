'use strict';

const request = require('supertest');
const app = require('../../src/app');

describe('GET /api/v1/health', () => {
  it('responde 200 con estado ok', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });
});

describe('Rutas inexistentes', () => {
  it('responden 404 con formato de error estándar', async () => {
    const res = await request(app).get('/api/v1/no-existe');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});
