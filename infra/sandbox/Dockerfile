# WordPress stack runtime. The CLI is pinned to the version verified by G3.
# Trusted services get only tini on top of Node; agent tools stay in the runtime stage.
FROM node:26.10.0-bookworm-slim@sha256:662933cf47f013bc8e4beb31a6116448427a82057ba7c42c97e4c5ba766504c2 AS base
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends tini \
    && rm -rf /var/lib/apt/lists/*

FROM base AS runtime
# The CLI installs from a lockfile: the exact version of every package, each tarball checked
# against its sha512. No lifecycle script runs as root, and none is needed: OpenCode's only
# copies the binary of its platform package over a launcher stub. The image links that binary
# itself, by its own architecture: arm64, or the x64 baseline build, which needs no AVX2 (the
# other x64 package and the musl builds that npm installs next to it — the lockfile of
# @opencode/cli names no libc — leave the layer). `npm ls` fails the build if the lockfile stops
# holding the verified version. The binary is execute-only (0711, root): a process run from a
# file it cannot read is not dumpable, so the commands of the agent, under the same uid, read
# neither /proc/<pid>/environ nor the memory of the CLI and its own server — the password of
# that server, and through its API the credentials of the turn (docs/plan/105-opencode-v2-spike.md,
# point 5).
# The browser skill of the agent (owner's request of 26.10.2026): Playwright MCP from the same
# lockfile and the Chromium of its Playwright, with the system libraries Playwright names,
# installed while building — a turn downloads nothing. The skill runs it headless, through the
# egress proxy (packages/agent-drivers/src/opencode.ts).
# Python with python-docx and openpyxl from Debian: the agent builds .docx and .xlsx files for the
# client offline and leaves them in /workspace/out (docs/plan/66-chat-visuals.md, В11).
# poppler-utils: `pdftotext` reads the PDF files of a project's context in /workspace/project
# (docs/plan/84-projects.md, ПР8).
# pnpm for the agent's checks of a repository (spec §20, «Инструменты песочницы — решения
# 19.11.2026», ИП3), the version this repository pins, from the same lockfile; for a repository
# that pins another one, this pnpm fetches and runs that. Its launcher package holds placeholder
# bins, and its install script would put the binary of its platform package in place of the one
# named pnpm. No script runs, so the image does what the script does: a hard link of the binary
# of the image architecture over that placeholder, where it finds the files of the launcher it
# runs with (`dist/`, node-gyp); the musl build of the same CPU leaves the layer, and no other
# binary of pnpm stays in it. `pnpx` is a shell script that runs the pnpm next to it. No corepack,
# no yarn.
# Changing a version: packages/agent-drivers/cli/README.md.
# OS packages sit in their own layer before the CLI lockfile so bumping @opencode/cli or pnpm
# does not re-install Debian packages.
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      git zstd ca-certificates curl jq ripgrep fd-find php-cli composer \
      python3 python3-docx python3-openpyxl python3-yaml poppler-utils \
    && ln -s /usr/bin/fdfind /usr/local/bin/fd \
    && rm -rf /var/lib/apt/lists/*
COPY packages/agent-drivers/cli/package.json packages/agent-drivers/cli/package-lock.json /usr/local/lib/raditi/agent-clis/
RUN cd /usr/local/lib/raditi/agent-clis \
    && npm ci --ignore-scripts --no-audit --no-fund \
    && npm ls @opencode/cli@2.4.2 \
    && npm ls @playwright/mcp@0.0.83 \
    && npm ls pnpm@12.6.0 \
    && PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright \
      node node_modules/@playwright/mcp/cli.js install-browser --with-deps --no-shell chromium \
    && rm -rf /var/lib/apt/lists/* \
    && chmod -R a+rX /opt/ms-playwright \
    && npm cache clean --force \
    && case "$(dpkg --print-architecture)" in \
      arm64) opencode=@opencode/cli-linux-arm64 ;; \
      amd64) opencode=@opencode/cli-linux-x64-baseline; rm -rf node_modules/@opencode/cli-linux-x64 ;; \
      *) echo 'No OpenCode binary for this architecture' >&2; exit 1 ;; \
    esac \
    && rm -rf node_modules/@opencode/cli-linux-*-musl \
    && test "$(echo node_modules/@opencode/cli-linux-*)" = "node_modules/${opencode}" \
    && test -x "node_modules/${opencode}/bin/opencode" \
    && chown root:root "node_modules/${opencode}/bin/opencode" \
    && chmod 0711 "node_modules/${opencode}/bin/opencode" \
    && ln -s "/usr/local/lib/raditi/agent-clis/node_modules/${opencode}/bin/opencode" /usr/local/bin/opencode \
    && case "$(dpkg --print-architecture)" in \
      arm64) pnpm=@pnpm/exe.linux-arm64; rm -rf node_modules/@pnpm/exe.linux-arm64-musl ;; \
      amd64) pnpm=@pnpm/exe.linux-x64; rm -rf node_modules/@pnpm/exe.linux-x64-musl ;; \
      *) echo 'No pnpm binary for this architecture' >&2; exit 1 ;; \
    esac \
    && test "$(echo node_modules/@pnpm/exe.*)" = "node_modules/${pnpm}" \
    && test -x "node_modules/${pnpm}/pnpm" \
    && ln -f "node_modules/${pnpm}/pnpm" node_modules/pnpm/pnpm \
    && ln -s /usr/local/lib/raditi/agent-clis/node_modules/pnpm/pnpm /usr/local/bin/pnpm \
    && ln -s /usr/local/lib/raditi/agent-clis/node_modules/pnpm/pnpx /usr/local/bin/pnpx \
    && mkdir -p /workspace /agent-home /run/raditi/exec /run/raditi/secrets \
    && chown -R 10001:10001 /workspace /agent-home /run/raditi
COPY packages/sandbox-providers/runtime/runtime.mjs /usr/local/lib/raditi/runtime.mjs
# The built-in skills of the platform (docs/plan/97-skills.md, Нв5): read and run by the agent,
# never changed — the root filesystem of a turn is read-only besides. The last layer: they change
# more often than the rest.
COPY infra/sandbox/skills /usr/local/lib/raditi/skills
RUN find /usr/local/lib/raditi/skills -type d -exec chmod 0555 {} + \
    && find /usr/local/lib/raditi/skills -type f -exec chmod 0444 {} + \
    && find /usr/local/lib/raditi/skills -path '*/scripts/*' -type f -exec chmod 0555 {} +
ENV HOME=/agent-home LANG=C.UTF-8
USER 10001:10001
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["sleep", "infinity"]

# The gateway manager sets entrypoint and user; a bare run still does not start as root. The
# client egress proxy of a turn (Р13) is a listener of its own next to the gateway's.
FROM base AS gateway
COPY infra/sandbox/gateway.mjs infra/sandbox/client-egress.mjs /usr/local/lib/raditi/
USER 10001:10001

# The client egress proxy of a preview (docs/plan/53-chat-preview-release.md, Р13):
# PREVIEW_EGRESS_IMAGE, pinned by digest. The preview runtime starts it with LISTEN_HOST,
# LISTEN_PORT, ALLOWED_HOSTS and REFUSED_SUBNETS, as the user below.
FROM base AS client-egress
COPY infra/sandbox/client-egress.mjs /usr/local/lib/raditi/client-egress.mjs
USER 10001:10001
ENTRYPOINT ["/usr/bin/tini", "--", "node", "/usr/local/lib/raditi/client-egress.mjs"]

# This is trusted network infrastructure. Agent containers never get NET_ADMIN or root.
# network-guard.mjs filters the shared netns under runc; host-firewall.mjs guards the host
# from runsc attempt bridges (spec §8).
FROM base AS network-guard
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends iptables \
    && rm -rf /var/lib/apt/lists/*
COPY infra/sandbox/network-guard.mjs infra/sandbox/host-firewall.mjs /usr/local/lib/raditi/

# Separate trusted service; agent containers never receive its Docker socket.
FROM base AS watchdog
COPY infra/sandbox/watchdog.mjs /usr/local/lib/raditi/watchdog.mjs
ENTRYPOINT ["/usr/bin/tini", "--", "node", "/usr/local/lib/raditi/watchdog.mjs"]
