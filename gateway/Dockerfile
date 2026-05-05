# ---- Build Stage ----
FROM node:20-slim AS builder
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev

# ---- Runtime Stage ----
FROM node:20-slim
WORKDIR /app

# Security: run as non-root
RUN groupadd -g 1001 revi && \
    useradd -r -u 1001 -g revi revi

COPY --from=builder /app/node_modules ./node_modules
COPY . .

# Health check port + WS port
EXPOSE 3001 3002

USER revi

CMD ["node", "src/index.js"]
