# Cinema Management

## Project layout

- frontend: UI application and feature components
- backend: microservices for cinema business flows
- database: PostgreSQL, Redis, and Apache Kafka infrastructure setup

## Directory tree

- frontend/web: customer + admin web app
- backend/services/seat-management: single source of truth for seats
- backend/services/pos-sales: sales channels (POS, app, agency)
- backend/services/booking-order: booking lifecycle
- backend/services/payment: payment integration layer
- backend/services/notification: outbound notifications
- database: docker compose and db notes

## Quick start

1. Start database, cache, and message broker:
   - `cd database && docker compose up -d`
   - Copy `backend/.env.shared.example` to `.env` in `auth`, `catalog`, `booking-order`, `seat-management`, and `notification`.
   - All services use the PostgreSQL database `cinema_management` (`5432`), Redis (`6379`), and Apache Kafka (`9092`).
2. Install backend dependencies:
   - `cd backend`
   - `npm install`

3. Install frontend dependencies:
   - `cd ../frontend/web`
   - `npm install`

## Run services

From `backend` folder:

- `npm run dev`

- `npm run dev:seat`
- `npm run dev:pos`
- `npm run dev:booking`
- `npm run dev:payment`
- `npm run dev:notification`

From `frontend/web` folder:

- `npm run dev`

## Implemented architecture

- Authentication is provided by the booking-order service with `/api/auth/register` and `/api/auth/login` routes.
- User accounts are stored in PostgreSQL `users` table with password hash values.
- Seat Management Service is the central source of truth for seat state
- POS/Sales Service is a separate entry service for counters/agencies/apps
- Hold seat flow includes:
  - distributed lock in Redis
  - optimistic locking with `version` column in PostgreSQL
  - hold TTL with `expires_at`
  - periodic expired-hold release
- Realtime seat updates are broadcast through Socket.IO + Redis pub/sub (`seat.events`)
- Booking flow does payment, confirms held seats, and publishes async events to Apache Kafka (`cinema.notifications`) consumed by the Notification Service

## Environment files

Each service has `.env.example`:

- `backend/services/seat-management/.env.example`
- `backend/services/pos-sales/.env.example`
- `backend/services/booking-order/.env.example`
- `backend/services/payment/.env.example`
- `backend/services/notification/.env.example`
