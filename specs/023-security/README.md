# 023 · Gia cố bảo mật (30/12/2026)

Quy tắc phải giữ khi sửa mã:

- `common/security.ts`: `jwtSecret()` (không có khóa mặc định trong mã), `readBody()` cho mọi cửa nhận file, `FailCounter` cho đăng nhập.
- Đăng ký giáo viên cần `TEACHER_INVITE_CODE` trong `.env` (chưa đặt hoặc dưới 8 ký tự = khóa).
- Mọi API đụng tới học sinh phải kiểm tra học sinh thuộc khóa của giáo viên đang gọi.
- Bài chưa nộp, danh sách đề: không bao giờ trả đáp án, `texSource`, `matrix`.
- `User.passwordChangedAt`: đổi mật khẩu thì vé đăng nhập cũ hết hiệu lực. Chỗ nào đổi `passwordHash` phải ghi cột này.
- HTML do người dùng nhập phải qua `lib/sanitize-html.ts`.
- `trust proxy` chỉ tin mạng nội bộ, không đặt lại thành `true`.

Việc sau: kế hoạch lên Next.js 15+, thay `xlsx`, chuyển vé đăng nhập sang cookie httpOnly.
