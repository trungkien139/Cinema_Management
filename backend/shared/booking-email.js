const net=require('node:net');
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const display=value=>value===undefined||value===null||value===''?'Chưa cập nhật':String(value);
function notificationRecipient(user,adminRecipient){
 const email=String(user?.email||'').trim();
 // The legacy admin login is a username stored in the email column. Only this
 // exact ADMIN account may use the operator's explicitly configured mailbox.
 if(user?.role==='ADMIN'&&email==='admin'){
  const address=String(adminRecipient||'').trim();
  if(/^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(address))return address;
 }
 return email;
}
function posterUrl(value){try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||net.isIP(u.hostname)||u.hostname==='localhost'||/\.(local|localhost|ts\.net)$/.test(u.hostname))return null;return u.href;}catch{return null;}}
function paymentState(status){
 const states={PAID:['ĐÃ THANH TOÁN','#047857','#d1fae5'],UNPAID:['CHƯA THANH TOÁN','#b45309','#fef3c7'],PENDING:['CHƯA THANH TOÁN','#b45309','#fef3c7'],FAILED:['CHƯA THANH TOÁN','#b45309','#fef3c7'],REFUNDED:['ĐÃ HOÀN TIỀN','#1d4ed8','#dbeafe'],REFUND_PENDING:['ĐANG CHỜ HOÀN TIỀN','#b45309','#fef3c7']};
 return states[status]||['CHƯA XÁC NHẬN THANH TOÁN','#475569','#e2e8f0'];
}
function renderBookingEmail(details){
 const d=details||{},seats=Array.isArray(d.seatIds)?d.seatIds:[];
 const [label,color,background]=paymentState(d.paymentStatus);
 let date='Chưa cập nhật';
 if(d.startsAt&&Number.isFinite(new Date(d.startsAt).getTime()))date=new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(d.startsAt));
 else if(d.showDate&&d.showMonth&&d.showYear)date=`${String(d.showDate).padStart(2,'0')}/${String(d.showMonth).padStart(2,'0')}/${d.showYear} · ${display(d.showtimeLabel)}`;
 const amount=d.totalAmount!==null&&d.totalAmount!==undefined&&Number.isFinite(Number(d.totalAmount))?new Intl.NumberFormat('vi-VN',{style:'currency',currency:'VND',maximumFractionDigits:0}).format(Number(d.totalAmount)):'Chưa cập nhật';
 const rows=[['Họ và tên',display(d.customerName)],['Số điện thoại',display(d.customerPhone)],['Email',display(d.customerEmail)],['Tên phim',display(d.movieTitle)],['Suất chiếu',date],['Số lượng ghế',String(seats.length)],['Ghế',seats.length?seats.join(', '):'Chưa cập nhật'],['Tổng tiền',amount],['Trạng thái thanh toán',label],['Mã đặt vé',display(d.bookingId)]];
 if(d.bookingStatus==='CANCELLED'||d.event==='BOOKING_CANCELLED')rows.push(['Trạng thái đặt vé','Đã hủy']);
 const headline=d.event==='BOOKING_CANCELLED'?'Thông báo hủy vé':'Thông tin đặt vé';
 const text=`CineMax — ${headline}\n\n${label}\n\n${rows.map(([k,v])=>k+': '+v).join('\n')}\n\nTrạng thái ghi nhận tại thời điểm phát sinh thông báo. Vui lòng kiểm tra vé trong tài khoản CineMax.`;
 const poster=posterUrl(d.poster);
 const html=`<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#172033"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:24px 12px"><table role="presentation" width="600" cellspacing="0" cellpadding="0" style="width:100%;max-width:600px;background:#fff;border-radius:16px;overflow:hidden"><tr><td style="padding:24px;background:#111827;color:white"><div style="font-size:28px;font-weight:800;color:#fb7185">CineMax</div><h1 style="font-size:22px;margin:12px 0 0">${escape(headline)}</h1></td></tr><tr><td style="padding:24px"><div style="padding:20px;border:2px solid ${color};border-radius:12px;background:${background};color:${color};text-align:center"><div style="font-size:12px;font-weight:bold;letter-spacing:1px">TRẠNG THÁI THANH TOÁN</div><div style="font-size:25px;line-height:1.4;font-weight:800;margin-top:8px">${escape(label)}</div></div><h2 style="font-size:22px;margin:24px 0 16px">${escape(display(d.movieTitle))}</h2>${poster?`<div style="text-align:center;margin-bottom:24px"><img src="${escape(poster)}" alt="Poster ${escape(display(d.movieTitle))}" width="180" style="display:inline-block;max-width:100%;height:auto;border-radius:10px;border:0"></div>`:'<p style="color:#64748b">Ảnh phim chưa được cập nhật.</p>'}<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="font-size:15px">${rows.map(([k,v])=>`<tr><td style="padding:12px 8px 12px 0;border-bottom:1px solid #e2e8f0;vertical-align:top;color:#64748b;width:38%">${escape(k)}</td><td style="padding:12px 0;border-bottom:1px solid #e2e8f0;vertical-align:top;word-break:break-word;font-weight:${k==='Tổng tiền'?'800':'600'};font-size:${k==='Tổng tiền'?'21':'15'}px;color:${k==='Trạng thái thanh toán'?color:'#172033'}">${escape(v)}</td></tr>`).join('')}</table><p style="font-size:13px;line-height:1.6;color:#64748b;margin:24px 0 0">Trạng thái ghi nhận tại thời điểm phát sinh thông báo. Vui lòng kiểm tra vé trong tài khoản CineMax.</p></td></tr></table></td></tr></table></body></html>`;
 const sampleNotice='DỮ LIỆU MẪU VẬN HÀNH — Thanh toán mock, không phát sinh thu tiền ngân hàng.';
 return d.isSample?{text:sampleNotice+'\n\n'+text,html:html.replace(/<body([^>]*)>/,(_,attrs)=>'<body'+attrs+'><div style="padding:14px;background:#fef3c7;color:#92400e;font:14px Arial;text-align:center">'+sampleNotice+'</div>')}:{text,html};
}
function packNotification(payload){return payload.bookingDetails?JSON.stringify({__cinemaxMail:1,text:payload.content,details:payload.bookingDetails}):payload.content;}
function unpackNotification(content){try{const d=JSON.parse(content);if(d?.__cinemaxMail===1&&typeof d.text==='string'&&d.details&&typeof d.details==='object'&&!Array.isArray(d.details))return d;}catch{}return{text:content,details:null};}
function publicNotification(row){return {...row,content:unpackNotification(row.content).text};}
module.exports={notificationRecipient,renderBookingEmail,posterUrl,paymentState,packNotification,unpackNotification,publicNotification};
