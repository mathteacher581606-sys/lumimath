import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { MockSession, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { GamificationService } from '../gamification/gamification.service';
import { shortName } from '../common/short-name';
import { buildXlsx } from '../common/export.helper';
import { ExamsService, MAX_LEAVES } from './exams.service';
import { arenaKindLevel, GRACE_SECONDS } from './arena-rules';
import { checkTimes, entryDeadline, histogram, mockState, rankRows, summary } from './mock-rules';

const vnTime = (d: Date) => {
  const v = new Date(+d + 7 * 3600000).toISOString();
  return `${v.slice(11, 16)} ngày ${v.slice(8, 10)}/${v.slice(5, 7)}`;
};
const filledCount = (answers: any) =>
  Object.values(answers || {}).filter((v) => (v && typeof v === 'object' ? Object.keys(v).length > 0 : v !== null && v !== undefined && v !== '')).length;

const answerText = (a: any): string => (Array.isArray(a) ? a.join('; ') : String(a ?? '')).trim().slice(0, 80);

/** Kỳ thi thử có lịch: cả lớp thi cùng đề trong khung giờ, điểm công bố cùng lúc. */
@Injectable()
export class MockService {
  // Ai đang ngồi phòng chờ (giữ trong bộ nhớ, 60 giây không báo thì coi như đã rời)
  private lobby = new Map<string, Map<string, number>>();

  constructor(
    private prisma: PrismaService,
    private exams: ExamsService,
    private gamification: GamificationService,
  ) {}

  private audience(m: { teacherId: string; courseId: string | null }): Prisma.UserWhereInput {
    return {
      role: 'STUDENT',
      enrollments: { some: { course: { teacherId: m.teacherId }, ...(m.courseId ? { courseId: m.courseId } : {}) } },
    };
  }

  // Quá giờ mà trình duyệt không nộp → nộp giúp phần đã lưu
  private async closeExpired(where: Prisma.MockEntryWhereInput) {
    const late = await this.prisma.mockEntry.findMany({
      where: { ...where, deadline: { lt: new Date(Date.now() - GRACE_SECONDS * 1000) }, attempt: { submittedAt: null } },
      select: { attemptId: true, studentId: true, session: { select: { examId: true } } },
    });
    for (const e of late) await this.exams.submitAttempt(e.session.examId, e.studentId, e.attemptId, {});
  }

  private view(m: MockSession) {
    return {
      id: m.id,
      title: m.title,
      minutes: m.minutes,
      openAt: m.openAt,
      closeAt: m.closeAt,
      resultsAt: m.resultsAt,
      state: mockState(m),
    };
  }

  // ===== Học sinh =====

  // Kỳ thi em được dự, hoặc đã dự (kể cả sau đó rời khóa)
  private async mine(studentId: string, id?: string) {
    const courses = await this.prisma.enrollment.findMany({
      where: { studentId },
      select: { courseId: true, course: { select: { teacherId: true } } },
    });
    return this.prisma.mockSession.findMany({
      where: {
        ...(id ? { id } : {}),
        OR: [
          { courseId: null, teacherId: { in: courses.map((c) => c.course.teacherId) } },
          { courseId: { in: courses.map((c) => c.courseId) } },
          { entries: { some: { studentId } } },
        ],
      },
      orderBy: { openAt: 'desc' },
      take: id ? 1 : 40,
      include: {
        teacher: { select: { fullName: true } },
        exam: { select: { totalScore: true, _count: { select: { items: true } } } },
        entries: { where: { studentId }, include: { attempt: { select: { submittedAt: true, score: true } } } },
      },
    });
  }

  private studentView(m: Awaited<ReturnType<MockService['mine']>>[number]) {
    const e = m.entries[0];
    const v = this.view(m);
    return {
      ...v,
      teacher: m.teacher.fullName,
      count: m.exam._count.items,
      totalScore: m.exam.totalScore,
      entry: e
        ? {
            submitted: !!e.attempt.submittedAt,
            score: v.state === 'published' && e.attempt.submittedAt ? e.attempt.score : null,
          }
        : null,
    };
  }

  async listMine(studentId: string) {
    await this.closeExpired({ studentId });
    return (await this.mine(studentId)).map((m) => this.studentView(m));
  }

  /** Phòng chờ: thông tin kỳ thi + giờ máy chủ để đếm ngược đúng dù đồng hồ máy em sai. */
  async lobbyView(studentId: string, id: string) {
    await this.closeExpired({ studentId, sessionId: id });
    const [m] = await this.mine(studentId, id);
    if (!m) throw new NotFoundException('Kỳ thi này không dành cho lớp của em, hoặc đã bị xóa');
    const v = this.studentView(m);
    if (!v.entry && (v.state === 'upcoming' || v.state === 'open')) {
      if (!this.lobby.has(id)) this.lobby.set(id, new Map());
      this.lobby.get(id)!.set(studentId, Date.now());
    }
    return { ...v, examId: v.entry && !v.entry.submitted ? m.examId : null, now: new Date(), maxLeaves: MAX_LEAVES };
  }

  async start(studentId: string, id: string) {
    await this.closeExpired({ studentId, sessionId: id });
    const [m] = await this.mine(studentId, id);
    if (!m) throw new NotFoundException('Kỳ thi này không dành cho lớp của em, hoặc đã bị xóa');
    const e = m.entries[0];
    if (e?.attempt.submittedAt) throw new BadRequestException('Em đã nộp bài kỳ thi này rồi');
    if (e) return { examId: m.examId };
    const state = mockState(m);
    if (state === 'upcoming') throw new BadRequestException(`Chưa tới giờ thi. Kỳ thi mở lúc ${vnTime(m.openAt)}.`);
    if (state !== 'open') throw new BadRequestException('Kỳ thi đã đóng');
    try {
      await this.prisma.$transaction(async (tx) => {
        const now = new Date();
        const a = await tx.examAttempt.create({ data: { examId: m.examId, studentId, answers: {}, startedAt: now } });
        await tx.mockEntry.create({
          data: { sessionId: id, studentId, attemptId: a.id, startedAt: now, deadline: entryDeadline(+now, m.minutes, m.closeAt) },
        });
      });
    } catch (err: any) {
      if (err?.code !== 'P2002') throw err; // bấm hai lần liền nhau: lượt đầu đã được tạo
    }
    this.lobby.get(id)?.delete(studentId);
    return { examId: m.examId };
  }

  /** Kết quả của em, chỉ sau giờ công bố. */
  async result(studentId: string, id: string) {
    await this.closeExpired({ sessionId: id });
    const [m] = await this.mine(studentId, id);
    if (!m) throw new NotFoundException('Không tìm thấy kỳ thi');
    if (mockState(m) !== 'published') throw new ForbiddenException(`Điểm công bố lúc ${vnTime(m.resultsAt)}`);
    const rows = await this.board(m);
    const me = rows.find((r) => r.studentId === studentId);
    if (me) {
      // Cộng XP một lần, sau giờ công bố
      const first = await this.prisma.mockEntry.updateMany({ where: { sessionId: id, studentId, rewarded: false }, data: { rewarded: true } });
      if (first.count) await this.gamification.processExamResult(studentId, me.score, m.exam.totalScore);
    }
    const pub = (r: (typeof rows)[number]) => ({
      rank: r.rank,
      me: r.studentId === studentId,
      name: r.studentId === studentId ? r.name : shortName(r.name),
      className: r.className,
      score: r.score,
      seconds: r.seconds,
    });
    const max = m.exam.totalScore;
    const scores = rows.map((r) => r.score);
    return {
      ...this.view(m),
      examId: m.examId,
      attemptId: me?.attemptId || null,
      totalScore: max,
      mine: me ? pub(me) : null,
      players: rows.length,
      summary: summary(scores, max),
      bins: histogram(scores, max),
      rows: rows.slice(0, 30).map(pub),
    };
  }

  private async board(m: { id: string }) {
    const list = await this.prisma.mockEntry.findMany({
      where: { sessionId: m.id, attempt: { submittedAt: { not: null } } },
      include: {
        student: { select: { fullName: true, className: true } },
        attempt: { select: { id: true, score: true, timeSpent: true, submittedAt: true, leaveCount: true, antiCheat: true, answers: true } },
      },
    });
    return rankRows(
      list.map((e) => ({
        studentId: e.studentId,
        attemptId: e.attemptId,
        name: e.student.fullName,
        className: e.student.className,
        score: e.attempt.score || 0,
        seconds: e.attempt.timeSpent || 0,
        submittedAt: e.attempt.submittedAt,
        watch: this.exams.watchLog(e.attempt),
        answers: (e.attempt.answers as any) || {},
      })),
    );
  }

  // ===== Thầy cô =====

  private async own(teacherId: string, id: string) {
    const m = await this.prisma.mockSession.findFirst({ where: { id, teacherId }, include: { exam: { select: { totalScore: true } } } });
    if (!m) throw new NotFoundException('Không tìm thấy kỳ thi');
    return m;
  }

  async list(teacherId: string) {
    const [list, courses] = await Promise.all([
      this.prisma.mockSession.findMany({
        where: { teacherId },
        orderBy: { openAt: 'desc' },
        include: { exam: { select: { totalScore: true, _count: { select: { items: true } } } }, _count: { select: { entries: true } } },
      }),
      this.prisma.course.findMany({ where: { teacherId }, select: { id: true, title: true } }),
    ]);
    return list.map((m) => ({
      ...this.view(m),
      courseId: m.courseId,
      course: m.courseId ? courses.find((c) => c.id === m.courseId)?.title || 'Khóa đã xóa' : null,
      count: m.exam._count.items,
      totalScore: m.exam.totalScore,
      entries: m._count.entries,
    }));
  }

  /** Đề chọn được cho kỳ thi, kèm cảnh báo đề nào học sinh có thể đã thấy. */
  async options(teacherId: string) {
    const [exams, courses] = await Promise.all([
      this.prisma.exam.findMany({
        where: {
          teacherId,
          archivedAt: null,
          isTemplate: false,
          examKind: { notIn: ['PRACTICE_TSA', 'PRACTICE_HSA'] },
          OR: [{ source: null }, { source: { notIn: ['PRACTICE', 'ARENA', 'MOCK'] } }],
          items: { some: {} },
        },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true, title: true, duration: true, totalScore: true, published: true, status: true, examKind: true,
          _count: { select: { items: true, attempts: true, assignments: true } },
        },
      }),
      this.prisma.course.findMany({
        where: { teacherId },
        orderBy: { createdAt: 'desc' },
        select: { id: true, title: true, _count: { select: { enrollments: true } } },
      }),
    ]);
    return {
      exams: exams.map((e) => {
        const warn = [
          e.published || e.status === 'PUBLISHED' ? 'đang công khai' : '',
          arenaKindLevel(e.examKind) ? 'đang ở Đấu trường' : '',
          e._count.assignments ? 'đang giao trong khóa học' : '',
          e._count.attempts ? `đã có ${e._count.attempts} lượt làm` : '',
        ].filter(Boolean);
        return {
          id: e.id,
          title: e.title,
          minutes: arenaKindLevel(e.examKind) ? (e._count.items <= 16 ? 50 : 90) : e.duration,
          count: e._count.items,
          totalScore: e.totalScore,
          warn: warn.length ? `Đề này ${warn.join(', ')}, học sinh có thể đã biết trước.` : '',
        };
      }),
      courses: courses.map((c) => ({ id: c.id, title: c.title, students: c._count.enrollments })),
    };
  }

  private times(dto: any, old?: MockSession) {
    const d = (v: any, o?: Date) => (v === undefined && o ? o : new Date(v));
    const t = { openAt: d(dto?.openAt, old?.openAt), closeAt: d(dto?.closeAt, old?.closeAt), resultsAt: d(dto?.resultsAt, old?.resultsAt) };
    return t;
  }

  async create(teacherId: string, dto: any) {
    const title = String(dto?.title || '').trim().slice(0, 150);
    if (!title) throw new BadRequestException('Thầy cô đặt tên kỳ thi');
    const minutes = Math.floor(Number(dto?.minutes));
    const t = this.times(dto);
    const bad = checkTimes(t, minutes);
    if (bad) throw new BadRequestException(bad);
    if (+t.closeAt <= Date.now()) throw new BadRequestException('Giờ đóng đã qua, thầy cô chọn lại');
    const src = await this.prisma.exam.findFirst({
      where: { id: String(dto?.examId || ''), teacherId },
      include: { items: { orderBy: { order: 'asc' }, include: { question: { select: { type: true, answer: true } } } } },
    });
    if (!src?.items.length) throw new BadRequestException('Thầy cô chọn đề có câu hỏi');
    const no = src.items.filter((i) => i.question.type === 'ESSAY' || i.question.answer == null || i.question.answer === '');
    if (no.length) {
      throw new BadRequestException(`Câu ${no.slice(0, 8).map((i) => i.order).join(', ')} là tự luận hoặc chưa có đáp án, không chấm tự động được.`);
    }
    const courseId = dto?.courseId ? String(dto.courseId) : null;
    if (courseId && !(await this.prisma.course.count({ where: { id: courseId, teacherId } }))) {
      throw new BadRequestException('Không tìm thấy khóa học');
    }
    const m = await this.prisma.$transaction(async (tx) => {
      // Bản sao kín: chỉ mở được qua kỳ thi này
      const copy = await tx.exam.create({
        data: {
          teacherId,
          title,
          grade: src.grade,
          duration: minutes,
          totalScore: src.totalScore,
          source: 'MOCK',
          published: false,
          maxAttempts: 0,
          shuffleOnline: !!dto?.shuffle,
        },
      });
      await tx.examItem.createMany({
        data: src.items.map((i) => ({ examId: copy.id, questionId: i.questionId, order: i.order, part: i.part, score: i.score })),
      });
      return tx.mockSession.create({ data: { teacherId, title, examId: copy.id, courseId, minutes, ...t } });
    });
    const students = await this.prisma.user.findMany({ where: this.audience(m), select: { id: true } });
    await this.prisma.notification.createMany({
      data: students.map((s) => ({
        userId: s.id,
        title: `Kỳ thi thử: ${title}`,
        body: `Mở lúc ${vnTime(t.openAt)}, làm bài ${minutes} phút. Vào phòng chờ trước 5 phút nhé.`,
        link: `/student/mock/${m.id}`,
      })),
    });
    return { id: m.id, notified: students.length };
  }

  /** Đổi tên, đổi giờ; closeNow = đóng ngay, publishNow = công bố điểm ngay. */
  async update(teacherId: string, id: string, dto: any) {
    const m = await this.own(teacherId, id);
    const now = new Date();
    const state = mockState(m);
    const t = this.times(dto, m);
    if (dto?.closeNow) {
      if (state !== 'open') throw new BadRequestException('Kỳ thi không trong giờ mở');
      t.openAt = m.openAt;
      t.closeAt = now;
      t.resultsAt = m.resultsAt;
      if (+t.resultsAt < +now) t.resultsAt = now;
    } else if (dto?.publishNow) {
      if (state === 'upcoming' || state === 'open') throw new BadRequestException('Đóng kỳ thi rồi mới công bố điểm được');
      Object.assign(t, { openAt: m.openAt, closeAt: m.closeAt, resultsAt: now });
    } else {
      if (state !== 'upcoming' && +t.openAt !== +m.openAt) throw new BadRequestException('Kỳ thi đã mở nên không đổi giờ mở được');
      if (state === 'published') throw new BadRequestException('Kỳ thi đã công bố điểm nên không đổi giờ được');
      if (state === 'closed' && +t.closeAt !== +m.closeAt) throw new BadRequestException('Kỳ thi đã đóng nên không đổi giờ đóng được');
      const bad = checkTimes(t, m.minutes);
      if (bad) throw new BadRequestException(bad);
      if (state !== 'closed' && +t.closeAt <= +now) throw new BadRequestException('Giờ đóng đã qua. Bấm “Đóng kỳ thi” nếu muốn dừng ngay.');
    }
    const title = String(dto?.title ?? m.title).trim().slice(0, 150) || m.title;
    await this.prisma.mockSession.update({ where: { id }, data: { ...t, title } });
    if (+t.closeAt !== +m.closeAt) {
      // Đổi giờ đóng → hạn nộp của các em đang làm đổi theo
      const doing = await this.prisma.mockEntry.findMany({ where: { sessionId: id, attempt: { submittedAt: null } } });
      for (const e of doing) {
        await this.prisma.mockEntry.update({ where: { id: e.id }, data: { deadline: entryDeadline(+e.startedAt, m.minutes, t.closeAt) } });
      }
    }
    return { ok: true };
  }

  async remove(teacherId: string, id: string) {
    const m = await this.own(teacherId, id);
    if (await this.prisma.mockEntry.count({ where: { sessionId: id } })) {
      throw new BadRequestException('Đã có học sinh làm bài nên không xóa được, để không mất điểm của các em');
    }
    await this.prisma.exam.delete({ where: { id: m.examId } }); // xóa bản sao kín, kỳ thi xóa theo
    await this.prisma.notification.deleteMany({ where: { link: `/student/mock/${id}` } });
    return { ok: true };
  }

  /** Theo dõi trực tiếp: mỗi học sinh đang ở đâu, trả lời được mấy câu, rời trang mấy lần. */
  async live(teacherId: string, id: string) {
    const m = await this.own(teacherId, id);
    await this.closeExpired({ sessionId: id });
    const [students, entries, count] = await Promise.all([
      this.prisma.user.findMany({
        where: { OR: [this.audience(m), { mockEntries: { some: { sessionId: id } } }] },
        select: { id: true, fullName: true, className: true },
      }),
      this.prisma.mockEntry.findMany({
        where: { sessionId: id },
        include: { attempt: { select: { submittedAt: true, answers: true, leaveCount: true, antiCheat: true } } },
      }),
      this.prisma.examItem.count({ where: { examId: m.examId } }),
    ]);
    const here = this.lobby.get(id) || new Map<string, number>();
    const now = Date.now();
    for (const [k, at] of here) if (now - at > 60000) here.delete(k);
    if (!here.size) this.lobby.delete(id);
    const by = new Map(entries.map((e) => [e.studentId, e]));
    const order = { doing: 0, waiting: 1, absent: 2, submitted: 3 } as Record<string, number>;
    const rows = students.map((s) => {
      const e = by.get(s.id);
      const status = e ? (e.attempt.submittedAt ? 'submitted' : 'doing') : here.has(s.id) ? 'waiting' : 'absent';
      const w = e ? this.exams.watchLog(e.attempt) : null;
      const last = w?.log[w.log.length - 1];
      return {
        id: s.id,
        name: s.fullName,
        className: s.className,
        status,
        answered: e ? filledCount(e.attempt.answers) : 0,
        remaining: status === 'doing' ? Math.max(0, Math.round((+e!.deadline - now) / 1000)) : null,
        leaves: w?.leaves || 0,
        forced: !!w?.forced,
        devices: w?.devices || 0,
        away: status === 'doing' && last?.type === 'leave' && !last.back, // đang rời trang ngay lúc này
      };
    });
    rows.sort((a, b) => order[a.status] - order[b.status] || b.leaves - a.leaves || a.name.localeCompare(b.name, 'vi'));
    return { ...this.view(m), now: new Date(), count, maxLeaves: MAX_LEAVES, rows };
  }

  /** Phân tích sau kỳ thi. */
  async report(teacherId: string, id: string) {
    const m = await this.own(teacherId, id);
    await this.closeExpired({ sessionId: id });
    const [rows, items, doing] = await Promise.all([
      this.board(m),
      this.prisma.examItem.findMany({
        where: { examId: m.examId },
        orderBy: { order: 'asc' },
        include: { question: { include: { topic: { select: { name: true } } } } },
      }),
      this.prisma.mockEntry.count({ where: { sessionId: id, attempt: { submittedAt: null } } }),
    ]);
    const max = m.exam.totalScore;
    const scores = rows.map((r) => r.score);
    const questions = items.map((it) => {
      const q = it.question;
      const wrong = new Map<string, number>();
      let right = 0;
      let blank = 0;
      let sum = 0;
      const parts: Record<string, number> = {};
      for (const r of rows) {
        const a = r.answers[it.id];
        const f = this.exams.answerFraction(q, a);
        sum += f;
        const empty = !filledCount({ a });
        if (f === 1) right++;
        else if (empty) blank++;
        else if (q.type !== 'TRUE_FALSE') {
          const text = answerText(a);
          wrong.set(text, (wrong.get(text) || 0) + 1);
        }
        if (q.type === 'TRUE_FALSE' && !empty) {
          for (const [k, v] of Object.entries((q.answer as any) || {})) if ((a as any)[k] === v) parts[k] = (parts[k] || 0) + 1;
        }
      }
      const n = rows.length || 1;
      const top = [...wrong.entries()].sort((x, y) => y[1] - x[1])[0];
      return {
        itemId: it.id,
        order: it.order,
        type: q.type,
        topic: q.topic?.name || '',
        content: q.content,
        answer: q.type === 'TRUE_FALSE' ? q.answer : answerText(q.answer),
        right: Math.round((right / n) * 100),
        average: Math.round((sum / n) * 100), // tính cả điểm từng ý của câu đúng/sai
        blank,
        topWrong: top ? { answer: top[0], count: top[1] } : null,
        parts:
          q.type === 'TRUE_FALSE'
            ? Object.keys((q.answer as any) || {}).map((k) => ({ key: k, right: Math.round(((parts[k] || 0) / n) * 100) }))
            : null,
      };
    });
    return {
      ...this.view(m),
      examId: m.examId,
      totalScore: max,
      doing,
      summary: summary(scores, max),
      bins: histogram(scores, max),
      questions,
      rows: rows.map(({ answers: _a, ...r }) => r),
    };
  }

  async exportXlsx(teacherId: string, id: string): Promise<{ buffer: Buffer; title: string }> {
    const m = await this.own(teacherId, id);
    await this.closeExpired({ sessionId: id });
    const rows = await this.board(m);
    const took = new Set(rows.map((r) => r.studentId));
    const absent = (await this.prisma.user.findMany({ where: this.audience(m), select: { id: true, fullName: true, className: true } })).filter(
      (s) => !took.has(s.id),
    );
    const blank = { 'Số lần rời trang': '', 'Ghi chú': 'Không dự thi' };
    return {
      title: m.title,
      buffer: buildXlsx('Kết quả', [
        ...rows.map((r) => ({
          Hạng: r.rank as any,
          'Họ và tên': r.name,
          Lớp: r.className || '',
          Điểm: r.score as any,
          'Điểm tối đa': m.exam.totalScore as any,
          'Thời gian (phút)': (Math.round(r.seconds / 6) / 10) as any,
          'Số lần rời trang': r.watch.leaves as any,
          'Ghi chú': [r.watch.forced ? 'Tự nộp vì rời trang quá số lần' : '', r.watch.devices ? `Đổi máy ${r.watch.devices} lần` : ''].filter(Boolean).join('; '),
        })),
        ...absent.map((s) => ({
          Hạng: '',
          'Họ và tên': s.fullName,
          Lớp: s.className || '',
          Điểm: '',
          'Điểm tối đa': m.exam.totalScore as any,
          'Thời gian (phút)': '',
          ...blank,
        })),
      ]),
    };
  }
}
