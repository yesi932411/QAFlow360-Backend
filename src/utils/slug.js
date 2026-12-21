'use strict';

// Slug del proyecto (tenant en la URL: /t/{slug}). Minúsculas, a-z, 0-9 y guiones; máx. 50.
const FORMATO = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX = 50;

function slugify(texto) {
  const s = String(texto || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX)
    .replace(/-+$/, '');
  return s || 'proyecto';
}

const esSlug = (s) => typeof s === 'string' && s.length <= MAX + 4 && FORMATO.test(s);

module.exports = { slugify, esSlug, FORMATO };
