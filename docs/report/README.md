# Tái tạo báo cáo

Nội dung chính: `BaoCaoTongKet.md` tại root, theo bố cục bốn phần của `Mẫu PTTK.docx`. Không sửa file mẫu. Word companion được sinh từ Markdown, không có bản nội dung thứ hai cần đồng bộ thủ công.

```sh
python3 -m venv /tmp/cinema-report-venv
/tmp/cinema-report-venv/bin/pip install -r docs/report/requirements.txt
/tmp/cinema-report-venv/bin/python docs/report/build_report_docx.py
```

Bản DOCX đặt Times New Roman 14 cho body, heading, table, code và footer; A4, trái3cm/phải2cm/trên dưới2cm. Sơ đồ rộng có trang ngang; bảng lặp header. Nội dung thân giãn1,5 dòng, bảng1,15 để đọc các định nghĩa dài. Markdown có CSS định dạng tham chiếu nhưng renderer Markdown có thể bỏ CSS; DOCX là bản giữ font/kích thước.

20 nguồn Mermaid nằm ở diagrams; PNG và bốn ảnh giao diện thật nằm ở assets. `render-diagrams.sh` cần PUPPETEER_CONFIG trỏ JSON có executablePath Chromium, MERMAID_CONFIG có thể ghi đè theme JSON (mặc định mermaid-theme.json trong thư mục này). Theme của lần phát hành dùng Times New Roman và màu xanh đậm, nền trắng. Không cần công cụ vẽ có tài khoản ngoài.

`extract-dictionary.js` đọc REPORT_DATABASE_URL của fixture ownership để trích kiểu đầy đủ/default/identity/null/constraint, không lấy hàng dữ liệu người dùng. `data-dictionary.json` phản ánh23bảng/198cột. Script này không tự khởi động/migrate database.

`backend/scripts/capture-report-ui.js` tạo tài khoản fixture, kiểm tra admin tải xong và thực hiện checkout qua localhost34800; không đọc session thật. Kết quả ở ui-verification.json; không so tổng UI hiện tại với checkpoint revenue cũ vì fixture có thể được chạy thêm. Chỉ sử dụng trên profile cinema-owned được hướng dẫn ở infra/ownership/README.md.

Kiểm tra phát hành: mọi ảnh/link nội bộ tồn tại, DOCX XML hợp lệ, 24 ảnh và các run/style font14TNR, không còn placeholder, số liệu khớp JSON verification. Bố cục được kiểm tra ở mức OOXML và ảnh nguồn; chưa có nghiệm thu phân trang toàn bộ trong Microsoft Word/LibreOffice trên máy này.

## Bản cập nhật sau triển khai thật

Bản Word ban đầu đang được mở có lock nên được giữ nguyên. Để xuất phiên bản cập nhật mà không ghi đè phần có thể đang chỉnh sửa:

```sh
/tmp/cinema-report-venv/bin/python docs/report/build_report_docx.py --output BaoCaoTongKet-TrienKhai.docx
/tmp/cinema-report-venv/bin/python docs/report/validate_report.py --docx BaoCaoTongKet-TrienKhai.docx --output docs/report/live-validation.json
```

Phụ lục C của Markdown ghi cutover dữ liệu, kết hợp HA/ownership trên stack đang phục vụ, các phép thử live và lệnh start/backup mới. Phiên bản nguồn mới nhất là Markdown cùng BaoCaoTongKet-TrienKhai.docx.
