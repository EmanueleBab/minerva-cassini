# MINERVA — production image. Build: docker build -t minerva .
# Run:   docker run -p 5170:5170 -v "$PWD/data:/app/data" minerva
# data/ (official datasets, basemap) is mounted, not baked in: fill it with
# `npm run fetch-data`, `npm run fetch-basemap` and (CDS account) `npm run fetch-era5`.

FROM node:26-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts && npm rebuild esbuild
COPY . .
RUN npm run build

FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production MINERVA_HOST=0.0.0.0 MINERVA_PORT=5170
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY server ./server
COPY shared ./shared
COPY scripts ./scripts
RUN mkdir -p data && chown node:node data
USER node
EXPOSE 5170
VOLUME ["/app/data"]
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:5170/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "server/http/server.ts"]
