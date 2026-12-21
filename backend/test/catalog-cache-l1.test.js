const test = require("node:test");
const assert = require("node:assert/strict");

process.env.CATALOG_L1_TTL_MS = "60";
const { createCatalogCache } = require("../services/catalog/src/modules/catalog/cache");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fixture() {
  const state = { revision: "1", dbReads: 0, loads: 0 };
  const db = {
    query: async () => {
      state.dbReads++;
      return { rows: [{ version: state.revision }] };
    },
  };
  // Port 1 is unreachable: Redis errors take the documented fallback path.
  const cache = createCatalogCache("redis://127.0.0.1:1", db);
  const load = async () => {
    state.loads++;
    return [{ n: state.loads }];
  };
  return { state, cache, load };
}

test("serves from process memory inside the L1 window without touching PostgreSQL or Redis", async () => {
  const { state, cache, load } = fixture();
  try {
    const first = await cache.get("movies", load);
    const second = await cache.get("movies", load);
    assert.deepEqual(second, first);
    assert.equal(state.loads, 1);
    assert.equal(state.dbReads, 1);
    assert.equal(cache.metrics.l1Hits, 1);
  } finally {
    cache.close();
  }
});

test("re-checks the durable revision after the window and keeps the value while it is unchanged", async () => {
  const { state, cache, load } = fixture();
  try {
    await cache.get("movies", load);
    await sleep(80);
    await cache.get("movies", load);
    assert.equal(state.dbReads, 2);
    assert.equal(state.loads, 1);
  } finally {
    cache.close();
  }
});

test("a changed catalog revision is never served stale beyond the window", async () => {
  const { state, cache, load } = fixture();
  try {
    assert.deepEqual(await cache.get("movies", load), [{ n: 1 }]);
    state.revision = "2";
    await sleep(80);
    assert.deepEqual(await cache.get("movies", load), [{ n: 2 }]);
    assert.equal(state.loads, 2);
  } finally {
    cache.close();
  }
});

test("concurrent misses for one key share a single load", async () => {
  const { state, cache } = fixture();
  try {
    const slow = async () => {
      state.loads++;
      await sleep(30);
      return ["x"];
    };
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => cache.get("showtimes:all", slow)));
    assert.equal(state.loads, 1);
    for (const result of results) assert.deepEqual(result, ["x"]);
  } finally {
    cache.close();
  }
});

test("keys are cached independently", async () => {
  const { state, cache, load } = fixture();
  try {
    await cache.get("movies", load);
    await cache.get("events", load);
    assert.equal(state.loads, 2);
  } finally {
    cache.close();
  }
});
