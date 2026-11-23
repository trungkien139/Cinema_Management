FROM node:22-alpine

WORKDIR /app
COPY backend/package.json backend/package-lock.json ./
COPY backend/services ./services
COPY backend/scripts ./scripts
COPY backend/shared ./shared
COPY database/schema.sql /app/database/schema.sql
ENV CINEMA_SCHEMA_PATH=/app/database/schema.sql

RUN npm ci --omit=dev

ENV NODE_ENV=production
CMD ["node", "services/booking-order/src/server.js"]
