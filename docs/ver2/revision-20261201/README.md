# Cập nhật báo cáo ngày 01/12/2026

Bản sử dụng: [BaoCaoTongKetVer2.docx](../../../BaoCaoTongKetVer2.docx).

Nội dung đối chiếu mã nguồn, cấu hình và bằng chứng đến ngày 30/11/2026: 15 instance, PostgreSQL ba node với năm database/role, URL chung Tailscale, SMTP, dashboard quản trị, hiệu năng và kịch bản HA. Có 31 hình, trong đó 6 sơ đồ bổ sung và 9 sơ đồ vẽ lại; các ảnh giao diện có phạm vi và thời điểm chụp riêng.

- `diagrams/`: 15 nguồn Mermaid và bản PNG dùng trong Word; các hình còn lại kế thừa tài liệu trước.
- `validation.json`: kiểm tra bố cục, font, hình, bảng và tài liệu gốc.
- `protected-sources.json`: hash các tài liệu gốc/slide được giữ nguyên.
- `page-references.json`: bookmark cho mục lục và danh mục hình.
- `update_report.py`: biên tập từ bản sao trước khi sửa, không dùng builder Ver2 cũ để ghi đè bản mới.
- `finalize_report.py`: đối chiếu bản render, cập nhật số trang và bảo vệ file khi đã bị chỉnh sửa bên ngoài.

Bản sao trước khi sửa và bản xuất thử được giữ tại `docs/ver2/.runtime/` (ngoài Git). Builder phụ thuộc bản sao này và môi trường có python-docx, Pillow, PyMuPDF; sơ đồ dùng Mermaid CLI/Chromium. Không chạy lại quy trình nếu chưa kiểm tra người dùng có sửa Word sau lần cập nhật hay không. Lần cập nhật tài liệu không tạo giao dịch, gửi email hoặc dừng service.
