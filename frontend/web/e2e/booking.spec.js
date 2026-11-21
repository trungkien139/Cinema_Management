import { test, expect } from "@playwright/test";
test("catalog → booking → My Tickets → mock checkout → paid QR and refund", async ({
  page,
  request,
}) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const res = await request.post("http://127.0.0.1:18080/api/auth/register", {
    data: {
      fullName: "Browser Test",
      email: `browser-${crypto.randomUUID()}@example.test`,
      password: "secret123",
    },
  });
  expect(res.ok()).toBeTruthy();
  const session = await res.json();
  await page.addInitScript((s) => {
    localStorage.setItem("cinema_user", JSON.stringify(s.user));
    localStorage.setItem("cinema_access_token", s.accessToken);
    localStorage.setItem("cinema_refresh_token", s.refreshToken);
  }, session);
  await page.goto("/");
  await page
    .getByRole("button", { name: "Book now", exact: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog", { name: "Đặt vé", exact: true });
  await expect(dialog.locator(".seat-item.available").first()).toBeEnabled();
  await dialog.locator(".seat-item.available").first().click();
  await dialog
    .getByRole("button", { name: "Xác nhận đặt vé", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Xác nhận đặt vé", exact: true }),
  ).toBeVisible();
  await page.locator(".payment-modal .close-btn").click();
  await dialog.locator(".close-btn").click();
  await page.getByRole("button", { name: "My tickets", exact: true }).click();
  await page
    .getByRole("button", { name: "Thanh toan", exact: true })
    .first()
    .click();
  await page
    .getByRole("button", { name: "Tiếp tục thanh toán", exact: true })
    .click();
  await expect(page).toHaveURL(/mock-payment/);
  await page
    .getByRole("button", { name: "Xác nhận thanh toán", exact: true })
    .click();
  await expect(page.getByText("Tải mã QR", { exact: true })).toBeVisible();
  page.on("dialog", (d) => d.accept());
  await page
    .getByRole("button", { name: "Huy ve va hoan tien", exact: true })
    .click();
  await expect(page.locator(".ticket-card").first()).toContainText("Da huy");
  expect(errors).toEqual([]);
});

test("one-web admin creates a room/showtime, edits it, reads reports and rejects an invalid ticket", async ({
  page,
  request,
}) => {
  const suffix = crypto.randomUUID().slice(0, 8),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const res = await request.post("http://127.0.0.1:18080/api/auth/register", {
    data: {
      fullName: "Browser Admin",
      email: `admin-${suffix}@example.test`,
      password: "secret123",
      adminSecret: "browser-test-admin",
    },
  });
  const session = await res.json();
  expect(session.user.role).toBe("ADMIN");
  await page.addInitScript((s) => {
    localStorage.setItem("cinema_user", JSON.stringify(s.user));
    localStorage.setItem("cinema_access_token", s.accessToken);
    localStorage.setItem("cinema_refresh_token", s.refreshToken);
  }, session);
  await page.goto("/");
  await page.getByRole("button", { name: "Admin", exact: true }).click();
  await page.getByRole("navigation", { name: "Quản trị" }).getByRole("button", { name: "Phòng chiếu" }).click();
  await page.getByLabel("Tên phòng", { exact: true }).fill(`Room ${suffix}`);
  await page
    .getByLabel("Danh sách ghế (phân cách dấu phẩy)", { exact: true })
    .fill("A1,A2,A3");
  await page.getByRole("button", { name: "Thêm phòng", exact: true }).click();
  await expect(
    page.getByRole("button", { name: `Sửa phòng Room ${suffix}`, exact: true }),
  ).toBeVisible();
  await page.getByRole("navigation", { name: "Quản trị" }).getByRole("button", { name: "Suất chiếu" }).click();
  await page
    .getByLabel("Phim cho suất", { exact: true })
    .selectOption({ index: 1 });
  await page
    .getByLabel("Phòng cho suất", { exact: true })
    .selectOption({ label: `Room ${suffix}` });
  await page.getByLabel("Nhãn suất", { exact: true }).fill(`Session ${suffix}`);
  await page
    .getByLabel("Bắt đầu", { exact: true })
    .fill(new Date(Date.now() + 8 * 86400000).toISOString().slice(0, 16));
  await page
    .getByLabel("Kết thúc", { exact: true })
    .fill(
      new Date(Date.now() + 8 * 86400000 + 2 * 3600000)
        .toISOString()
        .slice(0, 16),
    );
  await page.getByRole("button", { name: "Tạo suất", exact: true }).click();
  await page
    .getByRole("button", { name: `Sửa suất Session ${suffix}`, exact: true })
    .click();
  await page.getByLabel("Nhãn suất", { exact: true }).fill(`Edited ${suffix}`);
  await page.getByRole("button", { name: "Lưu suất", exact: true }).click();
  await expect(
    page.getByRole("button", {
      name: `Sửa suất Edited ${suffix}`,
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole("navigation", { name: "Quản trị" }).getByRole("button", { name: "Báo cáo" }).click();
  await page.getByRole("button", { name: "Xem báo cáo", exact: true }).click();
  await expect(
    page.getByRole("columnheader", { name: "Doanh thu", exact: true }),
  ).toBeVisible();
  await page.getByRole("navigation", { name: "Quản trị" }).getByRole("button", { name: "Kiểm vé" }).click();
  await page
    .getByLabel("Mã vé hoặc QR", { exact: true })
    .fill(crypto.randomUUID());
  await page.locator(".admin-operations").getByRole("button", { name: "Kiểm vé", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("TICKET_NOT_FOUND");
  expect(errors).toEqual([]);
});

test("sign-in form uses the configured canonical auth service", async ({
  page,
  request,
}) => {
  const email = `login-${crypto.randomUUID()}@example.test`;
  const created = await request.post(
    "http://127.0.0.1:18080/api/auth/register",
    { data: { fullName: "Login Browser", email, password: "secret123" } },
  );
  expect(created.ok()).toBeTruthy();
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByLabel("Email or username", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill("secret123");
  await page
    .locator(".auth-modal")
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Sign out", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Sign out", exact: true }),
  ).toBeVisible();
});

test('original customer films retain poster, backdrop, trailer, duration and bookable sessions',async({page,request})=>{
  const response=await request.get('http://127.0.0.1:18080/api/catalog/movies');
  const movies=(await response.json()).items;
  expect(movies.filter(movie=>movie.movieId.startsWith('web-movie-'))).toHaveLength(20);
  const dune=movies.find(movie=>movie.title==='Dune: Part Two');
  expect(dune.duration).toBe('166 min');expect(dune.releaseDate).toBe('2024');expect(dune.trailerUrl).toContain('youtube.com/embed/');expect(dune.backdrop).not.toBe(dune.poster);
  const sessions=await request.get(`http://127.0.0.1:18080/api/catalog/showtimes?movieId=${dune.movieId}`);
  expect((await sessions.json()).items.length).toBeGreaterThan(0);
  await page.goto('/',{waitUntil:'domcontentloaded'});
  const card=page.locator('.movie-card').filter({has:page.getByRole('heading',{name:'Dune: Part Two',exact:true})});
  await expect(card.locator('img')).toHaveAttribute('src',dune.poster);await expect(card).toContainText('166 min');
  await card.hover();
  await card.getByRole('button',{name:'Trailer',exact:false}).click();
  await expect(page.locator('.backdrop-image')).toHaveAttribute('src',dune.backdrop);
  await expect(page.getByRole('button',{name:'Watch Trailer'})).toBeEnabled();
});
