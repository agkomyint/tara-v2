# The Rust core. Built on the machine it runs on (or in the deploy workflow), never in CI.
FROM rust:1-slim-bookworm AS build
# aws-lc-sys (TLS) needs a C toolchain and cmake.
RUN apt-get update && apt-get install -y --no-install-recommends build-essential cmake clang pkg-config perl && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY Cargo.toml Cargo.lock rustfmt.toml ./
COPY crates crates
COPY services/core services/core
# Files the crates read at build: the sign-in tables (for tests) and the chat style settings.
COPY services/api/drizzle services/api/drizzle
COPY packages/sdk/src/thread-style.json packages/sdk/src/thread-style.json
# Cache the registry and build output between builds on the same machine.
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target \
    cargo build --release --locked -p tara-core && cp target/release/tara-core /tara-core

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --home /app tara
WORKDIR /app
COPY --from=build /tara-core /usr/local/bin/tara-core
COPY config config
RUN mkdir -p /app/.data/spaces && chown -R tara /app/.data
USER tara
ENV CORE_BIND=0.0.0.0:4870 CORE_HQ_BIND=0.0.0.0:4872 ROUTING_CONFIG=config/routes.json SPACES_DIR=/app/.data/spaces
EXPOSE 4870 4872
HEALTHCHECK --interval=10s --timeout=3s --retries=5 CMD curl -fsS http://127.0.0.1:4870/health || exit 1
ENTRYPOINT ["tara-core"]
