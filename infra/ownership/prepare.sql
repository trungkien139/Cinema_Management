BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('ownership:prepare',0));
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS show_starts_at TIMESTAMPTZ;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS show_ends_at TIMESTAMPTZ;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS snapshot_movie_id TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS snapshot_room_id TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS snapshot_room_name TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS snapshot_cinema_name TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS price_version TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_sync_pending BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE bookings b SET show_starts_at=s.starts_at,show_ends_at=s.ends_at,snapshot_movie_id=s.movie_id,snapshot_room_id=s.room_id,snapshot_room_name=r.name,snapshot_cinema_name=r.cinema_name
 FROM showtimes s JOIN rooms r ON r.room_id=s.room_id WHERE b.showtime_id=s.showtime_id AND b.show_starts_at IS NULL;
ALTER TABLE showtimes ADD COLUMN IF NOT EXISTS quote_version BIGINT NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS catalog_events(event_id BIGSERIAL PRIMARY KEY,showtime_id TEXT NOT NULL,payload JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS reporting_sessions(showtime_id TEXT PRIMARY KEY,event_version BIGINT NOT NULL,payload JSONB NOT NULL,deleted BOOLEAN NOT NULL DEFAULT FALSE);
CREATE TABLE IF NOT EXISTS projection_offsets(name TEXT PRIMARY KEY,last_version BIGINT NOT NULL DEFAULT 0,synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE OR REPLACE FUNCTION advance_quote_version() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.quote_version=OLD.quote_version+1; RETURN NEW; END $$;
DROP TRIGGER IF EXISTS quote_changed ON showtimes;
CREATE TRIGGER quote_changed BEFORE UPDATE ON showtimes FOR EACH ROW EXECUTE FUNCTION advance_quote_version();
CREATE OR REPLACE FUNCTION append_catalog_sessions() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE x RECORD; target TEXT;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('catalog:feed',0));
 IF TG_TABLE_NAME='showtimes' THEN
  IF TG_OP='DELETE' THEN INSERT INTO catalog_events(showtime_id,payload) VALUES(OLD.showtime_id,jsonb_build_object('deleted',TRUE)); RETURN OLD; END IF;
  target=NEW.showtime_id;
 END IF;
 FOR x IN SELECT s.*,m.title,r.name AS room_name,r.cinema_name,(SELECT count(*) FROM room_seats WHERE room_id=s.room_id) AS capacity
 FROM showtimes s JOIN movies m ON m.movie_id=s.movie_id JOIN rooms r ON r.room_id=s.room_id WHERE target IS NULL OR s.showtime_id=target LOOP
 INSERT INTO catalog_events(showtime_id,payload) VALUES(x.showtime_id,jsonb_build_object('showtimeId',x.showtime_id,'movieId',x.movie_id,'movieTitle',x.title,'roomId',x.room_id,'roomName',x.room_name,'cinemaName',x.cinema_name,'startsAt',x.starts_at,'capacity',x.capacity,'active',x.active,'priceVersion',x.quote_version));
 END LOOP;
 RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS sessions_feed ON showtimes;
CREATE TRIGGER sessions_feed AFTER INSERT OR UPDATE OR DELETE ON showtimes FOR EACH ROW EXECUTE FUNCTION append_catalog_sessions();
DROP TRIGGER IF EXISTS sessions_feed ON movies;
CREATE TRIGGER sessions_feed AFTER UPDATE ON movies FOR EACH STATEMENT EXECUTE FUNCTION append_catalog_sessions();
DROP TRIGGER IF EXISTS sessions_feed ON rooms;
CREATE TRIGGER sessions_feed AFTER UPDATE ON rooms FOR EACH STATEMENT EXECUTE FUNCTION append_catalog_sessions();
DROP TRIGGER IF EXISTS sessions_feed ON room_seats;
CREATE TRIGGER sessions_feed AFTER INSERT OR UPDATE OR DELETE ON room_seats FOR EACH STATEMENT EXECUTE FUNCTION append_catalog_sessions();
-- Emit a bootstrap snapshot before ownership changes, no runtime cross-schema copy.
UPDATE showtimes SET updated_at=updated_at;
COMMIT;
