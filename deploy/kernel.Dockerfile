FROM node:24-bookworm-slim
WORKDIR /workspace
COPY package*.json ./
COPY packages packages
COPY services services
COPY apps apps
COPY plugins plugins
RUN npm ci --omit=dev --ignore-scripts
COPY scripts scripts
COPY core core
COPY cli cli
COPY migrations migrations
CMD ["node","services/core/server.mjs"]
