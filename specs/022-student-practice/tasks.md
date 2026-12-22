# 022 — Học sinh tự tạo đề luyện

Chủ dự án duyệt 23/12/2026: làm Đợt 1 + Đợt 2; tối đa 50 XP/ngày; công tắc tự gửi tự luận sang AI mặc định BẬT.

## Đợt 1 — sửa lỗi
- [x] Không bốc câu của đề nháp, bài giao/bài giảng chưa hết hạn, bài còn khóa đáp án.
- [x] Mỗi lượt thi (mọi đề) chỉ nộp một lần; nộp lại nhận kết quả cũ, không cộng XP.
- [x] Báo cáo lớp và báo cáo học sinh bỏ qua đề `source='PRACTICE'`.
- [x] Đề luyện chạy chế độ luyện tập: không toàn màn hình, không cảnh báo, đóng trang chỉ lưu.
- [x] Chọn chương/bài lấy cả dạng con. Bỏ câu thiếu đáp án và câu tự luận.
- [x] Ưu tiên câu chưa làm → câu sai → câu đúng cũ nhất; chia đều chủ đề; xếp theo dạng, dễ → khó.
- [x] Chủ đề yếu theo lần làm gần nhất của từng câu, trong 40 bài mới nhất.
- [x] Học sinh mới vào lớp dùng được ngay; tên đề tiếng Việt; báo khi thiếu câu.
- [x] Không tải nội dung câu hỏi khi phân tích (trước đây mỗi lần mở Trang chủ tải lại mọi bài cũ).
- [x] `User.aiAutoGrade` (mặc định true) + công tắc trong Cài đặt của giáo viên.

## Đợt 2 — nâng cấp
- [x] Cây chủ đề chọn nhiều mục, tìm kiếm, lọc dạng câu và mức độ, đếm câu trực tiếp.
- [x] Luyện lại câu sai. Danh sách đề luyện: làm tiếp, làm lại, xem lại, bỏ đề dở (tối đa 5 đề dở).

## Kiểm chứng
- `tsc` API/web, `nest build` đạt; 18 kiểm thử mới + 21 kiểm thử chấm AI đạt (CSDL giả).
- Chạy thử giao diện Next dev + API giả, 1200 px và 390 px.

## Còn lại
- [ ] CHƯA build trên VPS, CHƯA chạy với CSDL thật. Chạy `scripts/check-practice-pool.js` (chỉ đọc) xem số câu bị giữ lại.
