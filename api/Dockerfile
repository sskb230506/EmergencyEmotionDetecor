# ---- Build Stage ----
FROM node:20-slim AS builder
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev

# ---- Runtime Stage ----
FROM node:20-slim
WORKDIR /app

RUN groupadd -g 1001 revi && \
    useradd -r -u 1001 -g revi revi

COPY --from=builder /app/node_modules ./node_modules
COPY . .

EXPOSE 3000

USER revi

CMD ["node", "src/index.js"]
