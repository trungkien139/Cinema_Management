# Sơ đồ hạ tầng theo bố cục ảnh tham khảo — 01/12/2026

Bản sử dụng: [BaoCaoTongKetVer2.docx](../../../BaoCaoTongKetVer2.docx).

Cập nhật trực tiếp từ bản Word người dùng đã chỉnh sửa, giữ bìa, ERD, nội dung nghiệp vụ và các bookmark. Thay Hình 3 bằng sơ đồ hạ tầng theo bố cục: luồng truy cập, ba host, tầng cụm dùng chung và bảng vai trò/nền tảng. Thay Hình 31 bằng sơ đồ container, cổng và giao thức; cập nhật nội dung giải thích và bảng phân vai tương ứng.

Nội dung là hệ thống CineMax Docker Desktop/Tailscale hiện hành, không chuyển đổi triển khai sang Kubernetes hoặc thêm các sản phẩm trong ảnh mẫu. Không suy đoán số vCPU/RAM. Primary PostgreSQL là vai trò động; năm database độc lập về ownership cùng được sao chép trong một cụm HA ba node.

- `draw_infrastructure.py`: vẽ sơ đồ SVG từ dữ liệu dự án.
- `infrastructure-overview.svg`, `node-protocols.svg`: nguồn vector có thể chỉnh sửa.
- Các bản PNG độ phân giải cao được nhúng vào Word.
- `render.mjs`: xuất SVG bằng Chromium.
- `update_docx.py`: cập nhật từ bản sao trước khi sửa.
- `validate_and_publish.py`: kiểm tra và cập nhật số trang, bảo toàn bookmark/bìa, chỉ ghi đè khi file nguồn chưa bị sửa tiếp.
- `validation.json`: kết quả kiểm tra và hash.

Bản sao trước khi sửa: `docs/ver2/.runtime/backups/BaoCaoTongKetVer2-before-infrastructure-20261201.docx`. Bản xuất thử lưu ngoài Git tại `docs/ver2/.runtime/final-preview/`. Không chạy builder Ver2 cũ để ghi đè các thay đổi trong bản này.
