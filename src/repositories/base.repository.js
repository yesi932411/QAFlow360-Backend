'use strict';

// Repositorio genérico por tabla sobre PostgreSQL. Mantiene la interfaz que usan los servicios
// (get, put, update, remove, findBy...) y traduce entre la API (camelCase, objetos) y las
// columnas (snake_case, jsonb). El aislamiento por proyecto lo aplica además el RLS (config/db.js).
const { query } = require('../config/db');
const { definitions, tableName, columna, campo } = require('../config/tables');
const AppError = require('../utils/AppError');

function createRepository(key, { notFoundMessage = 'Recurso no encontrado' } = {}) {
  const def = definitions[key];
  const T = tableName(key);
  const claves = [].concat(def.key || 'id');
  const columnas = new Set(def.columns);
  const json = new Set(def.json || []);

  const col = (f) => {
    if (!columnas.has(f)) throw new Error(`${T}: columna desconocida "${f}"`);
    return columna(f);
  };
  // Valor para Postgres: las listas y objetos van como JSON (pg convertiría un array JS en array SQL).
  const valor = (f, v) => (v !== null && v !== undefined && json.has(f) ? JSON.stringify(v) : v);

  // Fila → objeto de la API. Los NULL se omiten (como un atributo ausente) y las fechas van en ISO 8601.
  const aObjeto = (row) => {
    if (!row) return null;
    const out = {};
    for (const [c, v] of Object.entries(row)) {
      if (v === null) continue;
      out[campo(c)] = v instanceof Date ? v.toISOString() : v;
    }
    return out;
  };

  // WHERE por clave: un id, o un objeto con las columnas de una clave compuesta.
  const porClave = (k, desde = 1) => {
    const valores = claves.length === 1 && typeof k !== 'object' ? [k] : claves.map((c) => k[c]);
    return {
      where: claves.map((c, i) => `${col(c)} = $${desde + i}`).join(' AND '),
      valores,
    };
  };

  async function select(where = '', params = [], sufijo = '') {
    const { rows } = await query(`SELECT * FROM ${T}${where ? ` WHERE ${where}` : ''}${sufijo}`, params);
    return rows.map(aObjeto);
  }

  return {
    notFoundMessage,

    async get(k) {
      const { where, valores } = porClave(k);
      return (await select(where, valores))[0] || null;
    },

    async getOrFail(k) {
      const item = await this.get(k);
      if (!item) throw AppError.notFound(notFoundMessage);
      return item;
    },

    // Crea o reemplaza el registro completo (las columnas que no vienen quedan en NULL).
    // ifNotExists: solo crea; si la clave ya existe, falla con la violación de unicidad.
    async put(item, { ifNotExists = false } = {}) {
      const campos = Object.keys(item).filter((f) => item[f] !== undefined);
      const cols = campos.map(col);
      const resto = def.columns.filter((f) => !claves.includes(f)).map(columna);
      const conflicto = ifNotExists
        ? ''
        : ` ON CONFLICT (${claves.map(columna).join(', ')}) DO UPDATE SET ${resto.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}`;
      const { rows } = await query(
        `INSERT INTO ${T} (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})${conflicto} RETURNING *`,
        campos.map((f) => valor(f, item[f])),
      );
      return aObjeto(rows[0]);
    },

    // Actualiza solo los campos indicados. undefined = no tocar; null = vaciar el campo.
    async update(k, fields) {
      const campos = Object.keys(fields).filter((f) => fields[f] !== undefined);
      const sets = campos.map((f, i) => `${col(f)} = $${i + 1}`);
      const { where, valores } = porClave(k, campos.length + 1);
      if (!sets.length) return this.getOrFail(k);
      const { rows } = await query(
        `UPDATE ${T} SET ${sets.join(', ')} WHERE ${where} RETURNING *`,
        [...campos.map((f) => valor(f, fields[f])), ...valores],
      );
      if (!rows.length) throw AppError.notFound(notFoundMessage);
      return aObjeto(rows[0]);
    },

    async remove(k) {
      const { where, valores } = porClave(k);
      await query(`DELETE FROM ${T} WHERE ${where}`, valores);
    },

    // Todos los registros con ese valor (p. ej. todos los casos de un proyecto).
    findBy(attr, value) {
      return select(`${col(attr)} = $1`, [value]);
    },

    // ¿Existe al menos un registro con ese valor? (protección de borrado, 409)
    async existsBy(attr, value) {
      const { rowCount } = await query(`SELECT 1 FROM ${T} WHERE ${col(attr)} = $1 LIMIT 1`, [value]);
      return rowCount > 0;
    },

    // Tablas con clave compuesta: todos los registros con la primera columna de la clave.
    findByPartition(value) {
      return select(`${col(claves[0])} = $1`, [value]);
    },

    batchGet(ids) {
      const unicos = [...new Set(ids.filter(Boolean))];
      if (!unicos.length) return Promise.resolve([]);
      return select(`${col(claves[0])} = ANY($1)`, [unicos]);
    },

    listAll() {
      return select();
    },

    // Consulta con un WHERE propio (columnas en snake_case) y, opcional, ORDER BY / LIMIT.
    findWhere: select,
  };
}

module.exports = { createRepository };
