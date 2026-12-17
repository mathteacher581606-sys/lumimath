# 020 — Đề TSA: đọc template TSA-Toan + phòng thi kiểu máy tính (CBT)

Phạm vi đợt 1 (đã chốt với chủ dự án 16/12/2026): **chỉ phần Tư duy Toán học**; thêm loại câu `DRAG_DROP`;
câu nhiều ý **đúng hết mới được điểm**; phòng thi **nền trắng + nhấn đỏ**, không theo 5 bảng màu.

## Đọc đề .tex (API)
- [x] T1 `apps/api/src/common/tsa-tex.ts`: `\choiceDS` (Đ/S số ý tuỳ ý) → TRUE_FALSE; `\choiceM[n]` → MULTI_ANSWER;
      `\phuongankeotha{..}..` + `\oktha{..}` → DRAG_DROP (options = thẻ, answer = mã thẻ từng ô);
      `\otraloi{..}` (1 hoặc nhiều ô) → SHORT_ANSWER (chuỗi / mảng); `\yeucau{}` giữ trong nội dung;
      macro khai báo đầu file (`\def\bieudoquat#1#2#3{..}`) mở rộng vào câu dùng tới.
- [x] T2 `bank.service.ts` parseExBlock gọi bộ đọc TSA; `schema.prisma` thêm `DRAG_DROP` (chỉ THÊM giá trị enum).
      Kiểm: 31 đề → 1240/1240 câu, 0 lỗi đọc, 0 câu sót lệnh TSA; file kiểm thử có đáp án → đúng đáp án cả 5 dạng.
- [x] T3 Chấm: `gradeShortAnswer` (nhiều ô đúng hết; 0,5 = 0.5; \dfrac{1}{2} = 1/2), `gradeDragDrop` (so nội dung thẻ),
      Đ/S dùng `tfFraction(..., strict)` khi `examKind = PRACTICE_TSA` (không chia bậc 0,1/0,25/0,5).
- [x] T4 Xuất: generateTex in `\choiceDS/\choiceM/\phuongankeotha` + đáp án trong ô; khối lệnh dự phòng `TSA_TEX_DEFS`
      (\providecommand) để .tex tải về / PDF máy chủ biên dịch được; Word xuất thẻ kéo thả, ô "(1) ……", đáp án nhiều ô.
      Kiểm: 31/31 đề biên dịch pdflatex (lumimath.sty sandbox) sau khi sửa lỗi cũ `$f(x)=\begin{cases}` bị bọc thêm `\[`;
      Word 2 file qua XSD.
- [x] T5 `lumimath.sty` mục 6: màu mauchinh/maudo…, kiểu TikZ hinh/khuat/truc/mien…, \tendiem, \gocvuong, \songsong,
      dothi (pgfplots), môi trường hinhve. **Cần dựng lại container LaTeX.**
- [x] T6 `start` trả thêm `examKind`, `sections`, `candidate {name, code}`; `updateExam`/`createFromImport` nhận
      `examKind`, `sections`; Phòng luyện đề nhận cả đề `status = PUBLISHED` (trước chỉ xét cờ `published`).

## Web
- [x] W1 `components/tsa/TsaExamRoom.tsx` + `TsaQuestion.tsx` + CSS `.tsa-*`: giới thiệu → hướng dẫn tương tác 5 dạng →
      làm bài (thanh trên: tên thí sinh, mã, đồng hồ; thanh phần thi; lưới câu 3 trạng thái + đánh dấu; thanh dưới) →
      hộp xác nhận (đã/chưa trả lời, đánh dấu) → kết quả (điểm, đúng/sai/trống, thời gian, biểu đồ, theo dạng, xem lại).
      Kéo thả: kéo chuột hoặc bấm thẻ rồi bấm ô (bàn phím được); điền đáp án có bàn phím số; lưu tự động 8 giây +
      bản sao localStorage; cảnh báo còn 5 phút / 1 phút; hết giờ phần → hộp xác nhận.
- [x] W2 Trang làm bài: gọi /start 1 lần, `PRACTICE_TSA` → phòng thi TSA; đề thường có câu kéo thả / nhiều ô dùng lại điều khiển TSA.
- [x] W3 LatexRenderer: ô trống → `\boxed{(n) …}` (cả trong/ngoài công thức), hiện giá trị đã điền; `\yeucau` in nghiêng.
- [x] W4 Nhập đề .tex: tự nhận đề TSA, giữ thứ tự câu, mỗi câu 1 điểm, ô chọn/điền đáp án ngay từng câu; Kho đề: chọn Loại đề.
- [x] W5 Xem lại bài làm: bảng từng ô cho kéo thả / trả lời ngắn nhiều ô.
      Kiểm: chụp màn hình thật (Next dev + API giả biên dịch hình bằng pdflatex) 1366×768, 1920×1080, 390×844;
      thao tác chọn/kéo thả/điền/đánh dấu/nộp → chấm đúng (câu điền "13" khớp đáp án).

## Dữ liệu
- [x] D1 `apps/api/scripts/import-tsa-de.js` + `scripts/data/tsa-toan/de01..31.tex`: tạo "Đề TSA Đề 1…31" (thư mục "Đề TSA"),
      60 phút, làm lại không giới hạn (`maxAttempts = 0`), không điểm sàn, xuất bản vào Phòng luyện TSA. Chạy thử mặc định,
      `--apply` mới ghi; `--apply --update` cập nhật đáp án sau khi điền vào .tex. Kiểm với database giả: 31 đề, 1240 câu.

## Còn mở
- [ ] **31 file đề chưa có đáp án** (không `\True`, ô `\oktha{}` rỗng) → chấm sẽ 0 điểm đến khi bổ sung đáp án.
- [ ] Chưa build/chạy trên VPS; chưa thử trên iPad thật; chưa có phần Đọc hiểu (văn bản bên trái) và Khoa học.
- [ ] Đề 06 câu dùng `\heva{&x=…}` lỗi với \heva của ex_test khi xuất PDF (tầng tự sửa sẽ xử lý theo câu).
- [ ] Mã thí sinh = 8 ký tự cuối mã tài khoản (chưa có số báo danh thật).

## Đợt 2 (17/12/2026) — đề có lời giải + Phòng luyện đề
- [x] Thay `scripts/data/tsa-toan/de01..31.tex` bằng bản đầy đủ đáp án + lời giải (parser: 1240/1240 câu, 0 lỗi, 100% có lời giải; 7 câu chưa có đáp án gồm Đề 18 câu 13 thiếu hình).
- [x] `listPracticeRoom`: xếp Đề 1→31 theo số, chỉ tính lượt đã nộp, trả `inProgress`, `lastScore`.
- [x] `student/practice/page.tsx`: lưới thẻ đề, tiến độ, lọc (chưa làm / làm dở / đã làm), tìm đề, nút Vào thi / Làm tiếp / Làm lại.
- [ ] Chưa build trên VPS, chưa thử trên iPad. Chấm điểm thô từng câu (chưa IRT).

## Đợt A (17/12/2026) — tính năng chung Phòng luyện đề (TSA, dùng chung cho HSA / TN THPT sau này)
- [x] API `GET /exams/practice-room/progress?kind=` (lịch sử điểm, thống kê theo dạng câu / chuyên đề, tóm tắt) và `GET /exams/practice-room/leaderboard?kind=&examId=` (xếp hạng các bạn cùng khóa học, tên người khác rút gọn). Kiểm bằng Prisma giả.
- [x] `GET /exams/attempts/my?examId=` lọc theo đề; trang `/student/attempts` nhận `?exam=&attempt=` để mở sẵn lần làm kèm lời giải.
- [x] Web: 3 tab Đề luyện / Tiến bộ của tôi / Xếp hạng lớp (`components/tsa/PracticeProgress.tsx`, `PracticeRanking.tsx`); biểu đồ SVG, không thêm thư viện. Chụp ảnh thật 1366 và 390 px với API giả.
- [ ] Thống kê theo chuyên đề chỉ có số liệu khi câu hỏi được gắn chuyên đề (31 đề TSA hiện chưa gắn).
- [ ] Chưa có nút học sinh ẩn tên khỏi bảng xếp hạng (cần thêm cột vào bảng User, chờ duyệt).
