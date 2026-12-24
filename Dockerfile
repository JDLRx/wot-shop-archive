# syntax=docker/dockerfile:1

FROM node:22-alpine AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ARG NEXT_PUBLIC_APP_URL
ARG TANK_IMAGE_PUBLIC_ORIGIN
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL
ENV TANK_IMAGE_PUBLIC_ORIGIN=$TANK_IMAGE_PUBLIC_ORIGIN
# Build-time fallback so Next.js static generation succeeds without a live DB
ENV EMAIL_DELIVERY_MODE=disabled
RUN npm run build

FROM base AS runner
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
ENV TANK_IMAGES_DIR=/data/tank-images
# Fail-closed default: explicitly set EMAIL_DELIVERY_MODE=redirect or live in deployment env
ENV EMAIL_DELIVERY_MODE=disabled

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs \
  && mkdir -p /data/tank-images \
  && chown -R nextjs:nodejs /data/tank-images

# Standalone Next.js server output
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public

# Keep scripts, source, Drizzle config, and full node_modules so Coolify/Dokploy
# Scheduled Tasks can run `npm run check:offers`, `npm run sync:tanks`, and `npm run db:push`.
# Omit --chown on node_modules (read-only at runtime) to keep Docker layer export fast.
COPY --from=deps /app/node_modules ./node_modules
COPY --from=builder --chown=nextjs:nodejs /app/scripts ./scripts
COPY --from=builder --chown=nextjs:nodejs /app/src ./src
COPY --from=builder --chown=nextjs:nodejs /app/tsconfig.json ./tsconfig.json
COPY --from=builder --chown=nextjs:nodejs /app/drizzle.config.ts ./drizzle.config.ts

USER nextjs

EXPOSE 3000

CMD ["node", "server.js"]
