import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { shortName } from '../common/short-name';
import { ExamsService } from './exams.service';
import { PracticeService } from './practice.service';
import { hasAnswer } from './practice-pick';
import { ACHIEVEMENT_DEFS, GamificationService } from '../gamification/gamification.service';
import { DAILY_COUNT, dayVN, honorOptions, honorRange, improved, streakOf } from './season-rules';
import {
  advise,
  arenaExp,
  arenaKindLevel,
  type ArenaQuestion,
  GRACE_SECONDS,
  levelOf,
  LEVELS,
  missingFor,
  PASS,
  periodStart,
  pickArena,
} from './arena-rules';

const PERIODS = ['week', 'month', 'season'];

/** Đấu trường ôn thi tốt nghiệp THPT. */
@Injectable()
export class ArenaService {
  constructor(
    private prisma: PrismaService,
    private exams: ExamsService,
    private practice: PracticeService,
    private gamification: GamificationService,
  ) {}

  // Câu dùng để bốc đề ngẫu nhiên: ba dạng THPT, có đáp án, lớp 10–12, không thuộc đề TSA/HSA
  private async pool(teacherId: string, held: Set<string>): Promise<ArenaQuestion[]> {
    const rows = await this.prisma.question.findMany({
      where: {
        bank: { teacherId },
        type: { in: ['MCQ', 'TRUE_FALSE', 'SHORT_ANSWER'] },
        examItems: { none: { exam: { examKind: { in: ['PRACTICE_TSA', 'PRACTICE_HSA'] } } } },
      },
      select: {
        id: true,
        type: true,
        topicId: true,
        difficulty: true,
        answer: true,
        grade: true,
        topic: { select: { grade: true } },
      },
    });
    return rows
      .map(({ topic, ...q }) => ({ ...q, grade: topic?.grade ?? q.grade ?? null }))
      .filter((q) => (q.grade ?? 12) >= 10 && hasAnswer(q) && !held.has(q.id));
  }

  // Trận quá giờ mà học sinh không quay lại → nộp giúp phần đã lưu
  private async closeExpired(studentId: string) {
    const late = await this.prisma.arenaMatch.findMany({
      where: { studentId, finishedAt: null, deadline: { lt: new Date(Date.now() - GRACE_SECONDS * 1000) } },
      select: { id: true, examId: true, attemptId: true },
    });
    for (const m of late) {
      if (m.examId && m.attemptId) await this.exams.submitAttempt(m.examId, studentId, m.attemptId, {});
      await this.settle(m.id);
    }
  }

  /** Chốt kết quả một trận (gọi lại nhiều lần vẫn chỉ tính một lần). */
  async settle(matchId: string) {
    const m = await this.prisma.arenaMatch.findUnique({
      where: { id: matchId },
      include: { attempt: true, exam: { select: { totalScore: true } } },
    });
    const lv = m && levelOf(m.level);
    if (!m || !lv || m.finishedAt) return;
    if (!m.attempt || !m.exam) {
      // Đề bị xóa khi đang làm dở → đóng trận, không tính điểm
      await this.prisma.arenaMatch.updateMany({ where: { id: m.id, finishedAt: null }, data: { finishedAt: new Date() } });
      return;
    }
    if (!m.attempt.submittedAt || m.attempt.score == null) return;
    const at = m.attempt.submittedAt;
    const [before, season] = await Promise.all([
      this.prisma.examAttempt.count({
        where: {
          examId: m.examId!,
          studentId: m.studentId,
          id: { not: m.attempt.id },
          // Đã nộp lần nào, hoặc đã mở ra luyện tập (kể cả chưa nộp) đều là đã biết đề
          OR: [{ submittedAt: { not: null } }, { arenaMatch: null }],
        },
      }),
      this.prisma.arenaMatch.aggregate({
        where: { studentId: m.studentId, finishedAt: { gte: periodStart('season', +at) } },
        _sum: { exp: true },
      }),
    ]);
    const counted = before === 0; // chỉ lần đầu làm đề mới được tính: lần sau đã biết đáp án
    const seconds = Math.min(m.minutes * 60, Math.max(0, Math.round((+at - +m.startedAt) / 1000)));
    // Trừ điểm thì chỉ trừ tới 0, không để học sinh bị âm
    const { exp } = arenaExp(lv, m.attempt.score, m.exam.totalScore, m.minutes, seconds);
    const gain = Math.max(exp, -Math.max(0, season._sum.exp || 0));
    await this.prisma.arenaMatch.updateMany({
      where: { id: m.id, finishedAt: null },
      data: {
        finishedAt: at,
        score: m.attempt.score,
        maxScore: m.exam.totalScore,
        seconds,
        counted,
        exp: counted ? gain : 0,
      },
    });
  }

  // ===== Thử thách mỗi ngày =====

  // Xong = nộp bài trong ngày và trả lời đủ mọi câu (nộp trắng không tính)
  private async settleDaily(studentId: string) {
    const rows = await this.prisma.arenaDaily.findMany({
      where: { studentId, doneAt: null },
      orderBy: { day: 'desc' },
      take: 10,
      select: {
        id: true,
        day: true,
        exam: {
          select: {
            items: { select: { id: true } },
            attempts: { where: { studentId, submittedAt: { not: null } }, orderBy: { submittedAt: 'asc' }, select: { answers: true, submittedAt: true } },
          },
        },
      },
    });
    for (const r of rows) {
      const ok = r.exam.attempts.find((a) => {
        const ans = (a.answers as any) || {};
        const filled = (v: any) => v !== null && v !== undefined && v !== '' && (typeof v !== 'object' || Object.keys(v).length > 0);
        return dayVN(+a.submittedAt!) === r.day && r.exam.items.length > 0 && r.exam.items.every((i) => filled(ans[i.id]));
      });
      if (ok) await this.prisma.arenaDaily.update({ where: { id: r.id }, data: { doneAt: ok.submittedAt } });
    }
  }

  private async dailyView(studentId: string) {
    await this.settleDaily(studentId);
    const today = dayVN();
    const [row, done] = await Promise.all([
      this.prisma.arenaDaily.findUnique({ where: { studentId_day: { studentId, day: today } }, select: { doneAt: true } }),
      this.prisma.arenaDaily.findMany({
        where: { studentId, doneAt: { not: null } },
        orderBy: { day: 'desc' },
        take: 400,
        select: { day: true },
      }),
    ]);
    const s = streakOf(done.map((d) => d.day), today);
    await this.gamification.grant(studentId, [...(s.best >= 7 ? ['DAILY_7'] : []), ...(s.best >= 30 ? ['DAILY_30'] : [])]);
    return { count: DAILY_COUNT, done: !!row?.doneAt, started: !!row, streak: s.now, best: s.best };
  }

  /** Mở thử thách hôm nay. Nộp thiếu câu thì vào làm lại được đến hết ngày. */
  async startDaily(studentId: string) {
    await this.settleDaily(studentId);
    const day = dayVN();
    const key = { studentId_day: { studentId, day } };
    let row = await this.prisma.arenaDaily.findUnique({ where: key });
    if (!row) {
      try {
        return { examId: await this.practice.createDaily(studentId, day, DAILY_COUNT) };
      } catch (e: any) {
        if (e?.code !== 'P2002') throw e; // bấm hai lần liền nhau: lượt đầu đã tạo đề
        row = await this.prisma.arenaDaily.findUnique({ where: key });
      }
    }
    if (row!.doneAt) throw new BadRequestException('Em xong thử thách hôm nay rồi. Mai quay lại nhé!');
    const mine = { examId: row!.examId, studentId, submittedAt: null };
    if (!(await this.prisma.examAttempt.count({ where: mine }))) {
      await this.prisma.examAttempt.create({ data: { examId: row!.examId, studentId, answers: {} } });
    }
    return { examId: row!.examId };
  }

  // Huy hiệu Đấu trường: tính theo số thử thách đã vượt ở lần làm đầu
  private async badges(studentId: string, passed: number) {
    await this.gamification.grant(
      studentId,
      [10, 20, 30].filter((n) => passed >= n).map((n) => `ARENA_PASS_${n}`),
    );
    const defs = ACHIEVEMENT_DEFS.filter((d) => /^(ARENA|DAILY)_/.test(d.code));
    const have = await this.prisma.achievement.findMany({
      where: { userId: studentId, code: { in: defs.map((d) => d.code) } },
      select: { code: true },
    });
    return defs.map((d) => ({ ...d, earned: have.some((h) => h.code === d.code) }));
  }

  // Đề thầy cô gắn = các cửa ải. Số thử thách đếm theo thứ tự tạo đề, riêng từng thầy cô và từng loại,
  // nên học sinh và thầy cô luôn thấy cùng một số; đề mới gắn nối tiếp vào cuối.
  private async myExams(teacherIds: string[]) {
    const list = await this.prisma.exam.findMany({
      where: { teacherId: { in: teacherIds }, examKind: { startsWith: 'ARENA_' }, archivedAt: null },
      select: { id: true, title: true, examKind: true, teacherId: true, totalScore: true, shuffleOnline: true, _count: { select: { items: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const count = new Map<string, number>();
    return list.map((e) => {
      const key = `${e.teacherId}|${e.examKind}`;
      count.set(key, (count.get(key) || 0) + 1);
      return { ...e, n: count.get(key)! };
    });
  }

  /** Dữ liệu trang Đấu trường của học sinh. */
  async home(studentId: string) {
    await this.closeExpired(studentId);
    const teachers = await this.practice.teachers(studentId);
    const ids = teachers.map((t) => t.id);
    const [open, exams, matches, courses, me, totals] = await Promise.all([
      this.prisma.arenaMatch.findFirst({
        where: { studentId, finishedAt: null, attemptId: { not: null } },
        select: { id: true, examId: true, level: true, deadline: true },
      }),
      this.myExams(ids),
      this.prisma.arenaMatch.findMany({
        where: { studentId, finishedAt: { not: null }, maxScore: { not: null } },
        orderBy: { finishedAt: 'desc' },
        take: 10,
        select: {
          id: true, level: true, random: true, score: true, maxScore: true, seconds: true, exp: true, finishedAt: true,
          examId: true,
          exam: { select: { title: true } },
        },
      }),
      this.prisma.enrollment.findMany({
        where: { studentId },
        select: { course: { select: { id: true, title: true } } },
      }),
      this.prisma.user.findUnique({ where: { id: studentId }, select: { className: true } }),
      this.prisma.arenaMatch.aggregate({
        where: { studentId, finishedAt: { gte: periodStart('season') } },
        _sum: { exp: true },
        _count: { _all: true },
      }),
    ]);
    const tries = await this.prisma.examAttempt.findMany({
      where: { studentId, examId: { in: exams.map((e) => e.id) } },
      orderBy: { startedAt: 'desc' },
      select: {
        examId: true,
        submittedAt: true,
        score: true,
        arenaMatch: { select: { id: true, counted: true, score: true, maxScore: true, seconds: true, exp: true } },
      },
    });
    // Kết quả chính thức của thử thách = lần làm đầu tiên
    const first = new Map(tries.filter((d) => d.arenaMatch?.counted).map((d) => [d.examId, d.arenaMatch!]));
    const done = new Set(tries.filter((d) => d.submittedAt || !d.arenaMatch).map((d) => d.examId));
    // Luyện tập: lượt không gắn với trận nào
    const practiceOf = (examId: string) => {
      const list = tries.filter((d) => d.examId === examId && !d.arenaMatch);
      const sent = list.filter((d) => d.submittedAt);
      return {
        open: list.some((d) => !d.submittedAt),
        times: sent.length,
        best: sent.length ? Math.max(...sent.map((d) => d.score || 0)) : null,
      };
    };
    // Ngân hàng của thầy cô nào đủ câu để bốc loại đề nào
    const random: Record<number, { id: string; fullName: string }[]> = { 1: [], 2: [], 3: [], 4: [] };
    for (const t of teachers) {
      const pool = await this.pool(t.id, await this.practice.heldQuestions(t.id, studentId));
      for (const l of LEVELS) if (!missingFor(l, pool).length) random[l.level].push(t);
    }
    const passed = [...first.values()].filter((f) => f.maxScore && (f.score || 0) / f.maxScore >= PASS - 1e-9).length;
    const daily = teachers.length ? await this.dailyView(studentId) : null;
    return {
      daily,
      passed,
      badges: await this.badges(studentId, passed),
      hasTeacher: teachers.length > 0,
      teachers,
      levels: LEVELS.map(({ level, name, desc, minutes, base, slots }) => ({
        level,
        name,
        desc,
        minutes,
        base,
        questions: slots.map((s) => ({ type: s.type, count: Object.values(s.mix).reduce((a, b) => a + b, 0) })),
        random: random[level],
        exams: exams
          .filter((e) => arenaKindLevel(e.examKind) === level)
          .map((e) => ({
            id: e.id,
            n: e.n,
            teacherId: e.teacherId,
            title: e.title,
            totalScore: e.totalScore,
            count: e._count.items,
            done: done.has(e.id),
            first: first.get(e.id) || null,
            practice: practiceOf(e.id),
          })),
      })),
      pass: PASS,
      open: open && { ...open, remaining: Math.max(0, Math.round((+open.deadline - Date.now()) / 1000)) },
      season: { exp: Math.max(0, totals._sum.exp || 0), matches: totals._count._all },
      recent: matches.map(({ exam, examId, ...m }) => ({
        ...m,
        n: exams.find((e) => e.id === examId)?.n || null,
        title: exam?.title || 'Đề đã xóa',
      })),
      courses: courses.map((c) => c.course),
      className: me?.className || null,
    };
  }

  /** Vào trận: { level, minutes, examId? } — không có examId thì bốc đề ngẫu nhiên. */
  async start(studentId: string, dto: any) {
    await this.closeExpired(studentId);
    const open = await this.prisma.arenaMatch.findFirst({
      where: { studentId, finishedAt: null, attemptId: { not: null } },
    });
    if (open) throw new BadRequestException('Em đang có một trận chưa xong. Làm nốt trận đó trước nhé.');
    const teachers = await this.practice.teachers(studentId);
    if (!teachers.length) throw new ForbiddenException('Em cần vào lớp của thầy cô trước khi vào Đấu trường');

    let examId: string | null = null;
    let teacherId = teachers.find((t) => t.id === dto?.teacherId)?.id || teachers[0].id;
    let lv = levelOf(dto?.level);
    let picked: ReturnType<typeof pickArena> = [];
    if (dto?.examId) {
      const exam = await this.prisma.exam.findUnique({
        where: { id: String(dto.examId) },
        select: { id: true, teacherId: true, examKind: true, archivedAt: true, source: true },
      });
      // Đề thầy cô gắn, hoặc đề ngẫu nhiên bạn khác đã làm xong và gửi lời thách đấu
      const shared =
        exam?.source === 'ARENA'
          ? await this.prisma.arenaMatch.findFirst({
              where: { examId: exam.id, random: true, finishedAt: { not: null } },
              select: { level: true },
            })
          : null;
      lv = levelOf(shared?.level ?? arenaKindLevel(exam?.examKind));
      if (!exam || exam.archivedAt || !lv || !teachers.some((t) => t.id === exam.teacherId)) {
        throw new NotFoundException('Đề này không còn trong Đấu trường của em');
      }
      // Thử thách chỉ tính lần đầu; từ lần sau là luyện tập
      if (!shared && (await this.opened(studentId, exam.id))) {
        throw new BadRequestException('Em đã làm thử thách này rồi. Từ lần thứ hai, em bấm “Luyện lại” nhé.');
      }
      examId = exam.id;
      teacherId = exam.teacherId;
    }
    if (!lv) throw new BadRequestException('Em chọn loại đề nhé');
    const minutes = Number(dto?.minutes);
    if (!lv.minutes.includes(minutes)) throw new BadRequestException('Em chọn thời gian làm bài nhé');

    if (!examId) {
      const [held, seen] = await Promise.all([
        this.practice.heldQuestions(teacherId, studentId),
        this.practice.history(studentId),
      ]);
      const pool = await this.pool(teacherId, held);
      if (missingFor(lv, pool).length) {
        throw new BadRequestException('Ngân hàng chưa đủ câu cho loại đề này. Em chọn đề có sẵn hoặc loại khác nhé.');
      }
      picked = pickArena(lv, pool, seen);
    }

    const level = lv;
    // Mã đề hiện trên vòng quay của học sinh, chỉ để gọi tên đề
    const code = /^\d{4}$/.test(String(dto?.code ?? '')) ? String(dto.code) : '';
    const res = await this.prisma.$transaction(async (tx) => {
      if (!examId) {
        const day = new Date(Date.now() + 7 * 3600000);
        const e = await tx.exam.create({
          data: {
            teacherId,
            title: `Đấu trường loại ${level.level} · ${code ? `mã đề ${code}` : 'ngẫu nhiên'} · ${day.getUTCDate()}/${day.getUTCMonth() + 1}`,
            grade: 12,
            published: false,
            duration: minutes,
            totalScore: Math.round(picked.reduce((s, q) => s + q.score, 0) * 100) / 100,
            isTemplate: false,
            source: 'ARENA', // không hiện trong Kho đề và báo cáo của giáo viên
            maxAttempts: 0,
          },
        });
        await tx.examItem.createMany({
          data: picked.map((q, i) => ({ examId: e.id, questionId: q.id, order: i + 1, part: q.part, score: q.score })),
        });
        examId = e.id;
      }
      const now = new Date();
      const attempt = await tx.examAttempt.create({ data: { examId: examId!, studentId, answers: {}, startedAt: now } });
      const match = await tx.arenaMatch.create({
        data: {
          studentId,
          teacherId,
          examId: examId!,
          attemptId: attempt.id,
          level: level.level,
          random: !dto?.examId,
          minutes,
          startedAt: now,
          deadline: new Date(+now + minutes * 60000),
        },
      });
      return { matchId: match.id, examId: examId! };
    });
    return res;
  }

  // Học sinh đã biết đề này chưa: đã nộp, hoặc đã mở ra luyện tập
  private async opened(studentId: string, examId: string) {
    const n = await this.prisma.examAttempt.count({
      where: { examId, studentId, OR: [{ submittedAt: { not: null } }, { arenaMatch: null }] },
    });
    return n > 0;
  }

  /** Luyện lại một thử thách ĐÃ LÀM: không giờ, xem đáp án từng câu, không tính điểm tích lũy. */
  async startPractice(studentId: string, dto: any) {
    await this.closeExpired(studentId);
    // Đang trong trận mà mở luyện tập thì xem được đáp án
    const open = await this.prisma.arenaMatch.count({
      where: { studentId, finishedAt: null, attemptId: { not: null } },
    });
    if (open) throw new BadRequestException('Em đang có một trận chưa xong. Làm nốt trận đó rồi hãy luyện tập nhé.');
    const [exam, teachers] = await Promise.all([
      this.prisma.exam.findUnique({
        where: { id: String(dto?.examId || '') },
        select: { id: true, teacherId: true, examKind: true, archivedAt: true },
      }),
      this.practice.teachers(studentId),
    ]);
    if (!exam || exam.archivedAt || !arenaKindLevel(exam.examKind) || !teachers.some((t) => t.id === exam.teacherId)) {
      throw new NotFoundException('Đề này không còn trong Đấu trường của em');
    }
    // Luyện tập hiện đáp án, nên phải làm chính thức lần đầu trước
    if (!(await this.opened(studentId, exam.id))) {
      throw new BadRequestException('Em làm thử thách này lần đầu đã, rồi mới luyện lại nhé.');
    }
    const mine = { examId: exam.id, studentId, submittedAt: null };
    if (!(await this.prisma.examAttempt.count({ where: mine }))) {
      await this.prisma.examAttempt.create({ data: { examId: exam.id, studentId, answers: {} } });
    }
    return { examId: exam.id };
  }

  /** Lời thách đấu của bạn: thông tin đề để chọn thời gian. */
  async challenge(studentId: string, examId: string) {
    const [m, teachers, done] = await Promise.all([
      this.prisma.arenaMatch.findFirst({
        where: { examId, finishedAt: { not: null }, exam: { archivedAt: null } },
        select: { level: true, teacherId: true, exam: { select: { title: true } } },
      }),
      this.practice.teachers(studentId),
      this.prisma.examAttempt.count({ where: { examId, studentId, OR: [{ submittedAt: { not: null } }, { arenaMatch: null }] } }),
    ]);
    if (!m || !teachers.some((t) => t.id === m.teacherId)) {
      throw new NotFoundException('Lời thách đấu này không dành cho lớp của em, hoặc đề đã bị gỡ.');
    }
    return { examId, title: m.exam!.title, level: m.level, done: done > 0 };
  }

  /** Kết quả một trận: điểm, điểm tích lũy, lời khuyên, bảng xếp hạng của đề. */
  async result(studentId: string, matchId: string) {
    const own = { id: matchId, studentId };
    const first = await this.prisma.arenaMatch.findFirst({ where: own, select: { id: true, finishedAt: true } });
    if (!first) throw new NotFoundException('Không tìm thấy trận này');
    if (!first.finishedAt) {
      await this.closeExpired(studentId);
      await this.settle(matchId);
    }
    const m = await this.prisma.arenaMatch.findFirst({
      where: own,
      include: {
        attempt: { select: { id: true, answers: true } },
        exam: {
          select: {
            id: true,
            title: true,
            items: {
              orderBy: { order: 'asc' },
              select: {
                id: true,
                score: true,
                question: {
                  select: { type: true, answer: true, options: true, topicId: true, difficulty: true, topic: { select: { name: true } } },
                },
              },
            },
          },
        },
      },
    });
    if (!m!.finishedAt) throw new BadRequestException('Trận này chưa kết thúc');
    const lv = levelOf(m!.level)!;
    const ans = (m!.attempt?.answers as any) || {};
    const outcomes = (m!.exam?.items || []).map((it) => ({
      type: it.question.type as string,
      topicId: it.question.topicId,
      topic: it.question.topic?.name || '',
      difficulty: it.question.difficulty as string | null,
      fraction: this.exams.answerFraction(it.question, ans[it.id]),
      max: it.score,
    }));
    const parts = ['MCQ', 'TRUE_FALSE', 'SHORT_ANSWER', 'MULTI_ANSWER', 'DRAG_DROP']
      .map((type) => {
        const list = outcomes.filter((o) => o.type === type);
        const sum = (f: (o: (typeof list)[number]) => number) => Math.round(list.reduce((s, o) => s + f(o), 0) * 100) / 100;
        return { type, count: list.length, right: list.filter((o) => o.fraction === 1).length, score: sum((o) => o.max * o.fraction), max: sum((o) => o.max) };
      })
      .filter((p) => p.count);
    const calc = arenaExp(lv, m!.score || 0, m!.maxScore || 0, m!.minutes, m!.seconds || 0);
    return {
      id: m!.id,
      level: m!.level,
      levelName: lv.name,
      title: m!.exam?.title || 'Đề đã xóa',
      n: (m!.exam && (await this.myExams([m!.teacherId])).find((e) => e.id === m!.exam!.id)?.n) || null,
      examId: m!.exam?.id || null,
      attemptId: m!.attempt?.id || null,
      teacherId: m!.teacherId,
      random: m!.random,
      minutes: m!.minutes,
      seconds: m!.seconds,
      score: m!.score,
      maxScore: m!.maxScore,
      counted: m!.counted,
      exp: m!.exp,
      expBase: calc.base,
      expTime: calc.time,
      parts,
      advice: outcomes.length ? advise(m!.level, outcomes) : null,
      board: m!.exam ? await this.examBoard(m!.exam.id, studentId) : null,
    };
  }

  // Xếp hạng của một đề: điểm cao trước, bằng điểm thì ai nhanh hơn. Chỉ tính lần làm đầu của mỗi bạn.
  private async examBoard(examId: string, viewerId: string | null) {
    const list = await this.prisma.arenaMatch.findMany({
      where: { examId, counted: true, finishedAt: { not: null } },
      orderBy: [{ score: 'desc' }, { seconds: 'asc' }, { finishedAt: 'asc' }],
      select: { studentId: true, score: true, seconds: true, student: { select: { fullName: true, className: true } } },
    });
    const rows = list.map((r, i) => ({
      rank: i + 1,
      me: r.studentId === viewerId,
      name: !viewerId || r.studentId === viewerId ? r.student.fullName : shortName(r.student.fullName),
      className: r.student.className,
      score: r.score,
      seconds: r.seconds,
    }));
    return { players: rows.length, rows: rows.slice(0, 30), mine: rows.find((r) => r.me) || null };
  }

  /** Bảng xếp hạng điểm tích lũy theo tuần / tháng / mùa, lọc theo khóa học hoặc lớp. */
  async leaderboard(user: { id: string; role: string }, q: any) {
    const staff = user.role !== 'STUDENT';
    const period = PERIODS.includes(q?.period) ? q.period : 'week';
    const since = periodStart(period);
    const { teacherIds, student } = await this.scope(user, q);
    const groups = await this.prisma.arenaMatch.groupBy({
      by: ['studentId'],
      where: { teacherId: { in: teacherIds }, counted: true, finishedAt: { gte: since }, student },
      _sum: { exp: true, seconds: true },
      _count: { _all: true },
    });
    const sorted = groups
      .map((g) => ({ studentId: g.studentId, exp: Math.max(0, g._sum.exp || 0), seconds: g._sum.seconds || 0, matches: g._count._all }))
      .sort((a, b) => b.exp - a.exp || a.seconds - b.seconds);
    const myIndex = sorted.findIndex((g) => g.studentId === user.id);
    const shown = sorted.slice(0, staff ? 200 : 50);
    if (myIndex >= shown.length) shown.push(sorted[myIndex]);
    const users = await this.prisma.user.findMany({
      where: { id: { in: shown.map((s) => s.studentId) } },
      select: { id: true, fullName: true, className: true },
    });
    const by = new Map(users.map((u) => [u.id, u]));
    return {
      period,
      since,
      total: sorted.length,
      rows: shown.map((s) => {
        const u = by.get(s.studentId);
        const me = s.studentId === user.id;
        return {
          rank: sorted.indexOf(s) + 1,
          me,
          name: staff || me ? u?.fullName : shortName(u?.fullName || ''),
          className: u?.className || null,
          exp: s.exp,
          matches: s.matches,
        };
      }),
    };
  }

  // Người xem được thấy ai: thầy cô thấy học sinh các khóa của mình, học sinh thấy bạn cùng thầy cô
  private async scope(user: { id: string; role: string }, q: any) {
    const staff = user.role !== 'STUDENT';
    let teacherIds: string[];
    let courseIds: string[];
    if (staff) {
      const courses = await this.prisma.course.findMany({
        where: { OR: [{ teacherId: user.id }, { assistants: { some: { userId: user.id } } }] },
        select: { id: true, teacherId: true },
      });
      teacherIds = Array.from(new Set([user.id, ...courses.map((c) => c.teacherId)]));
      courseIds = courses.map((c) => c.id);
    } else {
      teacherIds = (await this.practice.teachers(user.id)).map((t) => t.id);
      courseIds = (
        await this.prisma.enrollment.findMany({ where: { studentId: user.id }, select: { courseId: true } })
      ).map((e) => e.courseId);
    }
    const student: Prisma.UserWhereInput = {};
    if (q?.courseId) {
      if (!courseIds.includes(q.courseId)) throw new ForbiddenException('Em không học khóa này');
      student.enrollments = { some: { courseId: q.courseId } };
    }
    if (q?.className) {
      // Học sinh chỉ lọc được lớp của chính mình
      const mine = staff ? null : await this.prisma.user.findUnique({ where: { id: user.id }, select: { className: true } });
      student.className = staff ? String(q.className) : mine?.className || ' ';
    }
    return { teacherIds, student };
  }

  /** Vinh danh theo tháng / mùa: ba bạn đứng đầu và ba bạn tiến bộ nhất. */
  async honors(user: { id: string; role: string }, q: any) {
    const staff = user.role !== 'STUDENT';
    const { teacherIds, student } = await this.scope(user, q);
    const thisSeason = periodStart('season');
    const since = periodStart('season', +thisSeason - 86400000);
    const all = await this.prisma.arenaMatch.findMany({
      where: { teacherId: { in: teacherIds }, counted: true, finishedAt: { gte: since }, maxScore: { gt: 0 }, student },
      orderBy: { finishedAt: 'asc' },
      select: { studentId: true, level: true, score: true, maxScore: true, exp: true, seconds: true, finishedAt: true },
    });
    const options = honorOptions(all.map((m) => +m.finishedAt!));
    const pick = options.find((o) => o.key === q?.key) || options.find((o) => o.ended) || options[0];
    if (!pick) return { options: [], key: null, top: [], improved: [] };
    const [from, to] = honorRange(pick.key);
    const list = all.filter((m) => +m.finishedAt! >= from && +m.finishedAt! < to);
    const sum = new Map<string, { exp: number; seconds: number; matches: number }>();
    for (const m of list) {
      const x = sum.get(m.studentId) || { exp: 0, seconds: 0, matches: 0 };
      x.exp += m.exp;
      x.seconds += m.seconds || 0;
      x.matches++;
      sum.set(m.studentId, x);
    }
    const top = [...sum.entries()]
      .map(([studentId, x]) => ({ studentId, ...x }))
      .filter((x) => x.exp > 0)
      .sort((a, b) => b.exp - a.exp || a.seconds - b.seconds)
      .slice(0, 3);
    const better = improved(list.map((m) => ({ studentId: m.studentId, level: m.level, ratio: (m.score || 0) / m.maxScore! }))).slice(0, 3);
    const users = new Map(
      (
        await this.prisma.user.findMany({
          where: { id: { in: [...top, ...better].map((x) => x.studentId) } },
          select: { id: true, fullName: true, className: true },
        })
      ).map((u) => [u.id, u]),
    );
    const who = (id: string) => {
      const u = users.get(id);
      return { me: id === user.id, name: staff || id === user.id ? u?.fullName : shortName(u?.fullName || ''), className: u?.className || null };
    };
    return {
      options,
      key: pick.key,
      top: top.map((x, i) => ({ rank: i + 1, ...who(x.studentId), exp: x.exp, matches: x.matches })),
      improved: better.map((x, i) => ({ rank: i + 1, ...who(x.studentId), level: x.level, gain: x.gain, matches: x.matches })),
    };
  }

  /** Trang Đấu trường của giáo viên: đề đã gắn, ngân hàng đủ câu chưa, bộ lọc. */
  async teacherView(teacherId: string) {
    const [exams, courses, played, counts, pool, classes] = await Promise.all([
      this.myExams([teacherId]),
      this.prisma.course.findMany({
        where: { OR: [{ teacherId }, { assistants: { some: { userId: teacherId } } }] },
        select: { id: true, title: true },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.arenaMatch.groupBy({
        by: ['level'],
        where: { teacherId, counted: true, finishedAt: { gte: periodStart('season') } },
        _count: { _all: true },
      }),
      this.prisma.arenaMatch.groupBy({
        by: ['examId'],
        where: { teacherId, random: false, counted: true, finishedAt: { not: null } },
        _count: { _all: true },
      }),
      this.pool(teacherId, new Set()),
      this.prisma.user.findMany({
        where: {
          className: { not: null },
          OR: [{ arenaMatches: { some: { teacherId } } }, { enrollments: { some: { course: { teacherId } } } }],
        },
        distinct: ['className'],
        select: { className: true },
        orderBy: { className: 'asc' },
      }),
    ]);
    return {
      levels: LEVELS.map((l) => ({
        level: l.level,
        name: l.name,
        matches: played.find((p) => p.level === l.level)?._count._all || 0,
        missing: missingFor(l, pool),
        shuffle: exams.some((e) => arenaKindLevel(e.examKind) === l.level && e.shuffleOnline),
        exams: exams
          .filter((e) => arenaKindLevel(e.examKind) === l.level)
          .map((e) => ({
            id: e.id,
            n: e.n,
            title: e.title,
            count: e._count.items,
            totalScore: e.totalScore,
            players: counts.find((c) => c.examId === e.id)?._count._all || 0,
          })),
      })),
      bank: ['MCQ', 'TRUE_FALSE', 'SHORT_ANSWER'].map((type) => {
        const list = pool.filter((q) => q.type === type);
        return {
          type,
          total: list.length,
          noLevel: list.filter((q) => !q.difficulty).length,
          by: ['NHAN_BIET', 'THONG_HIEU', 'VAN_DUNG', 'VAN_DUNG_CAO'].map((d) => list.filter((q) => q.difficulty === d).length),
        };
      }),
      courses,
      classes: classes.map((c) => c.className),
    };
  }

  /** Bảng điểm: học sinh × thử thách của một loại đề. Điểm là lần làm ĐẦU TIÊN, kèm số lần luyện lại. */
  async teacherScores(teacherId: string, q: any) {
    const lv = levelOf(q?.level) || LEVELS[0];
    const exams = (await this.myExams([teacherId])).filter((e) => arenaKindLevel(e.examKind) === lv.level);
    const ids = exams.map((e) => e.id);
    const where: Prisma.UserWhereInput = {
      role: 'STUDENT',
      // Học sinh các khóa của mình (kể cả bạn chưa đấu trận nào), và bạn đã nghỉ khóa nhưng từng đấu
      OR: [
        { enrollments: { some: { course: { teacherId } } } },
        { arenaMatches: { some: { teacherId, examId: { in: ids } } } },
      ],
    };
    if (q?.courseId) where.enrollments = { some: { courseId: String(q.courseId), course: { teacherId } } };
    if (q?.className) where.className = String(q.className);
    const students = await this.prisma.user.findMany({
      where,
      select: { id: true, fullName: true, className: true },
    });
    const own = { studentId: { in: students.map((s) => s.id) }, examId: { in: ids } };
    const [matches, again] = await Promise.all([
      this.prisma.arenaMatch.findMany({
        where: { ...own, counted: true, finishedAt: { not: null } },
        select: {
          studentId: true, examId: true, attemptId: true, score: true, maxScore: true, seconds: true,
          attempt: { select: { leaveCount: true, antiCheat: true } },
        },
      }),
      this.prisma.examAttempt.groupBy({
        by: ['studentId', 'examId'],
        where: { ...own, submittedAt: { not: null }, arenaMatch: null },
        _count: { _all: true },
        _max: { score: true },
      }),
    ]);
    const rows = students.map((s) => {
      const mine = matches.filter((m) => m.studentId === s.id);
      const cells = Object.fromEntries(
        mine.map((m) => {
          const a = again.find((x) => x.studentId === s.id && x.examId === m.examId);
          return [
            m.examId!,
            {
              attemptId: m.attemptId,
              score: m.score || 0,
              pass: !!m.maxScore && (m.score || 0) / m.maxScore >= PASS - 1e-9,
              seconds: m.seconds,
              watch: m.attempt ? this.exams.watchLog(m.attempt) : null,
              again: a?._count._all || 0,
              best: a?._max.score ?? null,
            },
          ];
        }),
      );
      const avg = mine.length ? mine.reduce((t, m) => t + (m.maxScore ? (m.score || 0) / m.maxScore : 0), 0) / mine.length : null;
      return {
        id: s.id,
        name: s.fullName,
        className: s.className,
        done: mine.length,
        passed: Object.values(cells).filter((c) => c.pass).length,
        avg: avg === null ? null : Math.round(avg * 1000) / 10,
        cells,
      };
    });
    const last = (n: string) => n.trim().split(/\s+/).pop() || '';
    rows.sort((a, b) => last(a.name).localeCompare(last(b.name), 'vi') || a.name.localeCompare(b.name, 'vi'));
    return {
      level: lv.level,
      challenges: exams.map((e) => {
        const list = matches.filter((m) => m.examId === e.id);
        return {
          id: e.id,
          n: e.n,
          title: e.title,
          totalScore: e.totalScore,
          players: list.length,
          avg: list.length ? Math.round((list.reduce((t, m) => t + (m.score || 0), 0) / list.length) * 100) / 100 : null,
        };
      }),
      rows,
    };
  }

  /** Bật / tắt xáo câu và phương án cho mọi thử thách của một loại. */
  async setShuffle(teacherId: string, dto: any) {
    const lv = levelOf(dto?.level);
    if (!lv) throw new BadRequestException('Không có loại đề này');
    const r = await this.prisma.exam.updateMany({
      where: { teacherId, examKind: `ARENA_${lv.level}`, archivedAt: null },
      data: { shuffleOnline: !!dto?.on },
    });
    return { updated: r.count };
  }

  async teacherExamBoard(teacherId: string, examId: string) {
    const exam = await this.prisma.exam.findFirst({ where: { id: examId, teacherId }, select: { title: true } });
    if (!exam) throw new NotFoundException('Không tìm thấy đề thi');
    return { title: exam.title, ...(await this.examBoard(examId, null)) };
  }
}
