# The live link: the page, the relay and the settler in one process.
FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json vite.config.ts ./
COPY lib lib
COPY networks networks
COPY scripts scripts
COPY server server
COPY web web
RUN npx vite build --logLevel error
ENV NODE_ENV=production NOVA_PUBLIC=1
USER node
CMD ["node", "--import", "tsx", "server/main.ts"]
