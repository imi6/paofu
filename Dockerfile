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
# Check the runtime's ML-KEM support with an ephemeral in-memory key pair only.
RUN node -e "const crypto = require('node:crypto'); \
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ml-kem-1024'); \
    const { sharedKey, ciphertext } = crypto.encapsulate(publicKey); \
    if (!crypto.timingSafeEqual(sharedKey, crypto.decapsulate(privateKey, ciphertext))) throw new Error('ML-KEM-1024 self-test failed');"
# Browser-like TLS transport used only after a YesCaptcha Cloudflare clearance.
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-pip \
    && pip3 install --no-cache-dir --break-system-packages curl_cffi==0.16.0 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
COPY --from=builder /app/mysql/schema ./mysql/schema
COPY --from=builder /app/scripts/telegram.cjs /app/scripts/migrate.cjs /app/scripts/start.cjs /app/scripts/import-sqlite.cjs /app/scripts/security-keys.cjs ./scripts/
COPY --from=builder /app/scripts/protect-data.cjs /app/scripts/rekey.cjs /app/scripts/vault-columns.cjs ./scripts/
COPY --from=builder /app/scripts/bykey-transport.py ./scripts/
COPY --from=builder /app/lib/telegram-config.cjs /app/lib/runtime-settings.cjs /app/lib/mysql-config.cjs ./lib/
COPY --from=builder /app/lib/field-vault.cjs /app/lib/vault-files.cjs ./lib/
RUN node -e "require('mysql2/promise'); require('./scripts/migrate.cjs').migrations()"
USER node
EXPOSE 13333
CMD ["node", "scripts/start.cjs"]
