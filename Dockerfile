FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:24-bookworm-slim AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=dependencies /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=13333 HOSTNAME=0.0.0.0
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
COPY --from=builder /app/mysql/schema ./mysql/schema
COPY --from=builder /app/scripts/telegram.cjs /app/scripts/migrate.cjs /app/scripts/start.cjs /app/scripts/import-sqlite.cjs /app/scripts/security-keys.cjs ./scripts/
COPY --from=builder /app/scripts/protect-data.cjs ./scripts/
COPY --from=builder /app/lib/telegram-config.cjs /app/lib/runtime-settings.cjs /app/lib/mysql-config.cjs /app/lib/field-vault.cjs ./lib/
RUN node -e "require('mysql2/promise'); require('./scripts/migrate.cjs').migrations()"
USER node
EXPOSE 13333
CMD ["node", "scripts/start.cjs"]
