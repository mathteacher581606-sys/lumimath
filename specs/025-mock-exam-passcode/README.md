# 025 · Kỳ thi thử, passcode, chống gian lận

## Chống gian lận (trận Đấu trường, kỳ thi thử)
- Máy chủ đếm rời trang (`ExamAttempt.leaveCount`), nhật ký ở `antiCheat.log`. Quá `MAX_LEAVES = 5` lần thì tự nộp. Tải lại / mở lại phòng thi cũng là một lần rời.
- `ExamAttempt.seat`: mỗi lần mở phòng thi cấp mã mới, máy cũ nhận 409 khi lưu / nộp.
- `Exam.shuffleOnline` (tắt mặc định): xáo câu trong từng dạng và phương án, thứ tự cố định theo lượt làm. Bật ở form sửa đề, trang Đấu trường (cả loại), form tạo kỳ thi.
- Bài luyện tập không bị đếm.

## Passcode
- `exams/access.service.ts`, bảng `AccessCode`, công tắc `AppSetting.passcodeGate` (tắt mặc định).
- Một mã cho một học sinh, mở cả Đấu trường và Phòng luyện đề. `usedAt` khác null là đã dùng, kể cả khi tài khoản bị xóa.
- `PasscodeGuard` chặn ở máy chủ. Giới hạn nhập sai theo tài khoản và theo mạng.

## Kỳ thi thử
- `exams/mock-rules.ts` (hàm thuần), `mock.service.ts`, bảng `MockSession` + `MockEntry`. Đề là bản sao kín `Exam.source = 'MOCK'`.
- Hạn nộp = min(giờ vào + số phút, giờ đóng). Không nhận đề có câu tự luận.
- Trước `resultsAt`: mọi nơi phía học sinh đều không có điểm, đáp án, XP. Thêm nơi hiện điểm mới thì phải xét `scoreHeld`.

Kiểm thử: 21 phép thử dịch vụ trên Postgres 16 thật, 11 qua HTTP, chơi thử trên Chrome (hai máy, tải lại, tự nộp).

## Hai mục đề ở Thi thử online
- `Exam.examKind`: `TRIAL_SCHOOL` (đề các trường, sở), `TRIAL_THPT` (thi thử tốt nghiệp). Chọn ở form sửa đề, đề phải công khai.
- Đề TSA/HSA không hiện ở Thi thử, chỉ ở Phòng luyện đề. Đề công khai chưa xếp loại nằm ở "Đề khác", không có đề thì mục này tự ẩn.
