# Imagen de producción de la Hospital API.
#
# Multi-stage: la primera etapa instala SOLO dependencias de producción (con
# compilador por si bcrypt, que es nativo, necesita compilarse) y la segunda
# copia node_modules más el código y corre como usuario no root.
#
# APP_VERSION y GIT_SHA los inyecta el pipeline como build args para que
# GET /api/health pueda probar qué artefacto está corriendo (S1: artefactos
# inmutables, build once, deploy many). El pre-deploy de Railway usa esta misma
# imagen para `npm run db:sync`, por eso scripts/ y src/ viajan completos.

ARG NODE_VERSION=22

# ---- Etapa 1: dependencias de producción ----
FROM node:${NODE_VERSION}-slim AS deps

# Herramientas de compilación para módulos nativos (bcrypt). No pasan a la
# imagen final: la etapa de runtime no las tiene.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./

# --omit=dev deja fuera supertest y yaml: ni la API ni scripts/sync.js los usan.
RUN npm ci --omit=dev

# ---- Etapa 2: runtime ----
FROM node:${NODE_VERSION}-slim AS runtime

ARG APP_VERSION="dev"
ARG GIT_SHA="unknown"

LABEL org.opencontainers.image.title="hospital-api" \
  org.opencontainers.image.description="Hospital API: Express 5 + Sequelize 6 + PostgreSQL 16" \
  org.opencontainers.image.version="${APP_VERSION}" \
  org.opencontainers.image.revision="${GIT_SHA}" \
  org.opencontainers.image.source="https://github.com/aduartekopiustech/node-fullstack-clase-09"

ENV NODE_ENV=production \
  APP_VERSION="${APP_VERSION}" \
  PORT=3000

WORKDIR /app

COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node scripts ./scripts
# /openapi.yaml se sirve en runtime; Swagger UI sale de node_modules.
COPY --chown=node:node docs/openapi.yaml ./docs/openapi.yaml

# Nunca como root: el proceso solo lee archivos y escucha el puerto.
USER node

EXPOSE 3000

CMD ["node", "src/server.js"]
