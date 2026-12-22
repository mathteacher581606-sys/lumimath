# 021 — AI chấm tự luận theo barem từng bước

Chủ dự án duyệt 22/12/2026: Đợt 1 + Đợt 2, được thêm bảng CSDL, dùng khóa VISION có sẵn. Khóa Claude Haiku cân nhắc mua sau.

## Nguyên tắc
- AI chỉ đề xuất điểm từng bước; tổng điểm do code cộng; GV sửa và chốt.
- Phải duyệt barem trước khi chấm. Đề/lời giải đổi → barem phải duyệt lại. Ngoại lệ: tự chấm sau khi nộp thi online, câu chưa có barem thì chấm chung cả câu.
- Không gửi tên học sinh cho AI. Ảnh gửi dạng base64, đọc thẳng từ đĩa.
- Barem và kết quả AI ở bảng riêng, API của học sinh không trả về.

## Đợt 1 — sửa nền
- [x] `ai.service.ts`: bỏ `deepseek-chat` (DeepSeek khai tử 24/07/2026) → `deepseek-flash`; một hàm gọi chung, tự chuyển nguồn dự phòng, báo rõ nguồn nào lỗi gì, không lộ khóa.
- [x] Bỏ cách trộn 60% chữ + 40% ảnh; bỏ giới hạn 5 câu và điểm trung bình; đúng/sai, trả lời ngắn chấm bằng hàm của phòng thi.
- [x] Sửa JSON có LaTeX một gạch chéo (`\frac`, `\times`… trước đây hỏng công thức).
- [x] AI lỗi sau khi thi online: báo HS "đang chờ thầy cô chấm" thay vì "đã chấm xong".
- [x] Điểm tự luận GV chấm tay không còn bị điểm bài thi ghi đè khi mở lại; chốt điểm lần hai không trừ nhầm điểm AI.
- [x] HS không còn nhận điểm/nhận xét chưa công bố qua API chi tiết bài giao.
- [x] PDF đổi ra ảnh trong thư mục tạm rồi xóa (trước đây mỗi lần chấm để lại file trong `storage/uploads`).

## Đợt 2 — barem
- [x] 23/12: hộp soạn barem hiện sẵn công thức; bấm vào bước mới mở ô sửa, có xem trước ngay bên dưới.
- [x] 23/12: nút ↑ ↓ đổi thứ tự bước; bước mới tự lấy phần điểm còn thiếu; chặn duyệt khi còn bước trống hoặc chưa có điểm.
- [x] Bảng `GradingRubric`, `AiGrading` (chỉ thêm mới).
- [x] `GET /courses/:c/assignments/:id/rubric`, `POST …/rubric/draft`, `PATCH …/rubric`, `POST|GET …/submissions/:s/ai-grade`; soạn và chấm chạy nền, tối đa 2 lượt gọi AI cùng lúc.
- [x] Web: `components/AiGradingPanel.tsx`, `components/RubricEditor.tsx`.
- [x] Câu ngân hàng: duyệt một lần, dùng lại cho bài giao và đề thi khác (tự quy về thang điểm mới).
- [x] Lưu điểm từng bước GV sửa (`teacherSteps`, `teacherScore`) để đo độ lệch AI – GV.

## Kiểm chứng
- `tsc` API đạt với Prisma client sinh từ schema mới; `nest build` đạt.
- 21 kiểm thử đạt trên bản build, dùng AI giả qua HTTP và CSDL giả.
- Giao diện chạy thử Next dev + API giả: soạn → duyệt → chấm → sửa bước → lưu; ảnh chụp 1366 và 390 px.

## Còn lại
- [ ] CHƯA gọi AI thật, CHƯA build trên VPS, CHƯA đo độ lệch với bài thầy đã chấm.
- [ ] Đợt 3: chấm 2 lượt độc lập. Đợt 4: chấm cả lớp một nút.
- [ ] Đặt `GRADE_API_KEY`, `GRADE_BASE_URL`, `GRADE_MODEL` nếu dùng AI riêng để chấm (chưa thử với Claude).
