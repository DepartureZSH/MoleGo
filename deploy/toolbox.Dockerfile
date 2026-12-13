ARG APP_IMAGE
FROM ${APP_IMAGE} AS app
FROM docker:29-cli AS docker
FROM node:24-bookworm-slim
RUN apt-get update -qq && apt-get install -y --no-install-recommends acl openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=docker /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker /usr/local/libexec/docker/cli-plugins/docker-compose /usr/local/libexec/docker/cli-plugins/docker-compose
RUN docker compose version && openssl version && setfacl --version
WORKDIR /workspace
COPY --from=app /workspace /workspace
COPY deploy/identity/password.html deploy/identity/password.html
RUN chmod -R a+rX /workspace
ENTRYPOINT ["node","cli/molegoctl.mjs"]
