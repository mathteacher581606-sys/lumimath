import { BadRequestException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, QuestionType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { ExamsService } from '../exams/exams.service';
import {
  contentHash,
  feedbackText,
  fitSteps,
  readTeacherSteps,
  round2,
  splitScore,
  stepsTotal,
  type GradedUnit,
  type GradeUnit,
  type RubricStep,
} from '../ai/essay-rubric';
import { loadEssayImages } from '../common/essay-images';

// Một câu tự luận trong bài giao
type Unit = {
  key: string; // mã câu trong bài giao: item.id (đề thi) | mã câu ngân hàng | "content" | "c0", "c1"…
  label: string;
  content: string;
  solution: string | null;
  questionId: string | null;
  bankHash: string | null; // hash theo nội dung gốc của câu ngân hàng (dùng chung với đề thi)
  defaultMax: number;
  fixedMax: boolean; // đề thi: điểm câu lấy theo đề, không sửa ở barem
};

type RubricRow = {
  steps: RubricStep[];
  maxScore: number;
  note: string | null;
  warning: string | null;
  approved: boolean;
  stale: boolean; // đề hoặc điểm câu đã đổi sau khi duyệt
  reused: boolean; // lấy từ barem đã duyệt của câu ngân hàng
};

/**
 * AI chấm tự luận theo barem từng bước.
 * Soạn barem và chấm đều chạy nền (vài chục giây đến vài phút) để không vướng giới hạn thời gian của Cloudflare.
 */
@Injectable()
export class AiGradingService {
  private drafting = new Map<string, Set<string>>(); // assignmentId → các câu đang soạn
  private draftErrors = new Map<string, string>(); // "a:<id>:<câu>" → lỗi lần soạn gần nhất
  private grading = new Set<string>(); // submissionId đang chấm trong tiến trình này

  constructor(
    private prisma: PrismaService,
    private ai: AiService,
    private exams: ExamsService,
  ) {}

  // ============ CÂU HỎI + BAREM ============

  private async load(assignmentId: string) {
    const a = await this.prisma.assignment.findUnique({
      where: { id: assignmentId },
      include: {
        exam: { include: { items: { include: { question: true }, orderBy: { order: 'asc' } } } },
      },
    });
    if (!a) throw new NotFoundException('Không tìm thấy bài giao');
    return { a, units: await this.units(a) };
  }

  private async units(a: any): Promise<Unit[]> {
    if (a.kind === 'EXAM') {
      return (a.exam?.items || [])
        .map((it: any, i: number) => ({ it, no: i + 1 }))
        .filter((x: any) => x.it.question.type === QuestionType.ESSAY)
        .map(({ it, no }: any) => ({
          key: it.id,
          label: `Câu ${no}`,
          content: it.question.content,
          solution: it.question.solution || null,
          questionId: it.question.id,
          bankHash: contentHash(it.question.content, it.question.solution),
          defaultMax: it.score || 1,
          fixedMax: true,
        }));
    }

    const list: Omit<Unit, 'label' | 'defaultMax' | 'fixedMax'>[] = [];
    if (String(a.customContent || '').trim()) {
      list.push({ key: 'content', content: a.customContent, solution: null, questionId: null, bankHash: null });
    }
    (a.customQuestions || []).forEach((c: string, i: number) => {
      if (String(c || '').trim()) list.push({ key: `c${i}`, content: c, solution: null, questionId: null, bankHash: null });
    });
    const ids: string[] = a.questionIds || [];
    if (ids.length) {
      const rows = await this.prisma.question.findMany({
        where: { id: { in: ids } },
        select: { id: true, content: true, answer: true, solution: true },
      });
      const byId = new Map<string, any>(rows.map((r: any) => [r.id, r]));
      for (const id of ids) {
        const q = byId.get(id);
        if (!q) continue;
        const ans = q.answer && q.answer !== '' ? `Đáp án: ${JSON.stringify(q.answer)}` : '';
        list.push({
          key: id,
          content: q.content,
          solution: [ans, q.solution].filter(Boolean).join('\n') || null,
          questionId: id,
          bankHash: contentHash(q.content, q.solution),
        });
      }
    }
    if (!list.length) {
      // Chỉ có file PDF hoặc phần mô tả
      list.push({
        key: 'content',
        content: a.pdfUrl
          ? `${a.description || a.title}\n(Đề bài nằm trong ảnh đề kèm theo)`
          : a.description || a.title,
        solution: null,
        questionId: null,
        bankHash: null,
      });
    }
    const max = splitScore(10, list.length);
    return list.map((u, i) => ({
      ...u,
      label: list.length === 1 ? 'Toàn bài' : `Câu ${i + 1}`,
      defaultMax: max[i],
      fixedMax: false,
    }));
  }

  private akey = (assignmentId: string, unitKey: string) => `a:${assignmentId}:${unitKey}`;

  // Barem đang áp dụng cho từng câu: của bài giao → của câu ngân hàng (đã duyệt, quy về đúng thang điểm)
  private async rubricRows(assignmentId: string, units: Unit[]): Promise<Map<string, RubricRow>> {
    const rows = await this.prisma.gradingRubric.findMany({
      where: {
        key: {
          in: units.flatMap((u) => [
            this.akey(assignmentId, u.key),
            ...(u.questionId ? ['q:' + u.questionId] : []),
          ]),
        },
      },
    });
    const by = new Map<string, any>(rows.map((r: any) => [r.key, r]));
    const out = new Map<string, RubricRow>();
    for (const u of units) {
      const hash = contentHash(u.content, u.solution);
      const own = by.get(this.akey(assignmentId, u.key));
      if (own) {
        const stale =
          own.contentHash !== hash || (u.fixedMax && Math.abs(own.maxScore - u.defaultMax) > 1e-6);
        out.set(u.key, {
          steps: own.steps as RubricStep[],
          maxScore: u.fixedMax ? u.defaultMax : own.maxScore,
          note: own.note,
          warning: own.warning,
          approved: own.approved && !stale,
          stale,
          reused: false,
        });
        continue;
      }
      const bank = u.questionId ? by.get('q:' + u.questionId) : null;
      if (bank?.approved && bank.contentHash === u.bankHash) {
        const steps = fitSteps(bank.steps, u.defaultMax);
        if (steps.length) {
          out.set(u.key, {
            steps,
            maxScore: u.defaultMax,
            note: bank.note,
            warning: null,
            approved: true,
            stale: false,
            reused: true,
          });
        }
      }
    }
    return out;
  }

  async rubric(assignmentId: string) {
    const { units } = await this.load(assignmentId);
    const rows = await this.rubricRows(assignmentId, units);
    const busy = this.drafting.get(assignmentId);
    const items = units.map((u) => {
      const r = rows.get(u.key);
      return {
        key: u.key,
        label: u.label,
        content: u.content,
        hasSolution: !!u.solution,
        fixedMax: u.fixedMax,
        maxScore: r?.maxScore ?? u.defaultMax,
        steps: r?.steps ?? [],
        note: r?.note ?? '',
        warning: r?.warning ?? '',
        approved: !!r?.approved,
        stale: !!r?.stale,
        reused: !!r?.reused,
        drafting: !!busy?.has(u.key),
        error: this.draftErrors.get(this.akey(assignmentId, u.key)) || null,
      };
    });
    return {
      items,
      ready: items.length > 0 && items.every((i) => i.approved),
      drafting: items.some((i) => i.drafting),
      totalScore: round2(items.reduce((s, i) => s + i.maxScore, 0)),
      configured: this.ai.gradingConfigured(),
    };
  }

  /** Soạn nháp chạy nền. keys bỏ trống = các câu chưa có barem dùng được. */
  async draft(assignmentId: string, keys?: any, maxScores?: any) {
    if (!this.ai.gradingConfigured()) {
      throw new HttpException('Máy chủ chưa cấu hình khóa AI đọc ảnh (VISION_…)', 503);
    }
    const { a, units } = await this.load(assignmentId);
    const rows = await this.rubricRows(assignmentId, units);
    const busy = this.drafting.get(assignmentId) || new Set<string>();
    const wanted = Array.isArray(keys) ? new Set(keys.map(String)) : null;
    const todo = units.filter(
      (u) => !busy.has(u.key) && (wanted ? wanted.has(u.key) : !rows.get(u.key)?.steps.length || rows.get(u.key)!.stale),
    );
    if (todo.length) {
      todo.forEach((u) => {
        busy.add(u.key);
        this.draftErrors.delete(this.akey(assignmentId, u.key));
      });
      this.drafting.set(assignmentId, busy);
      const max = (u: Unit) => {
        const m = Number(maxScores?.[u.key]);
        return u.fixedMax ? u.defaultMax : m > 0 && m <= 100 ? round2(m) : rows.get(u.key)?.maxScore ?? u.defaultMax;
      };
      // Các câu soạn song song; AiService tự giới hạn 2 lượt gọi cùng lúc
      for (const u of todo) {
        void this.draftOne(a, u, max(u), rows.get(u.key)?.note ?? null).finally(() => {
          busy.delete(u.key);
          if (!busy.size) this.drafting.delete(assignmentId);
        });
      }
    }
    return this.rubric(assignmentId);
  }

  private async draftOne(a: any, u: Unit, maxScore: number, note: string | null) {
    const key = this.akey(a.id, u.key);
    try {
      const images = await this.examImages(a, [u]);
      const d = await this.ai.draftRubric(
        { content: u.content, solution: u.solution, maxScore, note },
        images,
      );
      const data = {
        maxScore,
        steps: d.steps as any,
        note,
        warning: d.warning || null,
        approved: false,
        contentHash: contentHash(u.content, u.solution),
      };
      await this.prisma.gradingRubric.upsert({ where: { key }, create: { key, ...data }, update: data });
    } catch (e) {
      this.draftErrors.set(key, (e as Error).message);
    }
  }

  // Bài giao chỉ có đề PDF → gửi kèm ảnh đề
  private async examImages(a: any, units: Unit[]): Promise<string[]> {
    if (a.kind === 'EXAM' || !a.pdfUrl || !units.some((u) => u.key === 'content')) return [];
    return (await loadEssayImages([], a.pdfUrl, 4)).images;
  }

  /** Lưu barem thầy cô đã sửa. approve = duyệt để dùng chấm. */
  async save(assignmentId: string, body: any) {
    const { units } = await this.load(assignmentId);
    const approve = body?.approve === true;
    const items: any[] = Array.isArray(body?.items) ? body.items : [];
    const writes: { key: string; data: any }[] = [];
    for (const it of items) {
      const u = units.find((x) => x.key === String(it?.key));
      if (!u) throw new BadRequestException('Barem có câu không thuộc bài giao này');
      if (this.drafting.get(assignmentId)?.has(u.key)) {
        throw new BadRequestException(`${u.label}: AI đang soạn barem, chờ xong rồi lưu`);
      }
      const steps = readTeacherSteps(it?.steps);
      const maxScore = u.fixedMax ? u.defaultMax : round2(Number(it?.maxScore));
      if (!(maxScore > 0) || maxScore > 100) throw new BadRequestException(`${u.label}: điểm tối đa không hợp lệ`);
      if (approve) {
        if (!steps.length) throw new BadRequestException(`${u.label}: chưa có bước nào trong barem`);
        const sum = stepsTotal(steps);
        if (Math.abs(sum - maxScore) > 0.001) {
          throw new BadRequestException(`${u.label}: tổng điểm các bước là ${sum}, phải bằng ${maxScore}`);
        }
      }
      const data = {
        maxScore,
        steps: steps as any,
        note: String(it?.note ?? '').trim().slice(0, 2000) || null,
        approved: approve,
        contentHash: contentHash(u.content, u.solution),
        ...(approve ? { warning: null } : {}),
      };
      writes.push({ key: this.akey(assignmentId, u.key), data });
      // Câu ngân hàng: duyệt một lần, dùng lại cho bài giao và đề thi khác.
      if (approve && u.questionId) {
        writes.push({ key: 'q:' + u.questionId, data: { ...data, contentHash: u.bankHash } });
      }
    }
    for (const w of writes) {
      await this.prisma.gradingRubric.upsert({
        where: { key: w.key },
        create: { key: w.key, ...w.data },
        update: w.data,
      });
    }
    return this.rubric(assignmentId);
  }

  // ============ CHẤM ============

  async start(assignmentId: string, submissionId: string) {
    if (!this.ai.gradingConfigured()) {
      throw new HttpException('Máy chủ chưa cấu hình khóa AI đọc ảnh (VISION_…)', 503);
    }
    if (this.grading.has(submissionId)) return this.result(submissionId);
    const { a, units } = await this.load(assignmentId);
    if (!units.length) throw new BadRequestException('Đề này không có câu tự luận');
    const rows = await this.rubricRows(assignmentId, units);
    const missing = units.filter((u) => !rows.get(u.key)?.approved);
    if (missing.length) {
      throw new BadRequestException(
        `Chưa duyệt barem: ${missing.map((u) => u.label).join(', ')}. Mở "Barem chấm" để soạn và duyệt trước.`,
      );
    }
    const sub = await this.prisma.assignmentSubmission.findUnique({ where: { id: submissionId } });
    if (!sub) throw new NotFoundException('Không tìm thấy bài nộp');

    this.grading.add(submissionId);
    try {
      const data = {
        status: 'RUNNING',
        error: null,
        submittedAt: sub.submittedAt,
      };
      await this.prisma.aiGrading.upsert({
        where: { submissionId },
        create: { submissionId, ...data },
        update: data,
      });
    } catch (e) {
      this.grading.delete(submissionId);
      throw e;
    }
    void this.run(a, units, rows, sub).finally(() => this.grading.delete(submissionId));
    return this.result(submissionId);
  }

  private async run(a: any, units: Unit[], rows: Map<string, RubricRow>, sub: any) {
    try {
      const r = (sub.answers as any)?.__fromExam
        ? await this.gradeOnline(rows, sub)
        : await this.gradeUploaded(a, units, rows, sub);

      const now = await this.prisma.assignmentSubmission.findUnique({
        where: { id: sub.id },
        select: { submittedAt: true },
      });
      if (!now) return;
      if (+new Date(now.submittedAt) !== +new Date(sub.submittedAt)) {
        throw new Error('Học sinh vừa nộp lại bài trong lúc chấm. Hãy chấm lại bản mới.');
      }
      await this.prisma.aiGrading.update({
        where: { submissionId: sub.id },
        data: {
          status: 'DONE',
          result: { units: r.units, notes: r.notes, autoScore: r.autoScore } as any,
          aiScore: r.total,
          teacherSteps: Prisma.DbNull,
          teacherScore: null,
          model: r.model,
          inputTokens: r.inputTokens,
          outputTokens: r.outputTokens,
          error: null,
        },
      });
      if (r.saveScore) {
        await this.prisma.assignmentSubmission.update({
          where: { id: sub.id },
          data: { aiScore: r.total, aiFeedback: feedbackText(r.units) || null, aiComment: null },
        });
      }
    } catch (e) {
      await this.prisma.aiGrading
        .update({
          where: { submissionId: sub.id },
          data: { status: 'ERROR', error: (e as Error).message.slice(0, 1000) },
        })
        .catch(() => {});
    }
  }

  // Bài nộp bằng ảnh / PDF / gõ chữ
  private async gradeUploaded(a: any, units: Unit[], rows: Map<string, RubricRow>, sub: any) {
    const list: GradeUnit[] = units.map((u) => {
      const r = rows.get(u.key)!;
      return {
        key: u.key,
        label: u.label,
        content: u.content,
        solution: u.solution,
        maxScore: r.maxScore,
        steps: r.steps,
        note: r.note,
      };
    });
    const g = await this.ai.gradeWithRubric(list, sub.content || '', async () => ({
      ...(await loadEssayImages(sub.imageUrls || [], sub.pdfUrl)),
      examImages: await this.examImages(a, units),
    }));
    const essay = round2(g.units.reduce((s, u) => s + u.score, 0));
    const autoScore = a.kind === 'EXAM' ? this.exams.autoScoreObjective(a.exam, sub.answers || {}) : 0;
    const total = round2(essay + autoScore);
    return {
      ...g,
      autoScore,
      total: a.kind === 'EXAM' ? Math.min(a.exam?.totalScore || total, total) : total,
      saveScore: true,
    };
  }

  // Bài làm trong phòng thi online: điểm ghi vào lượt thi, bài giao tự đồng bộ theo
  private async gradeOnline(rows: Map<string, RubricRow>, sub: any) {
    const rubrics: Record<string, { steps: RubricStep[]; note: string | null }> = {};
    rows.forEach((r, key) => (rubrics[key] = { steps: r.steps, note: r.note }));
    const g = await this.exams.gradeAttemptEssays((sub.answers as any).attemptId, rubrics);
    if (!g.units.length) {
      throw new Error(g.errors.join(' · ') || 'Học sinh bỏ trống tất cả câu tự luận');
    }
    return {
      units: g.units,
      notes: [...g.notes, ...g.errors.map((e) => `Chưa chấm được — ${e}`)],
      model: g.model,
      inputTokens: g.inputTokens,
      outputTokens: g.outputTokens,
      autoScore: 0,
      total: round2(g.units.reduce((s: number, u: GradedUnit) => s + u.score, 0)),
      saveScore: false,
    };
  }

  async result(submissionId: string) {
    const [g, sub] = await Promise.all([
      this.prisma.aiGrading.findUnique({ where: { submissionId } }),
      this.prisma.assignmentSubmission.findUnique({
        where: { id: submissionId },
        select: { submittedAt: true },
      }),
    ]);
    if (!g) return { status: 'NONE' };
    // Máy chủ khởi động lại giữa chừng → không còn tiến trình nào chấm bài này
    const interrupted = g.status === 'RUNNING' && !this.grading.has(submissionId);
    return {
      status: interrupted ? 'ERROR' : g.status,
      error: interrupted ? 'Máy chủ khởi động lại khi đang chấm. Hãy bấm chấm lại.' : g.error,
      result: g.result,
      aiScore: g.aiScore,
      teacherSteps: g.teacherSteps,
      teacherScore: g.teacherScore,
      model: g.model,
      inputTokens: g.inputTokens,
      outputTokens: g.outputTokens,
      outdated: !!(g.submittedAt && sub && +new Date(g.submittedAt) !== +new Date(sub.submittedAt)),
    };
  }

  /** Điểm từng bước GV đã sửa: {"<mã câu>#<bước>": điểm} */
  async saveTeacherSteps(submissionId: string, raw: Record<string, any>) {
    const g = await this.prisma.aiGrading.findUnique({ where: { submissionId } });
    const units: GradedUnit[] = (g?.result as any)?.units || [];
    if (!g || g.status !== 'DONE' || !units.length) return;
    const steps: Record<string, number> = {};
    let total = Number((g.result as any)?.autoScore) || 0;
    for (const u of units) {
      for (const s of u.steps) {
        const k = `${u.key}#${s.id}`;
        const n = raw[k] === '' || raw[k] == null ? NaN : Number(raw[k]);
        const v = Number.isFinite(n) ? round2(Math.max(0, Math.min(s.points, n))) : (s.got ?? 0);
        steps[k] = v;
        total += v;
      }
    }
    await this.prisma.aiGrading.update({
      where: { submissionId },
      data: { teacherSteps: steps as any, teacherScore: round2(total) },
    });
  }
}
