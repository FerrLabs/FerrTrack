ARG PACKAGE=@ferrtrack/mcp

FROM node:26-alpine@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb AS build
ARG PACKAGE
WORKDIR /app
ENV HUSKY=0 \
    CI=true
RUN npm install -g corepack@0.36.0 && corepack enable
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
RUN pnpm fetch
COPY packages packages
RUN pnpm install --frozen-lockfile --offline
RUN pnpm run build
RUN pnpm --filter "${PACKAGE}" deploy --prod --legacy /out

FROM node:26-alpine@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb
WORKDIR /app
ENV NODE_ENV=production \
    FERRLABS_MCP_MODE=http \
    PORT=3000 \
    HOST=0.0.0.0
COPY --from=build --chown=1000:1000 /out/node_modules ./node_modules
COPY --from=build --chown=1000:1000 /out/dist ./dist
COPY --from=build --chown=1000:1000 /out/package.json ./
USER 1000:1000
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -qO- http://127.0.0.1:3000/health || exit 1
CMD ["node", "dist/index.js"]
