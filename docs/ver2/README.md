> Sơ đồ hạ tầng cập nhật theo ảnh tham khảo: [infrastructure-20261201/README.md](infrastructure-20261201/README.md). Bản Word hiện hành đã được chỉnh tiếp từ báo cáo người dùng, cần giữ những thay đổi này khi tái tạo.

> Bản cập nhật hiện hành ngày 01/12/2026: xem [revision-20261201/README.md](revision-20261201/README.md). Nội dung bên dưới mô tả lần xây dựng Ver2 trước; không chạy builder cũ để ghi đè báo cáo hiện tại.

# Hồ sơ tài liệu Ver2

Hai tài liệu đầu ra ở thư mục gốc dự án:

- `BaoCaoTongKetVer2.docx` — bản cập nhật từ báo cáo Word do nhóm chỉnh sửa; Times New Roman, cỡ 14.
- `CineMax_BaoVe_16Slide_Ver2.pptx` — giữ 17 slide nguồn, bổ sung slide số 3 về phân công đề xuất, tổng cộng 18 slide. Sơ đồ dùng đối tượng PowerPoint có thể chỉnh sửa.

## Phạm vi nội dung

Theo yêu cầu của chủ dự án, tài liệu lấy cấu hình multihost và năm database độc lập làm baseline đã hoàn thiện. Đây là tác vụ cập nhật tài liệu, không triển khai lại hạ tầng và không tạo kết quả kiểm thử mới. Các số liệu checkpoint trước đây được giữ cùng chú thích môi trường đo; ma trận nghiệm thu đa máy chỉ rõ bằng chứng cần thu thập.

- A: Mac `100.90.1.98`; B: Windows `100.89.119.61`; C: Windows `100.91.49.103`.
- Mười instance ứng dụng, hai instance cho mỗi service; PostgreSQL HA trên B/C, Mac không chạy PostgreSQL.
- Năm database: `cinema_catalog`, `cinema_seat`, `cinema_booking`, `cinema_payment`, `cinema_notification`. Hai node PostgreSQL sao chép cả năm database; đây không phải năm cụm PostgreSQL HA độc lập.
- etcd dùng Raft cho điều phối; PostgreSQL truyền WAL. Redis/Sentinel và Kafka phân bố trên ba máy.
- Hai cổng web B/C; chưa giả định có VIP. Chính sách synchronous non-strict không cho phép kết luận mọi tình huống đều RPO bằng 0.
- Phân công năm thành viên là đề xuất để nhóm xác nhận, không phải thống kê đóng góp lịch sử.

## Nguồn và kiểm tra

`source-manifest.json` ghi hash hai file gốc trước khi tạo bản sao. `validation.json` xác nhận hash giữ nguyên sau khi tạo bản mới, cấu trúc OOXML hợp lệ, font Word, số trang render và số slide. Hai bản mới đã xuất PDF bằng LibreOffice để kiểm tra bố cục; PDF kiểm tra nằm ở thư mục tạm, không thay thế file chỉnh sửa được.

Nguồn Mermaid ở `diagrams/`, ảnh cho Word ở `assets/`. `build_report_ver2.py` và `build_slides_ver2.py` chỉ ghi hai file Ver2, kiểm tra hash nguồn trước khi xây dựng lại. Không chạy lại nếu file Ver2 đã được nhóm chỉnh sửa thủ công mà chưa sao lưu. Cần Python có python-docx, python-pptx và Pillow; chạy từ thư mục dự án:

```sh
python docs/ver2/build_report_ver2.py
python docs/ver2/build_slides_ver2.py
```

Nếu nhóm sửa file gốc sau này, cần xem xét lại thay đổi và cập nhật manifest cùng các ánh xạ nội dung trong script trước khi tái tạo. Các script được viết cho đúng phiên bản nguồn đã lưu hash, không phải trình chuyển đổi tài liệu tổng quát.
