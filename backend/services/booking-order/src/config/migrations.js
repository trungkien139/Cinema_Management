async function ensureBookingSchema(pool) {
  await pool.query(`
    DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'refresh_tokens'
          AND column_name = 'id' AND data_type IN ('text', 'uuid')) THEN
        ALTER TABLE refresh_tokens ALTER COLUMN id SET DEFAULT gen_random_uuid();
      END IF;
    END $$;
    ALTER TABLE users
      ADD COLUMN IF NOT EXISTS avatar_url TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS password_reset_token_hash TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS password_reset_expires_at TIMESTAMPTZ;
    ALTER TABLE bookings
      ADD COLUMN IF NOT EXISTS refund_ref TEXT,
      ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ;
    ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_booking_status_check;
    ALTER TABLE bookings ADD CONSTRAINT bookings_booking_status_check
      CHECK (booking_status IN ('PENDING_PAYMENT', 'PAYING', 'BOOKED', 'FAILED',
        'PAYMENT_REVIEW', 'CANCELLING', 'CANCELLED'));
  `);
}
module.exports = { ensureBookingSchema };
