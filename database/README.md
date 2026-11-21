# Database & Messaging Infrastructure

Primary relational database: PostgreSQL 16 (`cinema-postgres` on port `5432`)
Distributed lock, cache & realtime pub/sub: Redis 7 (`cinema-redis` on port `6379`)
Distributed event streaming / queue: Apache Kafka (`cinema-kafka` on port `9092`)

Relational tables:

- users
- refresh_tokens
- movies
- events
- showtimes
- seats
- holds
- bookings
