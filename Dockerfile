FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-alpine
ENV NODE_ENV=production DATA_DIR=/data CONFIG_PATH=/app/config.json
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY package.json ./
USER node
VOLUME /data
CMD ["node", "dist/index.js"]
