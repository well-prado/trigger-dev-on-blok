# The server as `blokctl serve` runs it. run.sh prepares the context, packages and pages included, so that this needs no network.
ARG BLOK_VERSION
FROM oven/bun:1.3-slim AS bun
FROM ghcr.io/well-prado/blokctl:${BLOK_VERSION}
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY . .
ENTRYPOINT ["blokctl"]
CMD ["serve", "--host", "0.0.0.0", "--port", "3000", "--workers"]
