FROM node:22-bookworm-slim AS frontend-build
WORKDIR /build/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM node:22-bookworm-slim AS server-dependencies
WORKDIR /build/server
COPY server/package*.json ./
RUN npm ci --omit=dev

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
	FRONTEND_DIST=/app/public \
	DATA_DIR=/app/data
COPY --from=server-dependencies /build/server/node_modules ./node_modules
COPY server/ ./
COPY --from=frontend-build /build/frontend/dist ./public
EXPOSE 4000
CMD ["node", "src/index.js"]
