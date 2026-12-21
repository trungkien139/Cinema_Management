const {validateShowtimeIds}=require('../../../../../shared/inventory');
async function seatOverview(db,showtimeIds,loadLayouts){
 const ids=validateShowtimeIds(showtimeIds);
 if(!ids.length)return{items:[]};
 const [layouts,current]=await Promise.all([
  loadLayouts(ids),db.query('SELECT showtime_id,seat_id,status FROM seats WHERE showtime_id=ANY($1::text[])',[ids]),
 ]);
 const states=new Map(current.rows.map(row=>[JSON.stringify([row.showtime_id,row.seat_id]),row.status]));
 return{items:layouts.map(layout=>{
  const result={showtimeId:layout.showtimeId,total:layout.seatIds.length,booked:0,held:0,available:0,bookedSeats:[],availableSeats:[]};
  for(const seatId of layout.seatIds){
   const status=states.get(JSON.stringify([layout.showtimeId,seatId]))||'AVAILABLE';
   if(status==='BOOKED'){result.booked++;result.bookedSeats.push(seatId);}
   else if(status==='HELD')result.held++;
   else{result.available++;result.availableSeats.push(seatId);}
  }
  return result;
 })};
}
module.exports={seatOverview};
