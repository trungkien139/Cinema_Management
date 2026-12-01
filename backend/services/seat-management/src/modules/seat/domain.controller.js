const domains = require("../../../../../shared/domains");
function createDomainRouter(env, db) {
  return domains.router(env, {
    overview:async({showtimeIds})=>require('./overview').seatOverview(db,showtimeIds,async ids=>{
      if(domains.enabled())return(await domains.call('catalog','seat-layouts',{showtimeIds:ids},env)).items;
      return require('../../../../../shared/inventory').getShowtimeLayouts(db,ids);
    }),
    "sales-freeze": async ({ operationId }) => {
      if (!require("../../../../../shared/sales-barrier").independent()) throw new Error("INDEPENDENT_DATABASES_REQUIRED");
      return require("../../../../../shared/sales-barrier").freeze(db, operationId);
    },
    "sales-thaw": async ({ operationId }) => {
      if (!require("../../../../../shared/sales-barrier").independent()) throw new Error("INDEPENDENT_DATABASES_REQUIRED");
      return require("../../../../../shared/sales-barrier").thaw(db, operationId);
    },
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
