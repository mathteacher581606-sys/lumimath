import {
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';
import { Role } from '@prisma/client';

export class RegisterDto {
  @IsEmail({}, { message: 'Email không hợp lệ' })
  email: string;

  @IsString()
  @MinLength(6, { message: 'Mật khẩu tối thiểu 6 ký tự' })
  password: string;

  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập họ tên' })
  fullName: string;

  @IsEnum(Role, { message: 'Vai trò không hợp lệ (TEACHER hoặc STUDENT)' })
  role: Role;

  @IsOptional()
  @IsString()
  school?: string;

  @IsOptional()
  @IsString()
  className?: string;

  @IsOptional()
  @IsString()
  workplace?: string;

  // Mã OTP xác thực email (bắt buộc với HỌC SINH khi REQUIRE_STUDENT_OTP bật)
  @IsOptional()
  @IsString()
  otp?: string;

  // Mã mời (bắt buộc khi đăng ký GIÁO VIÊN)
  @IsOptional()
  @IsString()
  inviteCode?: string;
}
