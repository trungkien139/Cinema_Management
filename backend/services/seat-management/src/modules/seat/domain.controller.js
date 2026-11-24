const domains = require("../../../../../shared/domains");
function createDomainRouter(env, db) {
  return domains.router(env, {
    "sales-guard": async ({ showtimeIds }) => ({
      blocked:
        (
          await db.query(
            `SELECT 1 FROM seat_holds WHERE showtime_id=ANY($1::text[])
             AND (status='CONFIRMED' OR (status='ACTIVE' AND expires_at>NOW())) LIMIT 1`,
            [showtimeIds],
          )
        ).rowCount > 0,
    }),
  });
}
module.exports = { createDomainRouter };
