# syntax=docker/dockerfile:1

FROM node:22-bookworm AS builder
WORKDIR /app

COPY package*.json ./
COPY client/package*.json client/

RUN npm install

COPY . .
RUN npm run build
RUN npm prune --omit=dev && rm -rf client/node_modules

FROM node:22-bookworm-slim AS runner
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    NOTES_DATA_DIR=/data \
    NOTES_UPLOADS_DIR=/uploads \
    NOTES_DB_FILE=/data/notes.db

COPY --from=builder --chown=node:node /app /app
RUN mkdir -p /data /uploads && chown -R node:node /data /uploads

USER node

EXPOSE 3000
VOLUME ["/data", "/uploads"]

CMD ["node", "server/index.js"]
