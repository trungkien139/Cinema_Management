# Cinema Management

## Project layout

- frontend: UI application and feature components
- backend: microservices for cinema business flows
- database: PostgreSQL and Redis infrastructure setup

## Directory tree

- frontend/web: customer + admin web app
- backend/services/seat-management: single source of truth for seats
- backend/services/pos-sales: sales channels (POS, app, agency)
- backend/services/booking-order: booking lifecycle
- backend/services/payment: payment integration layer
- backend/services/notification: outbound notifications
- database: docker compose and db notes

## Quick start

1. Start PostgreSQL, Redis, and backend services:
   - `cd database`
   - `docker compose up -d --build`

2. Install frontend dependencies:
   - `cd ../frontend/web`
   - `npm install`
3. Start the frontend from `frontend/web` with `npm run dev`.

## Run services

`docker compose up -d --build` starts the seat, booking, and payment services
inside Docker. To run backend services directly with Node instead, stop the
Compose backend first, install dependencies in `backend`, then run `npm run dev`.

From `frontend/web` folder:

- `npm run dev`

## Implemented architecture

- Authentication is provided by the booking-order service with `/api/auth/register` and `/api/auth/login` routes.
- User accounts and bookings are stored in PostgreSQL with password hashes.
- Ticket pricing is calculated by the booking service; browser-supplied totals are not trusted.
- Seat Management Service is the central source of truth for seat state
- POS/Sales Service is a separate entry service for counters/agencies/apps
- Hold seat flow includes:
  - distributed lock in Redis
  - optimistic locking with a PostgreSQL `version` field
  - one-minute hold expiry and periodic expired-hold release
- Realtime seat updates are broadcast through Socket.IO + Redis pub/sub
- The local Compose stack defaults to a clearly labeled payment simulator. It has a checkout step and success/cancel outcomes, but never collects card details or contacts a bank.
- Booking totals are persisted as pending and only marked paid after the simulator confirms and seats are atomically confirmed. Mock payments can be disabled outside development.
- VNPay Sandbox remains available as an optional provider with signed Return/IPN verification and refund handling for late payments.

## Payment configuration

The local Compose stack uses `PAYMENT_PROVIDER=mock` and
`ALLOW_MOCK_PAYMENTS=true`. The checkout clearly says it is simulated and does
not charge money. For VNPay Sandbox instead, set `PAYMENT_PROVIDER=vnpay`,
`ALLOW_MOCK_PAYMENTS=false`, and configure `VNPAY_TMN_CODE` and
`VNPAY_HASH_SECRET` in `database/.env`. Do not commit merchant secrets.

VNPay also requires a publicly reachable `VNPAY_IPN_URL` registered with the
merchant portal. Set `FRONTEND_URL` to the actual Vite URL if it runs on a port
other than `5173`. See the [official VNPay Sandbox payment documentation](https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html).

## Environment files

Each service has `.env.example`:

- `backend/services/seat-management/.env.example`
- `backend/services/pos-sales/.env.example`
- `backend/services/booking-order/.env.example`
- `backend/services/payment/.env.example`
- `backend/services/notification/.env.example`
