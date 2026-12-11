# Orbit: Web-App und Server in einem Container. Läuft auf dem Raspberry Pi (arm64) und auf x86.
# Keine nativen Module nötig: SQLite ist in Node 22 eingebaut.

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --no-audit --no-fund
COPY server server
COPY web web
RUN npm run build \
 && npm prune --omit=dev --no-audit --no-fund \
 && mkdir -p server/node_modules

FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    TZ=Europe/Berlin \
    PORT=8080 \
    ORBIT_DATA_DIR=/data \
    ORBIT_WEB_DIST=/app/web/dist
# Zeitzonen und Zertifikate bringt Node selbst mit (ICU, eigener CA-Speicher)
RUN mkdir -p /data && chown node:node /data
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server/package.json ./server/
COPY --from=build /app/server/node_modules ./server/node_modules
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/server/seed ./server/seed
COPY --from=build /app/web/dist ./web/dist
WORKDIR /app/server
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=60s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--no-warnings=ExperimentalWarning", "dist/index.js"]
