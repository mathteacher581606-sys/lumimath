import { BadRequestException, CanActivate, ExecutionContext, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { randomInt } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { FailCounter } from '../common/security';
import { buildXlsx } from '../common/export.helper';

const GATE = 'passcodeGate';
export const NEED_PASSCODE = 'Em nhập passcode thầy cô phát để mở phần này nhé.';

/** Passcode 6 chữ số mở Đấu trường và Phòng luyện đề. Mỗi mã dùng cho một học sinh, nhập một lần. */
@Injectable()
export class AccessService {
  // 6 chữ số dễ dò nên giới hạn chặt số lần nhập sai: 5 lần/15 phút, 20 lần/ngày mỗi tài khoản; 200 lần/ngày mỗi mạng
  private short = new FailCounter(5, 15 * 60000);
  private day = new FailCounter(20, 24 * 3600000);
  private net = new FailCounter(200, 24 * 3600000);

  constructor(private prisma: PrismaService) {}

  async gateOn(): Promise<boolean> {
    const s = await this.prisma.appSetting.findUnique({ where: { key: GATE } });
    return s?.value === '1';
  }

  async setGate(on: boolean) {
    const value = on ? '1' : '0';
    await this.prisma.appSetting.upsert({ where: { key: GATE }, create: { key: GATE, value }, update: { value } });
    return { gate: on };
  }

  private async opened(studentId: string): Promise<boolean> {
    return (await this.prisma.accessCode.count({ where: { usedById: studentId, revokedAt: null } })) > 0;
  }

  /** Học sinh này đang bị khóa (chưa nhập passcode)? */
  async locked(studentId: string): Promise<boolean> {
    return (await this.gateOn()) && !(await this.opened(studentId));
  }

  /** Đề Phòng luyện đề cũng không mở được bằng đường dẫn trực tiếp; đề được giao trong khóa thì vẫn làm bình thường. */
  async checkExam(studentId: string, examId: string) {
    const exam = await this.prisma.exam.findUnique({ where: { id: examId }, select: { examKind: true } });
    if (!exam?.examKind?.startsWith('PRACTICE_') || !(await this.locked(studentId))) return;
    const course = { examId, course: { enrollments: { some: { studentId } } } };
    const [open, task, lesson] = await Promise.all([
      this.prisma.examAttempt.count({ where: { examId, studentId, submittedAt: null } }),
      this.prisma.assignment.count({ where: course }),
      this.prisma.lesson.count({ where: course }),
    ]);
    if (!open && !task && !lesson) throw new ForbiddenException(NEED_PASSCODE);
  }

  async redeem(studentId: string, raw: any, ip: string) {
    if (await this.opened(studentId)) return { ok: true }; // đã mở rồi thì không tốn thêm mã
    const net = `ip:${ip}`;
    if (this.short.blocked(studentId) || this.day.blocked(studentId) || this.net.blocked(net)) {
      throw new HttpException('Em nhập sai nhiều lần. Chờ 15 phút rồi thử lại, hoặc hỏi thầy cô.', 429);
    }
    const code = String(raw ?? '').replace(/\D/g, '');
    const claimed =
      code.length === 6
        ? await this.prisma.accessCode.updateMany({
            where: { code, usedAt: null, revokedAt: null },
            data: { usedById: studentId, usedAt: new Date() },
          })
        : { count: 0 };
    if (!claimed.count) {
      if (await this.opened(studentId)) return { ok: true }; // bấm hai lần liền nhau
      this.short.fail(studentId);
      this.day.fail(studentId);
      this.net.fail(net);
      throw new BadRequestException('Passcode không đúng hoặc đã có bạn dùng. Em kiểm tra lại 6 chữ số nhé.');
    }
    this.short.clear(studentId);
    return { ok: true };
  }

  // ===== Thầy cô =====

  async generate(teacherId: string, count: any) {
    const n = Math.floor(Number(count));
    if (!(n >= 1 && n <= 2000)) throw new BadRequestException('Mỗi lần tạo từ 1 đến 2000 mã');
    // Tối đa 5% số mã có thể có, để không ai đoán bừa mà trúng
    if ((await this.prisma.accessCode.count()) + n > 45000) throw new BadRequestException('Đã có quá nhiều mã');
    let left = n;
    for (let i = 0; i < 20 && left > 0; i++) {
      const set = new Set<string>();
      while (set.size < left) set.add(String(randomInt(100000, 1000000))); // không bắt đầu bằng 0 để Excel không cắt mất
      const r = await this.prisma.accessCode.createMany({
        data: [...set].map((code) => ({ code, teacherId })),
        skipDuplicates: true,
      });
      left -= r.count;
    }
    return { created: n - left };
  }

  private filter(teacherId: string, q: any) {
    const text = String(q?.q || '').trim().slice(0, 60);
    return {
      teacherId,
      ...(q?.state === 'free' ? { usedAt: null, revokedAt: null } : {}),
      ...(q?.state === 'used' ? { usedAt: { not: null }, revokedAt: null } : {}),
      ...(q?.state === 'revoked' ? { revokedAt: { not: null } } : {}),
      ...(text
        ? { OR: [{ code: { contains: text } }, { usedBy: { fullName: { contains: text, mode: 'insensitive' as const } } }] }
        : {}),
    };
  }

  async list(teacherId: string, q: any) {
    const size = 50;
    const page = Math.max(1, Math.floor(Number(q?.page) || 1));
    const where = this.filter(teacherId, q);
    const [gate, total, free, used, revoked, found, rows] = await Promise.all([
      this.gateOn(),
      this.prisma.accessCode.count({ where: { teacherId } }),
      this.prisma.accessCode.count({ where: this.filter(teacherId, { state: 'free' }) }),
      this.prisma.accessCode.count({ where: this.filter(teacherId, { state: 'used' }) }),
      this.prisma.accessCode.count({ where: this.filter(teacherId, { state: 'revoked' }) }),
      this.prisma.accessCode.count({ where }),
      this.prisma.accessCode.findMany({
        where,
        orderBy: [{ usedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }, { code: 'asc' }],
        skip: (page - 1) * size,
        take: size,
        select: { id: true, code: true, usedAt: true, revokedAt: true, usedBy: { select: { fullName: true, className: true } } },
      }),
    ]);
    return { gate, total, free, used, revoked, found, page, pages: Math.max(1, Math.ceil(found / size)), rows };
  }

  async revoke(teacherId: string, id: string, revoked: boolean) {
    const r = await this.prisma.accessCode.updateMany({ where: { id, teacherId }, data: { revokedAt: revoked ? new Date() : null } });
    if (!r.count) throw new NotFoundException('Không tìm thấy mã');
    return { ok: true };
  }

  async exportXlsx(teacherId: string, q: any): Promise<Buffer> {
    const rows = await this.prisma.accessCode.findMany({
      where: this.filter(teacherId, q),
      orderBy: [{ createdAt: 'asc' }, { code: 'asc' }],
      include: { usedBy: { select: { fullName: true, className: true } } },
    });
    return buildXlsx(
      'Passcode',
      rows.map((r, i) => ({
        STT: i + 1,
        Passcode: r.code,
        'Trạng thái': r.revokedAt ? 'Đã thu hồi' : r.usedAt ? 'Đã dùng' : 'Chưa dùng',
        'Học sinh': r.usedBy?.fullName || '',
        Lớp: r.usedBy?.className || '',
        'Ngày dùng': r.usedAt ? new Date(+r.usedAt + 7 * 3600000).toISOString().slice(0, 16).replace('T', ' ') : '',
      })),
    );
  }
}

/** Chặn học sinh chưa nhập passcode. Đặt sau JwtAuthGuard. */
@Injectable()
export class PasscodeGuard implements CanActivate {
  constructor(private access: AccessService) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const user = ctx.switchToHttp().getRequest().user;
    if (user?.role === 'STUDENT' && (await this.access.locked(user.id))) throw new ForbiddenException(NEED_PASSCODE);
    return true;
  }
}
