# Imagem de produção: build em um estágio, runtime enxuto em outro (só o .output do Nitro, sem node_modules de dev).
#   docker build -f configs/docker/node/Dockerfile -t mocked-payment-gateway .
#   docker run --env-file .env -p 3000:3000 mocked-payment-gateway
# As migrations são um passo separado do deploy (antes de trocar a versão), não da subida do container:
#   docker build -f configs/docker/node/Dockerfile --target migrate -t mocked-payment-gateway-migrate .
#   docker run --rm --env-file .env mocked-payment-gateway-migrate
# Rollback: subir a tag anterior. As migrations só acrescentam colunas e índices, então a versão anterior
# continua funcionando com o schema novo.

FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

FROM deps AS build
COPY . .
RUN npx nuxt prepare && npm run build

# Estágio só para rodar as migrations (drizzle-kit precisa das devDependencies e do schema).
FROM deps AS migrate
COPY drizzle.config.ts ./
COPY server/db ./server/db
CMD ["npx", "drizzle-kit", "migrate"]

FROM node:24-slim AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    NUXT_CENTRAL_ENABLED=false
WORKDIR /app
COPY --from=build /app/.output ./.output
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", ".output/server/index.mjs"]
