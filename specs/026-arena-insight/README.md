# 026 · Báo lỗi câu, phân tích lớp, thử thách mỗi ngày, vinh danh

## Câu cần xem lại
- Học sinh báo lỗi khi xem lại bài: `POST /insight/report`, bảng `QuestionReport` (mỗi em một phiếu mỗi câu, tối đa 20 phiếu/ngày).
- `suspects()` trong `exams/insight-rules.ts`: từ 4 em đạt ≥ 70% ở các câu còn lại, trong đó ≥ 60% cùng chọn một phương án khác đáp án.
- Thầy cô sửa bằng `ExamItemEditor` (chấm lại mọi đề dùng câu đó) hoặc xác nhận câu đúng (`QuestionReview`).

## Chấm lại
- `rawScore` chỉ gồm phần tự chấm. Tổng = rawScore + `essayPoints(answers)` + nới − phạt. Trước đây chấm lại và nới điểm làm mất phần tự luận.

## Phân tích lớp (`GET /insight/class`)
- Chỉ tính lần làm đầu tiên của mỗi em với mỗi đề, bỏ đề tự luyện, tối đa 6.000 bài mới nhất.
- Đang tụt: 3 bài gần nhất so với 3 bài trước, trừ trung bình của đề.

## Thử thách mỗi ngày (`POST /arena/daily`, bảng `ArenaDaily`)
- 5 câu, tính ngày khi trả lời đủ mọi câu trong ngày (giờ Việt Nam). Đề là `source='PRACTICE'`.
- Đang thi tính điểm thì không mở được bài luyện (`noLiveExam`).

## Vinh danh (`GET /arena/honors?key=2026-11|season-2026`)
- Top 3 điểm tích lũy; top 3 tiến bộ = nửa sau trừ nửa đầu của kỳ, chỉ so các trận cùng loại đề, từ 4 trận.

Kiểm thử: 17 phép thử trên Postgres 16 thật; Chrome: báo lỗi → thầy sửa → điểm tự cập nhật. Đo 10.800 bài: 1,5 giây, dưới 70 MB.
