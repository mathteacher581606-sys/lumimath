import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ExamsService } from './exams.service';
import { arenaKindLevel } from './arena-rules';
import {
  DIFF_LABEL,
  DIFFICULTIES,
  hasAnswer,
  pickQuestions,
  practiceMinutes,
  PRACTICE_TYPES,
  weakTopics,
  withDescendants,
  type PoolQuestion,
  type Seen,
} from './practice-pick';

const MAX_COUNT = 30;
const MAX_OPEN = 5; // số đề luyện làm dở tối đa
const NOT_PRACTICE = { OR: [{ source: null }, { source: { notIn: ['PRACTICE', 'ARENA'] } }] };

type Pool = { usable: PoolQuestion[]; held: number; missing: number };

/** Đề luyện do HỌC SINH tự tạo từ ngân hàng câu hỏi của thầy cô mình. */
@Injectable()
export class PracticeService {
  constructor(
    private prisma: PrismaService,
    private exams: ExamsService,
  ) {}

  // Thầy cô của học sinh: khóa học đã vào trước, rồi đến người ra đề mà em từng làm
  async teachers(studentId: string): Promise<{ id: string; fullName: string }[]> {
    const sel = { select: { id: true, fullName: true } };
    const [enrolled, done] = await Promise.all([
      this.prisma.enrollment.findMany({
        where: { studentId },
        orderBy: { enrolledAt: 'desc' },
        select: { course: { select: { teacher: sel } } },
      }),
      this.prisma.exam.findMany({
        where: { ...NOT_PRACTICE, attempts: { some: { studentId, submittedAt: { not: null } } } },
        distinct: ['teacherId'],
        select: { teacher: sel },
      }),
    ]);
    const by = new Map<string, { id: string; fullName: string }>();
    for (const t of [...enrolled.map((e) => e.course.teacher), ...done.map((e) => e.teacher)]) {
      if (!by.has(t.id)) by.set(t.id, t);
    }
    return [...by.values()];
  }

  // Câu đang nằm trong đề chưa mở, hoặc bài giao chưa hết hạn / còn khóa đáp án → không cho luyện (lộ đề)
  async heldQuestions(teacherId: string, studentId: string): Promise<Set<string>> {
    const now = Date.now();
    const later = (d: any) => !!d && +new Date(d) > now;
    const due = (a: any) =>
      Math.max(
        a.dueDate ? +new Date(a.dueDate) : 0,
        ...(Array.isArray(a.classDeadlines) ? a.classDeadlines : []).map((c: any) =>
          c?.dueDate ? +new Date(c.dueDate) || 0 : 0,
        ),
      );
    const [exams, mine, tasks] = await Promise.all([
      this.prisma.exam.findMany({
        where: { teacherId, archivedAt: null, isTemplate: false, ...NOT_PRACTICE },
        select: {
          id: true,
          published: true,
          status: true,
          examKind: true,
          source: true,
          mockSession: { select: { resultsAt: true } },
          hideAnswersAt: true,
          lessons: { select: { deadline: true } },
          assignments: {
            select: { dueDate: true, classDeadlines: true, hideAnswers: true, revealAnswersAt: true },
          },
        },
      }),
      this.prisma.examAttempt.findMany({
        where: { studentId, submittedAt: { not: null }, exam: { teacherId } },
        distinct: ['examId'],
        select: { examId: true },
      }),
      this.prisma.assignment.findMany({
        where: { course: { teacherId }, questionIds: { isEmpty: false } },
        select: { questionIds: true, dueDate: true, classDeadlines: true, revealAnswersAt: true },
      }),
    ]);
    const submitted = new Set(mine.map((m) => m.examId));
    const heldExams = exams
      .filter((e) => {
        // Kỳ thi thử: giữ kín tới giờ công bố
        if (e.source === 'MOCK') return later(e.mockSession?.resultsAt);
        // Đề Đấu trường em chưa làm thì giữ kín
        if (arenaKindLevel(e.examKind)) return !submitted.has(e.id);
        const open = e.published || e.status === 'PUBLISHED' || e.assignments.length || e.lessons.length;
        if (!open) return true; // còn là bản nháp
        return (
          e.lessons.some((l) => later(l.deadline)) ||
          e.assignments.some(
            (a) =>
              a.hideAnswers ||
              later(a.revealAnswersAt) ||
              (due(a) ? due(a) > now : !submitted.has(e.id)),
          )
        );
      })
      .map((e) => e.id);
    const items = heldExams.length
      ? await this.prisma.examItem.findMany({
          where: { examId: { in: heldExams } },
          select: { questionId: true },
        })
      : [];
    const out = new Set(items.map((i) => i.questionId));
    for (const t of tasks) {
      if (due(t) > now || later(t.revealAnswersAt)) t.questionIds.forEach((id) => out.add(id));
    }
    return out;
  }

  async pool(teacherId: string, studentId: string): Promise<Pool> {
    const [rows, held] = await Promise.all([
      this.prisma.question.findMany({
        where: { bank: { teacherId }, type: { in: PRACTICE_TYPES as any } },
        // KHÔNG lấy nội dung câu: ngân hàng có thể có hàng nghìn câu
        select: { id: true, type: true, topicId: true, difficulty: true, answer: true },
      }),
      this.heldQuestions(teacherId, studentId),
    ]);
    const out: Pool = { usable: [], held: 0, missing: 0 };
    for (const q of rows) {
      if (!hasAnswer(q)) out.missing++;
      else if (held.has(q.id)) out.held++;
      else out.usable.push(q);
    }
    return out;
  }

  // Kết quả gần nhất của từng câu, lấy từ 40 bài nộp mới nhất
  async history(studentId: string): Promise<Map<string, Seen>> {
    const attempts = await this.prisma.examAttempt.findMany({
      where: {
        studentId,
        submittedAt: { not: null },
        NOT: { mockEntry: { session: { resultsAt: { gt: new Date() } } } }, // điểm chưa công bố
      },
      orderBy: { submittedAt: 'desc' },
      take: 40,
      select: {
        answers: true,
        submittedAt: true,
        exam: {
          select: {
            items: {
              select: {
                id: true,
                question: {
                  select: {
                    id: true,
                    type: true,
                    answer: true,
                    options: true,
                    topicId: true,
                    topic: { select: { name: true } },
                    bank: { select: { teacherId: true } },
                  },
                },
              },
            },
          },
        },
      },
    });
    const out = new Map<string, Seen>();
    for (const a of attempts) {
      const ans = (a.answers as any) || {};
      for (const { id, question: q } of a.exam.items) {
        if (out.has(q.id) || !hasAnswer(q)) continue; // bài mới hơn đã ghi rồi
        out.set(q.id, {
          at: +new Date(a.submittedAt as Date),
          correct: this.exams.isAnswerCorrect(q, ans[id]),
          topicId: q.topicId,
          topicName: q.topic?.name || '',
          teacherId: q.bank.teacherId,
        });
      }
    }
    return out;
  }

  topicRows(teacherId: string) {
    return this.prisma.topic.findMany({
      where: { bank: { teacherId } },
      select: { id: true, name: true, parentId: true, grade: true },
      orderBy: [{ order: 'asc' }, { name: 'asc' }],
    });
  }

  private wrongIn(pool: Pool, seen: Map<string, Seen>) {
    return pool.usable.filter((q) => seen.get(q.id)?.correct === false);
  }

  /** Dữ liệu cho khung tạo đề: cây chủ đề + số câu dùng được theo dạng và mức độ. */
  async options(studentId: string, teacherId?: string) {
    const teachers = await this.teachers(studentId);
    const teacher = teachers.find((t) => t.id === teacherId) || teachers[0];
    if (!teacher) {
      return {
        teachers: [],
        teacher: null,
        topics: [],
        wrong: 0,
        message: 'Em vào lớp của thầy cô (hoặc làm một đề thi) để mở phần luyện tập nhé.',
      };
    }
    const [topics, pool, seen, me] = await Promise.all([
      this.topicRows(teacher.id),
      this.pool(teacher.id, studentId),
      this.history(studentId),
      this.prisma.user.findUnique({ where: { id: studentId }, select: { grade: true, className: true } }),
    ]);
    const counts = new Map<string, Record<string, number>>();
    for (const q of pool.usable) {
      if (!q.topicId) continue;
      const c = counts.get(q.topicId) || {};
      const k = `${q.type}:${q.difficulty || ''}`;
      c[k] = (c[k] || 0) + 1;
      counts.set(q.topicId, c);
    }
    // Giữ chủ đề có câu và các mục cha của nó
    const parent = new Map(topics.map((t) => [t.id, t.parentId]));
    const keep = new Set<string>();
    for (const id of counts.keys()) {
      for (let cur: string | null | undefined = id; cur && !keep.has(cur); cur = parent.get(cur)) keep.add(cur);
    }
    return {
      teachers,
      teacher,
      topics: topics.filter((t) => keep.has(t.id)).map((t) => ({ ...t, counts: counts.get(t.id) || {} })),
      wrong: this.wrongIn(pool, seen).length,
      // Khối của em để mở sẵn đúng phần; chưa khai thì đoán theo tên lớp ("12A1")
      grade: me?.grade ?? (Number(/^\D*(\d{1,2})/.exec(me?.className || '')?.[1]) || null),
      maxCount: MAX_COUNT,
      message: keep.size ? '' : 'Ngân hàng của thầy cô chưa có câu nào luyện được.',
    };
  }

  /** Gợi ý chủ đề yếu cho Trang chủ. */
  async recommend(studentId: string) {
    const [teachers, seen] = await Promise.all([this.teachers(studentId), this.history(studentId)]);
    const weak = weakTopics(seen, teachers.map((t) => t.id));
    if (!weak) {
      return {
        weakTopics: [],
        available: 0,
        teacher: null,
        message: seen.size
          ? 'Chưa thấy chủ đề nào em hay sai. Giữ phong độ nhé!'
          : 'Làm vài bài để LumiMath tìm chủ đề em cần ôn.',
      };
    }
    const [topics, pool] = await Promise.all([
      this.topicRows(weak.teacherId),
      this.pool(weak.teacherId, studentId),
    ]);
    const ids = withDescendants(topics, weak.topics.map((t) => t.topicId));
    return {
      weakTopics: weak.topics,
      available: pool.usable.filter((q) => q.topicId && ids.has(q.topicId)).length,
      teacher: teachers.find((t) => t.id === weak.teacherId) || null,
      message: '',
    };
  }

  /**
   * Tạo đề luyện. mode: weak = chủ đề hay sai · wrong = câu từng sai · topics = tự chọn chủ đề.
   * Lượt làm bài được tạo luôn để đề hiện ngay trong danh sách của học sinh.
   */
  async create(studentId: string, dto: any) {
    const mode = ['weak', 'wrong', 'topics'].includes(dto?.mode) ? dto.mode : 'weak';
    const want = Math.max(1, Math.min(MAX_COUNT, Math.floor(Number(dto?.count)) || 10));
    const teachers = await this.teachers(studentId);
    if (!teachers.length) throw new ForbiddenException('Em cần vào lớp của thầy cô trước khi luyện tập');

    await this.noLiveExam(studentId);
    await this.noManyOpen(studentId);

    const seen = await this.history(studentId);
    let teacherId = teachers.find((t) => t.id === dto?.teacherId)?.id || teachers[0].id;
    let topicIds: string[] = [];
    let names: string[] = [];
    if (mode === 'weak') {
      const weak = weakTopics(seen, teachers.map((t) => t.id));
      if (!weak) throw new BadRequestException('Chưa thấy chủ đề nào em hay sai. Em chọn chủ đề để luyện nhé.');
      teacherId = weak.teacherId;
      topicIds = weak.topics.map((t) => t.topicId);
      names = weak.topics.map((t) => t.name);
    }

    const [topics, pool] = await Promise.all([this.topicRows(teacherId), this.pool(teacherId, studentId)]);
    if (mode === 'topics') {
      const asked = new Set((Array.isArray(dto?.topicIds) ? dto.topicIds : []).map(String));
      const chosen = topics.filter((t) => asked.has(t.id));
      if (!chosen.length) throw new BadRequestException('Em chọn ít nhất một chủ đề nhé');
      topicIds = chosen.map((t) => t.id);
      // Đã chọn mục cha thì không nhắc lại mục con trong tên đề
      const below = new Set<string>();
      for (const t of chosen) withDescendants(topics, [t.id]).forEach((id) => id !== t.id && below.add(id));
      names = chosen.filter((t) => !below.has(t.id)).map((t) => t.name);
    }

    const pickList = (v: any, all: string[]) => (Array.isArray(v) ? v : []).filter((x) => all.includes(x));
    const types = pickList(dto?.types, PRACTICE_TYPES);
    const diffs = pickList(dto?.difficulties, DIFFICULTIES);
    const scope = topicIds.length ? withDescendants(topics, topicIds) : null;
    const usable = (mode === 'wrong' ? this.wrongIn(pool, seen) : pool.usable).filter(
      (q) =>
        (!scope || (q.topicId && scope.has(q.topicId))) &&
        (!types.length || types.includes(q.type)) &&
        (!diffs.length || diffs.includes(q.difficulty || '')),
    );
    if (!usable.length) {
      throw new BadRequestException(
        mode === 'wrong'
          ? 'Em không còn câu sai nào để luyện lại. Giỏi quá!'
          : 'Chưa có câu phù hợp với lựa chọn này. Em thử bỏ bớt điều kiện nhé.',
      );
    }

    const picked = pickQuestions(usable, want, seen);
    const label =
      mode === 'wrong'
        ? 'Luyện lại câu sai'
        : (mode === 'weak' ? 'Ôn tập: ' : 'Luyện: ') +
          names.slice(0, 2).join(', ') +
          (names.length > 2 ? ` và ${names.length - 2} chủ đề khác` : '');
    const title = [label, diffs.map((d) => DIFF_LABEL[d]).join(', ')].filter(Boolean).join(' · ').slice(0, 200);

    const examId = await this.prisma.$transaction((tx) => this.makeExam(tx, studentId, teacherId, title, picked));
    return { examId, title, count: picked.length, requested: want };
  }

  private async noManyOpen(studentId: string) {
    const open = await this.prisma.exam.count({
      where: { source: 'PRACTICE', attempts: { some: { studentId, submittedAt: null } } },
    });
    if (open >= MAX_OPEN) {
      throw new BadRequestException(`Em đang có ${open} đề luyện làm dở. Làm nốt hoặc bỏ bớt rồi tạo đề mới nhé.`);
    }
  }

  /** Đề luyện từ danh sách câu đã chọn sẵn (ôn câu sai đến hạn). Cùng tên, còn làm dở thì mở lại đề đó. */
  async createFrom(studentId: string, teacherId: string, title: string, list: PoolQuestion[]): Promise<string> {
    await this.noLiveExam(studentId);
    const same = await this.prisma.exam.findFirst({
      where: { source: 'PRACTICE', title, teacherId, attempts: { some: { studentId, submittedAt: null } } },
      select: { id: true },
    });
    if (same) return same.id;
    await this.noManyOpen(studentId);
    const order = [...list].sort((a, b) => PRACTICE_TYPES.indexOf(a.type) - PRACTICE_TYPES.indexOf(b.type));
    return this.prisma.$transaction((tx) => this.makeExam(tx, studentId, teacherId, title, order));
  }

  // Bài luyện hiện đáp án từng câu, nên không mở được khi đang thi tính điểm
  async noLiveExam(studentId: string) {
    const [a, b] = await Promise.all([
      this.prisma.arenaMatch.count({ where: { studentId, finishedAt: null, attempt: { submittedAt: null }, deadline: { gt: new Date() } } }),
      this.prisma.mockEntry.count({ where: { studentId, attempt: { submittedAt: null }, deadline: { gt: new Date() } } }),
    ]);
    if (a + b) throw new BadRequestException('Em đang thi dở một bài tính điểm. Làm xong bài đó rồi hãy luyện tập nhé.');
  }

  private async makeExam(tx: any, studentId: string, teacherId: string, title: string, picked: PoolQuestion[]): Promise<string> {
      const e = await tx.exam.create({
        data: {
          teacherId,
          title,
          published: false,
          duration: practiceMinutes(picked),
          totalScore: picked.length,
          isTemplate: false,
          source: 'PRACTICE', // không hiện trong Kho đề và báo cáo của giáo viên
          practiceMode: true,
          maxAttempts: 0,
        },
      });
      await tx.examItem.createMany({
        data: picked.map((q, i) => ({ examId: e.id, questionId: q.id, order: i + 1, part: 1, score: 1 })),
      });
      await tx.examAttempt.create({ data: { examId: e.id, studentId, answers: {} } });
      return e.id;
  }

  /** Đề 5 câu của thử thách mỗi ngày: 3 câu ở chủ đề hay sai, còn lại câu em chưa làm. */
  async createDaily(studentId: string, day: string, count: number): Promise<string> {
    const teachers = await this.teachers(studentId);
    if (!teachers.length) throw new ForbiddenException('Em cần vào lớp của thầy cô trước');
    await this.noLiveExam(studentId);
    const seen = await this.history(studentId);
    const weak = weakTopics(seen, teachers.map((t) => t.id));
    for (const teacherId of new Set([...(weak ? [weak.teacherId] : []), ...teachers.map((t) => t.id)])) {
      const pool = await this.pool(teacherId, studentId);
      if (!pool.usable.length) continue;
      let first: PoolQuestion[] = [];
      if (weak?.teacherId === teacherId) {
        const ids = withDescendants(await this.topicRows(teacherId), weak.topics.map((t) => t.topicId));
        first = pickQuestions(pool.usable.filter((q) => q.topicId && ids.has(q.topicId)), 3, seen);
      }
      const used = new Set(first.map((q) => q.id));
      const rest = pickQuestions(pool.usable.filter((q) => !used.has(q.id)), count - first.length, seen);
      const [, m, d] = day.split('-').map(Number);
      return this.prisma.$transaction(async (tx) => {
        const examId = await this.makeExam(tx, studentId, teacherId, `Thử thách ngày ${d}/${m}`, [...first, ...rest]);
        await tx.arenaDaily.create({ data: { studentId, day, examId } });
        return examId;
      });
    }
    throw new BadRequestException('Ngân hàng của thầy cô chưa có câu nào luyện được. Em làm vài thử thách trước để mở câu nhé.');
  }

  /** Đề luyện gần đây của học sinh (mới nhất trước). */
  async mine(studentId: string) {
    const attempts = await this.prisma.examAttempt.findMany({
      where: { studentId, exam: { source: 'PRACTICE' } },
      orderBy: { startedAt: 'desc' },
      take: 80,
      select: {
        id: true,
        examId: true,
        score: true,
        startedAt: true,
        submittedAt: true,
        exam: {
          select: { title: true, totalScore: true, duration: true, createdAt: true, _count: { select: { items: true } } },
        },
      },
    });
    const by = new Map<string, any>();
    for (const a of attempts) {
      const e = by.get(a.examId) || {
        examId: a.examId,
        title: a.exam.title,
        count: a.exam._count.items,
        totalScore: a.exam.totalScore,
        duration: a.exam.duration,
        createdAt: a.exam.createdAt,
        inProgress: false,
        attempts: 0,
        lastScore: null,
        lastAttemptId: null,
      };
      if (!a.submittedAt) e.inProgress = true;
      else {
        if (!e.attempts) {
          e.lastScore = a.score;
          e.lastAttemptId = a.id;
        }
        e.attempts++;
      }
      by.set(a.examId, e);
    }
    return [...by.values()].slice(0, 20);
  }

  /** Bỏ đề luyện chưa nộp lần nào. Đề đã nộp thì giữ để xem lại. */
  async discard(studentId: string, examId: string) {
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      select: { source: true, attempts: { select: { studentId: true, submittedAt: true } } },
    });
    const own =
      exam?.source === 'PRACTICE' && exam.attempts.length > 0 && exam.attempts.every((a) => a.studentId === studentId);
    if (!own) throw new NotFoundException('Không tìm thấy đề luyện này');
    if (exam!.attempts.some((a) => a.submittedAt)) {
      throw new BadRequestException('Đề đã nộp bài nên được giữ lại để em xem lại');
    }
    await this.prisma.exam.delete({ where: { id: examId } });
    return { ok: true };
  }
}
