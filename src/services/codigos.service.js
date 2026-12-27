'use strict';

// Códigos legibles por proyecto (HU-1, CP-1, EJ-1, DEF-1, VAL-1): contador atómico en el proyecto.
// El UPDATE bloquea la fila del proyecto, así dos altas a la vez nunca reciben el mismo número.
const { query } = require('../config/db');

const PREFIJOS = { hu: 'HU', cp: 'CP', ej: 'EJ', def: 'DEF', val: 'VAL' };
const CONTADORES_INICIALES = Object.fromEntries(Object.keys(PREFIJOS).map((k) => [k, 0]));

async function siguiente(proyectoId, tipo) {
  const { rows } = await query(
    `UPDATE core.proyectos
        SET contadores = jsonb_set(contadores, ARRAY[$2::text], to_jsonb(coalesce((contadores ->> $2)::int, 0) + 1))
      WHERE id = $1
      RETURNING (contadores ->> $2)::int AS n`,
    [proyectoId, tipo],
  );
  return `${PREFIJOS[tipo]}-${rows[0].n}`;
}

module.exports = { siguiente, CONTADORES_INICIALES };
