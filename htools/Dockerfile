FROM node:20-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server ./server
COPY public ./public
COPY agent ./agent
COPY htools.config.example.json ./

ENV NODE_ENV=production
ENV HTOOLS_HOST=0.0.0.0
ENV HTOOLS_PORT=3030
ENV HTOOLS_BLOB_DIR=/data/htools

RUN mkdir -p /data/htools && chown -R node:node /app /data/htools

USER node

EXPOSE 3030

CMD ["node", "server/index.mjs"]
