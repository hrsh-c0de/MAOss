# Multi-Agent Orchestra — standalone Render deploy
FROM oven/bun:1.3-slim
WORKDIR /app

# Install dependencies first (better layer caching)
COPY package.json bun.lock* ./
RUN bun install --frozen-lockfile || bun install

# Copy the app and build the React client
COPY . .
RUN bun run build

# Runtime: Bun server serves client/dist + the /api pipeline.
# Render sets $PORT; the server listens on it.
ENV NODE_ENV=production
EXPOSE 3000
CMD ["bun", "run", "start"]
