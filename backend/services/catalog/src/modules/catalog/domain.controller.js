const domains = require("../../../../../shared/domains");
function createDomainRouter(env, db) {
  return domains.router(env, {
    'seat-layouts':async({showtimeIds})=>({items:await require('../../../../../shared/inventory').getShowtimeLayouts(db,showtimeIds)}),
    "sales-operation": async ({ operationId }) => {
      if (!require("../../../../../shared/sales-barrier").independent()) throw new Error("INDEPENDENT_DATABASES_REQUIRED");
      const { rows } = await db.query("SELECT status FROM sales_operations WHERE operation_id=$1", [operationId]);
      return { status: rows[0]?.status || "UNKNOWN" };
    },
    offer: async ({ showtimeId, seatIds, sellable = true }) => {
      const inventory = require("../../../../../shared/inventory");
      const s = seatIds
        ? await inventory.validateSelection(db, showtimeId, seatIds)
        : await inventory.getShowtime(db, showtimeId, { sellable });
      return {
        ...s,
        priceVersion: require("node:crypto")
          .createHash("sha256")
          .update(
            JSON.stringify([
              s.quote_version,
              s.movie_id,
              s.room_id,
              s.starts_at,
              s.ends_at,
              s.seat_price,
              s.seats,
              s.room_name,
              s.cinema_name,
            ]),
          )
          .digest("hex"),
        quoteExpiresAt: new Date(Date.now() + 30000).toISOString(),
      };
    },
    events: async ({ after = 0 }) => {
      if (!/^\d+$/.test(String(after))) throw new Error("INVALID_WATERMARK");
      const rows = (
        await db.query(
          "SELECT event_id::text,showtime_id,payload,created_at FROM catalog_events WHERE event_id>$1 ORDER BY event_id LIMIT 200",
          [after],
        )
      ).rows;
      return { items: rows };
    },
  });
}
module.exports = { createDomainRouter };
