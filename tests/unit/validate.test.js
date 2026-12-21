'use strict';

const { validate } = require('../../src/utils/validate');
const usuariosValidator = require('../../src/validators/usuarios.validator');

describe('validaciones', () => {
  it('acepta correos con dominio local (admin@local.qaflow360)', () => {
    expect(validate({ correo: 'Admin@Local.QAFlow360' }).email('correo', { required: true }).result())
      .toEqual({ correo: 'admin@local.qaflow360' });
  });

  it.each([
    ['corta', 'abc123'],
    ['sin número', 'solamenteletras'],
    ['sin letra', '1234567890'],
  ])('rechaza contraseña %s', (_caso, password) => {
    expect(() => validate({ password }).password('password', { required: true }).result()).toThrow('Datos inválidos');
  });

  it('acepta contraseña de 8+ con letra y número', () => {
    expect(validate({ password: 'admin12345' }).password('password', { required: true }).result())
      .toEqual({ password: 'admin12345' });
  });

  it('rechaza campos no permitidos al crear usuarios', () => {
    expect(() => usuariosValidator.create({
      nombre: 'Ana', correo: 'ana@test.co', password: 'clave1234', rol: 'qa', passwordHash: 'x',
    })).toThrow('Datos inválidos');
  });

  it('reporta todos los errores juntos', () => {
    try {
      usuariosValidator.create({ correo: 'no-es-correo', rol: 'jefe' });
    } catch (err) {
      expect(err.status).toBe(400);
      expect(err.details.map((d) => d.campo).sort()).toEqual(['correo', 'nombre', 'password', 'rol']);
    }
  });
});
