# syntax=docker/dockerfile:1
#
# QAFlow 360 · Backend (API REST)
# Dockerfile multi-etapa:
#   development → API con recarga automática (nodemon) para trabajar en local
#   test        → ejecuta Jest + Supertest; si una prueba falla, la build falla
#   production  → imagen liviana sin devDependencies (ECR). La misma imagen corre en AWS Lambda y en el
#                 servidor on-premise (deploy/onprem), donde también aplica las migraciones
#
# Ejemplos:
#   docker build --target development -t qaflow360-backend:dev .
#   docker build --target test .
#   docker build --target production -t qaflow360-backend:prod .

# Línea 26 LTS: cada rebuild trae el último parche de seguridad de Node 26.
ARG NODE_VERSION=26

# ---------- base: sistema común a todas las etapas ----------
FROM node:${NODE_VERSION}-alpine AS base

# tini como PID 1: reenvía SIGTERM/SIGINT a Node (apagado limpio) y recoge procesos zombi.
RUN apk add --no-cache tini \
    && mkdir -p /app \
    && chown node:node /app

WORKDIR /app

# Usuario sin privilegios (incluido en la imagen oficial, uid 1000).
USER node

ENV PORT=8000
EXPOSE 8000

# Docker marca el contenedor healthy/unhealthy consultando el endpoint de salud.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/api/v1/health" || exit 1

ENTRYPOINT ["/sbin/tini", "--"]

# ---------- deps-dev: todas las dependencias (incluye devDependencies) ----------
FROM base AS deps-dev
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --no-fund --no-audit && npm cache clean --force

# ---------- deps-prod: solo dependencias de ejecución ----------
FROM base AS deps-prod
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev --no-fund --no-audit && npm cache clean --force

# ---------- development ----------
FROM deps-dev AS development
ENV NODE_ENV=development
COPY --chown=node:node . .
# En compose, el código se monta como volumen y nodemon recarga al guardar.
CMD ["npm", "run", "dev"]

# ---------- test ----------
FROM deps-dev AS test
ENV NODE_ENV=test
COPY --chown=node:node . .
# Durante la build corren las pruebas unitarias (no hay base de datos en la build).
RUN npm run test:unit
# Todas las pruebas (unitarias + integración con PostgreSQL): docker compose run --rm test
CMD ["npm", "test"]

# ---------- production ----------
# La misma imagen corre en Docker (local) y en AWS Lambda gracias a AWS Lambda Web Adapter:
# en Lambda traduce cada evento a una solicitud HTTP hacia Express (localhost:8000);
# fuera de Lambda no interviene y la API funciona como un servidor HTTP normal.
FROM base AS production
ENV NODE_ENV=production \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    AWS_LWA_PORT=8000 \
    AWS_LWA_READINESS_CHECK_PATH=/api/v1/health
COPY --from=public.ecr.aws/awsguru/aws-lambda-adapter:1.1.0 /lambda-adapter /opt/extensions/lambda-adapter
COPY --from=deps-prod --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node scripts ./scripts
# Migraciones SQL: las aplica el servicio migrations (npm run db:migrate) con esta misma imagen.
COPY --chown=node:node db ./db
# Autoridades públicas de Amazon RDS (https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem).
# Con ?sslmode=verify-full en DATABASE_URL, Node verifica el certificado de la RDS contra ellas.
COPY certs/rds-global-bundle.pem /etc/ssl/certs/rds-global-bundle.pem
ENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/rds-global-bundle.pem
CMD ["node", "src/server.js"]
