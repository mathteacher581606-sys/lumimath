# 027 · Góc ôn tập

## Sổ câu sai (`GET /study/wrong`, `POST /study/review`)
- Không có bảng riêng: `StudyService.load` đọc lại tối đa 200 bài gần nhất, `replay()` dựng lịch từng câu. Sửa đáp án thì sổ tự đúng theo.
- Sai → mai ôn. Đúng khi đến hạn → 3, 7, 21 ngày. Đúng đủ 4 lần → đã nhớ. Đúng trước hạn không tính; bỏ trống khi ôn thì bỏ qua.
- Câu đang nằm trong đề chưa mở hoặc bài chưa hết hạn (`heldQuestions`) không hiện. Kỳ thi thử chưa công bố điểm không được tính.
- Mỗi lần ôn tối đa 15 câu, đề `source='PRACTICE'`. Lý do sai: bảng `WrongReason`, tổng hợp ở `GET /insight/class`.

## Lý thuyết (`TopicTheory`)
- Mỗi chủ đề: tóm tắt và / hoặc một bài giảng. Chưa có thì dùng của chủ đề cha gần nhất.
- Bài giảng chỉ hiện với em trong khóa, bài không ẩn và đã tới giờ mở.

## Hỏi thầy cô (`QuestionAsk`, `QuestionExplain`)
- Chỉ hỏi được câu trong bài đã nộp mà đáp án đang mở. Tối đa 15 câu/ngày, 3 ảnh.
- Một lời giải thích trả lời mọi em đang hỏi; `shared` thì mọi em đã làm câu đó cùng xem. Không lộ người hỏi.

## Mục tiêu và kế hoạch tuần (`StudyGoal`, `StudyPlan`)
- Mức hiện tại = trung bình tối đa 5 đề gần nhất, cần từ 3 đề; chỉ lần đầu mỗi đề, bỏ bài luyện và TSA/HSA.
- Việc trong tuần lưu lúc mở lần đầu, tiến độ tính từ bài làm. "Lập lại" xóa kế hoạch tuần này và tạo mới.

Kiểm thử: 20 phép thử trên Postgres 16; Chrome: đặt mục tiêu, gắn lý thuyết, ghi lý do, hỏi kèm ảnh, thầy trả lời, mở từ thông báo, tạo đề ôn. Đo 200 bài × 22 câu: 0,17 giây.
