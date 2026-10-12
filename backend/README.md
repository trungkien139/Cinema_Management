# Backend

Microservices organized by business capability:

- seat-management (central seat truth)
- pos-sales (sales entry points)
- booking-order
- payment
- notification

Each service keeps code by module (controller/service/repository/model) to avoid a single oversized file.

## Shared development database

The team should use one shared MongoDB Atlas cluster and one shared Redis Cloud instance. All MongoDB services now use the same database: `cinema_management`. Collections remain separated by model (`users`, `movies`, `bookings`, `seats`, and so on).

Copy `backend/.env.shared.example` into each MongoDB service directory as `.env`, then replace `<user>`, `<password>`, `<cluster>`, and the Redis placeholders with credentials from the team password manager. Keep service-specific values from that service's `.env.example` as needed. Do not commit `.env` files or real credentials.

MongoDB Atlas setup:

1. Create one shared cluster and database user.
2. Add each teammate's public IP under Network Access, or use the team's approved private network.
3. Copy the Atlas connection string into each service `.env`, using the database name `cinema_management`.

Redis Cloud setup:

1. Create one shared Redis database.
2. Put its TLS connection string (`rediss://...`) in `seat-management/.env` as `REDIS_URI`.

Run the services from `backend` with `npm run dev`. The `start-dev.ps1` script no longer starts a local MongoDB container, so it cannot silently create a separate local dataset.
