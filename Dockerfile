FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY example/package.json example/
COPY packages/astro-band-practice/package.json packages/astro-band-practice/
RUN npm ci
COPY packages/astro-band-practice/ packages/astro-band-practice/
COPY example/astro.config.mjs example/
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages ./packages
COPY --from=build /app/example ./example
RUN mkdir /data && chown node:node /data
USER node
WORKDIR /app/example
EXPOSE 4321
CMD ["node", "--import", "astro-band-practice/start", "./dist/server/entry.mjs"]
