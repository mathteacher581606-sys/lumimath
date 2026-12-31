import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ExamsService } from './exams.service';
import { PracticeService } from './practice.service';
import { TheoryService } from './theory.service';
import { hasAnswer, PRACTICE_TYPES, weakTopics, withDescendants, type Seen } from './practice-pick';
import { isBlank } from './insight-rules';
import {
  buildPlan,
  dayKey,
  dayNo,
  estimate,
  mondayOf,
  replay,
  STEPS,
  WRONG_REASONS,
  type Event,
  type PlanItem,
  type Track,
} from './study-rules';

const MAX_ATTEMPTS = 200; // số bài gần nhất của một em được đọc lại
const REVIEW_SIZE = 15; // số câu mỗi lần ôn
const PAGE = 15;
const DAY = 86400000;

type Note = {
  questionId: string;
  type: string;
  topicId: string | null;
  topicName: string;
  teacherId: string;
  events: Event[];
  last: { examId: string; attemptId: string; itemId: string; at: number } | null; // lần sai gần nhất
  track: Track | null;
  reviews: number[];
};

/** Sổ câu sai, mục tiêu điểm và kế hoạch tuần của học sinh. Mọi số liệu tính lại từ bài làm, không chép sang bảng riêng. */
@Injectable()
export class StudyService {
  constructor(
    private prisma: PrismaService,
    private exams: ExamsService,
    private practice: PracticeService,
    private theory: TheoryService,
  ) {}

  // ===== Đọc lại các bài đã làm =====

  private async load(studentId: string) {
    const attempts = (
      await this.prisma.examAttempt.findMany({
        where: {
          studentId,
          submittedAt: { not: null },
          NOT: { mockEntry: { session: { resultsAt: { gt: new Date() } } } }, // điểm chưa công bố
        },
        orderBy: { submittedAt: 'desc' },
        take: MAX_ATTEMPTS,
        select: {
          id: true,
          examId: true,
          answers: true,
          score: true,
          submittedAt: true,
          exam: { select: { title: true, source: true, examKind: true, totalScore: true } },
        },
      })
    ).reverse();
    const items = await this.prisma.examItem.findMany({
      where: { examId: { in: [...new Set(attempts.map((a) => a.examId))] } },
      select: {
        id: true,
        examId: true,
        questionId: true,
        question: {
          select: {
            type: true,
            answer: true,
            options: true,
            topicId: true,
            topic: { select: { name: true } },
            bank: { select: { teacherId: true } },
          },
        },
      },
    });
    const of = new Map<string, typeof items>();
    for (const i of items) {
      const l = of.get(i.examId);
      if (l) l.push(i);
      else of.set(i.examId, [i]);
    }
    const notes = new Map<string, Note>();
    const papers: { title: string; at: Date; ratio: number }[] = []; // lần đầu của mỗi đề, thang THPT
    const scored: number[] = []; // thời điểm nộp mỗi đề tính điểm (lần đầu)
    const seenExam = new Set<string>();
    for (const a of attempts) {
      const ans = (a.answers as any) || {};
      const its = of.get(a.examId) || [];
      if (!its.length || its.every((i) => isBlank(ans[i.id]))) continue; // nộp trắng
      const at = +a.submittedAt!;
      if (a.exam.source !== 'PRACTICE' && !seenExam.has(a.examId)) {
        seenExam.add(a.examId);
        scored.push(at);
        const waiting = its.some((i) => {
          if (i.question.type !== 'ESSAY') return false;
          const x = ans[i.id];
          return !isBlank(x) && (x?.finalScore ?? x?.aiScore ?? null) === null;
        });
        if (!waiting && !a.exam.examKind.startsWith('PRACTICE_') && its.length >= 5 && a.score !== null && a.exam.totalScore > 0) {
          papers.push({ title: a.exam.title, at: a.submittedAt!, ratio: Math.max(0, Math.min(1, a.score / a.exam.totalScore)) });
        }
      }
      for (const i of its) {
        const q = i.question;
        if (!PRACTICE_TYPES.includes(q.type) || !hasAnswer(q)) continue;
        let n = notes.get(i.questionId);
        if (!n) {
          n = {
            questionId: i.questionId,
            type: q.type,
            topicId: q.topicId,
            topicName: q.topic?.name || '',
            teacherId: q.bank.teacherId,
            events: [],
            last: null,
            track: null,
            reviews: [],
          };
          notes.set(i.questionId, n);
        }
        const blank = isBlank(ans[i.id]);
        const correct = !blank && this.exams.isAnswerCorrect(q, ans[i.id]);
        if (!correct && !(blank && n.last)) n.last = { examId: a.examId, attemptId: a.id, itemId: i.id, at };
        n.events.push({ at, correct, blank });
      }
    }
    for (const n of notes.values()) Object.assign(n, replay(n.events));
    return { notes: [...notes.values()], papers, scored };
  }

  /** Câu trong sổ, trừ câu đang giữ kín vì nằm trong đề chưa mở hoặc bài chưa hết hạn. */
  private async book(studentId: string, notes: Note[]) {
    const mine = new Set((await this.practice.teachers(studentId)).map((t) => t.id));
    const list = notes.filter((n) => n.track && mine.has(n.teacherId));
    const held = new Set<string>();
    for (const t of new Set(list.map((n) => n.teacherId))) {
      for (const id of await this.practice.heldQuestions(t, studentId)) held.add(id);
    }
    return list.filter((n) => !held.has(n.questionId)) as (Note & { track: Track; last: NonNullable<Note['last']> })[];
  }

  private counts(book: { track: Track }[], today: number) {
    const learning = book.filter((n) => !n.track.done);
    return {
      due: learning.filter((n) => n.track.due <= today).length,
      learning: learning.length,
      done: book.length - learning.length,
    };
  }

  // ===== Trang chủ =====

  async home(studentId: string) {
    const [data, goal] = await Promise.all([
      this.load(studentId),
      this.prisma.studyGoal.findUnique({ where: { studentId } }),
    ]);
    const book = await this.book(studentId, data.notes);
    const today = dayNo(Date.now());
    const plan = goal ? await this.plan(studentId, goal.pace, data, book) : [];
    return {
      ...this.counts(book, today),
      goal: goal ? this.goalView(goal, data.papers) : null,
      week: goal ? { done: plan.filter((p) => p.done >= p.target).length, total: plan.length } : null,
    };
  }

  // ===== Sổ câu sai =====

  async wrong(studentId: string, query: any) {
    const { notes } = await this.load(studentId);
    const [book, reasons] = await Promise.all([
      this.book(studentId, notes),
      this.prisma.wrongReason.findMany({ where: { studentId }, select: { questionId: true, reason: true } }),
    ]);
    const today = dayNo(Date.now());
    const why = new Map(reasons.map((r) => [r.questionId, r.reason]));
    const topics = new Map<string, { id: string; name: string; count: number }>();
    for (const n of book) {
      if (!n.topicId || n.track.done) continue;
      const t = topics.get(n.topicId) || { id: n.topicId, name: n.topicName, count: 0 };
      t.count++;
      topics.set(n.topicId, t);
    }
    const reasonCounts: Record<string, number> = {};
    for (const n of book) {
      const r = !n.track.done && why.get(n.questionId);
      if (r) reasonCounts[r] = (reasonCounts[r] || 0) + 1;
    }
    const show = ['due', 'learning', 'done'].includes(query?.show) ? query.show : 'learning';
    const rows = book
      .filter((n) => (show === 'done' ? n.track.done : !n.track.done && (show === 'learning' || n.track.due <= today)))
      .filter((n) => (!query?.topicId || n.topicId === query.topicId) && (!query?.reason || why.get(n.questionId) === query.reason))
      .sort((a, b) => a.track.due - b.track.due || b.last.at - a.last.at);
    const pages = Math.max(1, Math.ceil(rows.length / PAGE));
    const page = Math.max(1, Math.min(pages, Math.floor(Number(query?.page)) || 1));
    const shown = rows.slice((page - 1) * PAGE, page * PAGE);
    const [info, theory] = await Promise.all([
      this.prisma.question.findMany({ where: { id: { in: shown.map((n) => n.questionId) } }, select: { id: true, content: true, options: true } }),
      this.theory.forTopics(studentId, shown.map((n) => n.topicId)),
    ]);
    const byId = new Map(info.map((q) => [q.id, q]));
    return {
      ...this.counts(book, today),
      steps: STEPS.length,
      reviewSize: REVIEW_SIZE,
      topics: [...topics.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'vi')),
      reasons: Object.entries(WRONG_REASONS).map(([key, label]) => ({ key, label, count: reasonCounts[key] || 0 })),
      total: rows.length,
      page,
      pages,
      rows: shown.map((n) => ({
        questionId: n.questionId,
        type: n.type,
        content: byId.get(n.questionId)?.content || '',
        options: byId.get(n.questionId)?.options || null,
        topic: n.topicName,
        theory: (n.topicId && theory.get(n.topicId)) || null,
        reason: why.get(n.questionId) || null,
        stage: n.track.stage,
        wrong: n.track.wrong,
        done: n.track.done,
        inDays: n.track.done ? null : Math.max(0, n.track.due - today),
        examId: n.last.examId,
        attemptId: n.last.attemptId,
        itemId: n.last.itemId,
        at: new Date(n.last.at),
      })),
    };
  }

  /** Tạo đề ôn các câu đến hạn. */
  async review(studentId: string, dto: any) {
    const { notes } = await this.load(studentId);
    const today = dayNo(Date.now());
    const due = (await this.book(studentId, notes)).filter(
      (n) => !n.track.done && n.track.due <= today && (!dto?.topicId || n.topicId === String(dto.topicId)),
    );
    if (!due.length) throw new BadRequestException('Hôm nay em không có câu nào đến hạn ôn. Mai quay lại nhé.');
    // Mỗi đề lấy câu của một thầy cô: chọn người có nhiều câu đến hạn nhất
    const by = new Map<string, typeof due>();
    for (const n of due) by.set(n.teacherId, [...(by.get(n.teacherId) || []), n]);
    const [teacherId, list] = [...by.entries()].sort((a, b) => b[1].length - a[1].length)[0];
    // Câu đang nhớ dở đi trước để không lỡ lịch, rồi đến câu mới sai
    list.sort((a, b) => b.track.stage - a.track.stage || b.last.at - a.last.at);
    const picked = list.slice(0, REVIEW_SIZE);
    const [, m, d] = dayKey(today).split('-').map(Number);
    const title = `Ôn câu sai ngày ${d}/${m}${dto?.topicId ? `: ${picked[0].topicName}` : ''}`.slice(0, 200);
    const examId = await this.practice.createFrom(
      studentId,
      teacherId,
      title,
      picked.map((n) => ({ id: n.questionId, type: n.type, topicId: n.topicId, difficulty: null, answer: null })),
    );
    return { examId, title, count: picked.length };
  }

  /** Em ghi lý do sai. reason rỗng = bỏ ghi. */
  async setReason(studentId: string, dto: any) {
    const item = await this.prisma.examItem.findFirst({
      where: {
        id: String(dto?.itemId || ''),
        exam: { attempts: { some: { id: String(dto?.attemptId || ''), studentId, submittedAt: { not: null } } } },
      },
      select: { questionId: true },
    });
    if (!item) throw new NotFoundException('Không tìm thấy câu này trong bài của em');
    const key = { questionId: item.questionId, studentId };
    if (!dto?.reason) {
      await this.prisma.wrongReason.deleteMany({ where: key });
      return { reason: null };
    }
    const reason = String(dto.reason);
    if (!WRONG_REASONS[reason]) throw new BadRequestException('Em chọn một lý do trong danh sách nhé');
    await this.prisma.wrongReason.upsert({
      where: { questionId_studentId: key },
      create: { ...key, reason },
      update: { reason },
    });
    return { reason };
  }

  // ===== Mục tiêu và kế hoạch tuần =====

  private goalView(goal: { target: number; examDate: Date | null; pace: number }, papers: { ratio: number }[]) {
    return {
      target: goal.target,
      pace: goal.pace,
      examDate: goal.examDate ? dayKey(dayNo(+goal.examDate)) : null,
      daysLeft: goal.examDate ? dayNo(+goal.examDate) - dayNo(Date.now()) : null,
      current: estimate(papers.map((p) => p.ratio)),
      papers: papers.length,
    };
  }

  async goal(studentId: string) {
    const [data, goal] = await Promise.all([
      this.load(studentId),
      this.prisma.studyGoal.findUnique({ where: { studentId } }),
    ]);
    const recent = data.papers.slice(-5).reverse().map((p) => ({ title: p.title, at: p.at, score: Math.round(p.ratio * 100) / 10 }));
    if (!goal) return { goal: null, current: estimate(data.papers.map((p) => p.ratio)), recent, week: null, plan: [] };
    const book = await this.book(studentId, data.notes);
    const monday = mondayOf(dayNo(Date.now()));
    return {
      goal: this.goalView(goal, data.papers),
      current: estimate(data.papers.map((p) => p.ratio)),
      recent,
      week: { from: dayKey(monday), to: dayKey(monday + 6) },
      plan: await this.plan(studentId, goal.pace, data, book),
    };
  }

  async setGoal(studentId: string, dto: any) {
    const target = Math.round(Number(dto?.target) * 4) / 4;
    if (!(target >= 1 && target <= 10)) throw new BadRequestException('Mục tiêu từ 1 đến 10 điểm');
    const pace = [1, 2, 3].includes(Number(dto?.pace)) ? Number(dto.pace) : 2;
    let examDate: Date | null = null;
    if (dto?.examDate) {
      const s = String(dto.examDate);
      examDate = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T12:00:00+07:00`) : null;
      const left = examDate ? dayNo(+examDate) - dayNo(Date.now()) : NaN;
      if (!(left >= 0 && left <= 1500)) throw new BadRequestException('Ngày thi phải từ hôm nay trở đi');
    }
    const old = await this.prisma.studyGoal.findUnique({ where: { studentId } });
    await this.prisma.studyGoal.upsert({
      where: { studentId },
      create: { studentId, target, pace, examDate },
      update: { target, pace, examDate },
    });
    if (old && old.pace !== pace) await this.replan(studentId);
    return this.goal(studentId);
  }

  /** Lập lại kế hoạch tuần này (đổi sức học, hoặc đã có thêm bài làm). */
  async replan(studentId: string) {
    await this.prisma.studyPlan.deleteMany({ where: { studentId, week: dayKey(mondayOf(dayNo(Date.now()))) } });
    return { ok: true };
  }

  private async plan(studentId: string, pace: number, data: { notes: Note[]; scored: number[] }, book: { track: Track }[]) {
    const monday = mondayOf(dayNo(Date.now()));
    const week = dayKey(monday);
    const key = { studentId_week: { studentId, week } };
    let items = (await this.prisma.studyPlan.findUnique({ where: key }))?.items as unknown as PlanItem[] | undefined;
    if (!items) {
      items = await this.makePlan(studentId, pace, data.notes, book, monday);
      // Mở hai tab cùng lúc: tab sau dùng lại kế hoạch của tab trước
      await this.prisma.studyPlan.createMany({ data: { studentId, week, items: items as any }, skipDuplicates: true });
    }
    const inWeek = (at: number) => dayNo(at) >= monday;
    const theory = await this.theory.forTopics(studentId, items.map((i) => (i.kind === 'TOPIC' ? i.topicId : null)));
    return items.map((i) => {
      if (i.kind === 'REVIEW') {
        const done = new Set(data.notes.flatMap((n) => n.reviews.filter(inWeek).map((at) => `${n.questionId}|${dayNo(at)}`))).size;
        return { kind: i.kind, target: i.target, done };
      }
      if (i.kind === 'EXAM') return { kind: i.kind, target: i.target, done: data.scored.filter(inWeek).length };
      const ids = new Set(i.ids);
      return {
        kind: i.kind,
        topicId: i.topicId,
        name: i.name,
        theory: theory.get(i.topicId) || null,
        target: i.target,
        done: data.notes.filter((n) => n.topicId && ids.has(n.topicId) && n.events.some((e) => !e.blank && inWeek(e.at))).length,
      };
    });
  }

  private async makePlan(studentId: string, pace: number, notes: Note[], book: { track: Track }[], monday: number) {
    const teachers = (await this.practice.teachers(studentId)).map((t) => t.id);
    const seen = new Map<string, Seen>();
    for (const n of notes) {
      const e = n.events[n.events.length - 1];
      if (Date.now() - e.at < 90 * DAY) {
        seen.set(n.questionId, { at: e.at, correct: e.correct, topicId: n.topicId, topicName: n.topicName, teacherId: n.teacherId });
      }
    }
    const weak = weakTopics(seen, teachers);
    const [tree, pool, exams] = await Promise.all([
      weak ? this.practice.topicRows(weak.teacherId) : [],
      weak ? this.practice.pool(weak.teacherId, studentId) : null,
      this.prisma.exam.count({
        where: { teacherId: { in: teachers }, archivedAt: null, source: null, OR: [{ published: true }, { examKind: { startsWith: 'ARENA_' } }] },
      }),
    ]);
    const topics = (weak?.topics || []).map((t) => {
      const ids = withDescendants(tree, [t.topicId]);
      return { topicId: t.topicId, name: t.name, ids: [...ids], available: pool!.usable.filter((q) => q.topicId && ids.has(q.topicId)).length };
    });
    return buildPlan(pace, book.filter((n) => !n.track.done && n.track.due <= monday + 6).length, topics, exams > 0);
  }
}
