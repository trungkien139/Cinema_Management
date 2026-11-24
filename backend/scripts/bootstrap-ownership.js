const { Pool } = require("pg");
const { migrate } = require("./migrate-ownership");
(async () => {
  const url = process.env.DATABASE_URL,
    p = new Pool({ connectionString: url });
  let started = false;
  try {
    started =
      !!(await p.query("SELECT to_regclass('ownership_admin.moves') t")).rows[0]
        .t && !!(await p.query("SELECT 1 FROM ownership_admin.moves")).rowCount;
  } finally {
    await p.end();
  }
  if (!started) {
    await require("./migrate").migrate({ databaseUrl: url });
    await migrate({ url, action: "prepare" });
  }
  for (const domain of [
    "catalog",
    "seat",
    "booking",
    "payment",
    "notification",
  ])
    await migrate({
      url,
      action: "up",
      domain,
      password: process.env.OWNERSHIP_ROLE_PASSWORD,
    });
  console.log(
    "Five domain schemas ready; runtime roles have no cross-domain table grants.",
  );
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
