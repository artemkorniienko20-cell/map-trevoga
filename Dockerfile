FROM node:24-alpine

WORKDIR /app

# Copy package manifests first for better layer caching
COPY package*.json ./
COPY server/package*.json ./server/
COPY client/package*.json ./client/

# Install dependencies (including devDependencies needed for TypeScript & Vite build)
RUN npm install --include=dev \
  && npm --prefix server install --include=dev \
  && npm --prefix client install --include=dev

# Copy source code and pre-generated Ukraine TopoJSON geodata
COPY . .

# Build server and client
RUN npm run build

ENV NODE_ENV=production
EXPOSE 3050

CMD ["node", "server/dist/server/src/index.js"]
