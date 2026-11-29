# Throwaway image of the OpenCode 2 spike (docs/plan/104-opencode-v2.md, О0б): the sandbox image of the
# repository (built by `pnpm verify:opencode`, OpenCode 1.18.34 inside) plus @opencode/cli 2.4.2 from the
# lock file next to this file. `npm ci` checks every tarball against its sha512 and runs no script; the
# image links the binary of its own architecture over /usr/local/bin/opencode, as infra/sandbox/Dockerfile
# does for 1.18.34. The lock has no libc field: npm installs the musl builds next to the glibc ones, so
# they leave the layer, and only one binary of OpenCode 2 stays.
# The build context `tarballs` (optional) holds archives downloaded beforehand: from Docker Desktop a
# download of the 128 MB platform archive is reset (ECONNRESET) every time. They only fill npm's cache;
# `npm ci` still checks each against the sha512 of the lock, and with `--offline` downloads nothing.
ARG BASE=raditi-g3verify-sandbox:local
FROM ${BASE}
USER root
COPY package.json package-lock.json /usr/local/lib/raditi/opencode2/
RUN --mount=type=bind,from=tarballs,target=/tarballs \
    cd /usr/local/lib/raditi/opencode2 \
    && for archive in /tarballs/*.tgz; do npm cache add "$archive" > /dev/null; done \
    && npm ci --offline --ignore-scripts --no-audit --no-fund --no-update-notifier \
    && npm ls @opencode/cli@2.4.2 \
    && case "$(dpkg --print-architecture)" in \
      arm64) cli=cli-linux-arm64 ;; \
      amd64) cli=cli-linux-x64-baseline; rm -rf node_modules/@opencode/cli-linux-x64 ;; \
      *) echo 'No OpenCode binary for this architecture' >&2; exit 1 ;; \
    esac \
    && rm -rf node_modules/@opencode/cli-linux-*-musl \
    && test -x "node_modules/@opencode/${cli}/bin/opencode" \
    && ln -sf "/usr/local/lib/raditi/opencode2/node_modules/@opencode/${cli}/bin/opencode" /usr/local/bin/opencode \
    && sha256sum "node_modules/@opencode/${cli}/bin/opencode" > binary.sha256 \
    && ls node_modules/@opencode > packages.txt \
    && npm cache clean --force > /dev/null 2>&1
USER 10001:10001
