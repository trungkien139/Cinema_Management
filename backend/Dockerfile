FROM node:22-alpine

WORKDIR /app
COPY package.json package-lock.json ./
COPY services ./services
COPY scripts ./scripts

RUN npm ci --omit=dev

ENV NODE_ENV=production
CMD ["npm", "run", "dev"]
