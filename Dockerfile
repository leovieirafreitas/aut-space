# Imagem para rodar o Aut Space num servidor próprio (Easypanel).
# As chaves entram só na hora de rodar (variáveis do serviço), nunca na imagem.
FROM node:22-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=80 HOSTNAME=0.0.0.0
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/next.config.ts ./
EXPOSE 80
# Direto pelo node, sem npx no meio: ao trocar de versão, o servidor recebe o aviso para desligar e termina de atender
# quem está na fila. O keep-alive fica acima dos 90 s do proxy (Traefik), para ele não usar uma conexão já fechada.
CMD ["node", "node_modules/next/dist/bin/next", "start", "--keepAliveTimeout", "95000"]
