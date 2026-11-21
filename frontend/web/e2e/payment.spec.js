import { test, expect } from '@playwright/test';

const api='http://127.0.0.1:18080';
async function openCheckout(page, request) {
  const session=await(await request.post(`${api}/api/auth/register`,{data:{fullName:'Payment Regression',email:`payment-${crypto.randomUUID()}@example.test`,password:'secret123'}})).json();
  const headers={Authorization:`Bearer ${session.accessToken}`};
  const movie=(await(await request.get(`${api}/api/catalog/movies`)).json()).items[0];
  const show=(await(await request.get(`${api}/api/catalog/showtimes?movieId=${movie.movieId}`)).json()).items[0];
  const seats=(await(await request.get(`${api}/api/seats/${show.showtimeId}`)).json()).items.filter(seat=>seat.status==='AVAILABLE').slice(0,2).map(seat=>seat.seatId);
  expect(seats).toHaveLength(2);
  const created=await request.post(`${api}/api/bookings/create`,{headers:{...headers,'Idempotency-Key':crypto.randomUUID()},data:{showtimeId:show.showtimeId,seatIds:seats}});
  expect(created.ok()).toBeTruthy();const booking=await created.json();
  const initiated=await request.post(`${api}/api/bookings/pay`,{headers,data:{bookingId:booking.bookingId}});
  expect(initiated.ok()).toBeTruthy();const payment=await initiated.json();
  expect(new URL(payment.paymentUrl).pathname).toBe('/mock-payment');
  await page.addInitScript(s=>{localStorage.setItem('cinema_user',JSON.stringify(s.user));localStorage.setItem('cinema_access_token',s.accessToken);localStorage.setItem('cinema_refresh_token',s.refreshToken);},session);
  await page.goto(payment.paymentUrl,{waitUntil:'domcontentloaded'});
  await expect(page.getByRole('heading',{name:'Hoàn tất thanh toán',exact:true})).toBeVisible();
  await expect(page.locator('.mock-order-summary')).toContainText(movie.title);
  await expect(page.locator('.mock-order-summary')).toContainText(seats.join(', '));
  await expect(page.locator('.mock-reference')).toHaveText(payment.paymentRef);
  return {booking,payment,headers,seats};
}

for (const method of ['qr','card']) {
  test(`phamthehiep checkout preserves ${method} selection and confirms the booked ticket`,async({page,request},testInfo)=>{
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    const {booking,headers}=await openCheckout(page,request);
    const qr=page.getByRole('button',{name:/Quét mã QR/}),card=page.getByRole('button',{name:/Thẻ ngân hàng/});
    await expect(qr).toHaveAttribute('aria-pressed','true');
    if(method==='card') {
      await card.click();await expect(card).toHaveAttribute('aria-pressed','true');await expect(qr).toHaveAttribute('aria-pressed','false');
      await expect(page.locator('.mock-card-preview')).toBeVisible();
    }else await expect(page.locator('.mock-qr')).toBeVisible();
    await page.screenshot({path:testInfo.outputPath(`checkout-${method}.png`),fullPage:true});
    await page.getByRole('button',{name:'Xác nhận thanh toán',exact:true}).click();
    await expect(page).not.toHaveURL(/mock-payment/);
    await expect(page.getByText('Tải mã QR',{exact:true})).toBeVisible();
    const status=await(await request.get(`${api}/api/bookings/status/${booking.bookingId}`,{headers})).json();
    expect(status.bookingStatus).toBe('BOOKED');expect(status.paymentStatus).toBe('PAID');expect(errors).toEqual([]);
  });
}

test('checkout cancellation never marks a ticket paid or confirms its seats',async({page,request})=>{
  const {booking,headers,seats}=await openCheckout(page,request);
  await page.getByRole('button',{name:'Hủy giao dịch',exact:true}).click();
  await expect(page).not.toHaveURL(/mock-payment/);
  const status=await(await request.get(`${api}/api/bookings/status/${booking.bookingId}`,{headers})).json();
  expect(status.bookingStatus).toBe('FAILED');expect(status.paymentStatus).toBe('UNPAID');
  const state=(await(await request.get(`${api}/api/seats/${booking.showtimeId}`)).json()).items;
  expect(state.filter(seat=>seats.includes(seat.seatId)).every(seat=>seat.status!=='BOOKED')).toBeTruthy();
  await expect(page.locator('.ticket-qr')).toHaveCount(0);
});

test('expired checkout retains branch UI and disables successful payment',async({page,request})=>{
  const {booking}=await openCheckout(page,request);
  await page.clock.install({time:new Date(new Date(booking.holdExpiresAt).getTime()+1000)});
  await page.reload({waitUntil:'domcontentloaded'});
  await expect(page.getByText('Ghế đã hết hạn giữ. Vui lòng chọn ghế và tạo đơn mới.',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Xác nhận thanh toán',exact:true})).toBeDisabled();
  await expect(page.getByRole('button',{name:/Quét mã QR/})).toBeVisible();await expect(page.getByRole('button',{name:/Thẻ ngân hàng/})).toBeVisible();
});

test('direct checkout without booking parameters reports the branch error screen',async({page})=>{
  await page.goto('/mock-payment');
  await expect(page.getByRole('heading',{name:'Không thể mở thanh toán',exact:true})).toBeVisible();
  await expect(page.getByText('Không tìm thấy mã đơn thanh toán.',{exact:true})).toBeVisible();
});
