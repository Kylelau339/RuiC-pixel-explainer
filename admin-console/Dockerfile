# OpenDesign's Vela CLI is a glibc binary, so the console runs on Debian.
FROM node:22-bookworm-slim AS vela
ARG VELA_VERSION=0.1.15
ARG VELA_SHA512_X64=M0pWAEgVSkueLsI1JzmcJgCyA1elga15RE6Z9aGZg2lAg16W7YmCBOh2L3KCtPrmH50Aqfj/jwA0Lb2HNDpHFA==
ARG VELA_SHA512_ARM64=Lj1v+027JqyHdIqB4nL1K5siLsNPnrhiMeNDYWHb6Klel0HNNfRQmcnp4EM2w0T6WP91BYe0PofZqanX/AsH+g==
RUN set -eu; \
    arch="$(node -p process.arch)"; \
    case "$arch" in x64) want="$VELA_SHA512_X64" ;; arm64) want="$VELA_SHA512_ARM64" ;; *) echo "unsupported $arch" >&2; exit 1 ;; esac; \
    mkdir /tmp/vela && cd /tmp/vela; \
    npm pack --silent --cache /tmp/vela/cache "@powerformer/vela-cli-linux-${arch}@${VELA_VERSION}"; \
    got="$(node -e 'process.stdout.write(require("crypto").createHash("sha512").update(require("fs").readFileSync(process.argv[1])).digest("base64"))' ./*.tgz)"; \
    [ "$got" = "$want" ] || { echo "vela checksum mismatch" >&2; exit 1; }; \
    tar -xzf ./*.tgz package/bin/vela; \
    install -D -m 755 package/bin/vela /opt/vela/vela

FROM node:22-bookworm-slim
WORKDIR /app
# Vela is a Go binary and needs the system CA bundle. Node ships its own CAs.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd -g 8795 cdadmin && useradd -u 8795 -g 8795 -M -s /usr/sbin/nologin cdadmin \
    && install -d -o 8795 -g 8795 -m 700 /var/lib/cachedeep-od-quota
COPY --from=vela /opt/vela/vela /opt/vela/vela
COPY package.json server.js ./
COPY src ./src
COPY bin ./bin
COPY public ./public
ENV NODE_ENV=production CD_ADMIN_DATA_DIR=/var/lib/cachedeep-admin CD_OD_QUOTA_BIN=/opt/vela/vela
USER 8795:8795
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
