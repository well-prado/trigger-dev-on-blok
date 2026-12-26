# The server with its dashboard, for compose.yml. BLOK Cloud builds its own image and does not read this file.
ARG BLOK_VERSION=3.0.0-beta.38
FROM oven/bun:1-slim AS build
WORKDIR /app
COPY client/package.json client/bun.lock client/
RUN cd client && bun install --frozen-lockfile
COPY . .
RUN cd client && bun run build && rm -rf node_modules
RUN bun install --frozen-lockfile --production

FROM ghcr.io/well-prado/blokctl:${BLOK_VERSION}
COPY --from=build /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY --from=build /app .
ENTRYPOINT ["blokctl"]
CMD ["serve", "--host", "0.0.0.0", "--port", "3000", "--workers"]
