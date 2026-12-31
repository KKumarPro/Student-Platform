# Always-on Node backend for Fly.io (works on any container host).
#
# Debian "slim", NOT alpine: @node-rs/argon2 ships prebuilt binaries for
# linux-x64-gnu (glibc) only. Alpine is musl and the install would fail.
FROM node:22-slim

ENV NODE_ENV=production
WORKDIR /app

# Dependencies first, against the lockfile, so this layer is cached between deploys.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Application code (see .dockerignore for what is left out).
COPY . .

# The platform listens on $PORT; Fly forwards to this internal port.
ENV PORT=8080
EXPOSE 8080

# Run as the unprivileged user that the base image already provides.
USER node

CMD ["node", "server.js"]
