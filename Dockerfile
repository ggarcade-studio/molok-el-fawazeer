# ملوك الفوازير as a container.
#
#   docker build -t molok-el-fawazeer .
#   docker run -p 3000:3000 -v fawazeer-data:/data molok-el-fawazeer
#
# Or with docker compose: see docker-compose.yml. The /data volume holds what
# the game remembers between nights (crews, reported questions, cached photos);
# keep it, or every crew starts from scratch.

FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1 MOLOK_STANDALONE=1
RUN npx next build

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    MOLOK_DATA_DIR=/data
# The standalone server, its static files, and the question library it reads at run time.
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/src/data ./src/data
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
