FROM node:26-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS base
WORKDIR /app
RUN npm install --global --ignore-scripts --no-audit --no-fund yarn@1.22.22 \
    && chown node:node /app
USER node
COPY --chown=node:node package.json yarn.lock ./

FROM base AS build
RUN yarn install --frozen-lockfile --non-interactive --ignore-scripts
COPY tsconfig.json tsconfig.protocol.json ./
COPY src/ src/
COPY types/ types/
COPY tests/ tests/
COPY views/ views/
COPY config/peerConfig.example.yml config/
RUN --network=none yarn test

FROM base AS dependencies
RUN yarn install --frozen-lockfile --production --non-interactive --ignore-scripts

FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:1999add58ac3e8267655ac284abb7a518edd4bc39c2d41fa77beb50844421661 AS production
WORKDIR /app
ENV NODE_ENV=production
COPY --from=dependencies /app/node_modules/ node_modules/
COPY views/ views/
COPY public/ public/
COPY --from=build /app/dist/ dist/
USER 65532:65532
EXPOSE 9736
CMD ["dist/index.js"]
