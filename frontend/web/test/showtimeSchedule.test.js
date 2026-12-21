import test from 'node:test';
import assert from 'node:assert/strict';
import { overlappingShowtimes } from '../src/pages/admin/showtimeSchedule.js';

const show = {showtimeId:'s1', roomId:'r1', active:true, startsAt:'2026-12-05T10:00:00+07:00', endsAt:'2026-12-05T12:00:00+07:00'};
const form = (start, end) => ({roomId:'r1', startsAt:start, endsAt:end});

test('detects partial overlap and a new range covering the existing show', () => {
  for (const f of [form('2026-12-05T11:00:00+07:00','2026-12-05T13:00:00+07:00'), form('2026-12-05T09:00:00+07:00','2026-12-05T13:00:00+07:00')]) assert.deepEqual(overlappingShowtimes([show], f), [show]);
});
test('adjacent shows and different rooms do not overlap', () => {
  assert.equal(overlappingShowtimes([show], form('2026-12-05T12:00:00+07:00','2026-12-05T14:00:00+07:00')).length, 0);
  assert.equal(overlappingShowtimes([show], form('2026-12-05T08:00:00+07:00','2026-12-05T10:00:00+07:00')).length, 0);
  assert.equal(overlappingShowtimes([{...show,roomId:'r2'}], form(show.startsAt, show.endsAt)).length, 0);
});
test('ignores inactive shows and the show being edited', () => {
  assert.equal(overlappingShowtimes([{...show,active:false}], form(show.startsAt,show.endsAt)).length, 0);
  assert.equal(overlappingShowtimes([show], form(show.startsAt,show.endsAt), 's1').length, 0);
});
test('compares instants across timezone offsets and handles legacy missing ends', () => {
  assert.equal(overlappingShowtimes([show], form('2026-12-05T04:00:00Z','2026-12-05T06:00:00Z')).length, 1);
  assert.equal(overlappingShowtimes([{...show,endsAt:null}], form('2026-12-05T12:30:00+07:00','2026-12-05T14:00:00+07:00')).length, 1);
});
test('incomplete and reversed input does not produce a conflict warning', () => {
  for (const f of [form('',''), form(show.endsAt,show.startsAt), form(show.startsAt,show.startsAt)]) assert.deepEqual(overlappingShowtimes([show],f), []);
});
