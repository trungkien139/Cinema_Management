const test = require("node:test");
const assert = require("node:assert/strict");
const { FailoverPool } = require("../shared/database");

test("connection acquisition moves to the surviving proxy", async () => {
  const pool = new FailoverPool("postgres://test:test@localhost/source", {}, ["proxy-a:5432", "proxy-b:5432"]);
  let first = 0, second = 0;
  const client = { release() {} };
  pool.pools[0].connect = async () => { first++; throw new Error("ECONNREFUSED"); };
  pool.pools[1].connect = async () => { second++; return client; };
  assert.equal(await pool.connect(), client);
  assert.equal(await pool.connect(), client);
  assert.equal(first, 1); assert.equal(second, 2);
  await pool.end();
});

test("an ambiguous SQL outcome is never replayed on the other proxy", async () => {
  const pool = new FailoverPool("postgres://test:test@localhost/source", {}, ["proxy-a:5432", "proxy-b:5432"]);
  let writes = 0, alternate = 0, released;
  const error = new Error("connection lost after commit");
  pool.pools[0].connect = async () => ({ query: async () => { writes++; throw error; }, release: e => { released=e; } });
  pool.pools[1].connect = async () => { alternate++; throw new Error("must not replay"); };
  await assert.rejects(pool.query("COMMIT"), e => e===error);
  assert.equal(writes, 1); assert.equal(alternate, 0); assert.equal(released,error);
  await pool.end();
});
