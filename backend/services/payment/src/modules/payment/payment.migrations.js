async function ensurePaymentSchema(pool) {
  await pool.query(`
    ALTER TABLE payments
      ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'VNPAY',
      ADD COLUMN IF NOT EXISTS provider_txn_ref TEXT,
      ADD COLUMN IF NOT EXISTS provider_transaction_no TEXT,
      ADD COLUMN IF NOT EXISTS provider_paid_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS processing_started_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS refund_request_id TEXT,
      ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

    ALTER TABLE bookings
      ADD COLUMN IF NOT EXISTS payment_ref TEXT;

    ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_status_check;
    UPDATE payments SET status = 'PAID' WHERE status = 'SUCCESS';
    ALTER TABLE payments
      ADD CONSTRAINT payments_status_check
      CHECK (status IN (
        'PENDING', 'PROCESSING', 'PAID', 'FAILED',
        'REFUND_PENDING', 'REFUNDED', 'REVIEW'
      ));

    UPDATE payments
      SET provider_txn_ref = payment_ref
      WHERE provider_txn_ref IS NULL;

    CREATE UNIQUE INDEX IF NOT EXISTS payments_provider_txn_ref_idx
      ON payments(provider_txn_ref);
  `);
}

module.exports = { ensurePaymentSchema };
