'use strict';

// ESLint (flat config) · QAFlow 360 Backend — CommonJS sobre Node 26.
//   npm run lint        revisa el código (lo ejecuta el CI)
//   npm run lint:fix    corrige lo que se pueda de forma automática
const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
  { ignores: ['node_modules/', 'coverage/', 'docs/'] },

  js.configs.recommended,

  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      // Errores frecuentes
      eqeqeq: ['error', 'always'],
      'no-var': 'error',
      'prefer-const': 'error',
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', ignoreRestSiblings: true }],
      'no-shadow': 'error',
      'no-param-reassign': ['error', { props: false }],
      'no-return-await': 'off',
      'require-await': 'error',
      'no-throw-literal': 'error',
      'prefer-promise-reject-errors': 'error',
      // Seguridad y claridad
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      strict: ['error', 'global'],
      // Salida por consola solo en scripts y arranque (los servicios no imprimen)
      'no-console': 'warn',
      curly: ['error', 'multi-line'],
      'object-shorthand': ['error', 'always'],
      'prefer-template': 'error',
    },
  },

  // Scripts de migración/seed, arranque del servidor y registro de errores 5xx (CloudWatch).
  {
    files: ['scripts/**/*.js', 'src/server.js', 'src/middlewares/errorHandler.js'],
    rules: { 'no-console': 'off' },
  },

  // Pruebas Jest
  {
    files: ['tests/**/*.js'],
    languageOptions: { globals: { ...globals.jest } },
  },
];
