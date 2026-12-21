# ADR-002 · Runtime y framework del backend

- Estado: aceptado
- Fecha: 2026-12-19 (actualizado 2026-12-20: Node 22 → Node 26)

## Decisión

- **Node.js 26 LTS** ("Lithium") en todos los entornos: imagen `node:26-alpine`, `engines >=26` y runtime de Lambda
  equivalente (`nodejs26.x` tiene soporte hasta abril de 2029 según AWS). La imagen usa la etiqueta de la línea `26`
  para recibir parches de seguridad en cada rebuild.
- **Express 5**: captura los errores de handlers `async` sin envoltorios adicionales.
- **JavaScript con CommonJS**, como indica la propuesta: evita fricciones de configuración con Jest.

## Verificación

5 de 5 pruebas Jest + Supertest aprobadas en Node v26.15.1.
