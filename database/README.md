# Database

PostgreSQL is the primary database for users, refresh tokens, bookings, seats,
seat holds, and payments. Redis is used for distributed seat locks and realtime
pub/sub.

Start PostgreSQL, Redis, and the backend with `docker compose up -d --build`.
The schema is loaded when the PostgreSQL data volume is first created. Services use
`DATABASE_URL=postgresql://cinema:cinema_dev_password@localhost:5432/cinema_management`.

Expired holds are retained as history and released by seat-management; PostgreSQL
does not use a TTL index.

Existing MongoDB data is not copied automatically. Export and migrate existing
data before switching a production deployment to PostgreSQL.

The local Compose stack defaults to a payment simulator (`PAYMENT_PROVIDER=mock`);
it never connects to a bank or charges money. Configure the shared
`INTERNAL_SERVICE_SECRET` in `database/.env`. To use VNPay Sandbox instead, set
`PAYMENT_PROVIDER=vnpay`, `ALLOW_MOCK_PAYMENTS=false`, and add merchant
credentials. The VNPay merchant portal must point its IPN URL at a publicly
reachable `/api/payments/vnpay/ipn` endpoint.

The payment service runs an idempotent PostgreSQL migration on startup to
upgrade existing `payments` rows.
