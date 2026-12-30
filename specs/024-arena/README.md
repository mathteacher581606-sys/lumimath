# 024 · Đấu trường ôn thi tốt nghiệp THPT

Luật chơi (hàm thuần): `apps/api/src/exams/arena-rules.ts`. Dịch vụ: `arena.service.ts`. Bảng: `ArenaMatch`.

- 4 loại đề: 7 điểm (12 TN + 4 Đ/S) · 8 điểm (+6 TLN cơ bản) · chuẩn cấu trúc 90' · nâng cao 90'.
- Nguồn đề: đề giáo viên gắn (`Exam.examKind = ARENA_1..4`) hoặc bốc ngẫu nhiên (`Exam.source = 'ARENA'`, ẩn khỏi Kho đề và báo cáo).
- Điểm tích lũy = gốc (100/170/300/450) × q² × (1 + thưởng ≤ 20%), q = điểm/điểm tối đa.
  Kiểm thử quét mọi mức: hơn 1 điểm (thang 10) luôn được nhiều hơn, dù chậm nhất.
- Mỗi đề giáo viên gắn là một "Thử thách số n" (đánh số theo thứ tự tạo đề, riêng từng loại). Tất cả mở sẵn, không khóa theo thứ tự.
- Kết quả chỉ tính lần đầu. `POST /arena/start` từ chối đề đã làm; từ lần hai dùng `POST /arena/practice` (không giờ, xem đáp án từng câu, không tính điểm). Chưa làm lần đầu thì không mở luyện tập được.
- Quay bốc đề ngẫu nhiên: không giới hạn, mỗi lần là đề mới và được tính. Mã đề 4 số chỉ để gọi tên, máy chủ bốc câu lúc vào thi.
- Giáo viên: `GET /arena/teacher/scores?level=&courseId=&className=` trả bảng học sinh × thử thách (điểm lần đầu, số lần luyện lại, cao nhất).
- Bài dưới 75% tổng điểm bị trừ: gốc × 30% × (0,75 − q)/0,75, ít nhất 1; tổng điểm mùa không xuống dưới 0.
- Giờ do máy chủ giữ; quá hạn 60 giây thì chỉ chấm phần đã tự lưu.
- Chấm lại đề → điểm tích lũy tính lại. Xóa đề → điểm tích lũy vẫn còn.
- XP chung của trận dùng chung trần 50 XP/ngày với đề tự luyện.
- Kỳ xếp hạng theo giờ Việt Nam: tuần (thứ Hai), tháng, mùa (1/7 đến 30/6).

Kiểm thử: hàm thuần + dịch vụ trên Postgres 16 thật, gọi HTTP thật, chơi thử một trận trên Chrome.

## Nhập bộ đề (30/12/2026)
`apps/api/scripts/import-arena-de.js <thư-mục-gói> <email> [--apply] [--loai3=4]`. Gói `de.json` + `img/` có đáp án nên không để trong git.
90 đề (30 đề 7 điểm, 30 đề 8 điểm, 30 đề thi thử), 1.800 câu, 819 hình vẽ sẵn. Hình ghi bề rộng `\includegraphics[width=…cm]`, web giữ đúng cỡ.
