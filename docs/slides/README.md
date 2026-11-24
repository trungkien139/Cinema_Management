# CineMax — bộ slide bảo vệ

Tệp trình chiếu: `CineMax_BaoVe_16Slides.pptx` tại thư mục gốc, 16 trang, tỉ lệ 16:9. HLD, ERD, luồng nghiệp vụ và các bảng dữ liệu được tạo từ shape, connector, textbox gốc của PowerPoint, không dùng ảnh chụp sơ đồ. Mỗi trang có Speaker Notes chứa đặc tả, lời giải thích và nguồn đối chiếu.

Nội dung chính: bài toán; HLD và giao thức; topology triển khai; ERD tổng quát; ownership; replication/snapshot/projection; ba use case đặt vé, thanh toán và hủy/hoàn; phối hợp sửa lịch/giữ ghế qua database riêng; cơ chế phân tán; bằng chứng; giới hạn và lộ trình đa máy.

Nguồn: `BaoCaoTongKet.docx`, mã nguồn đang chạy và `docs/verification/availability/`. Các checkpoint cũ trong báo cáo không được diễn giải thành trạng thái hiện hành. Slide ghi rõ chỉ có một Docker host, chưa có VIP cho hai endpoint proxy, payment dùng mock và SMTP chưa cấu hình.

Chỉnh sửa trực tiếp trong PowerPoint: chọn từng đối tượng hoặc dùng Selection Pane; phần giải thích dài ở View → Notes. Không cần chạy lại script để sửa nội dung.

Tái tạo từ nguồn:

```sh
python3 -m venv /tmp/cinema-slides-venv
/tmp/cinema-slides-venv/bin/pip install -r docs/slides/requirements.txt
/tmp/cinema-slides-venv/bin/python docs/slides/build_slides.py
```

Đã render bằng LibreOffice để kiểm tra đủ 16 trang, đối chiếu nội dung chữ sau render và kiểm tra trực quan bố cục. `validation.json` ghi kiểm tra cấu trúc. PowerPoint có thể phân dòng khác nhẹ nếu máy thiếu font Arial.
