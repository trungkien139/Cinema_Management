# Backend

Microservices organized by business capability:

- seat-management (central seat truth)
- pos-sales (sales entry points)
- booking-order
- payment
- notification

Each service keeps code by module (controller/service/repository/model) to avoid a single oversized file.

## Distributed Database & Messaging

All relational services share the PostgreSQL database `cinema_management` (`DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/cinema_management`) with dedicated tables (`users`, `refresh_tokens`, `movies`, `events`, `showtimes`, `seats`, `holds`, `bookings`).

- **PostgreSQL 16**: Relational storage with ACID transactions and optimistic version locking (`seats.version`).
- **Redis 7**: High-speed distributed seat locks (`SET ... PX ... NX` + Lua release), idempotency key cache, and realtime Socket.IO pub/sub (`REDIS_URI=redis://127.0.0.1:6379`).
- **Apache Kafka**: Distributed event queue (`cinema.notifications` topic) between `booking-order` and `notification` (`KAFKA_BROKERS=127.0.0.1:9092`).

Run the services from `backend` with `npm run dev`.
