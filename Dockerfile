# AFM Connect: one container runs the back office, the API, the scheduler and
# the sermon-clip worker. Works on Railway, Azure Container Apps, Render, Fly or
# any Docker host.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-bookworm-slim
# ffmpeg cuts sermon clips; DejaVu fonts draw captions and memory-verse cards;
# gosu lets the start script fix volume permissions, then run as the "node" user.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core gosu ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# Files go in STORAGE_DIR if set, else in a Railway volume if one is attached
# (RAILWAY_VOLUME_MOUNT_PATH/files), else in /data/files.
ENV NODE_ENV=production PORT=8080 DEFAULT_STORAGE_DIR=/data/files
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY db ./db
COPY server/assets ./server/assets
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh && mkdir -p /data/files && chown -R node:node /data
EXPOSE 8080
HEALTHCHECK --interval=30s --start-period=60s --timeout=5s CMD node -e "fetch('http://localhost:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "dist/server/index.js"]
