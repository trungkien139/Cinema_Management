// Booking-owned aggregates. One SQL snapshot; no cross-database reads.
function dateRange(query={}){
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const valid=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
 const to=query.to||today;
 if(!valid(to))throw Object.assign(new Error('INVALID_ANALYTICS_RANGE'),{statusCode:400});
 const from=query.from||new Date(Date.parse(to+'T00:00:00Z')-29*86400000).toISOString().slice(0,10);
 if(!valid(from)||from>to||Date.parse(to)-Date.parse(from)>365*86400000)throw Object.assign(new Error('INVALID_ANALYTICS_RANGE'),{statusCode:400});
 return {from,to};
}
async function getAnalytics(db,query={}){
 const range=dateRange(query),includeSamples=query.includeSamples==='true';
 const {rows}=await db.query(`WITH scoped AS (
 SELECT *,booking_status='BOOKED' AND payment_status='PAID' AS paid,
 (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day
 FROM bookings WHERE created_at>=($1::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
 AND created_at<(($2::date+1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
 AND ($3::boolean OR COALESCE(request_key,'') NOT LIKE 'admin-sample-%')
 ), days AS (SELECT generate_series($1::date,$2::date,INTERVAL '1 day')::date AS day)
 SELECT json_build_object(
 'totals',(SELECT json_build_object('bookings',COUNT(*),'paidBookings',COUNT(*) FILTER(WHERE paid),
 'customers',COUNT(DISTINCT user_id) FILTER(WHERE paid),'soldSeats',COALESCE(SUM(cardinality(seat_ids)) FILTER(WHERE paid),0),
 'revenue',COALESCE(SUM(total_amount) FILTER(WHERE paid),0),'refunded',COALESCE(SUM(total_amount) FILTER(WHERE payment_status='REFUNDED'),0),
 'cancelled',COUNT(*) FILTER(WHERE booking_status='CANCELLED')) FROM scoped),
 'daily',(SELECT COALESCE(json_agg(d ORDER BY d.day),'[]'::json) FROM (
 SELECT days.day::text AS day,COUNT(s.booking_id)::int AS bookings,COUNT(s.booking_id) FILTER(WHERE s.paid)::int AS "paidBookings",
 COALESCE(SUM(s.total_amount) FILTER(WHERE s.paid),0)::float AS revenue FROM days LEFT JOIN scoped s ON s.day=days.day GROUP BY days.day) d),
 'movies',(SELECT COALESCE(json_agg(m ORDER BY m."paidBookings" DESC,m."movieTitle"),'[]'::json) FROM (
 SELECT movie_title AS "movieTitle",COUNT(*)::int AS bookings,COUNT(*) FILTER(WHERE paid)::int AS "paidBookings",
 COUNT(DISTINCT user_id) FILTER(WHERE paid)::int AS customers,COALESCE(SUM(cardinality(seat_ids)) FILTER(WHERE paid),0)::int AS "soldSeats",
 COALESCE(SUM(total_amount) FILTER(WHERE paid),0)::float AS revenue FROM scoped GROUP BY movie_title) m)
 ) AS data`,[range.from,range.to,includeSamples]);
 return {...rows[0].data,range,includeSamples,timezone:'Asia/Ho_Chi_Minh',basis:'booking_created_at',generatedAt:new Date().toISOString()};
}
module.exports={dateRange,getAnalytics};
