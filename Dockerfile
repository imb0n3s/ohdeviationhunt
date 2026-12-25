FROM node:22-slim
WORKDIR /app
# git: launcher.js updates the bot and the website from GitHub, each on its own
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ git ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci --omit=dev
COPY launcher.js railway.json Dockerfile ./
COPY bot ./bot
COPY website ./website
COPY shared ./shared
COPY ext ./ext
COPY scripts ./scripts
ENV NODE_ENV=production DATA_DIR=/data
EXPOSE 3000
CMD ["node", "launcher.js"]
