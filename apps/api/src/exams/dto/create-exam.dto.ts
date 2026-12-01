import {
  Allow,
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class CreateExamDto {
  @IsString()
  title: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsInt()
  grade?: number;

  @IsOptional()
  @IsInt()
  duration?: number;

  // Ma trận đề: { parts: [{ type, count, score }] }
  @Allow()
  matrix: any;

  // Công khai cho học sinh thi thử
  @IsOptional()
  @Allow()
  published?: boolean;

  // Phân loại: chủ đề + độ khó
  @IsOptional()
  @IsString()
  topicId?: string;

  @IsOptional()
  @IsString()
  difficulty?: string;

  // Thư mục chứa đề thi (cây mục lục Kho đề thi)
  @IsOptional()
  @IsString()
  folderId?: string;

  // Danh sách id câu hỏi GV đã DUYỆT (theo đúng thứ tự các ô trong ma trận).
  // Nếu có → lưu đúng các câu này, không chọn ngẫu nhiên nữa.
  @IsOptional()
  @Allow()
  questionIds?: string[];

  // true: questionIds[i] ứng đúng ô thứ i của ma trận (null = ô trống, bỏ qua — không tự bốc câu)
  @IsOptional()
  @Allow()
  strict?: boolean;

  // ===== Thiết lập thi =====
  // (Trước đây các trường này KHÔNG được khai báo nên ValidationPipe(whitelist) âm thầm xoá mất,
  //  khiến "số lần làm bài", "chế độ luyện tập"… khi tạo đề luôn rơi về mặc định.)

  // Số lần làm bài tối đa
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  maxAttempts?: number;

  // Điểm chuẩn đậu (thang 10); bỏ trống = không xét đậu
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(10)
  passMark?: number;

  // Chế độ luyện tập: hiện đáp án từng câu ngay
  @IsOptional()
  @IsBoolean()
  practiceMode?: boolean;

  // true: ẩn đáp án đến hết bài; false: xem ngay từng câu
  @IsOptional()
  @IsBoolean()
  answersAtEnd?: boolean;

  // Kết quả/đáp án chỉ xem đúng 1 lần
  @IsOptional()
  @IsBoolean()
  oneTimeResults?: boolean;

  // Khoá đáp án sau mốc giờ này (chuỗi ngày giờ, ví dụ 2026-12-31T23:59)
  @IsOptional()
  @IsString()
  hideAnswersAt?: string;

  // Cộng thêm phút cho học sinh cần hỗ trợ
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(600)
  extraTime?: number;
}
