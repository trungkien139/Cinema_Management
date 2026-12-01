const test=require('node:test'),assert=require('node:assert/strict');
const {seatOverview}=require('../services/seat-management/src/modules/seat/overview');
test('batched overview preserves occupied/held/unseeded seats and ignores removed layout seats',async()=>{
 let queries=0,lookups=0;
 const result=await seatOverview({query:async(sql,args)=>{
  queries++;assert.deepEqual(args,[['s1','s2']]);
  return{rows:[{showtime_id:'s1',seat_id:'A1',status:'BOOKED'},{showtime_id:'s1',seat_id:'A2',status:'HELD'},{showtime_id:'s1',seat_id:'removed',status:'BOOKED'}]};
 }},['s1','s1','s2'],async ids=>{lookups++;assert.deepEqual(ids,['s1','s2']);return[{showtimeId:'s1',seatIds:['A1','A2','A3']},{showtimeId:'s2',seatIds:['B1']}];});
 assert.equal(queries,1);assert.equal(lookups,1);
 assert.deepEqual(result.items,[{showtimeId:'s1',total:3,booked:1,held:1,available:1,bookedSeats:['A1'],availableSeats:['A3']},{showtimeId:'s2',total:1,booked:0,held:0,available:1,bookedSeats:[],availableSeats:['B1']}]);
});
test('overview bounds input and empty input does not contact either owner',async()=>{
 const fail=()=>{throw Error('Unexpected I/O');};
 assert.deepEqual(await seatOverview({query:fail},[],fail),{items:[]});
 for(const ids of [undefined,'s1',[null],[''],['x'.repeat(201)],Array(201).fill('s')])await assert.rejects(seatOverview({query:fail},ids,fail),/INVALID_SHOWTIME_IDS/);
});
