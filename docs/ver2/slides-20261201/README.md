# Cập nhật slide 01/12/2026

Bản sử dụng: [CineMax_BaoVe_16Slide_Ver2.pptx](../../../CineMax_BaoVe_16Slide_Ver2.pptx).

Giữ 18 trang, thành viên, phân công và ba use case. Trang 6 là hạ tầng theo bố cục báo cáo/ảnh tham khảo, vẽ bằng shape, text và connector native. Cập nhật HLD, ERD khóa ghép, 15 instance, 3 PG/5 DB, URL chung, SMTP, bằng chứng demo và giới hạn vận hành. Tất cả 18 trang có speaker notes được viết lại theo hồ sơ 29–30/11/2026.

`update_slides.py` lấy bản sao trước khi sửa làm nguồn, chỉ tái sử dụng primitive đồ họa từ builder cũ; không chạy workflow cũ ghi đè dữ liệu. `validation.json` ghi kiểm tra bố cục, hash và tính chỉnh sửa được. PDF preview và bản sao nằm tại `docs/ver2/.runtime/`, ngoài Git. Không chạy lại builder cũ để ghi đè bản hiện hành.
