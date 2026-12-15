# The dashboard's container image: the server and its built client, installed from the wheel that
# `make package` (or the Build workflow's Package job) makes, with the dependencies of uv.lock
# checked against their hashes. AGENTS.md#container-image.
#
#   make image    # the packages, then this image as praenora-dashboard:dev (linux/amd64)
#
# The build context is the repository, of which .dockerignore keeps only dist/*.whl, pyproject.toml
# and uv.lock. The image is made for linux/amd64 alone: the runtime's only Linux archive is
# linux-x86_64, and needs a glibc and a libstdc++ at least as new as Ubuntu 24.04's (Debian 13 has
# them).
#
# It serves on port 8765 with its data (runtimes, runs, database) in the volume /data, and lets
# runtimes, workspaces and imports be registered only under /workspaces, where they are mounted.
# Listening beyond loopback, the server needs a token (PRAENORA_DASHBOARD_TOKEN) or --insecure;
# arguments given to `docker run` are added to those of `serve`.

FROM ghcr.io/astral-sh/uv:0.11.28@sha256:0f36cb9361a3346885ca3677e3767016687b5a170c1a6b88465ec14aefec90aa AS uv

FROM python:3.12-slim-trixie@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016

ARG VERSION
ARG REVISION=unknown

LABEL org.opencontainers.image.title="praenora-dashboard" \
      org.opencontainers.image.description="Interactive dashboard for running, monitoring and replaying Praenora runtime workflows" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.source="https://github.com/INFLECT-Praenora/praenora-dashboard" \
      org.opencontainers.image.licenses="MIT"

# tini runs as process 1: it forwards signals to the server and reaps the processes that runs
# leave behind (each run starts in a session of its own).
RUN apt-get update \
    && apt-get install --yes --no-install-recommends tini \
    && rm -rf /var/lib/apt/lists/*

RUN --mount=from=uv,source=/uv,target=/usr/local/bin/uv \
    --mount=type=bind,source=pyproject.toml,target=/src/pyproject.toml \
    --mount=type=bind,source=uv.lock,target=/src/uv.lock \
    --mount=type=bind,source=dist,target=/src/dist \
    test -n "${VERSION}" || { echo "build with --build-arg VERSION=<version>" >&2; exit 1; } \
    && cd /src \
    && uv export --frozen --no-dev --no-emit-project --no-header --output-file /tmp/requirements.txt \
    && uv pip install --system --no-cache --require-hashes --requirement /tmp/requirements.txt \
    && uv pip install --system --no-cache --no-deps "dist/praenora_dashboard-${VERSION}-py3-none-any.whl" \
    && rm /tmp/requirements.txt \
    && praenora-dashboard --version

RUN useradd --uid 1000 --user-group --create-home --shell /usr/sbin/nologin praenora \
    && mkdir /data /workspaces \
    && chown praenora:praenora /data /workspaces

USER praenora
ENV PYTHONUNBUFFERED=1
VOLUME /data
EXPOSE 8765

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8765/api/health', timeout=4)"]

ENTRYPOINT ["tini", "--", "praenora-dashboard", "serve", "--host", "0.0.0.0", "--port", "8765", \
            "--data-dir", "/data", "--allow-root", "/workspaces"]
CMD []
