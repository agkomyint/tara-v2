# ARGUS (apps/argus): its Next.js standalone server, run on Bun (it uses Bun's S3 client). The web forwards
# /argus here. The image also holds its migrations, bundled into one file, run as `migrate-argus` before a deploy.
FROM oven/bun:1.4.4 AS build
WORKDIR /src
COPY . .
RUN bun install --frozen-lockfile
ENV NEXT_STANDALONE=1 NEXT_TELEMETRY_DISABLED=1
RUN cd apps/argus && bun --bun next build
RUN mkdir /out && cp -r apps/argus/.next/standalone/. /out/ \
    && mkdir -p /out/apps/argus/.next && cp -r apps/argus/.next/static /out/apps/argus/.next/static \
    && mkdir -p /out/apps/argus/public && cp -r apps/argus/public/. /out/apps/argus/public/ \
    && mkdir -p /out/migrate && cp -r apps/argus/drizzle /out/migrate/drizzle \
    && bun build apps/argus/src/db/migrate.ts --target=bun --outfile /out/migrate/src/db/migrate.js

FROM oven/bun:1.4.4-slim
WORKDIR /app
COPY --from=build --chown=bun /out ./
USER bun
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3005 NEXT_TELEMETRY_DISABLED=1
EXPOSE 3005
HEALTHCHECK --interval=10s --timeout=3s --retries=5 CMD bun -e "fetch('http://127.0.0.1:3005/argus').then(r=>process.exit(r.status<500?0:1),()=>process.exit(1))"
CMD ["bun", "apps/argus/server.js"]
