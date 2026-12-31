import { BadRequestException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ExamsService } from './exams.service';
import { WRONG_REASONS } from './study-rules';
import { hasAnswer } from './practice-pick';
import { falling, isBlank, suspects, topicStats, worstQuestions, type Resp } from './insight-rules';

export const REASONS: Record<string, string> = {
  ANSWER: 'Đáp án sai',
  CONTENT: 'Đề bài sai hoặc thiếu',
  IMAGE: 'Hình vẽ, công thức hiện sai',
  SOLUTION: 'Lời giải sai hoặc khó hiểu',
};
const MAX_PAPERS = 6000; // số bài mới nhất được phân tích, đủ cho vài trăm học sinh mà không nặng VPS
const DAY = 86400000;

/** Báo lỗi câu hỏi và phân tích lớp cho thầy cô. */
@Injectable()
export class InsightService {
  constructor(
    private prisma: PrismaService,
    private exams: ExamsService,
  ) {}

  // ===== Học sinh báo lỗi =====

  async report(studentId: string, dto: any) {
    const reason = String(dto?.reason || '');
    if (!REASONS[reason]) throw new BadRequestException('Em chọn câu bị lỗi gì nhé');
    const note = String(dto?.note || '').trim().slice(0, 500) || null;
    const a = await this.prisma.examAttempt.findFirst({
      where: { id: String(dto?.attemptId || ''), studentId, submittedAt: { not: null } },
      select: { id: true, examId: true, exam: { select: { mockSession: { select: { resultsAt: true } } } } },
    });
    if (!a) throw new NotFoundException('Không tìm thấy bài làm');
    if (a.exam.mockSession && +a.exam.mockSession.resultsAt > Date.now()) {
      throw new ForbiddenException('Kỳ thi thử chưa tới giờ công bố điểm');
    }
    const item = await this.prisma.examItem.findFirst({
      where: { id: String(dto?.itemId || ''), examId: a.examId },
      select: { questionId: true, question: { select: { bank: { select: { teacherId: true } } } } },
    });
    if (!item) throw new NotFoundException('Không tìm thấy câu này trong bài');
    const today = await this.prisma.questionReport.count({
      where: { studentId, createdAt: { gte: new Date(Date.now() - DAY) } },
    });
    if (today >= 20) throw new HttpException('Hôm nay em đã báo nhiều câu rồi. Mai báo tiếp nhé.', 429);
    const data = { reason, note, attemptId: a.id, status: 'OPEN', reply: null, resolvedAt: null, createdAt: new Date() };
    await this.prisma.questionReport.upsert({
      where: { questionId_studentId: { questionId: item.questionId, studentId } },
      create: { ...data, questionId: item.questionId, studentId, teacherId: item.question.bank.teacherId },
      update: data,
    });
    return { ok: true };
  }

  // ===== Dữ liệu chung: lần làm ĐẦU TIÊN của mỗi em với mỗi đề =====

  private async load(teacherId: string, opt: { since?: Date; student?: Prisma.UserWhereInput }) {
    const where: Prisma.ExamAttemptWhereInput = {
      submittedAt: { not: null },
      exam: { teacherId, OR: [{ source: null }, { source: { not: 'PRACTICE' } }] },
      ...(opt.student ? { student: opt.student } : {}),
    };
    const [first, list] = await Promise.all([
      this.prisma.examAttempt.groupBy({ by: ['studentId', 'examId'], where, _min: { submittedAt: true } }),
      this.prisma.examAttempt.findMany({
        where: { ...where, ...(opt.since ? { submittedAt: { gte: opt.since } } : {}) },
        orderBy: { submittedAt: 'desc' },
        take: MAX_PAPERS,
        select: { studentId: true, examId: true, answers: true, submittedAt: true },
      }),
    ]);
    const min = new Map(first.map((f) => [`${f.studentId}|${f.examId}`, +f._min.submittedAt!]));
    const papers = list.filter((a) => min.get(`${a.studentId}|${a.examId}`) === +a.submittedAt!).reverse();
    const items = await this.prisma.examItem.findMany({
      where: { examId: { in: [...new Set(papers.map((p) => p.examId))] }, question: { type: { not: 'ESSAY' } } },
      select: { id: true, examId: true, score: true, questionId: true, question: { select: { type: true, answer: true, options: true, topicId: true } } },
    });
    const of = new Map<string, typeof items>();
    for (const it of items) {
      if (!hasAnswer(it.question) && it.question.type !== 'TRUE_FALSE') continue; // chưa có đáp án thì không phân tích được
      const l = of.get(it.examId);
      if (l) l.push(it);
      else of.set(it.examId, [it]);
    }
    const resp: Resp[] = [];
    const ratios: { studentId: string; examId: string; ratio: number }[] = [];
    for (const p of papers) {
      const ans = (p.answers as any) || {};
      const its = of.get(p.examId) || [];
      if (!its.length || its.every((i) => isBlank(ans[i.id]))) continue; // nộp trắng
      const f = its.map((i) => this.exams.answerFraction(i.question, ans[i.id]));
      const max = its.reduce((s, i) => s + i.score, 0);
      const got = its.reduce((s, i, k) => s + i.score * f[k], 0);
      ratios.push({ studentId: p.studentId, examId: p.examId, ratio: max ? got / max : 0 });
      its.forEach((i, k) => {
        const rest = max - i.score;
        resp.push({
          studentId: p.studentId,
          examId: p.examId,
          questionId: i.questionId,
          topicId: i.question.topicId,
          type: i.question.type,
          max: i.score,
          fraction: f[k],
          answer: ans[i.id],
          key: i.question.answer,
          ability: rest > 0 ? (got - i.score * f[k]) / rest : 0,
        });
      });
    }
    return { resp, ratios, papers };
  }

  private questionInfo(ids: string[], teacherId: string) {
    return this.prisma.question.findMany({
      where: { id: { in: ids }, bank: { teacherId } },
      select: {
        id: true, code: true, type: true, content: true, options: true, answer: true, solution: true,
        topic: { select: { name: true } },
        // Một đề đang dùng câu này, để mở trình sửa (ưu tiên đề trong Kho đề)
        examItems: {
          where: { exam: { teacherId } },
          orderBy: { exam: { source: { sort: 'asc', nulls: 'first' } } },
          take: 1,
          select: { id: true, order: true, examId: true, exam: { select: { title: true } } },
        },
      },
    });
  }

  // ===== Thầy cô: câu cần xem lại =====

  async questions(teacherId: string) {
    const [reports, { resp }, ok] = await Promise.all([
      this.prisma.questionReport.findMany({
        where: { teacherId, status: 'OPEN' },
        orderBy: { createdAt: 'desc' },
        take: 500,
        include: { student: { select: { fullName: true, className: true } } },
      }),
      this.load(teacherId, { since: new Date(Date.now() - 180 * DAY) }),
      this.prisma.questionReview.findMany({ where: { question: { bank: { teacherId } } }, select: { questionId: true } }),
    ]);
    const seen = new Set(ok.map((o) => o.questionId));
    const flags = new Map(suspects(resp).filter((s) => !seen.has(s.questionId)).slice(0, 60).map((s) => [s.questionId, s]));
    const by = new Map<string, typeof reports>();
    for (const r of reports) by.set(r.questionId, [...(by.get(r.questionId) || []), r]);
    const info = await this.questionInfo([...new Set([...by.keys(), ...flags.keys()])], teacherId);
    const rows = info.map(({ topic, examItems, ...q }) => {
      const f = flags.get(q.id);
      return {
        question: q,
        topic: topic?.name || '',
        item: examItems[0] ? { id: examItems[0].id, order: examItems[0].order, examId: examItems[0].examId, title: examItems[0].exam.title } : null,
        suspect: f ? { strong: f.strong, same: f.same, answer: f.answer } : null,
        reports: (by.get(q.id) || []).map((r) => ({
          name: r.student.fullName,
          className: r.student.className,
          reason: REASONS[r.reason] || r.reason,
          note: r.note,
          at: r.createdAt,
        })),
      };
    });
    // Vừa bị báo vừa bị nghi đứng đầu, rồi đến câu nhiều em báo
    const score = (r: (typeof rows)[number]) => r.reports.length + (r.suspect ? 2 : 0) + (r.suspect && r.reports.length ? 10 : 0);
    return rows.sort((a, b) => score(b) - score(a));
  }

  /** FIXED: thầy cô đã sửa · REJECTED: đáp án đúng, không cần sửa. Báo lại cho các em đã gửi. */
  async resolve(teacherId: string, questionId: string, dto: any) {
    const fixed = dto?.status === 'FIXED';
    if (!fixed && dto?.status !== 'REJECTED') throw new BadRequestException('Chọn cách xử lý câu này');
    const q = await this.prisma.question.findFirst({ where: { id: questionId, bank: { teacherId } }, select: { id: true } });
    if (!q) throw new NotFoundException('Không tìm thấy câu hỏi');
    const reply = String(dto?.reply || '').trim().slice(0, 500) || null;
    const open = await this.prisma.questionReport.findMany({ where: { questionId, status: 'OPEN' } });
    await this.prisma.questionReport.updateMany({
      where: { id: { in: open.map((r) => r.id) } },
      data: { status: fixed ? 'FIXED' : 'REJECTED', reply, resolvedAt: new Date() },
    });
    if (open.length) {
      await this.prisma.notification.createMany({
        data: open.map((r) => ({
          userId: r.studentId,
          title: fixed ? 'Câu em báo lỗi đã được sửa' : 'Thầy cô đã xem câu em báo lỗi',
          body: reply || (fixed ? 'Cảm ơn em. Bài làm liên quan được chấm lại nếu đáp án thay đổi.' : 'Câu này không có lỗi. Em xem lại lời giải nhé.'),
          link: r.attemptId ? `/student/attempts?attempt=${r.attemptId}` : null,
        })),
      });
    }
    // Đã xác nhận đáp án đúng thì thôi nhắc; vừa sửa thì để web tự kiểm tra lại theo đáp án mới
    if (fixed) await this.prisma.questionReview.deleteMany({ where: { questionId } });
    else await this.prisma.questionReview.upsert({ where: { questionId }, create: { questionId }, update: { okAt: new Date() } });
    return { notified: open.length };
  }

  // ===== Thầy cô: lớp đang yếu gì =====

  async classView(teacherId: string, q: any) {
    const days = [30, 90, 365].includes(Number(q?.days)) ? Number(q.days) : 90;
    const course = { teacherId, ...(q?.courseId ? { id: String(q.courseId) } : {}) };
    const student: Prisma.UserWhereInput = {
      role: 'STUDENT',
      isActive: true,
      enrollments: { some: { course } },
      ...(q?.className ? { className: String(q.className) } : {}),
    };
    const [{ resp, ratios }, students, courses, classes] = await Promise.all([
      this.load(teacherId, { since: new Date(Date.now() - days * DAY), student }),
      this.prisma.user.findMany({ where: student, select: { id: true, fullName: true, className: true } }),
      this.prisma.course.findMany({ where: { teacherId }, select: { id: true, title: true }, orderBy: { createdAt: 'desc' } }),
      this.prisma.user.findMany({
        where: { role: 'STUDENT', className: { not: null }, enrollments: { some: { course: { teacherId } } } },
        distinct: ['className'],
        select: { className: true },
        orderBy: { className: 'asc' },
      }),
    ]);
    // Lần cuối nộp bất kỳ bài nào, kể cả bài luyện tập
    const last = new Map(
      (
        await this.prisma.examAttempt.groupBy({
          by: ['studentId'],
          where: { studentId: { in: students.map((s) => s.id) }, submittedAt: { not: null } },
          _max: { submittedAt: true },
        })
      ).map((x) => [x.studentId, x._max.submittedAt!]),
    );
    const name = new Map(students.map((s) => [s.id, s]));
    const who = (id: string) => ({ id, name: name.get(id)?.fullName || '', className: name.get(id)?.className || null });
    const t = topicStats(resp);
    const worst = worstQuestions(resp);
    const [topics, info, why] = await Promise.all([
      this.prisma.topic.findMany({ where: { id: { in: t.rows.map((r) => r.topicId) } }, select: { id: true, name: true, grade: true } }),
      this.questionInfo(worst.map((w) => w.questionId), teacherId),
      // Các em tự ghi vì sao sai
      this.prisma.wrongReason.groupBy({
        by: ['reason'],
        where: { student, question: { bank: { teacherId } }, updatedAt: { gte: new Date(Date.now() - days * DAY) } },
        _count: { _all: true },
      }),
    ]);
    const idle = students
      .filter((s) => !last.get(s.id) || Date.now() - +last.get(s.id)! > 7 * DAY)
      .map((s) => ({ ...who(s.id), last: last.get(s.id) || null }))
      .sort((a, b) => (a.last ? +a.last : 0) - (b.last ? +b.last : 0) || a.name.localeCompare(b.name, 'vi'));
    return {
      days,
      courses,
      classes: classes.map((c) => c.className),
      students: students.length,
      papers: ratios.length,
      topics: t.rows.map(({ topicId, weak, ...r }) => ({
        ...r,
        topicId,
        name: topics.find((x) => x.id === topicId)?.name || '',
        grade: topics.find((x) => x.id === topicId)?.grade ?? null,
        weak: weak.map((w) => ({ ...who(w.studentId), right: w.right, count: w.count })),
      })),
      fewTopics: t.few,
      reasons: why
        .map((r) => ({ label: WRONG_REASONS[r.reason] || r.reason, count: r._count._all }))
        .sort((a, b) => b.count - a.count),
      questions: worst.flatMap((w) => {
        const q = info.find((i) => i.id === w.questionId);
        if (!q) return [];
        const { topic, examItems, ...rest } = q;
        return [{ ...w, question: rest, topic: topic?.name || '', from: examItems[0] ? `${examItems[0].exam.title}, câu ${examItems[0].order}` : '' }];
      }),
      falling: falling(ratios).map((f) => ({ ...who(f.studentId), drop: f.drop })),
      idle,
    };
  }
}
