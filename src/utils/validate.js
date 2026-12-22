'use strict';

const AppError = require('./AppError');

// Permisivo a propósito: acepta dominios locales como admin@local.qaflow360.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Mínimo 8 caracteres, al menos una letra y un número (máx. 72: límite de bcrypt).
const PASSWORD_RE = /^(?=.*[A-Za-z])(?=.*\d).{8,72}$/;

// Id de un rol (ADR-006): uno del sistema o el UUID de un rol creado.
const ROL_RE = /^(admin_proyecto|qa|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Acumula errores de validación por campo y lanza un 400 con todos juntos.
class Validator {
  constructor(body) {
    this.body = isObject(body) ? body : {};
    this.errors = [];
    this.data = {};
  }

  fail(campo, mensaje) {
    this.errors.push({ campo, mensaje });
    return this;
  }

  string(campo, { required = false, min = 1, max = 200, trim = true } = {}) {
    const raw = this.body[campo];
    if (raw === undefined || raw === null || raw === '') {
      if (required) this.fail(campo, 'Es obligatorio');
      return this;
    }
    if (typeof raw !== 'string') return this.fail(campo, 'Debe ser texto');
    const value = trim ? raw.trim() : raw;
    if (value.length < min) return this.fail(campo, `Debe tener al menos ${min} caracteres`);
    if (value.length > max) return this.fail(campo, `Debe tener máximo ${max} caracteres`);
    this.data[campo] = value;
    return this;
  }

  email(campo, opts = {}) {
    this.string(campo, { max: 254, ...opts });
    if (this.data[campo] !== undefined) {
      const value = this.data[campo].toLowerCase();
      if (!EMAIL_RE.test(value)) this.fail(campo, 'Correo no válido');
      else this.data[campo] = value;
    }
    return this;
  }

  password(campo, { required = false } = {}) {
    this.string(campo, { required, min: 1, max: 72, trim: false });
    if (this.data[campo] !== undefined && !PASSWORD_RE.test(this.data[campo])) {
      this.fail(campo, 'Debe tener mínimo 8 caracteres, al menos una letra y un número');
    }
    return this;
  }

  // allowNull: null borra el valor (p. ej. quitar la prioridad al editar).
  oneOf(campo, values, { required = false, allowNull = false } = {}) {
    const raw = this.body[campo];
    if (raw === null && allowNull) { this.data[campo] = null; return this; }
    if (raw === undefined || raw === null || raw === '') {
      if (required) this.fail(campo, 'Es obligatorio');
      return this;
    }
    if (!values.includes(raw)) return this.fail(campo, `Debe ser uno de: ${values.join(', ')}`);
    this.data[campo] = raw;
    return this;
  }

  boolean(campo, { required = false } = {}) {
    const raw = this.body[campo];
    if (raw === undefined) {
      if (required) this.fail(campo, 'Es obligatorio');
      return this;
    }
    if (typeof raw !== 'boolean') return this.fail(campo, 'Debe ser verdadero o falso');
    this.data[campo] = raw;
    return this;
  }

  // Identificador de otro registro. allowNull: permite null para desasociar (p. ej. quitar la versión).
  id(campo, { required = false, allowNull = false } = {}) {
    const raw = this.body[campo];
    if (raw === null && allowNull) { this.data[campo] = null; return this; }
    return this.string(campo, { required, max: 64 });
  }

  // Rol de un miembro: admin_proyecto, qa o el UUID de un rol (que el servicio comprueba que exista).
  rolId(campo, { required = false } = {}) {
    const raw = this.body[campo];
    if (raw === undefined || raw === null || raw === '') return required ? this.fail(campo, 'Es obligatorio') : this;
    if (typeof raw !== 'string' || !ROL_RE.test(raw)) return this.fail(campo, 'Rol inválido');
    this.data[campo] = raw;
    return this;
  }

  // Lista de textos (p. ej. criterios de aceptación). Se descartan entradas vacías.
  stringArray(campo, { required = false, maxItems = 30, maxLength = 500 } = {}) {
    const raw = this.body[campo];
    if (raw === undefined || raw === null) {
      if (required) this.fail(campo, "Es obligatorio");
      return this;
    }
    if (!Array.isArray(raw)) return this.fail(campo, "Debe ser una lista");
    if (raw.length > maxItems) return this.fail(campo, `Máximo ${maxItems} elementos`);
    if (raw.some((v) => typeof v !== "string")) return this.fail(campo, "Cada elemento debe ser texto");
    if (raw.some((v) => v.trim().length > maxLength)) return this.fail(campo, `Cada elemento admite máximo ${maxLength} caracteres`);
    this.data[campo] = raw.map((v) => v.trim()).filter(Boolean);
    return this;
  }

  // Lista de ids (UUID), p. ej. imágenes adjuntas. Con un texto suelto valida un solo id.
  idArray(campo, { required = false, maxItems = 10 } = {}) {
    const raw = this.body[campo];
    if (raw === undefined || raw === null) return required ? this.fail(campo, 'Es obligatorio') : this;
    const lista = Array.isArray(raw) ? raw : [raw];
    if (lista.length > maxItems) return this.fail(campo, `Máximo ${maxItems} elementos`);
    if (lista.some((v) => typeof v !== 'string' || !UUID_RE.test(v))) return this.fail(campo, 'Identificador inválido');
    this.data[campo] = Array.isArray(raw) ? lista : raw;
    return this;
  }

  // Pasos de un caso de prueba: [{ accion, datos? }]
  pasos(campo, { required = false, maxItems = 50 } = {}) {
    const raw = this.body[campo];
    if (raw === undefined || raw === null) {
      if (required) this.fail(campo, "Es obligatorio");
      return this;
    }
    if (!Array.isArray(raw)) return this.fail(campo, "Debe ser una lista");
    const pasos = raw.map((p) => (typeof p === "string" ? { accion: p } : p));
    if (!pasos.length && required) return this.fail(campo, "Debe tener al menos un paso");
    if (pasos.length > maxItems) return this.fail(campo, `Máximo ${maxItems} pasos`);
    const invalido = pasos.findIndex((p) => !isObject(p) || typeof p.accion !== "string" || !p.accion.trim()
      || p.accion.length > 500 || (p.datos !== undefined && (typeof p.datos !== "string" || p.datos.length > 500)));
    if (invalido >= 0) return this.fail(campo, `El paso ${invalido + 1} necesita una acción (máx. 500 caracteres)`);
    this.data[campo] = pasos.map((p) => ({ accion: p.accion.trim(), ...(p.datos?.trim() ? { datos: p.datos.trim() } : {}) }));
    return this;
  }

  url(campo, opts = {}) {
    this.string(campo, { max: 2000, ...opts });
    if (this.data[campo] !== undefined && !/^https?:\/\/[^\s]+$/i.test(this.data[campo])) this.fail(campo, "Debe ser una URL http(s)");
    return this;
  }

  // allowNull: null borra la fecha (p. ej. quitar la fecha objetivo al editar).
  isoDate(campo, { required = false, allowNull = false } = {}) {
    const raw = this.body[campo];
    if (raw === null && allowNull) { this.data[campo] = null; return this; }
    if (raw === undefined || raw === null || raw === "") {
      if (required) this.fail(campo, "Es obligatorio");
      return this;
    }
    if (typeof raw !== "string" || Number.isNaN(Date.parse(raw))) return this.fail(campo, "Debe ser una fecha ISO 8601");
    this.data[campo] = new Date(raw).toISOString();
    return this;
  }

  // Rechaza campos no permitidos (evita que el cliente escriba atributos internos).
  only(allowed) {
    Object.keys(this.body)
      .filter((k) => !allowed.includes(k))
      .forEach((k) => this.fail(k, 'Campo no permitido'));
    return this;
  }

  result() {
    if (this.errors.length) throw AppError.badRequest('Datos inválidos', this.errors);
    return this.data;
  }
}

const validate = (body) => new Validator(body);

module.exports = { validate, EMAIL_RE, PASSWORD_RE };
