const fs = require("node:fs");
const { chromium } = require("../../frontend/web/node_modules/playwright");
const { config } = require("./live-data");
(async () => {
  if (!process.env.LIVE_SMOKE_ADMIN_PASSWORD)
    throw new Error("LIVE_SMOKE_ADMIN_PASSWORD_REQUIRED");
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({
        viewport: { width: 1365, height: 900 },
      }),
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(config().FRONTEND_URL, { waitUntil: "domcontentloaded" });
    await page
      .getByRole("button", { name: "Book now", exact: true })
      .first()
      .waitFor();
    await page.screenshot({ path: "docs/verification/live/ui-home.png" });
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.locator("input[name=email]").fill("admin");
    await page
      .locator("input[name=password]")
      .fill(process.env.LIVE_SMOKE_ADMIN_PASSWORD);
    await page.locator(".auth-submit").click();
    await page.getByRole("button", { name: "Admin", exact: true }).waitFor();
    await page.getByRole("button", { name: "Admin", exact: true }).click();
    await page.locator(".admin-shell").waitFor();
    await page
      .getByText("Đang tải dữ liệu quản trị…", { exact: true })
      .waitFor({ state: "hidden" });
    if (await page.locator(".admin-notice.error-text").count())
      throw new Error("ADMIN_LOAD_ERROR");
    await page.screenshot({ path: "docs/verification/live/ui-admin.png" });
    if (errors.length) throw new Error(errors.join(","));
    fs.writeFileSync(
      "docs/verification/live/browser-login.json",
      JSON.stringify(
        {
          at: new Date().toISOString(),
          formLogin: true,
          adminLoaded: true,
          pageErrors: errors,
          passed: true,
        },
        null,
        2,
      ) + "\n",
    );
    console.log("Live browser login and Admin dashboard passed.");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
