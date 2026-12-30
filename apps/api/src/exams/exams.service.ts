import {
  ConflictException,
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { QuestionType, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { GamificationService } from '../gamification/gamification.service';
import { AiService } from '../ai/ai.service';
import {
  contentHash,
  feedbackText,
  fitSteps,
  round2,
  wholeQuestionStep,
  type GradedUnit,
  type RubricStep,
} from '../ai/essay-rubric';
import { shortName } from '../common/short-name';
import { hasAnswer, practiceXp, startOfDayVN } from './practice-pick';
import { arenaExp, arenaKindLevel, GRACE_SECONDS, levelOf } from './arena-rules';
import { loadEssayImages } from '../common/essay-images';
import { MailService } from '../mail/mail.service';
import { CreateExamDto } from './dto/create-exam.dto';
import { buildTablePdf, buildXlsx, escapeTex, safeFilename } from '../common/export.helper';
import { fixFromLog, normalizeTex, texToPlainText, undefinedMacrosFromLog } from '../common/tex-autofix';
import {
  answerToText,
  fillBlanks,
  gradeDragDrop,
  gradeShortAnswer,
  needsTsaDefs,
  TSA_TEX_DEFS,
} from '../common/tsa-tex';
import { partInstruction } from '../common/exam-format';
import { articleHead, isMissingLumimath, legacyFallback, LEGACY_PACKAGES, LUMIMATH_PKG, standaloneDoc } from '../common/tex-preamble';
import * as XLSX from 'xlsx';

/** Điểm các câu tự luận đã chấm trong bài (thầy cô chốt, nếu chưa thì điểm AI). */
export function essayPoints(answers: any): number {
  let sum = 0;
  for (const a of Object.values((answers as any) || {}) as any[]) {
    if (!a || typeof a !== 'object' || Array.isArray(a)) continue;
    const p = typeof a.finalScore === 'number' ? a.finalScore : typeof a.aiScore === 'number' ? a.aiScore : 0;
    sum += p;
  }
  return sum;
}

// Rời trang quá số lần này thì tự nộp bài
export const MAX_LEAVES = 5;

// Thư mục lưu cache ảnh TikZ (dùng chung cho mọi người dùng, sống sót qua restart)
const TIKZ_DIR = path.join(process.cwd(), 'storage', 'tikz');

export type BadTexItem = {
  label: string; // "Phần I – Câu 3"
  questionId: string | null;
  code: string | null;
  error: string;
};

export type ExamTexOptions = {
  forCompile?: boolean; // dùng lumimath (biên dịch trên server)
  duration?: number | null;
  code?: string; // mã đề (trộn đề)
  numbering?: 'part' | 'continuous';
  header?: boolean; // khung đầu đề (họ tên, SBD, thời gian)
  partHeadings?: boolean; // tiêu đề PHẦN I/II/III
  withSolutions?: boolean; // giữ \loigiai (mặc định có)
};

// ===== Trộn đề: ngẫu nhiên có hạt giống (cùng mã đề → cùng kết quả) =====
function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWith<T>(arr: T[], rnd: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Phương án nhắc tới phương án khác ("Cả A và B", "Tất cả đều đúng"…) → KHÔNG đảo
function canShuffleOptions(options: any[]): boolean {
  return !options.some((o) => {
    const txt = String(o?.text || '').replace(/\$[^$]*\$/g, ' ');
    return (
      /(cả\s+(hai|ba|bốn|[A-D])|tất\s+cả|đều\s+(đúng|sai)|không\s+có\s+(phương án|đáp án|câu)|các\s+(phương án|đáp án)|(phương án|đáp án)\s+[A-D]\b)/i.test(txt) ||
      /\b[A-D]\s*(và|,|hoặc)\s*[A-D]\b/.test(txt)
    );
  });
}

// Vị trí idx có đang nằm trong công thức không ($..$, $$..$$, \\(..\\), \\[..\\])
function insideMath(str: string, idx: number): boolean {
  let inline = false;
  let display = false;
  for (let i = 0; i < idx; i++) {
    const c = str[i];
    if (c === '\\') {
      const n = str[i + 1];
      if (n === '(') inline = true;
      else if (n === '[') display = true;
      else if (n === ')') inline = false;
      else if (n === ']') display = false;
      i++;
      continue;
    }
    if (c === '%') {
      const nl = str.indexOf('\n', i);
      if (nl < 0 || nl >= idx) break;
      i = nl;
      continue;
    }
    if (c === '$') {
      if (str[i + 1] === '$') {
        display = !display;
        i++;
      } else inline = !inline;
    }
  }
  return inline || display;
}

// Đáp án dạng chữ cho bảng đáp án: MCQ "B"; Đúng/Sai "ĐSĐĐ"; trả lời ngắn giữ nguyên
function answerKeyText(q: any): string {
  if (q.type === 'MULTI_ANSWER' || q.type === 'DRAG_DROP' || (q.type === 'SHORT_ANSWER' && Array.isArray(q.answer))) {
    return answerToText(q);
  }
  if (q.type === 'MCQ') return String(q.answer ?? '');
  if (q.type === 'TRUE_FALSE') {
    return (Array.isArray(q.options) ? q.options : [])
      .map((o: any) => ((q.answer as any)?.[o.id] === true ? 'Đ' : 'S'))
      .join('');
  }
  if (q.type === 'SHORT_ANSWER') return typeof q.answer === 'string' ? q.answer : JSON.stringify(q.answer ?? '');
  return 'Tự luận';
}

// Tự sửa các trường của 1 câu theo lỗi TeX (lệnh lạ → bỏ lệnh giữ chữ; & lạc → \&).
// Trả null nếu không có gì để sửa.
const EX_TEST_CMDS = new Set(['choice', 'choiceTF', 'shortans', 'loigiai', 'True', 'immini', 'heva', 'hoac']);
function repairItemFields(it: any, err: string): any | null {
  const q = it?.question;
  if (!q) return null;
  const names = undefinedMacrosFromLog(err).filter((n) => !EX_TEST_CMDS.has(n));
  const amp = /Misplaced alignment tab character/i.test(err);
  if (!names.length && !amp) return null;
  const tableish = /\\begin\{(tabular|array|align|aligned|alignat|cases|matrix|pmatrix|bmatrix|vmatrix|split|gathered|tikzpicture)/;
  const fix = (v: any): any => {
    if (typeof v !== 'string' || !v) return v;
    let out = v;
    for (const n of names) {
      out = out.replace(new RegExp('\\\\' + n + '(?![a-zA-Z@])\\s*(?:\\{([^{}]*)\\})?', 'g'), (_m, a) => a || ' ');
    }
    if (amp && !tableish.test(out)) out = out.replace(/(?<!\\)&/g, '\\&');
    return out;
  };
  const next = {
    ...it,
    question: {
      ...q,
      content: fix(q.content),
      options: Array.isArray(q.options) ? q.options.map((o: any) => ({ ...o, text: fix(o.text) })) : q.options,
      solution: fix(q.solution),
    },
  };
  const changed =
    next.question.content !== q.content ||
    next.question.solution !== q.solution ||
    (Array.isArray(q.options) && q.options.some((o: any, i: number) => o.text !== next.question.options[i].text));
  return changed ? next : null;
}


// Trích các block tikz/tkz-tab VÀ bảng tabular từ nội dung câu hỏi
export function extractTikzBlocks(text: string): string[] {
  const blocks: string[] = [];
  // tikzpicture: khớp CÂN BẰNG (chịu lồng nhau, ví dụ \def\pica{\begin{tikzpicture}...})
  const t = text || '';
  const BEGIN = '\\begin{tikzpicture}';
  const END = '\\end{tikzpicture}';
  let idx = 0;
  while ((idx = t.indexOf(BEGIN, idx)) !== -1) {
    let depth = 1;
    let pos = idx + BEGIN.length;
    while (depth > 0) {
      const nb = t.indexOf(BEGIN, pos);
      const ne = t.indexOf(END, pos);
      if (ne === -1) break;
      if (nb !== -1 && nb < ne) {
        depth++;
        pos = nb + BEGIN.length;
      } else {
        depth--;
        pos = ne + END.length;
      }
    }
    if (depth === 0) {
      blocks.push(t.slice(idx, pos));
      idx = pos;
    } else {
      idx = idx + BEGIN.length;
    }
  }
  // tabular (không lồng) + các biến thể tikz* còn lại
  const regex =
    /\\begin\{(tabular|tikzcd|tikzto\w*)\}(\[[^\]]*\])?[\s\S]*?\\end\{\1\}/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(t)) !== null) {
    blocks.push(m[0]);
  }
  return blocks;
}

@Injectable()
export class ExamsService {
  // Cache hình TikZ: hash → PNG (biên dịch 1 lần, dùng lại mãi)
  private tikzPngCache = new Map<string, Buffer>();
  private tikzPngBytes = 0;

  // Nhớ ảnh trong RAM nhưng chặn theo DUNG LƯỢNG (≈40MB) thay vì theo số ảnh:
  // VPS chỉ 2GB, API từng hết bộ nhớ (OOM) nên không được để cache phình theo số ảnh lớn.
  private rememberPng(hash: string, png: Buffer) {
    const MAX_BYTES = 40 * 1024 * 1024;
    if (png.length > MAX_BYTES / 4) return; // ảnh quá lớn: chỉ dùng cache đĩa
    const old = this.tikzPngCache.get(hash);
    if (old) {
      this.tikzPngBytes -= old.length;
      this.tikzPngCache.delete(hash);
    }
    while (this.tikzPngBytes + png.length > MAX_BYTES && this.tikzPngCache.size) {
      const k = this.tikzPngCache.keys().next().value as string;
      this.tikzPngBytes -= this.tikzPngCache.get(k)!.length;
      this.tikzPngCache.delete(k);
    }
    this.tikzPngCache.set(hash, png);
    this.tikzPngBytes += png.length;
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly gamification: GamificationService,
    private readonly ai: AiService,
    private readonly mail: MailService,
  ) {}

  // PDF → PNG (pdfjs-dist + canvas, thuần Node trên Máy A)
  private async pdfToPng(pdf: Buffer): Promise<Buffer> {
    const pdfjsLib: any = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const { createCanvas } = await import('@napi-rs/canvas');

    const doc = await pdfjsLib.getDocument({
      data: new Uint8Array(pdf),
      useSystemFonts: true,
      isEvalSupported: false,
    }).promise;
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = createCanvas(
      Math.ceil(viewport.width),
      Math.ceil(viewport.height),
    );
    const ctx = canvas.getContext('2d');
    await page.render({ canvasContext: ctx, viewport }).promise;
    const png = canvas.toBuffer('image/png');
    try {
      await doc.destroy();
    } catch {
      // pdfjs v6: dùng cleanup thay destroy
      try {
        await (doc as any).cleanup?.();
      } catch {
        /* bỏ qua */
      }
    }
    return png;
  }

  private async getBank(teacherId: string) {
    const bank = await this.prisma.questionBank.findUnique({
      where: { teacherId },
    });
    if (!bank) throw new NotFoundException('Chưa có ngân hàng đề');
    return bank;
  }

  private shuffle<T>(arr: T[]): T[] {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // ============ TẠO ĐỀ (sinh ngẫu nhiên theo ma trận) ============

  // Tạo đề từ danh sách câu hỏi CỤ THỂ (dùng cho "Nhập đề thi")
  async createFromImport(
    teacherId: string,
    data: {
      title: string;
      grade?: number;
      topicId?: string | null;
      difficulty?: string | null;
      duration?: number;
      published?: boolean;
      folderId?: string | null;
      examKind?: string;
      sections?: any;
      items: { questionId: string; part: number; order: number; score: number }[];
    },
  ) {
    const totalScore = Math.round(
      data.items.reduce((s, i) => s + i.score, 0) * 100,
    ) / 100;

    let folderId: string | null = null;
    if (data.folderId) {
      const folder = await this.prisma.examFolder.findFirst({
        where: { id: data.folderId, teacherId },
      });
      if (!folder) throw new NotFoundException('Không tìm thấy thư mục');
      folderId = data.folderId;
    }

    const exam = await this.prisma.exam.create({
      data: {
        teacherId,
        title: data.title,
        grade: data.grade,
        topicId: data.topicId ?? null,
        difficulty: data.difficulty ?? null,
        duration: data.duration ?? 45,
        folderId,
        totalScore,
        status: data.published ? 'PUBLISHED' : 'DRAFT',
        published: !!data.published,
        examKind: this.cleanExamKind(data.examKind),
        sections: this.cleanSections(data.sections) ?? undefined,
        items: { create: data.items },
      },
      include: {
        items: { include: { question: true }, orderBy: { order: 'asc' } },
      },
    });

    // Sinh mã .tex + tổng điểm
    const texSource = this.generateTex(exam.title, exam.items, { duration: exam.duration });
    await this.prisma.exam.update({ where: { id: exam.id }, data: { texSource } });

    // Biên dịch sẵn hình tikz/tabular trong các câu
    for (const item of exam.items) {
      const q = item.question as any;
      const blocks = extractTikzBlocks(
        (q.content || '') + '\n' + (q.solution || ''),
      );
      for (const b of blocks.slice(0, 5)) {
        this.compileTikzSnippet(b).catch(() => {});
      }
    }

    return {
      id: exam.id,
      title: exam.title,
      totalScore: exam.totalScore,
      itemCount: exam.items.length,
      texSource,
    };
  }

  // Chọn câu hỏi theo ma trận. fixedIds (nếu có) = các id GV đã duyệt,
  // các ô còn thiếu sẽ được chọn ngẫu nhiên theo luật ma trận.
  private async pickForMatrix(
    bankId: string,
    parts: any[],
    fixedIds?: string[],
  ): Promise<{
    slots: { part: number; order: number; score: number; questionId: string }[];
    totalScore: number;
    missing: number;
  }> {
    const slots: {
      part: number;
      order: number;
      score: number;
      questionId: string | null;
    }[] = [];
    let totalScore = 0;
    let order = 1;
    for (let p = 0; p < parts.length; p++) {
      const part = parts[p];
      const count = part.count || 0;
      const score = part.score || 0;
      totalScore += count * score;
      for (let k = 0; k < count; k++) {
        slots.push({ part: p + 1, order: order++, score, questionId: null });
      }
    }

    const usedIds: string[] = [];
    if (fixedIds && fixedIds.length) {
      slots.forEach((s, i) => {
        if (fixedIds[i]) {
          s.questionId = fixedIds[i];
          usedIds.push(fixedIds[i]);
        }
      });
    }

    for (let p = 0; p < parts.length; p++) {
      const part = parts[p];
      const need = slots.filter((s) => s.part === p + 1 && !s.questionId).length;
      if (!need) continue;
      const where: any = {
        bankId,
        type: part.type as QuestionType,
        id: { notIn: usedIds },
      };
      if (part.difficulty) where.difficulty = part.difficulty;
      if (part.topicId) where.topicId = part.topicId;
      if (part.form) where.form = part.form;
      if (part.grade) where.grade = Number(part.grade);
      const pool = await this.prisma.question.findMany({ where });
      const picked = this.shuffle(pool).slice(0, need);
      let k = 0;
      for (const s of slots) {
        if (s.part === p + 1 && !s.questionId && k < picked.length) {
          s.questionId = picked[k++].id;
          usedIds.push(s.questionId);
        }
      }
    }

    const missing = slots.filter((s) => !s.questionId).length;
    return {
      slots: slots.map((s) => ({ ...s, questionId: s.questionId! })),
      totalScore,
      missing,
    };
  }

  // Ghép câu theo ĐÚNG VỊ TRÍ ô ma trận (bỏ ô trống), kiểm tra câu đúng loại của phần
  private async itemsFromAlignedIds(
    bankId: string,
    parts: any[],
    ids: (string | null)[],
  ): Promise<{ items: { questionId: string; part: number; order: number; score: number }[]; totalScore: number }> {
    const slots: { part: number; type: string; score: number }[] = [];
    parts.forEach((p: any, pi: number) => {
      for (let k = 0; k < (Number(p.count) || 0); k++) {
        slots.push({ part: pi + 1, type: p.type, score: Number(p.score) || 0 });
      }
    });
    if (ids.length !== slots.length) {
      throw new BadRequestException(
        `Số ô ma trận (${slots.length}) không khớp danh sách câu (${ids.length}). Tải lại trang rồi thử lại.`,
      );
    }
    const real = ids.filter((x): x is string => !!x);
    if (new Set(real).size !== real.length) {
      throw new BadRequestException('Có câu hỏi bị chọn trùng ở nhiều ô ma trận');
    }
    const qs = await this.prisma.question.findMany({
      where: { bankId, id: { in: real } },
      select: { id: true, type: true },
    });
    const typeOf = new Map(qs.map((q) => [q.id, q.type as string]));
    const items: { questionId: string; part: number; order: number; score: number }[] = [];
    let order = 1;
    ids.forEach((id, i) => {
      if (!id) return;
      const t = typeOf.get(id);
      if (!t) throw new BadRequestException(`Ô ${i + 1}: câu hỏi không có trong ngân hàng của bạn`);
      if (t !== slots[i].type) {
        throw new BadRequestException(`Ô ${i + 1}: câu hỏi không đúng loại của phần (${t} ≠ ${slots[i].type})`);
      }
      items.push({ questionId: id, part: slots[i].part, order: order++, score: slots[i].score });
    });
    // Phần không còn câu nào → đánh lại số phần liên tiếp (1, 2, 3…)
    const partMap = new Map<number, number>();
    for (const it of items) {
      if (!partMap.has(it.part)) partMap.set(it.part, partMap.size + 1);
      it.part = partMap.get(it.part)!;
    }
    const totalScore = Math.round(items.reduce((t, it) => t + it.score, 0) * 100) / 100;
    return { items, totalScore };
  }

  // SINH ĐỀ + DUYỆT (chưa lưu): trả về câu hỏi đầy đủ theo từng phần để GV duyệt
  async generate(teacherId: string, dto: CreateExamDto) {
    const bank = await this.getBank(teacherId);
    const parts: any[] = dto.matrix?.parts || [];
    const { slots, totalScore, missing } = await this.pickForMatrix(
      bank.id,
      parts,
    );
    const ids = slots.map((s) => s.questionId).filter(Boolean);
    const questions = await this.prisma.question.findMany({
      where: { id: { in: ids } },
      include: { topic: true },
    });
    const byId = new Map(questions.map((q) => [q.id, q]));
    return {
      totalScore,
      missing,
      parts: parts.map((part: any, p: number) => ({
        part: p + 1,
        type: part.type,
        score: part.score,
        difficulty: part.difficulty || null,
        topicId: part.topicId || null,
        form: part.form || null,
        questions: slots
          .filter((s) => s.part === p + 1)
          .map((s) => byId.get(s.questionId))
          .filter(Boolean),
      })),
    };
  }

  // Trợ giảng thuần: chỉ thao tác trong khóa được giao → không dùng kho đề thi
  private async isAssistantOnly(userId: string): Promise<boolean> {
    const owned = await this.prisma.course.count({ where: { teacherId: userId } });
    if (owned > 0) return false;
    const assisted = await this.prisma.courseAssistant.count({ where: { userId } });
    return assisted > 0;
  }

  // Chuỗi ngày giờ → Date; rỗng/sai định dạng → null (không để Prisma ném lỗi "Invalid Date" → 500)
  private parseOptionalDate(v?: string | null): Date | null {
    if (!v) return null;
    const d = new Date(v);
    return isNaN(d.getTime()) ? null : d;
  }

  async create(teacherId: string, dto: CreateExamDto) {
    if (await this.isAssistantOnly(teacherId)) {
      throw new ForbiddenException('Trợ giảng không được tạo đề thi');
    }
    const bank = await this.getBank(teacherId);
    const parts: any[] = dto.matrix?.parts || [];

    let examItems: { questionId: string; part: number; order: number; score: number }[];
    let totalScore: number;
    if (dto.strict && Array.isArray(dto.questionIds)) {
      // Ma trận đã DUYỆT: questionIds[i] ứng đúng ô thứ i (null = ô trống → BỎ QUA, không tự bốc)
      const r = await this.itemsFromAlignedIds(bank.id, parts, dto.questionIds as any[]);
      examItems = r.items;
      totalScore = r.totalScore;
    } else {
      const fixedIds =
        dto.questionIds && dto.questionIds.length ? dto.questionIds : undefined;
      const picked = await this.pickForMatrix(bank.id, parts, fixedIds);
      totalScore = picked.totalScore;
      examItems = picked.slots
        .filter((s) => s.questionId)
        .map((s) => ({
          questionId: s.questionId,
          part: s.part,
          order: s.order,
          score: s.score,
        }));
    }
    if (!examItems.length) throw new BadRequestException('Đề chưa có câu hỏi nào');

    const exam = await this.prisma.exam.create({
      data: {
        teacherId,
        title: dto.title,
        description: dto.description,
        grade: dto.grade,
        duration: dto.duration ?? 45,
        totalScore,
        matrix: dto.matrix ?? null,
        status: dto.published ? 'PUBLISHED' : 'DRAFT',
        topicId: dto.topicId || null,
        folderId: dto.folderId || null,
        difficulty: dto.difficulty || null,
        maxAttempts: dto.maxAttempts ?? 3,
        passMark: dto.passMark ?? null,
        practiceMode: !!dto.practiceMode,
        answersAtEnd: dto.answersAtEnd !== false,
        oneTimeResults: !!dto.oneTimeResults,
        hideAnswersAt: this.parseOptionalDate(dto.hideAnswersAt),
        extraTime: Number(dto.extraTime) || 0,
        items: { create: examItems },
      },
      include: {
        items: {
          include: { question: true },
          orderBy: { order: 'asc' },
        },
      },
    });

    const texSource = this.generateTex(exam.title, exam.items, { duration: exam.duration });
    await this.prisma.exam.update({
      where: { id: exam.id },
      data: { texSource },
    });

    return {
      id: exam.id,
      title: exam.title,
      totalScore: exam.totalScore,
      itemCount: exam.items.length,
      texSource,
    };
  }

  // ============ KHO MA TRẬN ĐỀ (Quản lý ma trận đề) ============

  async listMatrices(teacherId: string) {
    return this.prisma.examMatrix.findMany({
      where: { teacherId },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async saveMatrix(
    teacherId: string,
    body: { id?: string; name: string; data: any },
  ) {
    const name = String(body?.name || 'Ma trận chưa đặt tên').trim().slice(0, 200);
    const data = body?.data ?? {};
    if (body?.id) {
      const existing = await this.prisma.examMatrix.findFirst({
        where: { id: body.id, teacherId },
      });
      if (!existing) throw new NotFoundException('Không tìm thấy ma trận');
      return this.prisma.examMatrix.update({
        where: { id: existing.id },
        data: { name, data },
      });
    }
    return this.prisma.examMatrix.create({
      data: { teacherId, name, data },
    });
  }

  async deleteMatrix(teacherId: string, id: string) {
    const existing = await this.prisma.examMatrix.findFirst({
      where: { id, teacherId },
    });
    if (!existing) throw new NotFoundException('Không tìm thấy ma trận');
    return this.prisma.examMatrix.delete({ where: { id } });
  }

  // ============ MA TRẬN: NHẬP/XUẤT FILE EXCEL ============

  private static readonly MATRIX_TYPE_BY_KEY: Record<string, string> = {
    tn: 'MCQ',
    tnkq: 'MCQ',
    'trắc nghiệm': 'MCQ',
    mcq: 'MCQ',
    'đ/s': 'TRUE_FALSE',
    đs: 'TRUE_FALSE',
    'đúng/sai': 'TRUE_FALSE',
    'đúng sai': 'TRUE_FALSE',
    true_false: 'TRUE_FALSE',
    tln: 'SHORT_ANSWER',
    'trả lời ngắn': 'SHORT_ANSWER',
    short_answer: 'SHORT_ANSWER',
    tl: 'ESSAY',
    'tự luận': 'ESSAY',
    essay: 'ESSAY',
  };

  private static readonly MATRIX_DIFF_BY_KEY: Record<string, string> = {
    '1': 'NHAN_BIET',
    nb: 'NHAN_BIET',
    'nhận biết': 'NHAN_BIET',
    '2': 'THONG_HIEU',
    th: 'THONG_HIEU',
    'thông hiểu': 'THONG_HIEU',
    '3': 'VAN_DUNG',
    vd: 'VAN_DUNG',
    'vận dụng': 'VAN_DUNG',
    '4': 'VAN_DUNG_CAO',
    vdc: 'VAN_DUNG_CAO',
    'vận dụng cao': 'VAN_DUNG_CAO',
  };

  // Đọc file Excel ma trận (6 cột: Phần | Câu | Tên dạng bài | Kiểu | Mức độ | Mã câu hỏi)
  async importMatrixExcel(teacherId: string, buffer: Buffer) {
    const bank = await this.getBank(teacherId);
    const wb = XLSX.read(buffer, { type: 'buffer' });
    if (!wb.SheetNames.length) throw new BadRequestException('File Excel rỗng');
    const ws = wb.Sheets[wb.SheetNames[0]];
    const rows: any[] = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false });

    let headIdx = -1;
    let cPhan = -1,
      cCau = -1,
      cForm = -1,
      cKieu = -1,
      cMuc = -1,
      cMa = -1,
      cLop = -1,
      cChuDe = -1;
    for (let r = 0; r < Math.min(rows.length, 8); r++) {
      const row = (rows[r] || []).map((c: any) => String(c ?? '').trim().toLowerCase());
      const iForm = row.findIndex((c: string) => c.includes('dạng bài') || c.includes('dạng toán'));
      if (iForm >= 0) {
        headIdx = r;
        cPhan = row.findIndex((c: string) => c.includes('phần'));
        cCau = row.findIndex((c: string) => c === 'câu');
        if (cCau < 0) cCau = row.findIndex((c: string) => c.startsWith('câu') && !c.includes('mã'));
        cForm = iForm;
        cKieu = row.findIndex((c: string) => c.includes('kiểu') || c.includes('loại câu'));
        cMuc = row.findIndex((c: string) => c.includes('mức') || c.includes('độ khó'));
        cMa = row.findIndex((c: string) => c.includes('mã câu'));
        cLop = row.findIndex((c: string) => c.includes('lớp'));
        cChuDe = row.findIndex((c: string) => c.includes('chủ đề'));
        break;
      }
    }
    if (headIdx < 0 || cForm < 0) {
      throw new BadRequestException(
        'File không đúng mẫu: cần cột "Tên dạng bài" (mẫu mới: Phần | Câu | Kiểu | Lớp | Chủ đề | Mức độ | Tên dạng bài | Mã câu hỏi)',
      );
    }

    // Bảng tra chủ đề theo tên (+ lớp) để gán topicId
    const allTopics = await this.prisma.topic.findMany({ where: { bankId: bank.id } });
    const topicByName = new Map<string, string>();
    for (const t of allTopics) {
      topicByName.set(`${String(t.grade ?? '')}|${t.name}`, t.id);
      if (!topicByName.has(`|${t.name}`)) topicByName.set(`|${t.name}`, t.id);
    }

    const slots: any[] = [];
    let currentType: string | null = null;
    for (let r = headIdx + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const get = (i: number) => (i >= 0 && row[i] != null ? String(row[i]).trim() : '');
      const phan = get(cPhan);
      const kieu = get(cKieu);
      const lop = get(cLop);
      const chuDe = get(cChuDe);
      const form = get(cForm);
      const muc = get(cMuc);
      const ma = get(cMa);
      if (!phan && !kieu && !form && !muc && !ma && !lop && !chuDe) continue;
      if (phan) {
        const t = ExamsService.MATRIX_TYPE_BY_KEY[phan.toLowerCase()];
        if (t) currentType = t;
      }
      const type =
        (kieu && ExamsService.MATRIX_TYPE_BY_KEY[kieu.toLowerCase()]) ||
        currentType ||
        'ESSAY';
      if (phan && !kieu && !form && !muc && !ma && !lop && !chuDe) continue; // dòng chỉ có tên phần
      const difficulty = muc
        ? ExamsService.MATRIX_DIFF_BY_KEY[muc.toLowerCase()] || null
        : null;
      const grade = lop ? String(lop).replace(/[^0-9]/g, '') : '';
      const topicId = chuDe
        ? topicByName.get(`${grade}|${chuDe}`) || topicByName.get(`|${chuDe}`) || null
        : null;
      slots.push({
        type,
        form,
        difficulty,
        grade: ['10', '11', '12'].includes(grade) ? grade : '',
        topicId,
        questionId: null,
        code: ma || null,
      });
    }
    if (!slots.length) {
      throw new BadRequestException('File không chứa dòng ma trận nào');
    }

    // Giải mã "Mã câu hỏi" → câu hỏi trong ngân hàng
    const codes = slots.map((s) => s.code).filter(Boolean);
    const byCode = new Map<string, any>();
    if (codes.length) {
      const qs = await this.prisma.question.findMany({
        where: { code: { in: codes }, bankId: bank.id },
      });
      qs.forEach((q) => byCode.set(q.code, q));
    }
    const matched: any[] = [];
    const unmatched: string[] = [];
    for (const s of slots) {
      if (s.code) {
        const q = byCode.get(s.code);
        if (q) {
          s.questionId = q.id;
          matched.push(q);
        } else {
          unmatched.push(s.code);
        }
      }
    }

    const parts: { type: string; count: number }[] = [];
    for (const s of slots) {
      const last = parts[parts.length - 1];
      if (last && last.type === s.type) last.count++;
      else parts.push({ type: s.type, count: 1 });
    }

    return { parts, slots, matched, unmatched };
  }

  // Xuất ma trận ra file Excel — 8 cột đúng cấu trúc mới
  async exportMatrixExcel(teacherId: string, body: { name: string; slots: any[] }) {
    const name = String(body?.name || 'Ma trận đề').slice(0, 100);
    const slots: any[] = body?.slots || [];
    const bank = await this.getBank(teacherId);
    const topics = await this.prisma.topic.findMany({ where: { bankId: bank.id } });
    const topicNameById = new Map(topics.map((t) => [t.id, t.name]));
    const typeKey: Record<string, string> = {
      MCQ: 'TN',
      TRUE_FALSE: 'Đ/S',
      SHORT_ANSWER: 'TLN',
      ESSAY: 'TL',
    };
    const phanKey: Record<string, string> = {
      MCQ: 'Trắc nghiệm',
      TRUE_FALSE: 'Đúng/sai',
      SHORT_ANSWER: 'Trả lời ngắn',
      ESSAY: 'Tự luận',
    };
    const diffKey: Record<string, string> = {
      NHAN_BIET: '1',
      THONG_HIEU: '2',
      VAN_DUNG: '3',
      VAN_DUNG_CAO: '4',
    };
    const rows: any[][] = [
      ['Phần', 'Câu', 'Kiểu', 'Lớp', 'Chủ đề', 'Mức độ', 'Tên dạng bài', 'Mã câu hỏi'],
    ];
    let lastPhan = '';
    slots.forEach((s: any, i: number) => {
      const phan = phanKey[s.type] || 'Tự luận';
      const topicName = s.topicId
        ? topicNameById.get(s.topicId) || ''
        : s.topicName || '';
      rows.push([
        phan !== lastPhan ? phan : '',
        i + 1,
        typeKey[s.type] || 'TL',
        s.grade || '',
        topicName,
        diffKey[s.difficulty] || '',
        s.form || '',
        s.question?.code || s.code || '',
      ]);
      lastPhan = phan;
    });
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [
      { wch: 15 },
      { wch: 6 },
      { wch: 8 },
      { wch: 8 },
      { wch: 28 },
      { wch: 10 },
      { wch: 30 },
      { wch: 14 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Ma trận đề');
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    return { buffer, filename: `${name}.xlsx` };
  }

  // File mẫu ma trận (8 cột mới) cho giáo viên tải về điền
  async exportMatrixTemplate(): Promise<{ buffer: Buffer; filename: string }> {
    const rows: any[][] = [
      ['Phần', 'Câu', 'Kiểu', 'Lớp', 'Chủ đề', 'Mức độ', 'Tên dạng bài', 'Mã câu hỏi'],
      ['Trắc nghiệm', 1, 'TN', '12', 'Hàm số', '1', 'Hàm số và ứng dụng', ''],
      ['Trắc nghiệm', 2, 'TN', '12', 'Hàm số', '2', 'Hàm số và ứng dụng', ''],
      ['Đúng/sai', 3, 'Đ/S', '12', 'Hình học không gian', '1', 'Tọa độ trong không gian', ''],
      ['Trả lời ngắn', 4, 'TLN', '12', 'Hình học không gian', '3', 'Thể tích khối đa diện', ''],
    ];
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [
      { wch: 15 },
      { wch: 6 },
      { wch: 8 },
      { wch: 8 },
      { wch: 28 },
      { wch: 10 },
      { wch: 30 },
      { wch: 14 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Ma trận đề');
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    return { buffer, filename: 'Mau-ma-tran-de.xlsx' };
  }

  async findAll(teacherId: string, query?: any) {
    // Trợ giảng không có kho đề riêng → trả rỗng (không chặn để trang không lỗi)
    if (await this.isAssistantOnly(teacherId)) return [];
    const where: any = {
      teacherId,
      // Ẩn đề luyện tập do học sinh tự tạo (không phải đề của giáo viên)
      OR: [{ source: null }, { source: { notIn: ['PRACTICE', 'ARENA', 'MOCK'] } }],
      // Mặc định chỉ đề đang dùng; ?archived=1 → danh sách đề đã lưu trữ
      archivedAt: query?.archived === '1' || query?.archived === 'true' ? { not: null } : null,
    };
    // Lọc theo thư mục (bao gồm cả đề trong các thư mục con)
    if (query?.folderId) {
      const all = await this.prisma.examFolder.findMany({
        where: { teacherId },
        select: { id: true, parentId: true },
      });
      const ids = new Set<string>([String(query.folderId)]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const f of all) {
          if (f.parentId && ids.has(f.parentId) && !ids.has(f.id)) {
            ids.add(f.id);
            grew = true;
          }
        }
      }
      where.folderId = { in: Array.from(ids) };
    }
    return this.prisma.exam.findMany({
      where,
      include: {
        topic: { select: { id: true, name: true } },
        folder: { select: { id: true, name: true } },
        lessons: {
          select: {
            id: true,
            title: true,
            courseId: true,
            course: { select: { id: true, title: true } },
          },
        },
        _count: { select: { items: true, attempts: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  // ============ THƯ MỤC ĐỀ THI (cây mục lục Kho đề thi) ============

  async listFolders(teacherId: string) {
    const folders = await this.prisma.examFolder.findMany({
      where: { teacherId },
      include: {
        _count: { select: { exams: true, children: true } },
      },
      orderBy: { name: 'asc' },
    });
    // Số đề tính gộp cả thư mục con
    const childrenOf = new Map<string, string[]>();
    for (const f of folders) {
      if (!f.parentId) continue;
      if (!childrenOf.has(f.parentId)) childrenOf.set(f.parentId, []);
      childrenOf.get(f.parentId)!.push(f.id);
    }
    const totalCount = (id: string, seen: Set<string>): number => {
      if (seen.has(id)) return 0;
      seen.add(id);
      const f = folders.find((x) => x.id === id);
      if (!f) return 0;
      let c = f._count.exams;
      for (const childId of childrenOf.get(id) || []) {
        c += totalCount(childId, seen);
      }
      return c;
    };
    return folders.map((f) => ({
      id: f.id,
      name: f.name,
      parentId: f.parentId,
      createdAt: f.createdAt,
      examCount: totalCount(f.id, new Set<string>()),
    }));
  }

  async createFolder(teacherId: string, body: { name: string; parentId?: string | null }) {
    const name = String(body?.name || '').trim().slice(0, 120);
    if (!name) throw new BadRequestException('Tên thư mục không được trống');
    const data: any = { teacherId, name };
    if (body?.parentId) {
      const parent = await this.prisma.examFolder.findFirst({
        where: { id: body.parentId, teacherId },
      });
      if (!parent) throw new NotFoundException('Không tìm thấy thư mục cha');
      data.parentId = body.parentId;
    }
    return this.prisma.examFolder.create({ data });
  }

  async updateFolder(
    teacherId: string,
    id: string,
    body: { name?: string; parentId?: string | null },
  ) {
    const folder = await this.prisma.examFolder.findFirst({
      where: { id, teacherId },
    });
    if (!folder) throw new NotFoundException('Không tìm thấy thư mục');
    const data: any = {};
    if (typeof body?.name === 'string') {
      const name = body.name.trim().slice(0, 120);
      if (!name) throw new BadRequestException('Tên thư mục không được trống');
      data.name = name;
    }
    if (body?.parentId !== undefined) {
      if (body.parentId === null || body.parentId === '') {
        data.parentId = null;
      } else {
        if (body.parentId === id) {
          throw new BadRequestException('Không thể đặt thư mục nằm trong chính nó');
        }
        const parent = await this.prisma.examFolder.findFirst({
          where: { id: body.parentId, teacherId },
        });
        if (!parent) throw new NotFoundException('Không tìm thấy thư mục cha');
        // Chống vòng lặp: cha mới không được là con cháu của thư mục này
        const all = await this.prisma.examFolder.findMany({
          where: { teacherId },
          select: { id: true, parentId: true },
        });
        const descendants = new Set<string>();
        const queue = [id];
        while (queue.length) {
          const cur = queue.shift()!;
          for (const f of all) {
            if (f.parentId === cur && !descendants.has(f.id)) {
              descendants.add(f.id);
              queue.push(f.id);
            }
          }
        }
        if (descendants.has(body.parentId)) {
          throw new BadRequestException('Không thể đặt thư mục vào thư mục con của chính nó');
        }
        data.parentId = body.parentId;
      }
    }
    return this.prisma.examFolder.update({ where: { id }, data });
  }

  async deleteFolder(teacherId: string, id: string) {
    const folder = await this.prisma.examFolder.findFirst({
      where: { id, teacherId },
    });
    if (!folder) throw new NotFoundException('Không tìm thấy thư mục');
    // Prisma onDelete: SetNull cho children.parentId và exam.folderId
    return this.prisma.examFolder.delete({ where: { id } });
  }

  // Gán đề thi vào bài giảng → BTVN online cho học sinh
  // (Nhiều bài giảng/khóa học có thể dùng chung một đề)
  async assignToLesson(examId: string, lessonId: string, teacherId: string) {
    const exam = await this.prisma.exam.findFirst({
      where: { id: examId, teacherId },
    });
    if (!exam) throw new NotFoundException('Không tìm thấy đề thi');

    const lesson = await this.prisma.lesson.findFirst({
      where: { id: lessonId, course: { teacherId } },
    });
    if (!lesson) throw new NotFoundException('Không tìm thấy bài giảng');

    await this.prisma.lesson.update({
      where: { id: lessonId },
      data: { examId },
    });
    return { assigned: true };
  }

  // Cập nhật câu hỏi trong đề (đổi điểm / đổi câu hỏi khác từ ngân hàng)
  async updateItem(
    teacherId: string,
    examId: string,
    itemId: string,
    dto: { score?: number; questionId?: string },
  ) {
    const exam = await this.prisma.exam.findFirst({
      where: { id: examId, teacherId },
    });
    if (!exam) throw new NotFoundException('Không tìm thấy đề thi');

    // Câu phải thuộc ĐÚNG đề này (trước đây chỉ kiểm tra đề → sửa được câu của đề người khác)
    const item = await this.prisma.examItem.findFirst({ where: { id: itemId, examId } });
    if (!item) throw new NotFoundException('Không tìm thấy câu trong đề');

    const data: any = {};
    if (dto.score !== undefined) {
      const sc = Number(dto.score);
      if (!Number.isFinite(sc) || sc < 0 || sc > 100) {
        throw new BadRequestException('Điểm câu hỏi không hợp lệ');
      }
      data.score = sc;
    }
    if (dto.questionId) {
      const q = await this.prisma.question.findFirst({
        where: { id: dto.questionId, bank: { teacherId } },
      });
      if (!q) throw new NotFoundException('Không tìm thấy câu hỏi trong ngân hàng');
      data.questionId = dto.questionId;
    }

    await this.prisma.examItem.update({ where: { id: itemId }, data });
    await this.regenerateTex(teacherId, examId);
    return { updated: true };
  }

  /**
   * Sửa NỘI DUNG / ĐÁP ÁN câu hỏi ngay trong đề → cập nhật luôn câu gốc trong ngân hàng
   * (một nguồn dữ liệu duy nhất) và tạo lại mã .tex của MỌI đề đang dùng câu này.
   * regrade=true: chấm lại các bài đã nộp của những đề đó theo đáp án mới.
   */
  async updateItemQuestion(
    teacherId: string,
    examId: string,
    itemId: string,
    body: { content?: string; options?: any; answer?: any; solution?: string | null; regrade?: boolean },
  ) {
    const exam = await this.prisma.exam.findFirst({ where: { id: examId, teacherId } });
    if (!exam) throw new NotFoundException('Không tìm thấy đề thi');
    const item = await this.prisma.examItem.findFirst({
      where: { id: itemId, examId },
      include: { question: { include: { bank: { select: { teacherId: true } } } } },
    });
    if (!item) throw new NotFoundException('Không tìm thấy câu trong đề');
    if ((item.question as any).bank?.teacherId !== teacherId) {
      throw new ForbiddenException('Câu hỏi này không thuộc ngân hàng của bạn');
    }
    const q: any = item.question;
    const data: any = {};
    if (typeof body.content === 'string') {
      if (!body.content.trim()) throw new BadRequestException('Nội dung câu hỏi không được trống');
      data.content = body.content;
    }
    if (body.solution !== undefined) data.solution = body.solution || null;
    if (body.options !== undefined) {
      if (body.options !== null && !Array.isArray(body.options)) {
        throw new BadRequestException('Danh sách lựa chọn không hợp lệ');
      }
      data.options = body.options;
    }
    if (body.answer !== undefined) {
      const a = body.answer;
      const opts: any[] = Array.isArray(data.options ?? q.options) ? (data.options ?? q.options) : [];
      const ids = opts.map((o) => String(o?.id));
      if (q.type === 'MCQ' && !ids.includes(String(a))) {
        throw new BadRequestException('Đáp án phải là một trong các lựa chọn');
      }
      if (q.type === 'TRUE_FALSE' && (typeof a !== 'object' || !a || ids.some((id) => typeof a[id] !== 'boolean'))) {
        throw new BadRequestException('Câu Đúng/Sai cần chọn Đúng hoặc Sai cho từng ý');
      }
      if (
        q.type === 'SHORT_ANSWER' &&
        (Array.isArray(a) ? !a.length || a.some((x) => !String(x ?? '').trim()) : !String(a ?? '').trim())
      ) {
        throw new BadRequestException('Câu trả lời ngắn cần có đáp án (đủ mọi ô)');
      }
      if (q.type === 'MULTI_ANSWER' && (!Array.isArray(a) || !a.length || a.some((x) => !ids.includes(String(x))))) {
        throw new BadRequestException('Câu chọn nhiều đáp án cần chọn ít nhất một phương án đúng');
      }
      if ((q.type as string) === 'DRAG_DROP' && (!Array.isArray(a) || !a.length || a.some((x) => !ids.includes(String(x))))) {
        throw new BadRequestException('Câu kéo thả cần chọn thẻ cho từng ô');
      }
      data.answer = a;
    }
    if (!Object.keys(data).length) return { updated: false };

    await this.prisma.question.update({ where: { id: q.id }, data });

    // Tạo lại .tex cho mọi đề của GV đang dùng câu này
    const examIds = (
      await this.prisma.examItem.findMany({
        where: { questionId: q.id, exam: { teacherId } },
        select: { examId: true },
        distinct: ['examId'],
      })
    ).map((x) => x.examId);
    for (const id of examIds) await this.regenerateTex(teacherId, id);

    let regraded = 0;
    if (body.regrade && data.answer !== undefined) {
      for (const id of examIds) {
        const r: any = await this.regradeExam(id, teacherId).catch(() => null);
        regraded += Number(r?.total ?? 0) || 0;
      }
    }
    return { updated: true, exams: examIds.length, regraded };
  }

  // Câu này đang dùng ở bao nhiêu đề / đã có bao nhiêu bài nộp (để cảnh báo trước khi sửa)
  async itemQuestionUsage(teacherId: string, examId: string, itemId: string) {
    const item = await this.prisma.examItem.findFirst({
      where: { id: itemId, examId, exam: { teacherId } },
      select: { questionId: true },
    });
    if (!item) throw new NotFoundException('Không tìm thấy câu trong đề');
    const items = await this.prisma.examItem.findMany({
      where: { questionId: item.questionId },
      select: { examId: true, exam: { select: { title: true, _count: { select: { attempts: true } } } } },
      distinct: ['examId'],
    });
    return {
      exams: items.map((i) => ({ id: i.examId, title: i.exam.title, attempts: i.exam._count.attempts })),
    };
  }

  // Xóa câu hỏi khỏi đề
  async removeItem(teacherId: string, examId: string, itemId: string) {
    const exam = await this.prisma.exam.findFirst({
      where: { id: examId, teacherId },
    });
    if (!exam) throw new NotFoundException('Không tìm thấy đề thi');

    const r = await this.prisma.examItem.deleteMany({ where: { id: itemId, examId } });
    if (!r.count) throw new NotFoundException('Không tìm thấy câu trong đề');
    await this.regenerateTex(teacherId, examId);
    return { deleted: true };
  }

  // Tái sinh texSource + tổng điểm sau khi sửa câu hỏi
  private async regenerateTex(teacherId: string, examId: string) {
    const exam = await this.prisma.exam.findFirst({
      where: { id: examId, teacherId },
      include: {
        items: { include: { question: true }, orderBy: { order: 'asc' } },
      },
    });
    if (!exam) return;
    const texSource = this.generateTex(exam.title, exam.items, { duration: exam.duration });
    const totalScore = Math.round(
      exam.items.reduce((s, i) => s + i.score, 0) * 100,
    ) / 100;
    await this.prisma.exam.update({
      where: { id: examId },
      data: { texSource, totalScore },
    });
  }

  async unassignFromLesson(lessonId: string, teacherId: string) {
    const lesson = await this.prisma.lesson.findFirst({
      where: { id: lessonId, course: { teacherId } },
    });
    if (!lesson) throw new NotFoundException('Không tìm thấy bài giảng');
    await this.prisma.lesson.update({
      where: { id: lessonId },
      data: { examId: null },
    });
    return { unassigned: true };
  }

  // Sinh mã LaTeX đáp án (kèm lời giải) → PDF tải về
  private generateAnswerTex(examTitle: string, items: any[]): string {
    const lines: string[] = [];
    // Bộ gói dùng chung (lumimath.sty): ex_test, toán, TikZ/pgfplots/tkz, macro VN…
    lines.push(...articleHead('12pt'));
    lines.push('\\begin{document}');
    lines.push(
      '\\begin{center}{\\Large ' +
        this.escapeLatex('ĐÁP ÁN — ' + examTitle) +
        '}\\end{center}',
    );
    lines.push('');

    let qIndex = 0;
    for (const item of items) {
      const q = item.question as any;
      qIndex++;
      const typeLabel =
        q.type === 'MCQ'
          ? 'Trắc nghiệm'
          : q.type === 'TRUE_FALSE'
            ? 'Đúng/Sai'
            : q.type === 'SHORT_ANSWER'
              ? 'Trả lời ngắn'
              : q.type === 'MULTI_ANSWER'
                ? 'Chọn nhiều đáp án'
                : q.type === 'DRAG_DROP'
                  ? 'Kéo thả'
                  : 'Tự luận';

      lines.push(`\\noindent\\textbf{Câu ${qIndex}.} (${typeLabel})`);

      if (q.type === 'MCQ') {
        lines.push(`\\noindent\\textbf{Đáp án: ${this.escapeLatex(String(q.answer))}}`);
      } else if (q.type === 'TRUE_FALSE') {
        const ans = q.answer as any;
        const parts = (q.options as any[]) || [];
        const labels: string[] = [];
        parts.forEach((p: any) => {
          labels.push(
            `${this.escapeLatex(String(p.id))} — ${ans?.[p.id] ? 'Đúng' : 'Sai'}`,
          );
        });
        lines.push(
          `\\noindent\\textbf{Đáp án:} ${labels
            .map((l) => this.escapeLatex(l))
            .join('; ')}`,
        );
      } else if (q.type === 'SHORT_ANSWER' || q.type === 'MULTI_ANSWER' || q.type === 'DRAG_DROP') {
        lines.push(
          `\\noindent\\textbf{Đáp án:} ${this.escapeLatex(answerToText(q))}`,
        );
      } else {
        lines.push(`\\noindent\\textbf{(Tự luận — giáo viên chấm)}`);
      }

      if (q.solution) {
        lines.push(
          '\\noindent\\textit{Lời giải:} ' + (q.solution || ''),
        );
      }
      lines.push('');
    }

    lines.push('\\end{document}');
    return lines.join('\n');
  }

  async findOne(teacherId: string, id: string) {
    const exam = await this.prisma.exam.findFirst({
      where: { id, teacherId },
      include: {
        topic: { select: { id: true, name: true } },
        items: {
          include: { question: true },
          orderBy: { order: 'asc' },
        },
      },
    });
    if (!exam) throw new NotFoundException('Không tìm thấy đề thi');
    return exam;
  }

  /**
   * Xoá / lưu trữ đề.
   * - mode 'archive': ẩn đề khỏi kho và khỏi học sinh, GIỮ NGUYÊN bài làm + điểm.
   * - mode 'delete' : xoá hẳn (kèm toàn bộ bài làm của học sinh).
   * - không truyền mode: đề CHƯA có bài làm → xoá; đã có bài làm → từ chối (409) để
   *   giao diện hỏi giáo viên chọn lưu trữ hay xoá hẳn.
   */
  async remove(teacherId: string, id: string, mode?: string) {
    const exam = await this.prisma.exam.findFirst({
      where: { id, teacherId },
      include: { _count: { select: { attempts: true } } },
    });
    if (!exam) throw new NotFoundException('Không tìm thấy đề thi');
    if (mode === 'archive') {
      await this.prisma.exam.update({
        where: { id },
        data: { archivedAt: new Date(), status: 'DRAFT', published: false },
      });
      return { archived: true };
    }
    if (mode !== 'delete' && exam._count.attempts > 0) {
      throw new ConflictException(
        `Đề đã có ${exam._count.attempts} lượt làm bài. Chọn "Lưu trữ" để giữ điểm của học sinh, hoặc "Xóa hẳn".`,
      );
    }
    await this.prisma.exam.delete({ where: { id } });
    return { deleted: true };
  }

  // Khôi phục đề đã lưu trữ (về trạng thái Nháp, giáo viên tự công khai lại)
  async restore(teacherId: string, id: string) {
    const r = await this.prisma.exam.updateMany({
      where: { id, teacherId, archivedAt: { not: null } },
      data: { archivedAt: null },
    });
    if (!r.count) throw new NotFoundException('Không tìm thấy đề đã lưu trữ');
    return { restored: true };
  }

  // Tải .tex: luôn sinh MỚI từ câu hỏi hiện tại (bản lưu lúc tạo đề có thể đã cũ)
  async getTex(teacherId: string, id: string) {
    const { tex } = await this.buildExamTex(teacherId, id);
    return tex;
  }

  // Chặn các lệnh TeX nguy hiểm trước khi gửi đi biên dịch (lớp bảo vệ thứ 2,
  // lớp 1 là LaTeX service chạy không shell-escape + openin/openout paranoid).
  private assertSafeTex(tex: string) {
    const bad =
      /\\(?:write18|immediate\s*\\write|openout|openin|directlua|latelua|ShellEscape|pdfshellescape)(?![a-zA-Z])|\\(?:input|include|InputIfFileExists|lstinputlisting|verbatiminput)\s*\{?\s*(?:\/|~|\.\.|\|)|\\read\s*\d/i;
    const m = bad.exec(tex || '');
    if (m) {
      throw new HttpException(
        `Mã LaTeX chứa lệnh không được phép: ${m[0].slice(0, 40)}`,
        400,
      );
    }
  }

  async compileRaw(tex: string): Promise<Buffer> {
    const url = process.env.LATEX_SERVICE_URL || 'http://localhost:8080';
    this.assertSafeTex(tex);

    // Chèn ảnh upload (markdown ![]() / \includegraphics với link /api/uploads/...)
    // → đổi thành \includegraphics cục bộ + gửi ảnh base64 kèm theo
    const { tex: source, images } = await this.attachImages(tex);

    let res: Response;
    try {
      res = await fetch(`${url}/compile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source, images }),
      });
    } catch (e) {
      throw new HttpException(
        'Không kết nối được LaTeX service: ' + (e as Error).message,
        503,
      );
    }

    if (!res.ok) {
      const err: any = await res.json().catch(() => ({}));
      const raw = String(err.error || 'Compile thất bại');

      // Container LaTeX chưa dựng lại (chưa có lumimath.sty) → biên dịch lại bằng khung cũ
      if (isMissingLumimath(raw) && tex.includes(LUMIMATH_PKG)) {
        return this.compileRaw(legacyFallback(tex));
      }

      // TỰ SỬA 1 LẦN: lỗi "Missing $ inserted" thường do môi trường toán
      // (cases/aligned/matrix...) chưa được bọc $...$ → bọc lại rồi thử lại
      if (/Missing \\\$ inserted|Missing \$ inserted|inserted/i.test(raw)) {
        const fixed = this.sanitizeTexContent(source);
        if (fixed !== source) {
          try {
            const retryRes = await fetch(`${url}/compile`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ source: fixed, images }),
            });
            if (retryRes.ok) return Buffer.from(await retryRes.arrayBuffer());
          } catch (e) {
            /* bỏ qua — rơi xuống báo lỗi gốc */
          }
        }
      }

      throw new HttpException(this.extractTexErrors(raw), 500);
    }

    return Buffer.from(await res.arrayBuffer());
  }

  // ===== BIÊN DỊCH PDF CÓ TỰ ĐỘNG SỬA LỖI LaTeX =====
  // 1) Chuẩn hoá lệnh phổ biến (lq/rq, break/quad, ex_test, dapso, immini…)
  // 2) Nếu TeX báo lỗi → sửa theo log (macro lạ, môi trường lạ, &, ngoặc) và thử lại (tối đa 3 lần)
  // 3) Vẫn lỗi → xuất bản văn bản thuần để PDF luôn ra được
  async compileWithAutoFix(
    input: string,
  ): Promise<{ buffer: Buffer; fixes: string[] }> {
    const fixes: string[] = [];
    const pre = normalizeTex(input);
    let current = pre.tex;
    fixes.push(...pre.fixes);

    let lastError = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const buffer = await this.compileRaw(current);
        return { buffer, fixes };
      } catch (e: any) {
        lastError = String(e?.message || e || '');
        // Ghi lại bản LaTeX lỗi để chẩn đoán (không ảnh hưởng người dùng)
        try {
          fs.writeFileSync('/tmp/last-fail-answer.tex', current);
        } catch {
          /* bỏ qua */
        }
        const next = fixFromLog(current, lastError);
        if (next.tex === current || !next.fixes.length) break;
        current = next.tex;
        fixes.push(...next.fixes);
      }
    }

    // Fallback an toàn: bọc trong verbatim → LaTeX không diễn giải bất kỳ lệnh nào
    try {
      let plain = texToPlainText(input);
      plain = plain.replace(/\\end\{verbatim\}/g, '');
      const doc = [
        '\\documentclass[11pt,a4paper]{article}',
        '\\usepackage{vntex}',
        '\\usepackage[margin=1.6cm]{geometry}',
        '\\begin{document}',
        '\\begin{verbatim}',
        plain,
        '\\end{verbatim}',
        '\\end{document}',
      ].join('\n');
      const buffer = await this.compileRaw(doc);
      fixes.push('không sửa được hoàn toàn — đã xuất dạng văn bản thuần');
      return { buffer, fixes };
    } catch (fbErr: any) {
      throw new HttpException(
        'Không xuất được PDF sau khi tự sửa.\n' +
          'Lỗi gốc: ' +
          lastError.slice(0, 300) +
          '\nLỗi bản văn bản thuần: ' +
          String(fbErr?.message || '').slice(0, 300),
        500,
      );
    }
  }

  // Định dạng đáp án sang LaTeX (giữ nguyên công thức $...$)
  private answerToTex(a: any): string {
    if (a === null || a === undefined) return '—';
    if (typeof a === 'string') return a || '—';
    if (typeof a === 'boolean') return a ? 'Đúng' : 'Sai';
    if (Array.isArray(a)) return a.map((x) => this.answerToTex(x)).join(', ');
    if (typeof a === 'object') {
      const anyA = a as any;
      if (typeof anyA.text === 'string') return anyA.text;
      const entries = Object.entries(anyA);
      if (!entries.length) return '—';
      if (entries.every(([, v]) => typeof v === 'boolean')) {
        return entries
          .sort(([x], [y]) =>
            String(x).localeCompare(String(y), undefined, { numeric: true }),
          )
          .map(([, v]) => (v ? 'Đ' : 'S'))
          .join('-');
      }
      return entries
        .map(([k, v]) => `${String(k).toUpperCase()}: ${String(v)}`)
        .join(' · ');
    }
    return String(a);
  }

  // Xuất PDF "ĐÁP ÁN & LỜI GIẢI" của một bài làm (học sinh tự tải lại từ lịch sử)
  async buildAttemptAnswersPdf(
    userId: string,
    examId: string,
    attemptId: string,
  ): Promise<{ buffer: Buffer; filename: string; fixes: string[] }> {
    const attempt = await this.prisma.examAttempt.findFirst({
      where: { id: attemptId, examId },
      select: { studentId: true },
    });
    if (!attempt) throw new NotFoundException('Không tìm thấy bài làm');

    if (attempt.studentId !== userId) {
      const u = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { role: true },
      });
      // Giáo viên chỉ tải được bài của đề mình hoặc khóa mình trợ giảng; admin tải được hết
      const allowed =
        u?.role === Role.ADMIN ||
        (u?.role === Role.TEACHER && (await this.hasExamAccess(examId, userId)));
      if (!allowed) {
        throw new ForbiddenException('Không có quyền tải đáp án bài làm này');
      }
    }

    const detail: any = await this.getAttemptDetail(
      attempt.studentId,
      examId,
      attemptId,
      // tải PDF không tính là "đã xem 1 lần"; giáo viên luôn thấy đáp án
      { noMarkViewed: true, asTeacher: attempt.studentId !== userId },
    );
    if (attempt.studentId === userId && !detail.answersVisible) {
      throw new ForbiddenException(
        'Đáp án của đề này đang bị khóa (chưa tới thời gian công bố, chưa đủ điểm tối thiểu, hoặc chỉ được xem 1 lần).',
      );
    }
    const stu = await this.prisma.user.findUnique({
      where: { id: attempt.studentId },
      select: { fullName: true, className: true },
    });

    const results: any[] = detail.results || [];
    const joined = results
      .map((r) => String(r.content || '') + String(r.solution || ''))
      .join('\n');
    const hasTikz = /\\begin\{tikzpicture\}/.test(joined);
    const hasTable = /\\begin\{(tabular|tabularx|array)\}/.test(joined);

    const L: string[] = [];
    L.push('\\documentclass[11pt,a4paper]{article}');
    L.push('\\usepackage[utf8]{inputenc}');
    L.push('\\usepackage[T5]{fontenc}');
    L.push('\\usepackage{vntex}');
    L.push('\\usepackage{amsmath,amssymb,amsfonts}');
    L.push('\\usepackage[margin=1.6cm]{geometry}');
    L.push('\\usepackage[shortlabels]{enumitem}');
    L.push('\\usepackage{graphicx}');
    L.push('\\usepackage{colortbl,xcolor}');
    if (hasTable) L.push('\\usepackage{array,booktabs}');
    if (hasTikz) L.push('\\usepackage{tikz}');
    // Định nghĩa sẵn các macro toán Việt Nam hay dùng trong đề
    L.push('\\makeatletter');
    L.push(
      '\\@ifundefined{heva}{\\newcommand{\\heva}[1]{\\ensuremath{\\left\\{\\begin{aligned}#1\\end{aligned}\\right.}}}{}',
    );
    L.push(
      '\\@ifundefined{hoac}{\\newcommand{\\hoac}[1]{\\ensuremath{\\left[\\begin{aligned}#1\\end{aligned}\\right.}}}{}',
    );
    L.push(
      '\\@ifundefined{itemchoice}{\\newenvironment{itemchoice}{\\begin{itemize}}{\\end{itemize}}}{}',
    );
    L.push('\\@ifundefined{itemch}{\\newcommand{\\itemch}{\\item}}{}');
    L.push('\\@ifundefined{itemEX}{\\newcommand{\\itemEX}{\\item}}{}');
    // KHÔNG định nghĩa \True/\False ở đây: bộ tự sửa đã đổi chúng thành "Đúng"/"Sai"
    // trong nội dung, nếu khai báo lại sẽ bị chính bộ sửa ghi đè tên macro.
    L.push('\\makeatother');
    L.push('\\setlength{\\parindent}{0pt}');
    L.push('\\begin{document}');
    L.push('\\begin{center}');
    L.push('{\\Large\\bfseries ĐÁP ÁN \\& LỜI GIẢI}');
    L.push('\\\\[2pt]');
    L.push(`{\\large ${escapeTex(detail.title || 'Đề thi')}}`);
    L.push('\\\\[6pt]');
    L.push(
      `${escapeTex(stu?.fullName || 'Học sinh')}${
        stu?.className ? ' --- Lớp ' + escapeTex(stu.className) : ''
      }`,
    );
    L.push('\\\\[2pt]');
    L.push(`Điểm: \\textbf{${detail.score}/${detail.totalScore}}`);
    if (detail.submittedAt) {
      L.push(
        ` \\quad Nộp lúc: ${new Date(detail.submittedAt).toLocaleString('vi-VN')}`,
      );
    }
    L.push('\\end{center}');
    L.push('\\vspace{8pt}');

    results.forEach((r, i) => {
      L.push(`\\textbf{Câu ${i + 1}.} ${r.content || ''}`);
      const opts: any[] = Array.isArray(r.options) ? r.options : [];
      if (opts.length) {
        L.push('\\begin{itemize}[leftmargin=*]');
        opts.forEach((o, k) => {
          // options có dạng [{id:'A', text:'...'}] hoặc mảng chuỗi
          const text =
            typeof o === 'string' ? o : (o?.text ?? o?.content ?? '');
          const label =
            o && typeof o === 'object' && (o as any).id
              ? String((o as any).id)
              : 'ABCDEFGH'[k] || String(k + 1);
          L.push(`\\item[${label}.] ${text}`);
        });
        L.push('\\end{itemize}');
      }
      L.push(`\\textbf{Đáp án:} ${this.answerToTex(r.correctAnswer)}`);
      L.push(`\\textbf{Bài làm của bạn:} ${this.answerToTex(r.studentAnswer)}`);
      if (r.earned !== null && r.earned !== undefined) {
        L.push(
          `\\textbf{Điểm câu này:} ${r.earned}${r.maxScore ? '/' + r.maxScore : ''}`,
        );
      }
      if (r.solution) {
        L.push(`\\\\[2pt]\\textbf{Lời giải:}\\ ${r.solution}`);
      }
      L.push('\\vspace{6pt}');
      L.push('\\hrule');
      L.push('\\vspace{8pt}');
    });

    L.push('\\end{document}');

    const { buffer, fixes } = await this.compileWithAutoFix(L.join('\n'));
    const filename = `dap-an-${safeFilename(detail.title || 'de-thi')}-${String(
      attemptId,
    ).slice(-6)}.pdf`;
    return { buffer, filename, fixes };
  }

  // Quét ảnh đã upload trong mã LaTeX → chuyển thành \includegraphics + danh sách base64
  private async attachImages(
    tex: string,
  ): Promise<{ tex: string; images: { name: string; data: string }[] }> {
    const uploadDir = path.join(process.cwd(), 'storage', 'uploads');
    const images: { name: string; data: string }[] = [];
    let out = tex || '';

    const toIncludegraphics = (filename: string): string => {
      const file = path.join(uploadDir, filename);
      if (!fs.existsSync(file)) return '';
      images.push({
        name: filename,
        data: fs.readFileSync(file).toString('base64'),
      });
      return `\\includegraphics[width=0.8\\linewidth,keepaspectratio]{${filename}}`;
    };

    // 1) Markdown: ![alt](/api/uploads/xxx.png) hoặc ![](/uploads/xxx.png)
    out = out.replace(
      /!\[[^\]]*\]\(\s*(\/api)?\/uploads\/([A-Za-z0-9._-]+)\s*\)/g,
      (m, _prefix: string, filename: string) =>
        toIncludegraphics(filename) || m,
    );

    // 2) \includegraphics[opts]{/api/uploads/xxx} hoặc {/uploads/xxx}
    out = out.replace(
      /\\includegraphics(\[[^\]]*\])?\{\s*(\/api)?\/uploads\/([A-Za-z0-9._-]+)\s*\}/g,
      (m, opts: string, _prefix: string, filename: string) => {
        const replacement = toIncludegraphics(filename);
        if (!replacement) return m;
        // Nếu người dùng đã có options thì giữ lại
        if (opts) {
          return replacement.replace(
            /\[width=0\.8\\linewidth,keepaspectratio\]/,
            opts,
          );
        }
        return replacement;
      },
    );

    return { tex: out, images };
  }

  // Trích các dòng lỗi quan trọng từ log TeX: dòng "!" + dòng "l.<số>" (vị trí lỗi)
  private extractTexErrors(log: string): string {
    const lines = String(log || '').split('\n');
    const important: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line.startsWith('!')) {
        important.push(line);
        // Kèm dòng ngữ cảnh "<argument> … \lệnh" (TeX nêu lệnh lỗi nằm trong đối số)
        // và dòng "l.<số>" (dòng nguồn bị lỗi) — bộ tự sửa cần cả hai
        for (let j = i + 1; j < Math.min(i + 8, lines.length); j++) {
          const next = lines[j].trim();
          if (next.startsWith('<') && /\\[A-Za-z@]/.test(next)) important.push(next);
          if (next.startsWith('l.')) {
            important.push(next);
            break;
          }
        }
      }
    }
    if (important.length) {
      // Gợi ý dễ hiểu cho giáo viên (dòng đầu tiên — web hiển thị dòng này)
      let hint = '';
      const iu = important.findIndex((l) => /Undefined control sequence/.test(l));
      if (iu >= 0) {
        const src = important[iu + 1] || '';
        const cmds = src.match(/\\[A-Za-z@]+/g);
        if (cmds?.length) hint = `Lệnh chưa được định nghĩa: ${cmds[cmds.length - 1]}`;
      }
      const nf = important.join('\n').match(/File `([^']+)' not found/);
      if (!hint && nf) hint = `Thiếu file/gói: ${nf[1]}`;
      const env = important.join('\n').match(/Environment (\S+) undefined/);
      if (!hint && env) hint = `Môi trường chưa được định nghĩa: ${env[1]}`;
      return (
        (hint ? hint + '\n' : '') +
        'Lỗi LaTeX:\n' +
        important.join('\n') +
        '\n\n(Gợi ý: kiểm tra dấu ngoặc { } có cân bằng trong công thức toán không)'
      );
    }
    return log.slice(-800);
  }

  // Preamble chuẩn cho đề thi (hỗ trợ ex_test + TikZ + tiếng Việt)
  private buildPreamble(): string {
    return [...articleHead('12pt'), '\\begin{document}'].join('\n');
  }

  // Biên dịch thử "thông minh": nếu chưa có documentclass thì tự bọc preamble đầy đủ
  async compileSmart(tex: string): Promise<Buffer> {
    let source = (tex || '').trim();
    if (!source) {
      throw new HttpException('Không có nội dung LaTeX', 400);
    }
    // Nếu là snippet (chưa có \documentclass) → bọc preamble tự động
    if (!source.includes('\\documentclass')) {
      source = this.buildPreamble() + '\n' + source + '\n\\end{document}';
    } else if (
      !source.includes('vntex') &&
      !source.includes('ex_test') &&
      !source.includes('T5')
    ) {
      // Tài liệu người dùng tự viết: tự chèn gói tiếng Việt sau \documentclass
      source = source.replace(
        /(\\documentclass(?:\[[^\]]*\])?\{[^}]*\})/,
        '$1\n\\usepackage{vntex}',
      );
    }
    return this.compileRaw(source);
  }

  // Biên dịch riêng một block TikZ → PNG cắt đúng kích thước hình
  // Cache 3 tầng: RAM → ĐĨA (sống sót qua restart, dùng chung mọi người dùng) → biên dịch
  async compileTikzSnippet(snippet: string, opts?: { persist?: boolean }): Promise<Buffer> {
    // Chuẩn hoá mũi tên viết sai \<- / \-> / \<-\> → <- / -> / <-> (hay gặp khi copy từ Word)
    const s = (snippet || '')
      .trim()
      .replace(/\\</g, '<')
      .replace(/\\>/g, '>');
    if (!s) throw new HttpException('Không có nội dung TikZ', 400);

    const hash = createHash('md5').update(s).digest('hex');

    // 1. RAM cache
    const cached = this.tikzPngCache.get(hash);
    if (cached) return cached;

    // 2. Đĩa cache — ảnh đã biên dịch trước đó (kể cả từ lần chạy trước)
    const pngPath = path.join(TIKZ_DIR, hash + '.png');
    if (fs.existsSync(pngPath)) {
      const buf = fs.readFileSync(pngPath);
      this.rememberPng(hash, buf);
      return buf;
    }

    // 3. Biên dịch lần đầu → lưu đĩa để dùng lại vĩnh viễn
    // Tự nhận diện: bảng biến thiên (tikz/tkz-tab) hay bảng dữ liệu (tabular)
    // Cả 2 đều nạp vntex để hiển thị tiếng Việt
    // Bảng biến thiên (tikz/tkz-tab), bảng dữ liệu (tabular), hình vẽ… đều dùng bộ gói chung
    const source = standaloneDoc('border=4pt', s);

    const pdf = await this.compileRaw(source);
    // PDF → PNG (độ phân giải 2x cho nét)
    const png = await this.pdfToPng(pdf);

    // Chỉ lưu đĩa vĩnh viễn khi giáo viên biên dịch (nội dung đề thật); học sinh chỉ dùng
    // bộ nhớ đệm RAM — tránh ai đó gửi hàng loạt hình rác làm đầy ổ đĩa.
    try {
      if (opts?.persist === false) throw new Error('skip-persist');
      fs.mkdirSync(TIKZ_DIR, { recursive: true });
      fs.writeFileSync(pngPath, png);
      // Lưu kèm mã nguồn để debug / biên dịch lại nếu cần
      fs.writeFileSync(path.join(TIKZ_DIR, hash + '.tex'), s);
    } catch (e) {
      // Lỗi ghi đĩa không chặn việc trả ảnh
      if ((e as Error).message !== 'skip-persist') {
        console.warn('Không ghi được cache tikz:', (e as Error).message);
      }
    }


    this.rememberPng(hash, png);

    return png;
  }

  // Biên dịch 1 CÔNG THỨC toán (KaTeX không render được) → PNG bằng TeX Live
  // Dùng cho chế độ dự phòng trên web: hỗ trợ mọi macro mà TeX Live hiểu
  async compileMathSnippet(latex: string): Promise<Buffer> {
    const s = String(latex || '')
      .trim()
      .replace(/\\</g, '<')
      .replace(/\\>/g, '>');
    if (!s) throw new HttpException('Không có công thức', 400);

    // Bọc math mode nếu chưa có. Môi trường display (align/gather/eqnarray)
    // → chuyển sang aligned/gathered trong $...$ (standalone không nhận align trần)
    const disp = s.match(/^\\begin\{(align|gather|eqnarray)\*?\}/);
    let body: string;
    if (disp) {
      const inner = s
        .replace(/^\\begin\{[^}]+\}/, '')
        .replace(/\\end\{[^}]+\}\s*$/, '');
      const env = disp[1] === 'gather' ? 'gathered' : 'aligned';
      body = `$\\begin{${env}}${inner}\\end{${env}}$`;
    } else {
      body = `$${s}$`;
    }

    const hash = createHash('md5').update('math:' + s).digest('hex');

    const cached = this.tikzPngCache.get(hash);
    if (cached) return cached;

    const pngPath = path.join(TIKZ_DIR, hash + '.png');
    if (fs.existsSync(pngPath)) {
      const buf = fs.readFileSync(pngPath);
      this.rememberPng(hash, buf);
      return buf;
    }

    const source = standaloneDoc('border=3pt', body);

    const pdf = await this.compileRaw(source);
    const png = await this.pdfToPng(pdf);

    try {
      fs.mkdirSync(TIKZ_DIR, { recursive: true });
      fs.writeFileSync(pngPath, png);
    } catch (e) {
      console.warn('Không ghi được cache math:', (e as Error).message);
    }

    this.rememberPng(hash, png);

    return png;
  }

  // Biên dịch 1 ĐOẠN LaTeX dạng VĂN BẢN (enumerate/center/itemize/itemchoice...) → PNG
  // Dùng cho chế độ dự phòng trên web: mọi môi trường LaTeX đều chạy bằng TeX Live.
  async compileLatexSnippet(fragment: string): Promise<Buffer> {
    const s = String(fragment || '')
      .trim()
      .replace(/\\</g, '<')
      .replace(/\\>/g, '>');
    if (!s) throw new HttpException('Không có nội dung LaTeX', 400);

    const hash = createHash('md5').update('latex:' + s).digest('hex');
    const cached = this.tikzPngCache.get(hash);
    if (cached) return cached;

    const pngPath = path.join(TIKZ_DIR, hash + '.png');
    if (fs.existsSync(pngPath)) {
      const buf = fs.readFileSync(pngPath);
      this.rememberPng(hash, buf);
      return buf;
    }

    const source = standaloneDoc('varwidth=18cm,border=4pt', s);

    const pdf = await this.compileRaw(source);
    const png = await this.pdfToPng(pdf);

    try {
      fs.mkdirSync(TIKZ_DIR, { recursive: true });
      fs.writeFileSync(pngPath, png);
    } catch (e) {
      console.warn('Không ghi được cache latex:', (e as Error).message);
    }

    this.rememberPng(hash, png);

    return png;
  }

  async compile(teacherId: string, id: string) {
    const { exam } = await this.buildExamTex(teacherId, id);
    const r = await this.compileExamPdf(exam.title, exam.items, { duration: exam.duration });
    await this.prisma.exam.update({
      where: { id },
      data: { pdfUrl: `/api/exams/${id}/pdf` },
    });
    return r;
  }

  // Kiểm tra LaTeX toàn đề (không tải PDF): danh sách câu lỗi + các sửa tự động
  async checkExamLatex(teacherId: string, id: string) {
    const { exam } = await this.buildExamTex(teacherId, id);
    const r = await this.compileExamPdf(exam.title, exam.items, { duration: exam.duration });
    return { ok: !r.bad.length, fixes: r.fixes, bad: r.bad, plainFallback: r.plainFallback };
  }

  /**
   * Biên dịch PDF đề, KHÔNG để 1 câu lỗi làm hỏng cả đề:
   *  1) biên dịch; lỗi → sửa theo log (macro lạ, & lạc, ngoặc…) tối đa 3 lần
   *  2) vẫn lỗi → CHIA ĐÔI danh sách câu để tìm đúng câu lỗi; câu lỗi được thay bằng bản chữ
   *     thuần (giữ nội dung, bỏ định dạng) và báo lại cho giáo viên (Phần/Câu/mã câu/lỗi)
   *  3) bất đắc dĩ → toàn đề dạng chữ thuần
   */
  async compileExamPdf(
    title: string,
    items: any[],
    opts: ExamTexOptions = {},
  ): Promise<{ buffer: Buffer; fixes: string[]; bad: BadTexItem[]; plainFallback: boolean }> {
    const build = (list: any[]) =>
      this.fixInvalidMathDelims(
        this.patchHevaDefinition(this.generateTex(title, list, { ...opts, forCompile: true })),
      );
    const fixes: string[] = [];
    let tex = build(items);
    let lastErr = '';
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        return { buffer: await this.compileRaw(tex), fixes, bad: [], plainFallback: false };
      } catch (e: any) {
        lastErr = String(e?.message || e || '');
        if (attempt === 3) break;
        const next = fixFromLog(tex, lastErr);
        if (next.tex === tex || !next.fixes.length) break;
        tex = next.tex;
        fixes.push(...next.fixes);
      }
    }

    // 2) Tìm câu lỗi bằng chia đôi (giới hạn số lần biên dịch để không treo máy chủ)
    let budget = 26;
    const errOf = new Map<any, string>();
    const tryList = async (list: any[]): Promise<string | null> => {
      budget--;
      try {
        await this.compileRaw(build(list));
        return null;
      } catch (e: any) {
        return String(e?.message || e || 'lỗi');
      }
    };
    const findBad = async (list: any[], knownErr?: string): Promise<any[]> => {
      if (!list.length || budget <= 0) return [];
      const err = knownErr !== undefined ? knownErr : await tryList(list);
      if (!err) return [];
      if (list.length === 1) {
        errOf.set(list[0], err);
        return list;
      }
      const mid = Math.ceil(list.length / 2);
      const left = await findBad(list.slice(0, mid));
      const right = await findBad(list.slice(mid));
      return [...left, ...right];
    };
    const found = await findBad(items, lastErr);
    // 2b) Thử TỰ SỬA riêng từng câu lỗi (lệnh lạ, & lạc) trước khi phải đổi sang chữ thuần
    const repaired = new Map<any, any>();
    for (const it of found) {
      let cur = it;
      let err = errOf.get(it) || '';
      for (let k = 0; k < 2 && budget > 0; k++) {
        const next = repairItemFields(cur, err);
        if (!next) break;
        const e2 = await tryList([next]);
        if (!e2) {
          repaired.set(it, next);
          break;
        }
        cur = next;
        err = e2;
        errOf.set(it, e2);
      }
    }
    const numbering = opts.numbering || 'part';
    for (const d of this.describeBad(items, [...repaired.keys()], errOf, numbering)) {
      fixes.push(`${d.label}: đã tự sửa lỗi LaTeX`);
    }
    const badItems = found.filter((it) => !repaired.has(it));
    if (found.length) {
      const badSet = new Set(badItems);
      const safeItems = items.map(
        (it) => repaired.get(it) || (badSet.has(it) ? this.plainTextItem(it) : it),
      );
      try {
        const buffer = await this.compileRaw(build(safeItems));
        return {
          buffer,
          fixes,
          bad: this.describeBad(items, badItems, errOf, numbering),
          plainFallback: false,
        };
      } catch {
        /* rơi xuống bản chữ thuần toàn đề */
      }
    }

    // 3) Bất đắc dĩ: toàn bộ câu dạng chữ thuần
    const buffer = await this.compileRaw(build(items.map((it) => this.plainTextItem(it))));
    return {
      buffer,
      fixes: [...fixes, 'toàn đề chuyển sang chữ thuần (lỗi ngoài các câu hỏi)'],
      bad: this.describeBad(items, found, errOf, opts.numbering || 'part'),
      plainFallback: true,
    };
  }

  // Bản "chữ thuần" của 1 câu: giữ chữ/ký hiệu, bỏ mọi lệnh LaTeX → luôn biên dịch được
  private plainTextItem(it: any): any {
    const plain = (x: any) => escapeTex(texToPlainText(String(x || '')));
    const q = it.question || {};
    return {
      ...it,
      question: {
        ...q,
        content:
          '\\textit{[Câu này có lỗi LaTeX — đang hiển thị dạng chữ thuần]} ' + plain(q.content),
        options: Array.isArray(q.options)
          ? q.options.map((o: any) => ({ ...o, text: plain(o.text) }))
          : q.options,
        answer: q.type === 'SHORT_ANSWER' ? plain(q.answer) : q.answer,
        solution: q.solution ? plain(q.solution) : null,
      },
    };
  }

  private describeBad(
    items: any[],
    bad: any[],
    errOf: Map<any, string>,
    numbering: 'part' | 'continuous',
  ): BadTexItem[] {
    const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI'];
    const label = new Map<any, string>();
    let gi = -1;
    let prevPart: any = undefined;
    let k = 0;
    let run = 0;
    for (const it of items) {
      if (it.part !== prevPart) {
        gi++;
        prevPart = it.part;
        k = 0;
      }
      k++;
      run++;
      label.set(it, `Phần ${ROMAN[gi] || gi + 1} – Câu ${numbering === 'part' ? k : run}`);
    }
    return bad.map((it) => ({
      label: label.get(it) || '',
      questionId: it.question?.id || it.questionId || null,
      code: it.question?.code || null,
      error: String(errOf.get(it) || '')
        .split('\n')
        .filter((l) => l.trim())
        .slice(0, 3)
        .join(' · ')
        .slice(0, 300),
    }));
  }

  // Bỏ \[ \] xuất hiện BÊN TRONG $...$ (không hợp lệ → lỗi "Bad math environment delimiter")
  private fixInvalidMathDelims(tex: string): string {
    let out = '';
    let inMath = false;
    let i = 0;
    while (i < tex.length) {
      const ch = tex[i];
      if (ch === '\\') {
        const next = tex[i + 1];
        if (next === '$') {
          out += '\\$';
          i += 2;
          continue;
        }
        if (inMath && (next === '[' || next === ']')) {
          i += 2; // bỏ \[ hoặc \] trong math
          continue;
        }
        out += ch + (next ?? '');
        i += 2;
        continue;
      }
      if (ch === '$') {
        if (tex[i + 1] === '$') {
          out += '$$';
          i += 2;
          inMath = !inMath;
          continue;
        }
        inMath = !inMath;
        out += '$';
        i++;
        continue;
      }
      out += ch;
      i++;
    }
    return out;
  }

  // Sửa định nghĩa \heva trong .tex nguồn: bỏ $ thừa
  // (câu hỏi luôn dùng $\heva{...}$ trong math mode, nếu macro tự bọc $...$ sẽ lỗi "Missing $ inserted")
  private patchHevaDefinition(tex: string): string {
    let out = String(tex || '');
    // Chuẩn hoá mũi tên viết sai \<- / \-> / \<-\> → <- / -> / <-> (copy từ Word)
    out = out.replace(/\\</g, '<').replace(/\\>/g, '>');
    // Chuẩn hoá \heva để dùng được CẢ trong và ngoài math mode (\ifmmode)
    const IFMMODE =
      '\\ensuremath{\\left\\{\\begin{aligned}#1\\end{aligned}\\right.}';
    out = out.replace(
      /\\newcommand\{\\heva\}\[1\]\{\$\\left\\\{\\begin\{aligned\}#1\\end\{aligned\}\\right\.\$\}/g,
      '\\newcommand{\\heva}[1]{' + IFMMODE + '}',
    );
    out = out.replace(
      /\\renewcommand\{\\heva\}\[1\]\{\$\\left\\\{\\begin\{aligned\}#1\\end\{aligned\}\\right\.\$\}/g,
      '\\renewcommand{\\heva}[1]{' + IFMMODE + '}',
    );
    out = out.replace(
      /\\providecommand\{\\heva\}\[1\]\{\\left\\\{\\begin\{aligned\}#1\\end\{aligned\}\\right\.\}/g,
      '\\providecommand{\\heva}[1]{' + IFMMODE + '}',
    );
    out = out.replace(
      /\\newcommand\{\\heva\}\[1\]\{\\left\\\{\\begin\{aligned\}#1\\end\{aligned\}\\right\.\}/g,
      '\\newcommand{\\heva}[1]{' + IFMMODE + '}',
    );

    // Chuẩn hoá \hoac ("hoặc" VN) — dùng ngoặc vuông [
    const IFMMODE_HOAC =
      '\\ensuremath{\\left[\\begin{aligned}#1\\end{aligned}\\right.}';
    out = out.replace(
      /\\newcommand\{\\hoac\}\[1\]\{\$\\left\\\[\{\\begin\{aligned\}#1\\end\{aligned\}\\right\.\$\}/g,
      '\\newcommand{\\hoac}[1]{' + IFMMODE_HOAC + '}',
    );
    out = out.replace(
      /\\renewcommand\{\\hoac\}\[1\]\{\$\\left\\\[\{\\begin\{aligned\}#1\\end\{aligned\}\\right\.\$\}/g,
      '\\renewcommand{\\hoac}[1]{' + IFMMODE_HOAC + '}',
    );
    out = out.replace(
      /\\providecommand\{\\hoac\}\[1\]\{\\left\\\[\{\\begin\{aligned\}#1\\end\{aligned\}\\right\.\}/g,
      '\\providecommand{\\hoac}[1]{' + IFMMODE_HOAC + '}',
    );
    out = out.replace(
      /\\newcommand\{\\hoac\}\[1\]\{\\left\\\[\{\\begin\{aligned\}#1\\end\{aligned\}\\right\.\}/g,
      '\\newcommand{\\hoac}[1]{' + IFMMODE_HOAC + '}',
    );

    // Bổ sung \provideenvironment (không có trong LaTeX chuẩn, thường gặp trong đề của GV)
    if (out.includes('\\provideenvironment')) {
      out = out.replace(
        /(\\documentclass(?:\[[^\]]*\])?\{[^}]*\}\s*)/,
        '$1\n\\makeatletter\\@ifundefined{provideenvironment}{\\providecommand{\\provideenvironment}[3]{\\@ifundefined{#1}{\\newenvironment{#1}{#2}{#3}}{}}}{}\\makeatother\n',
      );
    }
    // Bổ sung \wideparen (cung tròn rộng — từ gói yhmath, không có trong LaTeX chuẩn)
    if (out.includes('\\wideparen')) {
      out = out.replace(
        /(\\documentclass(?:\[[^\]]*\])?\{[^}]*\}\s*)/,
        '$1\n\\IfFileExists{yhmath.sty}{\\usepackage{yhmath}}{}\\providecommand{\\wideparen}[1]{\\overset{\\frown}{#1}}\n',
      );
    }
    // Bổ sung pgfplots khi đề dùng \begin{axis}/\addplot
    if (out.includes('\\begin{axis}') || out.includes('\\addplot')) {
      out = out.replace(
        /(\\documentclass(?:\[[^\]]*\])?\{[^}]*\}\s*)/,
        '$1\n\\usepackage{pgfplots}\\pgfplotsset{compat=1.16}\n',
      );
    }
    return out;
  }

  // Biên dịch PDF đáp án (kèm lời giải)
  async compileAnswers(teacherId: string, id: string) {
    const exam = await this.prisma.exam.findFirst({
      where: { id, teacherId },
      include: {
        items: {
          include: { question: true },
          orderBy: { order: 'asc' },
        },
      },
    });
    if (!exam) throw new NotFoundException('Không tìm thấy đề thi');

    const answerTex = this.generateAnswerTex(exam.title, exam.items);
    return this.compileRaw(answerTex);
  }

  // Tải PDF đáp án: giáo viên luôn được; học sinh chỉ sau khi nộp bài
  async downloadAnswersPdf(user: any, examId: string) {
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
    });
    if (!exam) throw new NotFoundException('Không tìm thấy đề thi');

    if (user.role === Role.STUDENT) {
      const attempt = await this.prisma.examAttempt.findFirst({
        where: { examId, studentId: user.id, submittedAt: { not: null } },
      });
      if (!attempt) {
        throw new ForbiddenException(
          'Hãy hoàn thành bài thi để xem đáp án',
        );
      }

      // ===== Điểm tối thiểu để xem đáp án → chưa đủ điểm thì không tải được PDF đáp án =====
      const minAsg = await this.prisma.assignment.findFirst({
        where: {
          examId,
          minScoreForAnswers: { not: null },
          course: { enrollments: { some: { studentId: user.id } } },
        },
        orderBy: { minScoreForAnswers: 'desc' },
        select: { minScoreForAnswers: true },
      });
      if (minAsg && minAsg.minScoreForAnswers != null) {
        const agg = await this.prisma.examAttempt.aggregate({
          where: { examId, studentId: user.id, submittedAt: { not: null } },
          _max: { score: true },
        });
        const best = agg._max.score ?? 0;
        if (best < minAsg.minScoreForAnswers) {
          throw new ForbiddenException(
            `Bạn cần đạt ít nhất ${minAsg.minScoreForAnswers} điểm để xem đáp án (điểm cao nhất hiện tại: ${best}).`,
          );
        }
      }
    }

    return this.compileAnswers(exam.teacherId, examId);
  }

  // ============ BẢNG ĐIỂM + LỊCH SỬ LÀM BÀI ============

  // Thống kê nâng cao: trung bình, trung vị, độ lệch chuẩn, tứ phân vị, phổ điểm
  private computeStats(scores: number[], totalScore: number) {
    const sorted = [...scores].sort((a, b) => a - b);
    const n = sorted.length;
    const sum = sorted.reduce((s, v) => s + v, 0);
    const mean = n ? sum / n : 0;
    const median = n
      ? n % 2 === 1
        ? sorted[(n - 1) / 2]
        : (sorted[n / 2 - 1] + sorted[n / 2]) / 2
      : 0;
    const variance = n
      ? sorted.reduce((s, v) => s + (v - mean) * (v - mean), 0) / n
      : 0;
    const std = Math.sqrt(variance);

    // Tứ phân vị theo phương pháp nội suy tuyến tính
    const percentile = (p: number): number => {
      if (!n) return 0;
      const pos = (n - 1) * p;
      const lo = Math.floor(pos);
      const hi = Math.ceil(pos);
      if (lo === hi) return sorted[lo];
      return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
    };
    const q1 = percentile(0.25);
    const q2 = median;
    const q3 = percentile(0.75);

    // Phổ điểm: 10 khoảng đều từ 0 đến totalScore
    const binCount = 10;
    const binSize = totalScore > 0 ? totalScore / binCount : 1;
    const distribution: { label: string; count: number }[] = [];
    for (let i = 0; i < binCount; i++) {
      const from = i * binSize;
      const to = (i + 1) * binSize;
      const isLast = i === binCount - 1;
      const count = sorted.filter((v) =>
        isLast ? v >= from && v <= to + 0.0001 : v >= from && v < to,
      ).length;
      distribution.push({
        label: `${Math.round(from * 10) / 10}–${Math.round(to * 10) / 10}`,
        count,
      });
    }

    return {
      count: n,
      mean: Math.round(mean * 100) / 100,
      median: Math.round(median * 100) / 100,
      std: Math.round(std * 100) / 100,
      q1: Math.round(q1 * 100) / 100,
      q2: Math.round(q2 * 100) / 100,
      q3: Math.round(q3 * 100) / 100,
      min: n ? sorted[0] : 0,
      max: n ? sorted[n - 1] : 0,
      distribution,
    };
  }

  // Bảng điểm của một đề thi (giáo viên) — bao gồm HS chưa nộp + lọc theo lớp
  async getResults(
    teacherId: string,
    examId: string,
    className?: string,
  ) {
    const exam = await this.prisma.exam.findFirst({
      where: { id: examId, teacherId },
    });
    if (!exam) throw new NotFoundException('Không tìm thấy đề thi');

    // Danh sách học sinh thuộc các khóa học có bài giảng gán đề này
    const enrollments = await this.prisma.enrollment.findMany({
      where: { course: { lessons: { some: { examId } } } },
      include: {
        student: {
          select: {
            id: true,
            fullName: true,
            studentCode: true,
            className: true,
            school: true,
          },
        },
      },
    });

    // Gộp học sinh duy nhất + lọc theo lớp
    const studentMap = new Map<
      string,
      { id: string; fullName: string; studentCode: string | null; className: string | null; school: string | null }
    >();
    for (const en of enrollments) {
      if (studentMap.has(en.studentId)) continue;
      if (
        className &&
        className.trim() &&
        (en.student.className || '') !== className.trim()
      ) {
        continue;
      }
      studentMap.set(en.studentId, en.student);
    }
    const roster = [...studentMap.values()];

    const attempts = await this.prisma.examAttempt.findMany({
      where: {
        examId,
        submittedAt: { not: null },
        studentId: { in: roster.map((s) => s.id) },
      },
      orderBy: { submittedAt: 'desc' },
    });

    // Lần nộp tốt nhất của từng học sinh
    const bestByStudent = new Map<string, (typeof attempts)[number]>();
    for (const a of attempts) {
      const cur = bestByStudent.get(a.studentId);
      if (!cur || (a.score ?? -1) > (cur.score ?? -1)) {
        bestByStudent.set(a.studentId, a);
      }
    }

    const rows = roster.map((s) => {
      const best = bestByStudent.get(s.id);
      let status: 'DUNG_HAN' | 'MUON' | 'CHUA_NOP';
      let score: number | null = null;
      let submittedAt: Date | null = null;
      let timeSpent: number | null = null;
      if (best) {
        score = best.score;
        submittedAt = best.submittedAt;
        timeSpent = best.timeSpent;
        status = best.late ? 'MUON' : 'DUNG_HAN';
      } else {
        status = 'CHUA_NOP';
      }
      return {
        attemptId: best?.id ?? null,
        studentId: s.id,
        studentName: s.fullName || '—',
        studentCode: s.studentCode || '—',
        school: s.school || '—',
        className: s.className || '—',
        score,
        status,
        timeSpent,
        late: best?.late ?? false,
        submittedAt,
      };
    });

    // Sắp xếp: có điểm (cao → thấp) trước, chưa nộp sau (theo tên)
    rows.sort((a, b) => {
      if (a.score !== null && b.score !== null) return b.score - a.score;
      if (a.score !== null) return -1;
      if (b.score !== null) return 1;
      return a.studentName.localeCompare(b.studentName, 'vi');
    });

    const submittedScores = rows
      .filter((r) => r.score !== null)
      .map((r) => r.score as number);
    const stats = this.computeStats(submittedScores, exam.totalScore);

    // Danh sách lớp để lọc trên giao diện
    const classes = [
      ...new Set(
        enrollments
          .map((e) => e.student.className)
          .filter((c): c is string => !!c && c.trim().length > 0),
      ),
    ].sort((a, b) => a.localeCompare(b, 'vi'));

    return {
      exam: { id: exam.id, title: exam.title, totalScore: exam.totalScore },
      className: className?.trim() || '',
      classes,
      stats: {
        total: rows.length,
        submitted: stats.count,
        notSubmitted: rows.length - stats.count,
        avg: stats.mean,
        median: stats.median,
        std: stats.std,
        q1: stats.q1,
        q2: stats.q2,
        q3: stats.q3,
        max: stats.max,
        min: stats.min,
        distribution: stats.distribution,
      },
      attempts: rows,
    };
  }

  // Xuất đề thi ra Word (.docx) — không gọi AI, không tốn token
  // mathMode: 'omml' = phương trình Word chuẩn | 'tex' = cú pháp TeX để MathType Convert
  async exportDocx(
    teacherId: string,
    examId: string,
    withAnswers: boolean,
    mathMode: 'omml' | 'tex' = 'omml',
  ) {
    const exam = await this.prisma.exam.findFirst({
      where: { id: examId, teacherId },
      include: {
        teacher: { select: { fullName: true, school: true } },
        items: {
          include: { question: true },
          orderBy: { order: 'asc' },
        },
      },
    });
    if (!exam) throw new NotFoundException('Không tìm thấy đề thi');

    const { buildExamDocx } = await import('../common/docx.helper');
    const { safeFilename } = await import('../common/export.helper');
    const buffer = await buildExamDocx({
      title: exam.title,
      school: exam.teacher.school || undefined,
      duration: exam.duration,
      grade: exam.grade,
      teacherName: exam.teacher.fullName,
      mathMode,
      numbering: 'part',
      // Hình TikZ/bảng biến thiên: lấy ảnh đã biên dịch (cache), chưa có thì biên dịch ngay
      renderTikz: (sn) => this.compileTikzSnippet(sn).catch(() => null),
      items: exam.items.map((it) => ({
        order: it.order,
        part: it.part,
        score: it.score,
        type: it.question.type,
        content: it.question.content,
        options: (it.question.options as any) || null,
        answer: it.question.answer,
        solution: it.question.solution,
      })),
      withAnswers,
    });
    const suffix = mathMode === 'tex' ? '-tex' : '';
    return {
      buffer,
      filename: `${withAnswers ? 'dap-an' : 'de-thi'}${suffix}-${safeFilename(exam.title)}.docx`,
    };
  }

  // ============ TRỘN ĐỀ NHIỀU MÃ ĐỀ ============

  /**
   * Trộn đề: mỗi mã đề đảo câu trong từng phần (+ đảo phương án A–D, tuỳ chọn đảo ý a–d Đúng/Sai).
   * Trộn theo hạt giống cố định (mã đề + id đề) → xuất lại vẫn ra đúng các mã cũ.
   * Trả về 1 file .zip: đề từng mã (Word/PDF/.tex), đáp án Word từng mã, Excel bảng đáp án + đối chiếu.
   */
  async exportVariants(teacherId: string, examId: string, body: any) {
    const exam = await this.prisma.exam.findFirst({
      where: { id: examId, teacherId },
      include: {
        teacher: { select: { fullName: true, school: true } },
        items: { include: { question: true }, orderBy: { order: 'asc' } },
      },
    });
    if (!exam) throw new NotFoundException('Không tìm thấy đề thi');
    if (!exam.items.length) throw new BadRequestException('Đề chưa có câu hỏi nào');

    const formats: string[] = (Array.isArray(body?.formats) ? body.formats : ['docx']).filter((f: string) =>
      ['docx', 'pdf', 'tex'].includes(f),
    );
    if (!formats.length) formats.push('docx');
    const maxCount = formats.includes('pdf') ? 12 : 24;
    const count = Math.min(maxCount, Math.max(1, Number(body?.count) || 4));
    const start = String(body?.startCode ?? '101').trim() || '101';
    const codes = Array.from({ length: count }, (_, i) =>
      /^\d+$/.test(start) ? String(Number(start) + i).padStart(start.length, '0') : `${start}${i + 1}`,
    );
    const opt = {
      questions: body?.shuffleQuestions !== false,
      options: body?.shuffleOptions !== false,
      tf: !!body?.shuffleTF,
    };

    const { buildExamDocx } = await import('../common/docx.helper');
    const { buildZip } = await import('../common/word/zip');
    const entries: { name: string; data: Buffer | string }[] = [];
    // keyTable[vị trí câu trong đề gốc theo phần][mã] — để làm bảng đáp án
    const keyByCode = new Map<string, { part: number; num: number; key: string; orig: number }[]>();
    const partOf = new Map<any, number>();
    {
      let gi = 0;
      let prev: any;
      for (const it of exam.items) {
        if (it.part !== prev) {
          gi++;
          prev = it.part;
        }
        partOf.set(it, gi);
      }
    }

    for (const code of codes) {
      const rnd = seededRandom(`${exam.id}:${code}`);
      // Gom theo phần (giữ thứ tự phần), đảo câu trong phần
      const groups: any[][] = [];
      let prevPart: any;
      for (const it of exam.items) {
        if (it.part !== prevPart) {
          groups.push([]);
          prevPart = it.part;
        }
        groups[groups.length - 1].push(it);
      }
      const variant: any[] = [];
      const keys: { part: number; num: number; key: string; orig: number }[] = [];
      groups.forEach((g, gi) => {
        const order = opt.questions ? shuffleWith(g, rnd) : [...g];
        order.forEach((it, k) => {
          const q = { ...(it.question as any) };
          if (q.type === 'MCQ' && opt.options && Array.isArray(q.options) && canShuffleOptions(q.options)) {
            const perm = shuffleWith(q.options as any[], rnd);
            const ids = (q.options as any[]).map((o: any) => o.id); // A, B, C, D theo thứ tự gốc
            const newOpts = perm.map((o: any, i: number) => ({ ...o, id: ids[i] }));
            const correct = perm.findIndex((o: any) => o.id === q.answer);
            q.options = newOpts;
            q.answer = correct >= 0 ? ids[correct] : q.answer;
          }
          if (q.type === 'TRUE_FALSE' && opt.tf && Array.isArray(q.options)) {
            const perm = shuffleWith(q.options as any[], rnd);
            const ids = (q.options as any[]).map((o: any) => o.id);
            const ans: any = {};
            q.options = perm.map((o: any, i: number) => {
              ans[ids[i]] = !!(q.answer as any)?.[o.id];
              return { ...o, id: ids[i] };
            });
            q.answer = ans;
          }
          variant.push({ ...it, question: q });
          keys.push({
            part: gi + 1,
            num: k + 1,
            key: answerKeyText(q),
            orig: exam.items.indexOf(it),
          });
        });
      });
      variant.forEach((it, i) => (it.order = i + 1));
      keyByCode.set(code, keys);

      const docxItems = variant.map((it) => ({
        order: it.order,
        part: it.part,
        score: it.score,
        type: it.question.type,
        content: it.question.content,
        options: (it.question.options as any) || null,
        answer: it.question.answer,
        solution: it.question.solution,
      }));
      const common = {
        title: exam.title,
        school: exam.teacher.school || undefined,
        duration: exam.duration,
        grade: exam.grade,
        code,
        numbering: 'part' as const,
        items: docxItems,
        renderTikz: (sn: string) => this.compileTikzSnippet(sn).catch(() => null),
      };
      if (formats.includes('docx')) {
        entries.push({ name: `de-${code}.docx`, data: await buildExamDocx({ ...common, withAnswers: false }) });
        entries.push({ name: `dap-an/dap-an-${code}.docx`, data: await buildExamDocx({ ...common, withAnswers: true }) });
      }
      if (formats.includes('tex')) {
        entries.push({
          name: `de-${code}.tex`,
          data: this.generateTex(exam.title, variant, { duration: exam.duration, code }),
        });
      }
      if (formats.includes('pdf')) {
        const r = await this.compileExamPdf(exam.title, variant, { duration: exam.duration, code });
        entries.push({ name: `de-${code}.pdf`, data: r.buffer });
      }
    }

    // ===== Excel: bảng đáp án các mã + đối chiếu với đề gốc =====
    const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI'];
    const first = keyByCode.get(codes[0]) || [];
    const header = ['Phần', 'Câu', ...codes.map((c) => `Mã ${c}`)];
    const rows: any[][] = [header];
    first.forEach((k0, idx) => {
      rows.push([
        ROMAN[k0.part - 1] || k0.part,
        k0.num,
        ...codes.map((c) => keyByCode.get(c)?.[idx]?.key ?? ''),
      ]);
    });
    const map: any[][] = [['Phần', 'Câu', ...codes.map((c) => `Mã ${c} → câu gốc`)]];
    first.forEach((k0, idx) => {
      map.push([
        ROMAN[k0.part - 1] || k0.part,
        k0.num,
        ...codes.map((c) => {
          const k = keyByCode.get(c)?.[idx];
          if (!k) return '';
          const it = exam.items[k.orig];
          const g = partOf.get(it) || 1;
          const posInPart = exam.items.filter((x) => (partOf.get(x) || 0) === g).indexOf(it) + 1;
          return `Câu ${posInPart}`;
        }),
      ]);
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Bảng đáp án');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(map), 'Đối chiếu đề gốc');
    entries.push({ name: 'bang-dap-an.xlsx', data: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer });

    return {
      buffer: buildZip(entries),
      filename: `tron-de-${safeFilename(exam.title)}-${codes[0]}-${codes[codes.length - 1]}.zip`,
    };
  }

  // Xuất bảng điểm đề thi (PDF qua LaTeX / Excel qua xlsx) — lọc theo lớp
  async exportResults(
    teacherId: string,
    examId: string,
    format: string,
    className?: string,
  ) {
    const data = await this.getResults(teacherId, examId, className);
    const statusLabel = (s: string) =>
      s === 'DUNG_HAN' ? 'Đúng hạn' : s === 'MUON' ? 'Nộp muộn' : 'Chưa nộp';

    const rows = data.attempts.map((a: any, i: number) => ({
      STT: i + 1,
      'Họ và tên': a.studentName,
      'Trường': a.school,
      'Lớp': a.className,
      'Điểm': a.score === null ? '—' : a.score,
      'Trạng thái': statusLabel(a.status),
    }));

    const st = data.stats;
    const classLabel = data.className ? ` — Lớp: ${data.className}` : '';
    const subtitle = `Đề: ${data.exam.title}${classLabel} — Tổng ${data.exam.totalScore} điểm — ${st.total} học sinh (Đã nộp: ${st.submitted}, Chưa nộp: ${st.notSubmitted})`;
    const baseName = safeFilename(
      `bang-diem-${data.exam.title}${data.className ? '-' + data.className : ''}`,
    );

    if (format === 'xlsx') {
      // Sheet 2: thống kê
      const statRows: Record<string, any>[] = [
        { 'Chỉ số': 'Số bài đã nộp', 'Giá trị': st.submitted },
        { 'Chỉ số': 'Chưa nộp', 'Giá trị': st.notSubmitted },
        { 'Chỉ số': 'Điểm trung bình', 'Giá trị': st.avg },
        { 'Chỉ số': 'Điểm trung vị', 'Giá trị': st.median },
        { 'Chỉ số': 'Độ lệch chuẩn', 'Giá trị': st.std },
        { 'Chỉ số': 'Tứ phân vị Q1 (25%)', 'Giá trị': st.q1 },
        { 'Chỉ số': 'Tứ phân vị Q2 (50%)', 'Giá trị': st.q2 },
        { 'Chỉ số': 'Tứ phân vị Q3 (75%)', 'Giá trị': st.q3 },
        { 'Chỉ số': 'Cao nhất', 'Giá trị': st.max },
        { 'Chỉ số': 'Thấp nhất', 'Giá trị': st.min },
      ];
      const distRows = st.distribution.map((d: any) => ({
        'Khoảng điểm': d.label,
        'Số học sinh': d.count,
      }));

      const ws1 = XLSX.utils.json_to_sheet(rows);
      const ws2 = XLSX.utils.json_to_sheet(statRows);
      const ws3 = XLSX.utils.json_to_sheet(distRows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws1, 'Bảng điểm');
      XLSX.utils.book_append_sheet(wb, ws2, 'Thống kê');
      XLSX.utils.book_append_sheet(wb, ws3, 'Phổ điểm');
      return {
        buffer: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer,
        filename: `${baseName}.xlsx`,
        contentType:
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    }

    // ===== PDF: thống kê + phổ điểm + bảng chi tiết =====
    const tex = [
      '\\documentclass[12pt,a4paper]{article}',
      '\\usepackage{vntex}',
      '\\usepackage{amsmath}',
      '\\usepackage{amssymb}',
      '\\usepackage{longtable}',
      '\\usepackage{geometry}',
      '\\geometry{margin=1.5cm}',
      '\\begin{document}',
      '\\begin{center}',
      '{\\Large\\bfseries BẢNG ĐIỂM BÀI THI} \\\\[4pt]',
      `\\textit{${escapeTex(subtitle)}}`,
      '\\end{center}',
      '\\vspace{6pt}',
      '\\section*{Thống kê}',
      '\\begin{tabular}{|l|c|l|c|}',
      '\\hline',
      `Số bài đã nộp & ${st.submitted} & Chưa nộp & ${st.notSubmitted} \\\\ \\hline`,
      `Điểm trung bình & ${st.avg} & Điểm trung vị & ${st.median} \\\\ \\hline`,
      `Độ lệch chuẩn & ${st.std} & Tứ phân vị Q1 & ${st.q1} \\\\ \\hline`,
      `Tứ phân vị Q2 & ${st.q2} & Tứ phân vị Q3 & ${st.q3} \\\\ \\hline`,
      `Cao nhất & ${st.max} & Thấp nhất & ${st.min} \\\\ \\hline`,
      '\\end{tabular}',
      '\\section*{Phổ điểm}',
      '\\begin{tabular}{|c|c|}',
      '\\hline',
      '\\textbf{Khoảng điểm} & \\textbf{Số học sinh} \\\\ \\hline',
      ...st.distribution.map(
        (d: any) => `${escapeTex(d.label)} & ${d.count} \\\\ \\hline`,
      ),
      '\\end{tabular}',
      '\\section*{Danh sách chi tiết}',
      '\\begin{longtable}{|c|p{4.6cm}|p{3.4cm}|c|c|c|}',
      '\\hline',
      '\\textbf{STT} & \\textbf{Họ và tên} & \\textbf{Trường} & \\textbf{Lớp} & \\textbf{Điểm} & \\textbf{Trạng thái} \\\\ \\hline',
      '\\endfirsthead',
      '\\hline',
      '\\textbf{STT} & \\textbf{Họ và tên} & \\textbf{Trường} & \\textbf{Lớp} & \\textbf{Điểm} & \\textbf{Trạng thái} \\\\ \\hline',
      '\\endhead',
      '\\hline',
      '\\endfoot',
      ...rows.map((r: any) =>
        [
          r.STT,
          r['Họ và tên'],
          r['Trường'],
          r['Lớp'],
          r['Điểm'],
          r['Trạng thái'],
        ]
          .map((c) => escapeTex(String(c)))
          .join(' & ') + ' \\\\ \\hline',
      ),
      '\\end{longtable}',
      '\\end{document}',
    ].join('\n');

    return {
      buffer: await this.compileRaw(tex),
      filename: `${baseName}.pdf`,
      contentType: 'application/pdf',
    };
  }

  // ============ TEMPLATE ĐỀ THI ============

  // Cập nhật meta của đề (title, công khai, template)
  // Đề gắn vào Đấu trường: chấm tự động hết được, và không đang giao cho lớp (tránh lộ đáp án)
  private async checkArenaExam(examId: string) {
    const [items, tasks, lessons] = await Promise.all([
      this.prisma.examItem.findMany({
        where: { examId },
        select: { order: true, question: { select: { type: true, answer: true } } },
        orderBy: { order: 'asc' },
      }),
      this.prisma.assignment.count({ where: { examId } }),
      this.prisma.lesson.count({ where: { examId } }),
    ]);
    if (!items.length) throw new BadRequestException('Đề chưa có câu nào');
    if (tasks || lessons) {
      throw new BadRequestException('Đề này đang giao trong khóa học. Tạo một bản sao rồi gắn bản sao vào Đấu trường.');
    }
    const bad = items.filter((i) => !hasAnswer(i.question)).map((i) => i.order);
    if (bad.length) {
      throw new BadRequestException(`Câu ${bad.slice(0, 8).join(', ')} là tự luận hoặc chưa có đáp án, không chấm tự động được.`);
    }
  }

  private cleanExamKind(k?: string): string {
    return ['PRACTICE_TSA', 'PRACTICE_HSA', 'TRIAL_SCHOOL', 'TRIAL_THPT'].includes(String(k)) || arenaKindLevel(k) ? String(k) : 'STANDARD';
  }

  // Các phần thi của đề luyện: [{ title, duration (phút), count (số câu) }] — tối đa 6 phần
  private cleanSections(v: any): { title: string; duration: number; count: number }[] | null {
    if (!Array.isArray(v)) return null;
    const out = v
      .slice(0, 6)
      .map((x: any) => ({
        title: String(x?.title || '').trim().slice(0, 80) || 'Phần thi',
        duration: Math.max(1, Math.min(600, Math.round(Number(x?.duration) || 0))),
        count: Math.max(0, Math.min(500, Math.round(Number(x?.count) || 0))),
      }))
      .filter((x) => x.count > 0);
    return out.length ? out : null;
  }

  async updateExam(
    teacherId: string,
    id: string,
    dto: {
      title?: string;
      published?: boolean;
      isTemplate?: boolean;
      folderId?: string | null;
      grade?: number | null;
      difficulty?: string | null;
      duration?: number | null;
      topicId?: string | null;
      examKind?: string;
      sections?: any;
      shuffleOnline?: boolean;
    },
  ) {
    const exam = await this.prisma.exam.findFirst({
      where: { id, teacherId },
    });
    if (!exam) throw new NotFoundException('Không tìm thấy đề thi');
    const data: any = {};
    if (typeof dto.title === 'string' && dto.title.trim()) {
      data.title = dto.title.trim();
    }
    if (typeof dto.published === 'boolean') {
      data.published = dto.published;
      data.status = dto.published ? 'PUBLISHED' : 'DRAFT';
    }
    if (typeof dto.shuffleOnline === 'boolean') data.shuffleOnline = dto.shuffleOnline;
    if (typeof dto.isTemplate === 'boolean') data.isTemplate = dto.isTemplate;
    if (dto.grade !== undefined) {
      data.grade = dto.grade === null ? null : Number(dto.grade);
    }
    if (dto.difficulty !== undefined) data.difficulty = dto.difficulty || null;
    if (dto.duration !== undefined) {
      data.duration = dto.duration === null ? 45 : Number(dto.duration) || 45;
    }
    if (dto.topicId !== undefined) data.topicId = dto.topicId || null;
    if (dto.examKind !== undefined) {
      data.examKind = this.cleanExamKind(dto.examKind);
      if (arenaKindLevel(data.examKind)) await this.checkArenaExam(id);
    }
    if (dto.sections !== undefined) data.sections = this.cleanSections(dto.sections) ?? null;
    if (dto.folderId !== undefined) {
      if (dto.folderId === null || dto.folderId === '') {
        data.folderId = null;
      } else {
        const folder = await this.prisma.examFolder.findFirst({
          where: { id: dto.folderId, teacherId },
        });
        if (!folder) throw new NotFoundException('Không tìm thấy thư mục');
        data.folderId = dto.folderId;
      }
    }
    return this.prisma.exam.update({ where: { id }, data });
  }

  // Tạo đề mới từ template (dùng lại ma trận, bốc câu hỏi mới)
  async createFromTemplate(
    teacherId: string,
    templateId: string,
    title: string,
  ) {
    const template = await this.prisma.exam.findFirst({
      where: { id: templateId, teacherId },
    });
    if (!template) throw new NotFoundException('Không tìm thấy template');
    return this.create(teacherId, {
      title: title || `${template.title} — bản mới`,
      grade: template.grade ?? undefined,
      difficulty: template.difficulty ?? undefined,
      duration: template.duration,
      published: false,
      matrix: template.matrix as any,
    });
  }

  // ============ XEM BÀI LÀM TỪNG HỌC SINH (GIÁO VIÊN) ============

  async reviewAttempt(teacherId: string, examId: string, attemptId: string) {
    const exam = await this.prisma.exam.findFirst({
      where: { id: examId, teacherId },
      include: {
        items: {
          include: { question: true },
          orderBy: { order: 'asc' },
        },
      },
    });
    if (!exam) throw new NotFoundException('Không tìm thấy đề thi');

    const attempt = await this.prisma.examAttempt.findFirst({
      where: { id: attemptId, examId },
      include: {
        student: {
          select: { id: true, fullName: true, studentCode: true, className: true },
        },
      },
    });
    if (!attempt) throw new NotFoundException('Không tìm thấy bài làm');

    const answers = (attempt.answers as any) || {};
    const results: any[] = [];
    for (const item of exam.items) {
      const q = item.question as any;
      const stuAns = answers[item.id];
      let correct: boolean | null;
      let earned: number | null;
      let aiScore: number | null = null;
      let aiFeedback: string | null = null;
      let pending = false;
      if (q.type === QuestionType.ESSAY) {
        const graded = stuAns && typeof stuAns === 'object';
        const text = graded ? stuAns.text : stuAns;
        const images = graded && Array.isArray(stuAns.images) ? stuAns.images : [];
        aiScore = graded ? stuAns.aiScore : null;
        aiFeedback = graded ? stuAns.aiFeedback : null;
        const finalScore = graded ? stuAns.finalScore : null;
        const finalComment = graded ? stuAns.finalComment : null;
        const displayScore =
          finalScore !== null && finalScore !== undefined ? finalScore : aiScore;
        pending = displayScore === null || displayScore === undefined;
        correct =
          !pending && displayScore !== null
            ? displayScore >= item.score * 0.5
            : null;
        earned = displayScore;
        results.push({
          itemId: item.id,
          order: item.order,
          type: q.type,
          content: q.content,
          options: q.options,
          correctAnswer: q.answer,
          studentAnswer: text ?? null,
          images,
          correct,
          earned,
          pending,
          aiFeedback,
          finalScore: graded ? stuAns.finalScore : null,
          finalComment: graded ? stuAns.finalComment : null,
          maxScore: item.score,
          solution: q.solution,
        });
        continue;
      }
      if (q.type === QuestionType.TRUE_FALSE) {
        const tf = this.tfFraction(q, stuAns, this.isTsa(exam));
        correct = tf.fraction === 1;
        earned = Math.round(item.score * tf.fraction * 100) / 100;
        results.push({
          itemId: item.id,
          order: item.order,
          type: q.type,
          content: q.content,
          options: q.options,
          correctAnswer: q.answer,
          studentAnswer: stuAns ?? null,
          correct,
          earned,
          tfDetail: tf,
          solution: q.solution,
        });
        continue;
      }
      correct = this.gradeQuestion(q, stuAns);
      earned = correct ? item.score : 0;
      results.push({
        itemId: item.id,
        order: item.order,
        type: q.type,
        content: q.content,
        options: q.options,
        correctAnswer: q.answer,
        studentAnswer: stuAns ?? null,
        correct,
        earned,
        solution: q.solution,
      });
    }

    const perPart = (attempt.perPart as any) || {};
    return {
      attemptId,
      examId,
      title: exam.title,
      totalScore: exam.totalScore,
      student: attempt.student,
      score: attempt.score,
      late: attempt.late,
      submittedAt: attempt.submittedAt,
      timeSpent: attempt.timeSpent,
      results,
      aiAnalysis: perPart.aiAnalysis || null,
    };
  }

  // ============ GV CHỐT ĐIỂM CÂU TỰ LUẬN TRONG ĐỀ THI ============

  async reviewEssay(
    teacherId: string,
    examId: string,
    attemptId: string,
    itemId: string,
    dto: { finalScore?: number; finalComment?: string },
  ) {
    const exam = await this.prisma.exam.findFirst({
      where: { id: examId, teacherId },
      include: { items: { where: { id: itemId } } },
    });
    if (!exam) throw new NotFoundException('Không tìm thấy đề thi');
    const item = exam.items[0];
    if (!item) throw new NotFoundException('Không tìm thấy câu hỏi');

    const attempt = await this.prisma.examAttempt.findFirst({
      where: { id: attemptId, examId },
    });
    if (!attempt) throw new NotFoundException('Không tìm thấy bài làm');

    const answers = (attempt.answers as any) || {};
    const ans = answers[itemId];
    if (!ans || typeof ans !== 'object') {
      throw new NotFoundException('Không tìm thấy câu trả lời của học sinh');
    }

    const finalScore = Math.round(
      Math.max(0, Math.min(item.score, Number(dto.finalScore) || 0)) * 100,
    ) / 100;
    const prevFinal = ans.finalScore;
    ans.finalScore = finalScore;
    ans.finalComment = dto.finalComment || null;
    answers[itemId] = ans;

    // Tính lại tổng điểm: trừ điểm đang tính cho câu này (GV đã chốt trước đó, nếu không thì điểm AI)
    const oldAiScore =
      typeof prevFinal === 'number' ? prevFinal : typeof ans.aiScore === 'number' ? ans.aiScore : 0;
    const newTotal = Math.round(
      ((attempt.score ?? 0) - oldAiScore + finalScore) * 100,
    ) / 100;

    await this.prisma.examAttempt.update({
      where: { id: attemptId },
      data: { answers: answers as any, score: newTotal },
    });

    await this.prisma.notification.create({
      data: {
        userId: attempt.studentId,
        title: '✅ Giáo viên đã chốt điểm câu tự luận',
        body: `Điểm: ${finalScore}/${item.score}. Xem nhận xét của thầy cô trong Lịch sử làm bài.`,
        link: '/student/attempts',
      },
    });

    return { finalScore, totalScore: newTotal };
  }

  // ============ GIAO BÀI HÀNG LOẠT ============

  // Giao 1 đề cho nhiều khóa học (tạo bài giảng BTVN trong từng khóa)
  async assignBulk(
    teacherId: string,
    examId: string,
    courseIds: string[],
    deadline?: string,
    title?: string,
  ) {
    const exam = await this.prisma.exam.findFirst({
      where: { id: examId, teacherId },
    });
    if (!exam) throw new NotFoundException('Không tìm thấy đề thi');

    const ids = [...new Set((courseIds || []).filter(Boolean))];
    if (!ids.length) throw new ForbiddenException('Chưa chọn khóa học nào');

    const courses = await this.prisma.course.findMany({
      where: { id: { in: ids }, teacherId },
    });
    if (courses.length !== ids.length) {
      throw new ForbiddenException('Có khóa học không thuộc quyền của bạn');
    }

    const results: any[] = [];
    for (const course of courses) {
      const order = await this.prisma.lesson.count({
        where: { courseId: course.id },
      });
      const lesson = await this.prisma.lesson.create({
        data: {
          courseId: course.id,
          title: (title || '').trim() || `BTVN: ${exam.title}`,
          examId,
          deadline: deadline ? new Date(deadline) : null,
          order,
        },
      });
      results.push({
        courseId: course.id,
        courseTitle: course.title,
        lessonId: lesson.id,
      });
    }

    return { created: results.length, results };
  }

  // ============ DASHBOARD HỌC SINH ============

  async studentDashboard(studentId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: studentId } });
    if (!user) throw new NotFoundException('Không tìm thấy học sinh');

    const now = new Date();

    // BTVN sắp đến hạn (bài giảng có deadline >= hiện tại, từ khóa học đã đăng ký)
    const upcomingLessons = await this.prisma.lesson.findMany({
      where: {
        deadline: { gte: now },
        course: { enrollments: { some: { studentId } } },
      },
      include: {
        course: { select: { title: true } },
        exam: { select: { id: true, title: true } },
      },
      orderBy: { deadline: 'asc' },
      take: 5,
    });

    // Hoạt động 14 ngày gần nhất (làm bài + hoàn thành bài giảng)
    const since = new Date(now.getTime() - 14 * 86400000);
    const [attempts, progresses] = await Promise.all([
      this.prisma.examAttempt.findMany({
        where: { studentId, submittedAt: { gte: since } },
        select: { submittedAt: true },
      }),
      this.prisma.lessonProgress.findMany({
        where: { studentId, updatedAt: { gte: since }, completed: true },
        select: { updatedAt: true },
      }),
    ]);
    const activeDays = new Set<string>();
    for (const a of attempts) {
      activeDays.add(a.submittedAt.toISOString().slice(0, 10));
    }
    for (const p of progresses) {
      activeDays.add(p.updatedAt.toISOString().slice(0, 10));
    }

    return {
      streakDays: user.streakDays ?? 0,
      xp: user.xp,
      level: user.level,
      upcoming: upcomingLessons.map((l) => ({
        lessonId: l.id,
        courseTitle: l.course.title,
        examId: l.exam?.id ?? null,
        examTitle: l.exam?.title ?? l.title,
        deadline: l.deadline,
      })),
      activeDays: [...activeDays].sort(),
    };
  }

  // Kỳ thi thử chưa tới giờ công bố điểm: học sinh chưa được thấy điểm, đáp án ở bất kỳ đâu
  private async scoreHeld(examId: string): Promise<Date | null> {
    const m = await this.prisma.mockSession.findUnique({ where: { examId }, select: { resultsAt: true } });
    return m && +m.resultsAt > Date.now() ? m.resultsAt : null;
  }

  // Lịch sử làm bài của học sinh
  async myAttempts(studentId: string, examId?: string) {
    const attempts = await this.prisma.examAttempt.findMany({
      where: {
        studentId,
        submittedAt: { not: null },
        ...(examId ? { examId } : {}),
        NOT: { mockEntry: { session: { resultsAt: { gt: new Date() } } } },
      },
      include: {
        exam: {
          select: {
            id: true,
            title: true,
            totalScore: true,
            duration: true,
            teacher: { select: { fullName: true } },
          },
        },
      },
      orderBy: { submittedAt: 'desc' },
      take: 50,
    });
    return attempts.map((a) => ({
      id: a.id,
      examId: a.examId,
      examTitle: a.exam?.title,
      teacherName: (a.exam as any)?.teacher?.fullName || '—',
      totalScore: a.exam?.totalScore ?? 0,
      score: a.score,
      passed:
        a.score !== null && a.exam ? a.score >= a.exam.totalScore * 0.5 : false,
      timeSpent: a.timeSpent,
      submittedAt: a.submittedAt,
    }));
  }

  // Chi tiết một lần làm bài (học sinh xem lại)
  async getAttemptDetail(
    studentId: string,
    examId: string,
    attemptId: string,
    opts?: { noMarkViewed?: boolean; asTeacher?: boolean },
  ) {
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      include: {
        items: {
          include: { question: true },
          orderBy: { order: 'asc' },
        },
      },
    });
    if (!exam) throw new NotFoundException('Không tìm thấy đề thi');

    const attempt = await this.prisma.examAttempt.findFirst({
      where: { id: attemptId, examId, studentId },
    });
    if (!attempt) throw new NotFoundException('Không tìm thấy bài làm');
    // Chưa nộp thì KHÔNG trả đáp án
    if (!attempt.submittedAt && !opts?.asTeacher) {
      throw new ForbiddenException('Nộp bài xong mới xem được đáp án');
    }
    if (!opts?.asTeacher && (await this.scoreHeld(examId))) {
      throw new ForbiddenException('Kỳ thi thử chưa tới giờ công bố điểm');
    }

    const answers = (attempt.answers as any) || {};
    let score = 0;
    const results: any[] = [];
    for (const item of exam.items) {
      const q = item.question as any;
      const stuAnsRaw = answers[item.id];

      if (q.type === QuestionType.ESSAY) {
        // Câu tự luận: dữ liệu trả về có thể là chuỗi (chưa chấm) hoặc object đã chấm
        const isObj = stuAnsRaw && typeof stuAnsRaw === 'object';
        const text = isObj ? stuAnsRaw.text : stuAnsRaw;
        const images = isObj && Array.isArray(stuAnsRaw.images) ? stuAnsRaw.images : [];
        const aiScore = isObj ? stuAnsRaw.aiScore : null;
        const finalScore = isObj ? stuAnsRaw.finalScore : null;
        const finalComment = isObj ? stuAnsRaw.finalComment : null;
        const displayScore = finalScore !== null && finalScore !== undefined ? finalScore : aiScore;
        if (displayScore !== null && displayScore !== undefined) score += displayScore;
        results.push({
          itemId: item.id,
          order: item.order,
          type: q.type,
          code: q.code || null,
          content: q.content,
          options: q.options,
          correctAnswer: q.answer,
          studentAnswer: text ?? null,
          images,
          correct:
            displayScore !== null && displayScore !== undefined
              ? displayScore >= item.score * 0.5
              : null,
          earned: displayScore,
          pending: displayScore === null || displayScore === undefined,
          aiFeedback: isObj ? stuAnsRaw.aiFeedback : null,
          finalScore: isObj ? stuAnsRaw.finalScore : null,
          finalComment: isObj ? stuAnsRaw.finalComment : null,
          maxScore: item.score,
          solution: q.solution,
        });
        continue;
      }

      if (q.type === QuestionType.TRUE_FALSE) {
        const tf = this.tfFraction(q, stuAnsRaw, this.isTsa(exam));
        const correct = tf.fraction === 1;
        const earned = Math.round(item.score * tf.fraction * 100) / 100;
        score += earned;
        results.push({
          maxScore: item.score,
          itemId: item.id,
          order: item.order,
          type: q.type,
          code: q.code || null,
          content: q.content,
          options: q.options,
          correctAnswer: q.answer,
          studentAnswer: stuAnsRaw ?? null,
          correct,
          earned,
          tfDetail: tf,
          solution: q.solution,
        });
        continue;
      }

      const correct = this.gradeQuestion(q, stuAnsRaw);
      const earned = correct ? item.score : 0;
      score += earned;
      results.push({
        maxScore: item.score,
        itemId: item.id,
        order: item.order,
        type: q.type,
        code: q.code || null,
        content: q.content,
        options: q.options,
        correctAnswer: q.answer,
        studentAnswer: stuAnsRaw ?? null,
        correct,
        earned,
        solution: q.solution,
      });
    }

    // Phân tích AI điểm mạnh/yếu (nếu đã chạy xong ở nền)
    const perPart = (attempt.perPart as any) || {};
    const aiAnalysis = perPart.aiAnalysis || null;

    // ===== CỔNG HIỂN THỊ ĐÁP ÁN (Canvas show_correct_answers) =====
    let viewable = opts?.asTeacher ? true : this.canViewAnswers(exam, attempt, false);
    if (viewable && !opts?.asTeacher && (await this.lockedByMinScore(examId, studentId, score))) {
      viewable = false;
    }
    if (!viewable) {
      this.stripAnswers(results);
    } else if (exam.oneTimeResults && !attempt.resultsViewedAt && !opts?.noMarkViewed) {
      // Đánh dấu đã xem 1 lần — lần sau sẽ bị khóa
      this.prisma.examAttempt
        .update({
          where: { id: attemptId },
          data: { resultsViewedAt: new Date() },
        })
        .catch(() => {});
    }

    return {
      attemptId,
      examId,
      title: exam.title,
      totalScore: exam.totalScore,
      score: Math.round(score * 100) / 100,
      submittedAt: attempt.submittedAt,
      timeSpent: attempt.timeSpent,
      results,
      aiAnalysis,
      answersVisible: viewable,
    };
  }

  // GIÁO VIÊN xem chi tiết bài làm của học sinh trong 1 lần thi (để chấm tự luận)
  // Chủ đề thi HOẶC trợ giảng của khóa học có bài tập gắn đề này
  private async hasExamAccess(examId: string, userId: string): Promise<boolean> {
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      select: { teacherId: true },
    });
    if (!exam) return false;
    if (exam.teacherId === userId) return true;
    const assistant = await this.prisma.courseAssistant.findFirst({
      where: {
        userId,
        course: { assignments: { some: { examId } } },
      },
    });
    return !!assistant;
  }

  async getAttemptDetailForTeacher(
    teacherId: string,
    examId: string,
    attemptId: string,
  ) {
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      include: {
        items: {
          include: { question: true },
          orderBy: { order: 'asc' },
        },
      },
    });
    if (!exam) throw new NotFoundException('Không tìm thấy đề thi');
    if (!(await this.hasExamAccess(examId, teacherId))) {
      throw new ForbiddenException('Bạn không có quyền truy cập đề thi này');
    }
    const attempt = await this.prisma.examAttempt.findFirst({
      where: { id: attemptId, examId },
    });
    if (!attempt) throw new NotFoundException('Không tìm thấy bài làm');

    const answers = (attempt.answers as any) || {};
    let mcqScore = 0;
    let essayMax = 0;
    const results: any[] = [];
    for (const item of exam.items) {
      const q = item.question as any;
      const stuAnsRaw = answers[item.id];

      if (q.type === QuestionType.ESSAY) {
        essayMax += item.score || 0;
        const isObj = stuAnsRaw && typeof stuAnsRaw === 'object';
        const text = isObj ? stuAnsRaw.text : stuAnsRaw;
        const images = isObj && Array.isArray(stuAnsRaw.images) ? stuAnsRaw.images : [];
        const aiScore = isObj ? stuAnsRaw.aiScore : null;
        const finalScore = isObj ? stuAnsRaw.finalScore : null;
        const displayScore =
          finalScore !== null && finalScore !== undefined ? finalScore : aiScore;
        results.push({
          itemId: item.id,
          order: item.order,
          type: q.type,
          code: q.code || null,
          content: q.content,
          studentText: text ?? null,
          images,
          aiScore: displayScore ?? null,
          aiFeedback: isObj ? stuAnsRaw.aiFeedback : null,
          maxScore: item.score,
          solution: q.solution,
        });
        continue;
      }

      if (q.type === QuestionType.TRUE_FALSE) {
        const tf = this.tfFraction(q, stuAnsRaw, this.isTsa(exam));
        const earned = Math.round(item.score * tf.fraction * 100) / 100;
        mcqScore += earned;
        results.push({
          itemId: item.id,
          order: item.order,
          type: q.type,
          code: q.code || null,
          content: q.content,
          options: q.options,
          correctAnswer: q.answer,
          studentAnswer: stuAnsRaw ?? null,
          correct: tf.fraction === 1,
          earned,
          solution: q.solution,
        });
        continue;
      }

      const correct = this.gradeQuestion(q, stuAnsRaw);
      const earned = correct ? item.score : 0;
      mcqScore += earned;
      results.push({
        itemId: item.id,
        order: item.order,
        type: q.type,
        code: q.code || null,
        content: q.content,
        options: q.options,
        correctAnswer: q.answer,
        studentAnswer: stuAnsRaw ?? null,
        correct,
        earned,
        solution: q.solution,
      });
    }

    return {
      examId,
      examTitle: exam.title,
      totalScore: exam.totalScore,
      attemptId: attempt.id,
      attemptScore: attempt.score,
      rawScore: attempt.rawScore,
      fudgePoints: attempt.fudgePoints ?? 0,
      penaltyPoints: attempt.penaltyPoints ?? 0,
      submittedAt: attempt.submittedAt,
      mcqScore: Math.round(mcqScore * 100) / 100,
      essayMaxScore: Math.round(essayMax * 100) / 100,
      results,
      studentId: attempt.studentId,
    };
  }

  // ============ SINH MÃ .tex (ex_test) ============

  /**
   * Sinh mã .tex của đề theo gói ex_test.
   * - forCompile: dùng bộ gói chung lumimath (nhanh, chỉ có trên server); file TẢI VỀ dùng
   *   danh sách gói chuẩn (máy giáo viên không có lumimath).
   * - Mỗi PHẦN có tiêu đề + điểm; đánh số câu LẠI TỪ 1 ở mỗi phần (chuẩn đề 2025) hoặc liên tục.
   * - Câu Đúng/Sai: ý đúng đánh dấu \True (ex_test); \TrueTF/\FalseTF là lệnh in nhãn, KHÔNG dùng.
   */
  generateTex(examTitle: string, items: any[], opts: ExamTexOptions = {}): string {
    const numbering = opts.numbering || 'part';
    const lines: string[] = [];
    if (opts.forCompile) lines.push(...articleHead('12pt'));
    else {
      lines.push('\\documentclass[12pt,a4paper]{article}');
      lines.push(...LEGACY_PACKAGES);
    }
    // Lề A4 gọn (không xung đột nếu gói chung đã nạp geometry)
    lines.push('\\makeatletter');
    lines.push(
      '\\@ifpackageloaded{geometry}{\\geometry{a4paper,top=1.5cm,bottom=1.6cm,left=1.8cm,right=1.5cm}}{\\usepackage[a4paper,top=1.5cm,bottom=1.6cm,left=1.8cm,right=1.5cm]{geometry}}',
    );
    lines.push('\\makeatother');
    // Đề có câu dạng TSA (kéo thả, Đ/S nhiều ý, chọn nhiều, ô trống) → thêm lệnh dự phòng
    if (items.some((it: any) => it?.question && needsTsaDefs(it.question))) lines.push(...TSA_TEX_DEFS);
    lines.push('\\begin{document}');

    if (opts.header !== false) {
      const dur = opts.duration ?? 45;
      lines.push('\\begin{center}');
      lines.push('{\\large\\bfseries ' + this.escapeLatex(examTitle) + '}\\\\[3pt]');
      if (dur > 0) {
        lines.push(`\\textit{Thời gian làm bài: ${dur} phút, không kể thời gian phát đề}`);
      }
      lines.push('\\end{center}');
      lines.push(
        '\\noindent Họ và tên: \\makebox[7.5cm]{\\dotfill}\\hfill Số báo danh: \\makebox[3.2cm]{\\dotfill}' +
          (opts.code ? '\\hfill\\fbox{\\textbf{Mã đề: ' + this.escapeLatex(opts.code) + '}}' : ''),
      );
      lines.push('\\par\\noindent\\rule{\\linewidth}{0.4pt}');
    } else {
      lines.push('\\begin{center}{\\large\\bfseries ' + this.escapeLatex(examTitle) + '}\\end{center}');
    }
    lines.push('');

    // Gom các câu LIÊN TIẾP cùng phần
    const groups: { part: number; items: any[] }[] = [];
    for (const it of items) {
      const g = groups[groups.length - 1];
      if (g && g.part === it.part) g.items.push(it);
      else groups.push({ part: it.part, items: [it] });
    }
    const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];
    let runFrom = 1;
    groups.forEach((g, gi) => {
      const type = g.items[0]?.question?.type;
      const n = g.items.length;
      const from = numbering === 'part' ? 1 : runFrom;
      const to = from + n - 1;
      runFrom += n;
      if (opts.partHeadings !== false) {
        const score =
          Math.round(g.items.reduce((t: number, it: any) => t + (Number(it.score) || 0), 0) * 100) / 100;
        const scoreTxt = score > 0 ? ` (${String(score).replace('.', ',')} điểm)` : '';
        lines.push(
          `\\par\\medskip\\noindent\\textbf{PHẦN ${ROMAN[gi] || gi + 1}.${scoreTxt}} ` +
            partInstruction(type, from, to),
        );
        lines.push('\\par\\smallskip');
      } else {
        lines.push(`% ===== PHAN ${gi + 1} =====`);
      }
      if (numbering === 'part') lines.push('\\setcounter{ex}{0}');

      for (const item of g.items) {
        const q = item.question;
        lines.push('\\begin{ex}');
        if (needsTsaDefs(q)) lines.push('\\setcounter{lmo}{0}');
        const hasBlanks = /\\(otraloi|oktha)(?![a-zA-Z@])/.test(String(q.content || ''));
        if ((q.type as string) === 'DRAG_DROP' && Array.isArray(q.options)) {
          // Kéo thả (TSA): dải thẻ + nội dung có ô \oktha{đáp án}
          lines.push('\\phuongankeotha' + q.options.map((o: any) => '{' + this.sanitizeTexContent(o.text) + '}').join(''));
          const ansTexts = (Array.isArray(q.answer) ? q.answer : []).map(
            (id: any) => q.options.find((o: any) => String(o.id) === String(id))?.text ?? '',
          );
          lines.push(this.sanitizeTexContent(fillBlanks(q.content, ansTexts)));
        } else if (q.type === QuestionType.SHORT_ANSWER && hasBlanks) {
          // Trả lời ngắn có ô trong câu (TSA): đáp án nằm ngay trong ô \otraloi{..}
          const ans = Array.isArray(q.answer) ? q.answer.map(String) : [String(q.answer ?? '')];
          lines.push(this.sanitizeTexContent(fillBlanks(q.content, ans)));
        } else {
          lines.push(this.sanitizeTexContent(q.content));
        }
        if (q.type === QuestionType.MCQ && Array.isArray(q.options)) {
          lines.push('\\choice');
          for (const opt of q.options) {
            const correct = opt.id === q.answer;
            lines.push('{' + (correct ? '\\True ' : '') + this.sanitizeTexContent(opt.text) + '}');
          }
        } else if (q.type === QuestionType.TRUE_FALSE && Array.isArray(q.options) && q.options.length !== 4) {
          // Đúng/Sai số ý khác 4 (đề TSA) → \choiceDS của template TSA
          lines.push('\\choiceDS');
          for (const opt of q.options) {
            const isTrue = q.answer && typeof q.answer === 'object' && q.answer[opt.id] === true;
            lines.push('{' + (isTrue ? '\\True ' : '') + this.sanitizeTexContent(opt.text) + '}');
          }
        } else if (q.type === QuestionType.MULTI_ANSWER && Array.isArray(q.options)) {
          const right = Array.isArray(q.answer) ? q.answer.map(String) : [];
          lines.push('\\choiceM');
          for (const opt of q.options) {
            lines.push('{' + (right.includes(String(opt.id)) ? '\\True ' : '') + this.sanitizeTexContent(opt.text) + '}');
          }
        } else if (q.type === QuestionType.TRUE_FALSE && Array.isArray(q.options)) {
          lines.push('\\choiceTF');
          for (const opt of q.options) {
            const isTrue = q.answer && typeof q.answer === 'object' && q.answer[opt.id] === true;
            lines.push('{' + (isTrue ? '\\True ' : '') + this.sanitizeTexContent(opt.text) + '}');
          }
        } else if (q.type === QuestionType.SHORT_ANSWER && !hasBlanks) {
          const ans = typeof q.answer === 'string' ? q.answer : JSON.stringify(q.answer ?? '');
          lines.push('\\shortans{' + this.sanitizeTexContent(ans) + '}');
        }
        if (q.solution && opts.withSolutions !== false) {
          lines.push('\\loigiai{' + this.sanitizeTexContent(q.solution) + '}');
        }
        lines.push('\\end{ex}');
        lines.push('');
      }
    });

    lines.push('\\end{document}');
    return lines.join('\n');
  }

  /** Sinh .tex mới nhất của đề từ dữ liệu hiện tại (không dùng bản lưu cũ) */
  async buildExamTex(
    teacherId: string,
    id: string,
    opts: ExamTexOptions = {},
  ): Promise<{ tex: string; exam: any }> {
    const exam = await this.prisma.exam.findFirst({
      where: { id, teacherId },
      include: { items: { include: { question: true }, orderBy: { order: 'asc' } } },
    });
    if (!exam) throw new NotFoundException('Không tìm thấy đề thi');
    if (!exam.items.length) throw new BadRequestException('Đề chưa có câu hỏi nào');
    const tex = this.generateTex(exam.title, exam.items, { duration: exam.duration, ...opts });
    return { tex, exam };
  }

  // Sinh .tex cho phiếu học tập (dùng chung cấu trúc ex_test)
  worksheetTex(title: string, items: any[]): string {
    return this.generateTex(title, items, {
      header: false,
      partHeadings: false,
      numbering: 'continuous',
      duration: 0,
    });
  }

  // Chuẩn hóa nội dung trước khi biên dịch PDF: eqnarray* không an toàn trong ex_test → align*
  private sanitizeTexContent(s: string): string {
    // "10%" (thiếu \) → LaTeX coi % là chú thích, âm thầm nuốt phần còn lại của dòng
    let tex = String(s || '').replace(/(\d\s?)(?<!\\)%/g, '$1\\%').replace(
      /\\begin\{eqnarray\*?\}([\s\S]*?)\\end\{eqnarray\*?\}/g,
      (m: string, inner: string) =>
        `\\begin{align*}${inner.replace(/&&/g, '&')}\\end{align*}`,
    );

    // Tự bọc các môi trường toán "trần" (chưa nằm trong $...$ / $$...$$ / \[...\])
    // bằng \[...\] để tránh lỗi "Missing $ inserted" (vd: \begin{cases} nằm ngoài toán)
    const MATH_ENVS =
      'cases|aligned|alignedat|array|matrix|pmatrix|bmatrix|Bmatrix|vmatrix|Vmatrix|gathered|split|align\\*?|alignat\\*?|gather\\*?|multline\\*?';
    tex = tex.replace(
      new RegExp(
        '(\\$\\$|\\$|\\\\\\[|\\\\\\()?\\s*\\\\begin\\{(' + MATH_ENVS + ')\\}([\\s\\S]*?)\\\\end\\{\\2\\}',
        'g',
      ),
      (m: string, delim: string | undefined, env: string, inner: string, offset: number, whole: string) => {
        if (delim) return m; // đã có ký tự mở toán → giữ nguyên
        // Đã nằm TRONG công thức (vd. "$f(x)=\\begin{cases}...$") → giữ nguyên, bọc thêm \\[ sẽ lỗi
        if (insideMath(whole, offset)) return m;
        return `\\[\\begin{${env}}${inner}\\end{${env}}\\]`;
      },
    );

    return this.balanceMath(tex);
  }

  // Cân bằng các cấu trúc toán bị thiếu dấu đóng (lỗi "Missing $ inserted")
  // - \heva{...} thiếu '}' → bổ sung '}'
  // - số dấu $ lẻ → bổ sung '$' ở cuối
  private balanceMath(s: string): string {
    let tex = String(s || '');

    const hasUnbalancedHeva = (str: string): boolean => {
      let i = 0;
      const token = '\\heva{';
      while (true) {
        const idx = str.indexOf(token, i);
        if (idx === -1) return false;
        let depth = 0;
        let j = idx + token.length - 1;
        for (; j < str.length; j++) {
          if (str[j] === '\\') {
            j++;
            continue;
          }
          if (str[j] === '{') depth++;
          else if (str[j] === '}') {
            depth--;
            if (depth === 0) break;
          }
        }
        if (j >= str.length) return true;
        i = j + 1;
      }
    };

    if (hasUnbalancedHeva(tex)) tex += '}';

    // Đếm số $ chưa escape (bỏ qua \$)
    const dollars = (tex.match(/(?<!\\)\$/g) || []).length;
    if (dollars % 2 === 1) tex += '$';

    return tex;
  }

  private escapeLatex(s: string): string {
    return (s || '')
      .replace(/\\/g, '\\textbackslash{}')
      .replace(/_/g, '\\_')
      .replace(/&/g, '\\&')
      .replace(/%/g, '\\%')
      .replace(/#/g, '\\#');
  }

  // ============ THI ONLINE (học sinh) ============

  async listAvailableForStudent(studentId: string, grade?: number) {
    // Đề Đấu trường chỉ làm trong Đấu trường, đề TSA/HSA chỉ làm trong Phòng luyện đề.
    // Thi thử online chia hai mục theo examKind: TRIAL_SCHOOL (đề trường, sở) và TRIAL_THPT (thi thử tốt nghiệp)
    const where: any = {
      status: 'PUBLISHED',
      archivedAt: null,
      NOT: [{ examKind: { startsWith: 'ARENA_' } }, { examKind: { startsWith: 'PRACTICE_' } }],
    };
    if (grade) where.grade = grade;

    const exams = await this.prisma.exam.findMany({
      where,
      include: {
        teacher: { select: { id: true, fullName: true, school: true } },
        _count: { select: { items: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    // Kèm số lần ĐÃ NỘP + có bài đang làm dở không (đếm bằng groupBy, không tải từng bài)
    const ids = exams.map((e) => e.id);
    const [submitted, inProgress] = ids.length
      ? await Promise.all([
          this.prisma.examAttempt.groupBy({
            by: ['examId'],
            where: { studentId, examId: { in: ids }, submittedAt: { not: null } },
            _count: { _all: true },
          }),
          this.prisma.examAttempt.groupBy({
            by: ['examId'],
            where: { studentId, examId: { in: ids }, submittedAt: null },
            _count: { _all: true },
          }),
        ])
      : [[], []];
    const countByExam: Record<string, number> = {};
    for (const g of submitted) countByExam[g.examId] = g._count._all;
    const openByExam = new Set(inProgress.map((g) => g.examId));

    // KHÔNG trả texSource/matrix: đó là mã nguồn đề CÓ ĐÁP ÁN
    return exams.map(({ texSource: _tex, matrix: _mx, pdfUrl: _pdf, ...e }) => ({
      ...e,
      maxAttempts: e.maxAttempts ?? 3, // cùng mặc định với lúc bắt đầu thi
      myAttempts: countByExam[e.id] || 0,
      inProgress: openByExam.has(e.id),
    }));
  }

  // Phòng luyện đề: danh sách đề theo loại kỳ thi (PRACTICE_TSA / PRACTICE_HSA)
  async listPracticeRoom(studentId: string, examKind: string) {
    const kind = ['PRACTICE_TSA', 'PRACTICE_HSA'].includes(examKind)
      ? examKind
      : 'PRACTICE_TSA';
    const exams = await this.prisma.exam.findMany({
      // Đề "đã xuất bản" có thể chỉ ghi ở status (đề tạo từ nhập .tex / ma trận) → nhận cả hai
      where: { OR: [{ published: true }, { status: 'PUBLISHED' }], examKind: kind, archivedAt: null },
      include: {
        teacher: { select: { id: true, fullName: true } },
        _count: { select: { items: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    // Xếp theo số trong tên ("Đề TSA Đề 2" trước "Đề TSA Đề 10"), đề không có số xếp sau
    const num = (t: string) => {
      const m = /(\d+)\s*$/.exec(t || '');
      return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
    };
    exams.sort((x, y) => num(x.title) - num(y.title) || x.title.localeCompare(y.title, 'vi'));
    const attempts = await this.prisma.examAttempt.findMany({
      where: { studentId, examId: { in: exams.map((e) => e.id) } },
      orderBy: { startedAt: 'asc' },
    });
    const done: Record<string, { best: number; last: number; count: number }> = {};
    const open = new Set<string>();
    for (const a of attempts) {
      if (!a.submittedAt) {
        open.add(a.examId); // lượt đang làm dở
        continue;
      }
      const s = a.score ?? 0;
      const d = done[a.examId] || { best: s, last: s, count: 0 };
      d.best = Math.max(d.best, s);
      d.last = s;
      d.count += 1;
      done[a.examId] = d;
    }
    return exams.map((e) => ({
      id: e.id,
      title: e.title,
      description: e.description,
      duration: e.duration,
      totalScore: e.totalScore,
      sections: e.sections,
      questionCount: e._count?.items ?? 0,
      bestScore: done[e.id]?.best ?? null,
      lastScore: done[e.id]?.last ?? null,
      attempts: done[e.id]?.count ?? 0,
      inProgress: open.has(e.id),
    }));
  }

  // ===== Phòng luyện đề: tiến bộ + thống kê của học sinh =====
  private practiceKind(examKind: string) {
    return ['PRACTICE_TSA', 'PRACTICE_HSA', 'PRACTICE_THPT'].includes(examKind)
      ? examKind
      : 'PRACTICE_TSA';
  }

  async practiceProgress(studentId: string, examKind: string) {
    const kind = this.practiceKind(examKind);
    const exams = await this.prisma.exam.findMany({
      where: { OR: [{ published: true }, { status: 'PUBLISHED' }], examKind: kind, archivedAt: null },
      select: {
        id: true,
        title: true,
        totalScore: true,
        examKind: true,
        items: {
          select: {
            id: true,
            question: {
              select: { type: true, answer: true, options: true, topic: { select: { name: true } } },
            },
          },
        },
      },
    });
    const byId = new Map(exams.map((e) => [e.id, e]));
    const attempts = await this.prisma.examAttempt.findMany({
      where: { studentId, submittedAt: { not: null }, examId: { in: exams.map((e) => e.id) } },
      orderBy: { submittedAt: 'asc' },
    });

    const history = attempts.map((a) => {
      const e = byId.get(a.examId)!;
      const total = e.totalScore || 0;
      return {
        attemptId: a.id,
        examId: a.examId,
        title: e.title,
        score: a.score ?? 0,
        totalScore: total,
        pct: total ? Math.round(((a.score ?? 0) / total) * 1000) / 10 : 0,
        submittedAt: a.submittedAt,
        timeSpent: a.timeSpent,
      };
    });

    // Thống kê theo dạng câu / chuyên đề: lấy lượt làm GẦN NHẤT của mỗi đề
    const latest = new Map<string, (typeof attempts)[number]>();
    for (const a of attempts) latest.set(a.examId, a);
    const typeStat: Record<string, { total: number; correct: number; blank: number }> = {};
    const topicStat: Record<string, { total: number; correct: number; blank: number }> = {};
    for (const [examId, a] of latest) {
      const e = byId.get(examId)!;
      const answers = (a.answers as any) || {};
      for (const it of e.items) {
        const q: any = it.question;
        if (!q || q.type === QuestionType.ESSAY) continue;
        const raw = answers[it.id];
        const blank =
          raw == null ||
          raw === '' ||
          (Array.isArray(raw) && raw.every((x: any) => x == null || x === '')) ||
          (typeof raw === 'object' && !Array.isArray(raw) && Object.keys(raw).length === 0);
        const right =
          !blank &&
          (q.type === QuestionType.TRUE_FALSE
            ? this.tfFraction(q, raw, e.examKind === 'PRACTICE_TSA').fraction === 1
            : this.gradeQuestion(q, raw));
        const add = (m: typeof typeStat, key: string) => {
          const r = (m[key] = m[key] || { total: 0, correct: 0, blank: 0 });
          r.total++;
          if (right) r.correct++;
          if (blank) r.blank++;
        };
        add(typeStat, String(q.type));
        if (q.topic?.name) add(topicStat, q.topic.name);
      }
    }
    const toList = (m: typeof typeStat, keyName: 'type' | 'topic') =>
      Object.entries(m)
        .map(([k, v]) => ({
          [keyName]: k,
          ...v,
          pct: v.total ? Math.round((v.correct / v.total) * 1000) / 10 : 0,
        }))
        .sort((x: any, y: any) => x.pct - y.pct);

    const bestByExam: Record<string, number> = {};
    for (const h of history) bestByExam[h.examId] = Math.max(bestByExam[h.examId] ?? 0, h.pct);
    const bests = Object.values(bestByExam);
    return {
      summary: {
        examsTotal: exams.length,
        examsDone: bests.length,
        attempts: history.length,
        avgBestPct: bests.length ? Math.round((bests.reduce((x, y) => x + y, 0) / bests.length) * 10) / 10 : null,
        bestPct: bests.length ? Math.max(...bests) : null,
        totalMinutes: Math.round(history.reduce((x, h) => x + (h.timeSpent || 0), 0) / 60),
      },
      history,
      byType: toList(typeStat, 'type'),
      byTopic: toList(topicStat, 'topic'),
    };
  }

  // Tên hiển thị trong bảng xếp hạng: người khác chỉ hiện "Họ + chữ cái đệm + tên" (VD Nguyễn V. An)
  private rankName(fullName: string, isMe: boolean) {
    return isMe ? String(fullName || '').trim() || 'Học sinh' : shortName(fullName);
  }

  // Bảng xếp hạng lớp: các bạn học cùng khóa học với tôi. examId có → xếp theo điểm đề đó; không có → theo điểm cao nhất trung bình
  async practiceLeaderboard(studentId: string, examKind: string, examId?: string) {
    const kind = this.practiceKind(examKind);
    const mine = await this.prisma.enrollment.findMany({ where: { studentId }, select: { courseId: true } });
    const mates = mine.length
      ? await this.prisma.enrollment.findMany({
          where: { courseId: { in: mine.map((m) => m.courseId) } },
          select: { studentId: true },
        })
      : [];
    const ids = Array.from(new Set([studentId, ...mates.map((m) => m.studentId)]));
    const exams = await this.prisma.exam.findMany({
      where: {
        OR: [{ published: true }, { status: 'PUBLISHED' }],
        examKind: kind,
        archivedAt: null,
        ...(examId ? { id: examId } : {}),
      },
      select: { id: true, title: true, totalScore: true },
    });
    const byId = new Map(exams.map((e) => [e.id, e]));
    const attempts = await this.prisma.examAttempt.findMany({
      where: { studentId: { in: ids }, submittedAt: { not: null }, examId: { in: exams.map((e) => e.id) } },
      select: { studentId: true, examId: true, score: true, timeSpent: true },
    });
    // điểm cao nhất của mỗi (học sinh, đề)
    const best = new Map<string, { pct: number; score: number; time: number }>();
    for (const a of attempts) {
      const e = byId.get(a.examId)!;
      const pct = e.totalScore ? ((a.score ?? 0) / e.totalScore) * 100 : 0;
      const k = a.studentId + '|' + a.examId;
      const cur = best.get(k);
      const t = a.timeSpent ?? 0;
      if (!cur || pct > cur.pct || (pct === cur.pct && t < cur.time)) best.set(k, { pct, score: a.score ?? 0, time: t });
    }
    const per: Record<string, { pcts: number[]; score: number; time: number }> = {};
    for (const [k, v] of best) {
      const sid = k.split('|')[0];
      const r = (per[sid] = per[sid] || { pcts: [], score: 0, time: 0 });
      r.pcts.push(v.pct);
      r.score = v.score;
      r.time = v.time;
    }
    const users = await this.prisma.user.findMany({
      where: { id: { in: Object.keys(per) } },
      select: { id: true, fullName: true },
    });
    const nameOf = new Map(users.map((u) => [u.id, u.fullName]));
    const rows = Object.entries(per)
      .map(([sid, r]) => ({
        studentId: sid,
        pct: Math.round((r.pcts.reduce((x, y) => x + y, 0) / r.pcts.length) * 10) / 10,
        score: r.score,
        time: r.time,
        examsDone: r.pcts.length,
      }))
      .sort((x, y) => y.pct - x.pct || y.examsDone - x.examsDone || x.time - y.time);
    const ranked = rows.map((r, i) => ({
      rank: i + 1,
      name: this.rankName(nameOf.get(r.studentId) || '', r.studentId === studentId),
      isMe: r.studentId === studentId,
      pct: r.pct,
      score: r.score,
      examsDone: r.examsDone,
      timeSpent: r.time,
    }));
    const top = ranked.slice(0, 10);
    const me = ranked.find((r) => r.isMe) || null;
    return {
      scope: examId ? 'exam' : 'all',
      examTitle: examId ? exams[0]?.title ?? null : null,
      totalScore: examId ? exams[0]?.totalScore ?? null : null,
      classmates: ids.length,
      participants: ranked.length,
      top,
      me: me && !top.some((r) => r.isMe) ? me : null,
    };
  }

  // Họ tên + mã thí sinh hiển thị ở thanh trên phòng thi (mã = 8 ký tự cuối mã tài khoản)
  private async candidateInfo(studentId: string) {
    const u = await this.prisma.user.findUnique({
      where: { id: studentId },
      select: { fullName: true },
    });
    return { name: u?.fullName || 'Thí sinh', code: studentId.slice(-8).toUpperCase() };
  }

  private arenaOver(match?: { deadline: Date } | null) {
    return !!match && Date.now() > +match.deadline + GRACE_SECONDS * 1000;
  }

  // Học sinh chỉ mở được đề đã công khai, hoặc đề nằm trong khóa học của mình
  private async canTakeExam(exam: any, studentId: string): Promise<boolean> {
    if (exam.published || exam.status === 'PUBLISHED' || exam.source === 'PRACTICE') return true;
    const inMyCourse = { examId: exam.id, course: { enrollments: { some: { studentId } } } };
    const [a, l] = await Promise.all([
      this.prisma.assignment.count({ where: inMyCourse }),
      this.prisma.lesson.count({ where: inMyCourse }),
    ]);
    return a + l > 0;
  }

  /** Tỉ lệ điểm của một câu theo thang THPT (câu đúng/sai chia bậc). */
  answerFraction(q: any, ans: any): number {
    return q.type === QuestionType.TRUE_FALSE ? this.tfFraction(q, ans).fraction : this.gradeQuestion(q, ans) ? 1 : 0;
  }

  // Thầy cô sửa đáp án và chấm lại → điểm tích lũy Đấu trường tính lại theo điểm mới
  private async refreshArenaExp(examId: string) {
    const list = await this.prisma.arenaMatch.findMany({
      where: { examId, finishedAt: { not: null } },
      include: { attempt: { select: { score: true } }, exam: { select: { totalScore: true } } },
    });
    for (const m of list) {
      const lv = levelOf(m.level);
      if (!lv || m.attempt?.score == null) continue;
      const max = m.exam?.totalScore || m.maxScore || 0;
      if (m.score === m.attempt.score && m.maxScore === max) continue;
      const exp = m.counted ? arenaExp(lv, m.attempt.score, max, m.minutes, m.seconds || 0).exp : 0;
      await this.prisma.arenaMatch.update({ where: { id: m.id }, data: { score: m.attempt.score, maxScore: max, exp } });
    }
  }

  async startAttempt(examId: string, studentId: string, device?: string) {
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      include: {
        items: {
          include: { question: true },
          orderBy: { order: 'asc' },
        },
      },
    });
    if (!exam) throw new NotFoundException('Không tìm thấy đề thi');
    if (exam.archivedAt) {
      throw new ForbiddenException('Đề này đã được giáo viên lưu trữ, không làm bài được nữa');
    }

    // Giới hạn số lần thi (0 = vô hạn)
    const maxAttempts = ['ARENA', 'MOCK'].includes(exam.source || '') || arenaKindLevel(exam.examKind) ? 0 : (exam.maxAttempts ?? 3);
    const usedAttempts = await this.prisma.examAttempt.count({
      where: { examId, studentId, submittedAt: { not: null } },
    });
    if (maxAttempts > 0 && usedAttempts >= maxAttempts) {
      throw new ForbiddenException(
        `Bạn đã làm bài thi này ${usedAttempts}/${maxAttempts} lần. Không thể làm thêm.`,
      );
    }

    // RESUME: nếu đang làm dở → trả lại bài dở (đáp án đã lưu)
    const existing = await this.prisma.examAttempt.findFirst({
      where: { examId, studentId, submittedAt: null },
      orderBy: { startedAt: 'desc' },
      include: { arenaMatch: true, mockEntry: { include: { session: true } } },
    });
    // Đấu trường: lượt làm do máy chủ tạo khi vào trận, giờ chạy liên tục kể cả khi thoát ra
    const match = existing?.arenaMatch || null;
    const mock = existing?.mockEntry || null;
    if (exam.source === 'MOCK' && !mock) {
      throw new ForbiddenException('Em vào mục Thi thử online, chọn kỳ thi để bắt đầu nhé.');
    }
    const timed = match || mock; // giờ do máy chủ giữ, có đếm rời trang
    // Luyện tập trong Đấu trường: lượt mở sẵn từ POST /arena/practice, không gắn với trận nào
    const arenaPractice = !match && !!existing && arenaKindLevel(exam.examKind) > 0;
    if (!match && !arenaPractice && (exam.source === 'ARENA' || arenaKindLevel(exam.examKind))) {
      throw new ForbiddenException('Đề này chỉ làm trong Đấu trường. Em vào mục Đấu trường để bắt đầu nhé.');
    }
    if (!timed && !existing && !usedAttempts && !(await this.canTakeExam(exam, studentId))) {
      throw new ForbiddenException('Đề này chưa mở cho em');
    }
    // Đề luyện tự tạo là của riêng học sinh đó (lượt làm được tạo cùng lúc với đề)
    const selfPractice = exam.source === 'PRACTICE' || arenaPractice;
    if (selfPractice && !existing && !usedAttempts) {
      throw new ForbiddenException('Đề luyện này không phải của em');
    }
    const attempt = existing
      ? existing
      : await this.prisma.examAttempt.create({
          data: { examId, studentId, answers: {} },
        });

    // Trả câu hỏi KHÔNG kèm đáp án (trừ chế độ luyện tập: kèm luôn để hiện ngay)
    const practice = !timed && (exam.practiceMode || selfPractice || exam.answersAtEnd === false);
    // Xáo đề (tắt mặc định): thứ tự cố định theo lượt làm, tải lại trang không đổi. Đảo câu trong từng dạng.
    const shuffled = exam.shuffleOnline && exam.examKind !== 'PRACTICE_TSA';
    const rnd = seededRandom(attempt.id);
    let items = exam.items;
    if (shuffled) {
      const groups = new Map<string, typeof items>();
      for (const it of items) {
        const k = `${it.part}|${it.question.type}`;
        groups.set(k, [...(groups.get(k) || []), it]);
      }
      items = [...groups.values()].flatMap((g) => shuffleWith(g, rnd));
    }
    const optionsOf = (q: any) =>
      shuffled && ['MCQ', 'MULTI_ANSWER'].includes(q.type) && Array.isArray(q.options) && canShuffleOptions(q.options)
        ? shuffleWith(q.options as any[], rnd)
        : q.options;
    const seat = timed ? await this.takeSeat(attempt, device) : null;
    const questions = items.map((item) => ({
      itemId: item.id,
      order: item.order,
      part: item.part,
      score: item.score,
      type: item.question.type,
      content: item.question.content,
      options: optionsOf(item.question),
      // Chỉ câu trắc nghiệm 1 đáp án mới gửi kèm đáp án (để chấm ngay khi luyện tập);
      // các dạng khác chấm sau khi nộp nên không gửi đáp án xuống trình duyệt.
      ...(practice && item.question.type === QuestionType.MCQ
        ? {
            answer: item.question.answer,
            solution: item.question.solution,
          }
        : {}),
    }));

    return {
      attemptId: attempt.id,
      examId: exam.id,
      title: exam.title,
      shuffled,
      seat,
      leaves: attempt.leaveCount,
      mock: mock
        ? { sessionId: mock.sessionId, remaining: Math.max(0, Math.round((+mock.deadline - Date.now()) / 1000)) }
        : null,
      duration: match ? match.minutes : exam.duration + (exam.extraTime || 0), // cộng thêm giờ hỗ trợ
      arena: match
        ? { matchId: match.id, level: match.level, remaining: Math.max(0, Math.round((+match.deadline - Date.now()) / 1000)) }
        : null,
      baseDuration: match ? match.minutes : exam.duration,
      extraTime: exam.extraTime || 0,
      totalScore: exam.totalScore,
      maxAttempts,
      attemptsUsed: usedAttempts + 1,
      practiceMode: !timed && (exam.practiceMode || selfPractice),
      selfPractice,
      arenaPractice,
      arenaLevel: arenaKindLevel(exam.examKind),
      untimed: arenaPractice, // luyện tập không ép giờ
      answersAtEnd: timed ? true : exam.answersAtEnd,
      passMark: exam.passMark,
      oneTimeResults: exam.oneTimeResults,
      resume: !!existing && (!!existing.timeSpent || Object.keys((existing.answers as any) || {}).length > 0),
      savedAnswers: (attempt.answers as any) || {},
      savedTimeSpent: attempt.timeSpent || 0,
      questions,
      // Phòng thi kiểu máy tính (đề luyện TSA/HSA): loại đề, các phần thi, thông tin thí sinh
      examKind: exam.examKind || 'STANDARD',
      sections: Array.isArray(exam.sections) ? exam.sections : null,
      candidate: await this.candidateInfo(studentId),
    };
  }

  // ===== Chống gian lận cho bài có giờ do máy chủ giữ (trận Đấu trường, kỳ thi thử) =====

  // Mỗi lần mở phòng thi cấp một mã mới: máy / tab mở sau cùng được làm, máy trước bị khóa
  private async takeSeat(attempt: any, device?: string): Promise<string> {
    const seat = randomBytes(12).toString('base64url');
    const ac = (attempt.antiCheat as any) || {};
    const d = String(device || '').slice(0, 40);
    const log = Array.isArray(ac.log) ? ac.log : [];
    let reopened = false;
    if (d && ac.device && ac.device !== d) log.push({ t: 'device', at: new Date().toISOString() });
    else if (attempt.seat) {
      // Mở lại phòng thi trên cùng máy (tải lại trang, đóng rồi vào lại) là một lần rời trang.
      // Lần rời đã được trình duyệt báo rồi thì chỉ ghi là đã quay lại, không đếm hai lần.
      const last = [...log].reverse().find((x) => x.t === 'leave');
      if (last && last.sec == null && !last.back) last.sec = Math.max(0, Math.round((Date.now() - +new Date(last.at)) / 1000));
      else {
        reopened = true;
        log.push({ t: 'leave', at: new Date().toISOString(), why: 'Đóng hoặc tải lại trang', sec: null, back: true });
      }
    }
    const up = await this.prisma.examAttempt.update({
      where: { id: attempt.id },
      data: { ...(reopened ? { leaveCount: { increment: 1 } } : {}), seat, antiCheat: { ...ac, device: d || ac.device || null, log: log.slice(-60) } },
    });
    attempt.leaveCount = up.leaveCount;
    return seat;
  }

  /** Mở lại phòng thi khi đã quá số lần rời trang: nộp phần đã lưu, không mở đề nữa. */
  async forceSubmit(examId: string, studentId: string, attemptId: string) {
    const a = await this.prisma.examAttempt.findFirst({ where: { id: attemptId, examId, studentId } });
    if (!a) throw new NotFoundException('Không tìm thấy bài làm');
    return this.submitAttempt(examId, studentId, attemptId, (a.answers as any) || {});
  }

  /** Bài đang mở ở máy khác thì từ chối lưu / nộp từ máy này. */
  async checkSeat(attemptId: string, studentId: string, seat?: string) {
    const a = await this.prisma.examAttempt.findFirst({
      where: { id: String(attemptId || ''), studentId, submittedAt: null },
      select: { seat: true },
    });
    if (a?.seat && a.seat !== seat) {
      throw new ConflictException('Bài thi đang mở ở máy hoặc cửa sổ khác. Em làm tiếp ở đó, hoặc tải lại trang để chuyển về máy này.');
    }
  }

  /**
   * Học sinh rời trang (body.back = quay lại). Máy chủ đếm nên tải lại trang không mất;
   * quá MAX_LEAVES lần thì nộp luôn bằng đáp án hiện có.
   */
  async recordLeave(examId: string, studentId: string, attemptId: string, body: any) {
    const a = await this.prisma.examAttempt.findFirst({
      where: { id: attemptId, examId, studentId },
      include: { arenaMatch: true, mockEntry: true },
    });
    if (!a || !(a.arenaMatch || a.mockEntry)) throw new NotFoundException('Không tìm thấy bài làm');
    if (a.submittedAt) return { count: a.leaveCount, max: MAX_LEAVES, submitted: true, result: null };
    const ac = (a.antiCheat as any) || {};
    const log: any[] = Array.isArray(ac.log) ? ac.log : [];
    if (body?.back) {
      const last = [...log].reverse().find((x) => x.t === 'leave');
      if (last && last.sec == null && !last.back) {
        last.sec = Math.max(0, Math.round((Date.now() - +new Date(last.at)) / 1000));
        await this.prisma.examAttempt.updateMany({ where: { id: a.id, submittedAt: null }, data: { antiCheat: { ...ac, log } } });
      }
      return { count: a.leaveCount, max: MAX_LEAVES, submitted: false, result: null };
    }
    log.push({ t: 'leave', at: new Date().toISOString(), why: String(body?.reason || '').slice(0, 80), sec: null });
    const over = this.arenaOver(a.arenaMatch || a.mockEntry);
    const sent = body?.answers;
    const answers = !over && sent && typeof sent === 'object' && Object.keys(sent).length ? sent : (a.answers as any) || {};
    const up = await this.prisma.examAttempt.update({
      where: { id: a.id },
      data: {
        leaveCount: { increment: 1 },
        antiCheat: { ...ac, log: log.slice(-60) },
      },
    });
    if (up.leaveCount <= MAX_LEAVES) return { count: up.leaveCount, max: MAX_LEAVES, submitted: false, result: null };
    const result = await this.submitAttempt(examId, studentId, attemptId, answers);
    return { count: up.leaveCount, max: MAX_LEAVES, submitted: true, result };
  }

  /** Nhật ký rời trang rút gọn cho thầy cô. */
  watchLog(a: { leaveCount: number; antiCheat: any }) {
    const ac = (a.antiCheat as any) || {};
    const log: any[] = Array.isArray(ac.log) ? ac.log : [];
    return {
      leaves: a.leaveCount,
      forced: a.leaveCount > MAX_LEAVES, // quá số lần thì máy chủ luôn tự nộp
      devices: log.filter((x) => x.t === 'device').length,
      log: log.map((x) => ({ type: x.t, at: x.at, seconds: x.sec ?? null, back: !!x.back || x.sec != null, reason: x.why || '' })),
    };
  }

  // Tự lưu tiến trình giữa chừng (đáp án JSON từng câu + thời gian đã dùng)
  async autosaveAttempt(
    examId: string,
    studentId: string,
    attemptId: string,
    answers: any,
    timeSpent?: number,
  ) {
    const attempt = await this.prisma.examAttempt.findFirst({
      where: { id: attemptId, examId, studentId, submittedAt: null },
      include: { arenaMatch: { select: { deadline: true } }, mockEntry: { select: { deadline: true } } },
    });
    if (!attempt) throw new NotFoundException('Không tìm thấy bài làm đang mở');
    if (this.arenaOver(attempt.arenaMatch || attempt.mockEntry)) throw new ForbiddenException('Đã hết giờ làm bài');
    return this.prisma.examAttempt.update({
      where: { id: attemptId },
      data: {
        answers: answers || {},
        timeSpent: timeSpent ?? attempt.timeSpent,
      },
    });
  }

  // Chấm NGAY một câu (chế độ luyện tập / answersAtEnd=false)
  async checkAnswer(
    examId: string,
    itemId: string,
    answer: any,
    studentId: string,
  ) {
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      select: {
        practiceMode: true,
        source: true,
        examKind: true,
        answersAtEnd: true,
        teacherId: true,
        items: {
          where: { id: itemId },
          include: { question: true },
        },
      },
    });
    if (!exam || !exam.items.length) {
      throw new NotFoundException('Không tìm thấy câu hỏi');
    }
    const isTeacher = exam.teacherId === studentId;
    if (!isTeacher && exam.source === 'MOCK') throw new ForbiddenException('Kỳ thi thử chỉ chấm sau khi nộp bài');
    let arenaPractice = false;
    if (!isTeacher && (exam.source === 'ARENA' || arenaKindLevel(exam.examKind))) {
      // Chỉ lượt LUYỆN TẬP đang mở mới được xem đáp án từng câu; đang trong trận thì không
      const open = await this.prisma.examAttempt.findFirst({
        where: { examId, studentId, submittedAt: null },
        orderBy: { startedAt: 'desc' },
        select: { arenaMatch: { select: { id: true } } },
      });
      arenaPractice = !!open && !open.arenaMatch;
      if (!arenaPractice) throw new ForbiddenException('Đấu trường chỉ chấm sau khi nộp bài');
    }
    if (!isTeacher && !arenaPractice && !exam.practiceMode && exam.source !== 'PRACTICE' && exam.answersAtEnd !== false) {
      throw new ForbiddenException('Đề này không bật chế độ xem đáp án từng câu');
    }
    const item = exam.items[0];
    const q: any = item.question;
    // Chỉ câu trắc nghiệm 1 đáp án được chấm ngay. Đúng/Sai, nhiều đáp án, trả lời ngắn
    // và tự luận phải NỘP BÀI xong mới chấm — chấm giữa chừng sẽ lộ đáp án các ý còn lại.
    if (q.type !== QuestionType.MCQ) {
      throw new ForbiddenException('Câu này chỉ được chấm sau khi nộp bài');
    }
    let correct: boolean;
    let earned: number;
    if (q.type === QuestionType.TRUE_FALSE) {
      const tf = this.tfFraction(q, answer, this.isTsa(exam));
      correct = tf.fraction === 1;
      earned = Math.round(item.score * tf.fraction * 100) / 100;
    } else {
      correct = this.gradeQuestion(q, answer);
      earned = correct ? item.score : 0;
    }
    return {
      itemId,
      correct,
      earned,
      maxScore: item.score,
      answer: q.answer,
      solution: q.solution || null,
    };
  }

  // GV nới điểm tay (fudge points): điểm cuối = raw + fudge − phạt
  async setFudgePoints(
    examId: string,
    teacherId: string,
    attemptId: string,
    fudgePoints: number,
  ) {
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      select: { teacherId: true },
    });
    if (!exam || !(await this.hasExamAccess(examId, teacherId))) {
      throw new ForbiddenException('Bạn không có quyền truy cập đề thi này');
    }
    const attempt = await this.prisma.examAttempt.findUnique({
      where: { id: attemptId },
    });
    if (!attempt || attempt.examId !== examId) {
      throw new NotFoundException('Không tìm thấy bài làm');
    }
    const fudge = Math.round(Number(fudgePoints || 0) * 100) / 100;
    // rawScore chỉ gồm phần tự chấm; bài cũ chưa có rawScore thì gỡ phần nới / phạt cũ khỏi tổng điểm
    const base =
      attempt.rawScore != null
        ? attempt.rawScore + essayPoints(attempt.answers)
        : (attempt.score ?? 0) - (attempt.fudgePoints || 0) + (attempt.penaltyPoints || 0);
    const finalScore =
      Math.max(
        0,
        Math.round(
          (base + fudge - (attempt.penaltyPoints || 0)) * 100,
        ) / 100,
      );
    const updated = await this.prisma.examAttempt.update({
      where: { id: attemptId },
      data: { fudgePoints: fudge, score: finalScore },
    });
    // Đồng bộ điểm mới vào bài giao (nếu đề này được giao trong khóa học)
    try {
      const subs = await this.prisma.assignmentSubmission.findMany({
        where: { answers: { path: ['attemptId'], equals: attemptId } },
        select: { id: true, score: true, answers: true },
      });
      for (const sub of subs) {
        const fromExam = !!(sub.answers as any)?.__fromExam;
        await this.prisma.assignmentSubmission.update({
          where: { id: sub.id },
          data: {
            aiScore: finalScore,
            ...(sub.score == null || fromExam ? { score: finalScore } : {}),
            aiComment: null,
          },
        });
      }
    } catch {
      /* bỏ qua */
    }
    return updated;
  }

  // Chấm lại TOÀN BỘ bài đã nộp của đề (sau khi GV sửa đáp án đề/câu hỏi)
  // Chấm lại một tập bài (mặc định: mọi bài đã nộp của đề). Trả về map điểm mới.
  async regradeAttempts(examId: string, teacherId: string, attemptIds?: string[]) {
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      select: { teacherId: true, totalScore: true, examKind: true },
    });
    if (!exam || !(await this.hasExamAccess(examId, teacherId))) {
      throw new ForbiddenException('Bạn không có quyền truy cập đề thi này');
    }
    const items = await this.prisma.examItem.findMany({
      where: { examId },
      include: { question: true },
    });
    const attempts = await this.prisma.examAttempt.findMany({
      where: {
        examId,
        submittedAt: { not: null },
        ...(attemptIds ? { id: { in: attemptIds } } : {}),
      },
    });
    const held = await this.scoreHeld(examId);
    let changed = 0;
    const details: any[] = [];
    const scores: Record<string, number> = {};
    for (const attempt of attempts) {
      const answers = (attempt.answers as any) || {};
      let raw = 0;
      for (const item of items) {
        const q: any = item.question;
        const stuAns = answers[item.id];
        if (q.type === QuestionType.ESSAY) continue; // điểm tự luận đã chấm giữ nguyên, cộng ở newScore
        if (q.type === QuestionType.TRUE_FALSE) {
          raw += Math.round(item.score * this.tfFraction(q, stuAns, this.isTsa(exam)).fraction * 100) / 100;
        } else if (this.gradeQuestion(q, stuAns)) {
          raw += item.score;
        }
      }
      raw = Math.round(raw * 100) / 100;
      const newScore = Math.max(
        0,
        Math.round((raw + essayPoints(answers) + (attempt.fudgePoints || 0) - (attempt.penaltyPoints || 0)) * 100) / 100,
      );
      scores[attempt.id] = newScore;
      if (newScore !== attempt.score) {
        changed++;
        await this.prisma.examAttempt.update({
          where: { id: attempt.id },
          data: { rawScore: raw, score: newScore, regradedAt: new Date() },
        });
        if (!held)
        await this.prisma.notification.create({
          data: {
            userId: attempt.studentId,
            title: '🔄 Đề thi được chấm lại',
            body: `Điểm bài thi đã cập nhật: ${attempt.score ?? '—'} → ${newScore}/${exam.totalScore}`,
            link: `/student/attempts?attempt=${attempt.id}`,
          },
        });
        details.push({
          attemptId: attempt.id,
          studentId: attempt.studentId,
          oldScore: attempt.score,
          newScore,
        });
      } else if (attempt.rawScore !== raw) {
        await this.prisma.examAttempt.update({
          where: { id: attempt.id },
          data: { rawScore: raw, regradedAt: new Date() },
        });
      }
    }
    if (changed) await this.refreshArenaExp(examId);
    return { total: attempts.length, changed, details, scores };
  }

  async regradeExam(examId: string, teacherId: string) {
    return this.regradeAttempts(examId, teacherId);
  }

  // Chấm lại toàn bộ bài (sau khi GV sửa đề/đáp án) + thông báo nếu điểm đổi
  async regradeAttempt(examId: string, teacherId: string, attemptId: string) {
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      select: { teacherId: true, totalScore: true, examKind: true },
    });
    if (!exam || !(await this.hasExamAccess(examId, teacherId))) {
      throw new ForbiddenException('Bạn không có quyền truy cập đề thi này');
    }
    const attempt = await this.prisma.examAttempt.findUnique({
      where: { id: attemptId },
    });
    if (!attempt || attempt.examId !== examId) {
      throw new NotFoundException('Không tìm thấy bài làm');
    }
    const items = await this.prisma.examItem.findMany({
      where: { examId },
      include: { question: true },
    });
    const answers = (attempt.answers as any) || {};
    let raw = 0;
    for (const item of items) {
      const q: any = item.question;
      const stuAns = answers[item.id];
      if (q.type === QuestionType.ESSAY) continue; // tự luận giữ nguyên
      if (q.type === QuestionType.TRUE_FALSE) {
        raw += Math.round(item.score * this.tfFraction(q, stuAns, this.isTsa(exam)).fraction * 100) / 100;
      } else if (this.gradeQuestion(q, stuAns)) {
        raw += item.score;
      }
    }
    raw = Math.round(raw * 100) / 100;
    const oldScore = attempt.score;
    const newScore = Math.max(
      0,
      Math.round((raw + essayPoints(answers) + (attempt.fudgePoints || 0) - (attempt.penaltyPoints || 0)) * 100) / 100,
    );
    const updated = await this.prisma.examAttempt.update({
      where: { id: attemptId },
      data: { rawScore: raw, score: newScore, regradedAt: new Date() },
    });
    if (oldScore !== newScore) await this.refreshArenaExp(examId);
    if (oldScore !== newScore && attempt.submittedAt && !(await this.scoreHeld(examId))) {
      await this.prisma.notification.create({
        data: {
          userId: attempt.studentId,
          title: '🔄 Đề thi được chấm lại',
          body: `Điểm bài thi đã cập nhật: ${oldScore ?? '—'} → ${newScore}/${exam.totalScore}`,
          link: `/student/attempts?attempt=${attemptId}`,
        },
      });
    }
    // Đồng bộ điểm mới vào bài giao (nếu đề này được giao trong khóa học)
    try {
      const subs = await this.prisma.assignmentSubmission.findMany({
        where: { answers: { path: ['attemptId'], equals: attemptId } },
        select: { id: true, score: true, answers: true },
      });
      for (const sub of subs) {
        const fromExam = !!(sub.answers as any)?.__fromExam;
        await this.prisma.assignmentSubmission.update({
          where: { id: sub.id },
          data: {
            aiScore: newScore,
            // Bài thi: điểm cuối lấy theo hệ thống; bài thường: chỉ điền nếu chưa có điểm tay
            ...(sub.score == null || fromExam ? { score: newScore } : {}),
            aiComment: null,
          },
        });
      }
    } catch {
      /* bỏ qua nếu không có bài giao liên kết */
    }
    return { ...updated, oldScore, changed: oldScore !== newScore };
  }

  // Cổng hiển thị đáp án (Canvas show_correct_answers): GV luôn xem;
  // HS: khóa sau hideAnswersAt; oneTimeResults chỉ xem 1 lần
  // Bài giao có "điểm tối thiểu để xem đáp án": chưa đủ điểm → khóa đáp án
  private async lockedByMinScore(examId: string, studentId: string, score: number) {
    const minAsg = await this.prisma.assignment.findFirst({
      where: {
        examId,
        minScoreForAnswers: { not: null },
        course: { enrollments: { some: { studentId } } },
      },
      orderBy: { minScoreForAnswers: 'desc' },
      select: { minScoreForAnswers: true },
    });
    return !!(minAsg && minAsg.minScoreForAnswers != null && score < minAsg.minScoreForAnswers);
  }

  // Đáp án bị khóa thì KHÔNG gửi đáp án/lời giải xuống trình duyệt (vẫn cho biết câu đúng/sai)
  private stripAnswers(results: any[]) {
    for (const r of results) {
      r.correctAnswer = null;
      r.solution = null;
    }
  }

  canViewAnswers(exam: any, attempt: any, isTeacher: boolean): boolean {
    if (isTeacher) return true;
    if (!exam) return false;
    if (exam.hideAnswersAt && new Date(exam.hideAnswersAt).getTime() < Date.now()) {
      return false;
    }
    if (exam.oneTimeResults && attempt?.resultsViewedAt) {
      return false;
    }
    return true;
  }

  async submitAttempt(
    examId: string,
    studentId: string,
    attemptId: string,
    answers: any,
    timeSpent?: number,
  ) {
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      include: {
        items: {
          include: { question: true },
          orderBy: { order: 'asc' },
        },
      },
    });
    if (!exam) throw new NotFoundException('Không tìm thấy đề thi');

    const attempt = await this.prisma.examAttempt.findFirst({
      where: { id: attemptId, examId, studentId },
      include: { arenaMatch: true, mockEntry: true },
    });
    if (!attempt) throw new NotFoundException('Không tìm thấy bài làm');
    const mock = attempt.mockEntry;
    const match = attempt.arenaMatch;
    const inArena = !!match || arenaKindLevel(exam.examKind) > 0; // trận đấu hoặc luyện tập trong Đấu trường
    if (match && !attempt.submittedAt) {
      // Quá giờ (đã bù 60 giây mạng chậm) → chỉ chấm phần đã tự lưu trước khi hết giờ
      if (this.arenaOver(match)) answers = (attempt.answers as any) || {};
      // Thời gian đo bằng đồng hồ máy chủ, không tin số trình duyệt gửi lên
      timeSpent = Math.min(match.minutes * 60, Math.round((Date.now() - +match.startedAt) / 1000));
    }
    if (mock && !attempt.submittedAt) {
      if (this.arenaOver(mock)) answers = (attempt.answers as any) || {};
      timeSpent = Math.round((Math.min(Date.now(), +mock.deadline) - +mock.startedAt) / 1000);
    }

    // Mỗi lượt chỉ nộp MỘT lần: nộp lại (bấm hai lần, mạng chập chờn, hoặc cố sửa sau khi xem
    // đáp án) chỉ nhận lại kết quả cũ, không chấm lại và không cộng XP.
    let first = false;
    if (!attempt.submittedAt) {
      const claimed = await this.prisma.examAttempt.updateMany({
        where: { id: attemptId, submittedAt: null },
        data: { submittedAt: new Date(), answers: (answers ?? {}) as any, timeSpent: timeSpent ?? null },
      });
      first = claimed.count === 1;
    }
    let stored: Omit<typeof attempt, 'arenaMatch' | 'mockEntry'> = attempt;
    if (!first) {
      stored = (await this.prisma.examAttempt.findUnique({ where: { id: attemptId } })) || attempt;
      answers = (stored.answers as any) || {};
    }

    let score = 0;
    let essayCount = 0;
    const results: any[] = [];

    for (const item of exam.items) {
      const q = item.question as any;
      const stuAns = answers ? answers[item.id] : null;

      if (q.type === QuestionType.ESSAY) {
        // Tự luận: chấm AI bất đồng bộ sau khi nộp
        essayCount++;
        results.push({
          maxScore: item.score,
          itemId: item.id,
          order: item.order,
          type: q.type,
          content: q.content,
          options: q.options,
          correctAnswer: q.answer,
          studentAnswer: stuAns ?? null,
          correct: null,
          earned: null,
          pending: true,
          solution: q.solution,
        });
        continue;
      }

      // Đúng/sai: chấm bậc thang theo quy tắc VN (4/4=100%, 3/4=50%, 2/4=25%, 1/4=10%)
      let tf: { fraction: number; correctCount: number; total: number } | null =
        null;
      if (q.type === QuestionType.TRUE_FALSE) {
        tf = this.tfFraction(q, stuAns, this.isTsa(exam));
      }
      const correct =
        q.type === QuestionType.TRUE_FALSE
          ? tf!.fraction === 1
          : this.gradeQuestion(q, stuAns);
      const earned =
        q.type === QuestionType.TRUE_FALSE
          ? Math.round(item.score * tf!.fraction * 100) / 100
          : correct
            ? item.score
            : 0;
      score += earned;
      results.push({
        maxScore: item.score,
        itemId: item.id,
        order: item.order,
        type: q.type,
        content: q.content,
        options: q.options,
        correctAnswer: q.answer,
        studentAnswer: stuAns ?? null,
        correct,
        earned,
        tfDetail: tf,
        solution: q.solution,
      });
    }

    score = Math.round(score * 100) / 100;

    // Kiểm tra nộp muộn: đề là BTVN của bài giảng có deadline mà học sinh đã đăng ký khóa học
    const lessonWithDeadline = await this.prisma.lesson.findFirst({
      where: {
        examId,
        deadline: { not: null },
        course: { enrollments: { some: { studentId } } },
      },
    });
    const late = !!(
      lessonWithDeadline &&
      lessonWithDeadline.deadline &&
      new Date() > new Date(lessonWithDeadline.deadline)
    );

    const rawScore = Math.round(score * 100) / 100;
    let gamification: any = null;
    if (first) {
      await this.prisma.examAttempt.update({
        where: { id: attemptId },
        data: { rawScore, score: rawScore, late }, // fudge/phạt = 0 lúc nộp
      });
    }
    // Kỳ thi thử: điểm, đáp án, XP chờ tới giờ công bố (GET /mock/:id/result)
    if (mock) return { attemptId, mock: { sessionId: mock.sessionId } } as any;
    if (first) {
      // Cộng XP, level, thành tích. Đề tự luyện: tối đa 50 XP mỗi ngày
      if (exam.source === 'PRACTICE' || inArena) {
        const today = await this.prisma.examAttempt.findMany({
          where: {
            studentId,
            id: { not: attemptId },
            submittedAt: { gte: startOfDayVN() },
            OR: [
              { exam: { source: 'PRACTICE' } },
              { exam: { examKind: { startsWith: 'ARENA_' } } },
              { arenaMatch: { isNot: null } },
            ],
          },
          select: { rawScore: true },
        });
        gamification = await this.gamification.processExamResult(studentId, score, exam.totalScore, {
          xp: practiceXp(score, today.map((t) => t.rawScore ?? 0)),
        });
      } else {
        gamification = await this.gamification.processExamResult(studentId, score, exam.totalScore);
      }
    } else {
      score = stored.score ?? score; // giữ điểm đang có (kể cả phần tự luận đã chấm)
    }

    // Chạy nền: chấm AI tự luận + phân tích điểm mạnh/yếu
    // (Đấu trường có lời khuyên riêng, không tốn lượt gọi AI)
    if (first && !inArena && (essayCount > 0 || exam.items.length > 0)) {
      this.processPostSubmit(examId, studentId, attemptId).catch((e) =>
        console.warn('postSubmit loi:', e?.message),
      );
    }

    // Điểm chuẩn đậu (pass_mark) — ưu tiên passMark, mặc định 50% tổng điểm
    const passThreshold =
      exam.passMark != null
        ? exam.passMark
        : Math.round(exam.totalScore * 0.5 * 100) / 100;

    // ===== Bài tập giao có yêu cầu ĐIỂM TỐI THIỂU để xem đáp án =====
    // Nếu đề nằm trong bài giao có minScoreForAnswers và học sinh chưa đủ điểm → khóa đáp án
    let answersVisible = this.canViewAnswers(exam, { resultsViewedAt: null }, false);
    if (answersVisible && (await this.lockedByMinScore(examId, studentId, score))) {
      answersVisible = false;
    }
    if (!answersVisible) this.stripAnswers(results);

    return {
      attemptId,
      score,
      totalScore: exam.totalScore,
      passed: score >= passThreshold,
      passMark: passThreshold,
      late: first ? late : stored.late,
      results,
      answersVisible,
      xp: gamification,
      pending: inArena ? null : { essays: essayCount, analysis: true },
      arena: match ? { matchId: match.id } : null,
    };
  }

  // ============ ITEM ANALYSIS (Canvas quiz statistics) ============

  async statistics(examId: string, teacherId: string) {
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      include: {
        items: { include: { question: true }, orderBy: { order: 'asc' } },
      },
    });
    if (!exam || exam.teacherId !== teacherId) {
      throw new ForbiddenException('Bạn không sở hữu đề thi này');
    }
    const attempts = await this.prisma.examAttempt.findMany({
      where: { examId, submittedAt: { not: null } },
      orderBy: { score: 'desc' },
    });
    const n = attempts.length;
    if (!n) {
      return { examId, title: exam.title, totalScore: exam.totalScore, n: 0, items: [], cronbachAlpha: null };
    }

    const totals = attempts.map((a) => a.score ?? 0);
    const mean = totals.reduce((s, x) => s + x, 0) / n;
    const sd = Math.sqrt(totals.reduce((s, x) => s + (x - mean) ** 2, 0) / n);

    // Nhóm top 27% / bottom 27% (Canvas)
    const topCount = Math.max(1, Math.round(n * 0.27));
    const sorted = [...attempts].sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    const top = sorted.slice(0, topCount);
    const bottom = sorted.slice(n - topCount);

    const items = exam.items
      .filter(
        (i) =>
          (i.question as any).type === QuestionType.MCQ ||
          (i.question as any).type === QuestionType.TRUE_FALSE,
      )
      .map((item) => {
        const q: any = item.question;
        const correct = attempts.filter(
          (a) => this.gradeQuestion(q, (a.answers as any)?.[item.id]),
        ).length;
        const optionCounts: Record<string, number> = {};
        for (const opt of q.options || []) optionCounts[opt.id] = 0;
        const biserials: Record<string, number> = {};
        for (const a of attempts) {
          const chosen = (a.answers as any)?.[item.id];
          if (chosen != null && optionCounts[chosen] !== undefined) {
            optionCounts[chosen]++;
          }
        }
        for (const opt of q.options || []) {
          const chosenIds = attempts.filter(
            (a) => (a.answers as any)?.[item.id] === opt.id,
          );
          const notChosen = attempts.filter(
            (a) => (a.answers as any)?.[item.id] !== opt.id,
          );
          const mC =
            chosenIds.length && sd > 0
              ? chosenIds.reduce((s, a) => s + (a.score ?? 0), 0) / chosenIds.length
              : 0;
          const mN =
            notChosen.length && sd > 0
              ? notChosen.reduce((s, a) => s + (a.score ?? 0), 0) / notChosen.length
              : 0;
          const p = chosenIds.length / n;
          biserials[opt.id] =
            sd > 0 ? Math.round(((mC - mN) / sd) * Math.sqrt(p * (1 - p)) * 100) / 100 : 0;
        }
        // Độ phân biệt nhóm trên/dưới
        const topCorrect = top.filter(
          (a) => this.gradeQuestion(q, (a.answers as any)?.[item.id]),
        ).length;
        const bottomCorrect = bottom.filter(
          (a) => this.gradeQuestion(q, (a.answers as any)?.[item.id]),
        ).length;
        return {
          itemId: item.id,
          order: item.order,
          type: q.type,
          content: q.content,
          answer: q.answer,
          maxScore: item.score,
          correctCount: correct,
          n,
          difficultyIndex: Math.round((correct / n) * 100) / 100, // % đúng
          discrimination:
            Math.round((topCorrect / top.length - bottomCorrect / bottom.length) * 100) / 100,
          optionCounts,
          optionRatios: Object.fromEntries(
            Object.entries(optionCounts).map(([k, v]) => [k, Math.round((v / n) * 100) / 100]),
          ),
          pointBiserials: biserials,
        };
      });

    // Cronbach's alpha trên câu trắc nghiệm (đúng = 1, sai = 0)
    let alpha: number | null = null;
    const k = items.length;
    if (k > 1) {
      const variances = items.map((it) => {
        const p = it.correctCount / n;
        return p * (1 - p);
      });
      const totalProps = attempts.map((a) => {
        let c = 0;
        for (const it of items) {
          const q = exam.items.find((x) => x.id === it.itemId)?.question as any;
          if (q && this.gradeQuestion(q, (a.answers as any)?.[it.itemId])) c++;
        }
        return c / k;
      });
      const meanP = totalProps.reduce((s, x) => s + x, 0) / n;
      const varTotal = totalProps.reduce((s, x) => s + (x - meanP) ** 2, 0) / n;
      const sumVar = variances.reduce((s, x) => s + x, 0);
      alpha =
        varTotal > 0
          ? Math.round(((k / (k - 1)) * (1 - sumVar / varTotal)) * 100) / 100
          : null;
    }

    return {
      examId,
      title: exam.title,
      totalScore: exam.totalScore,
      n,
      mean: Math.round(mean * 100) / 100,
      sd: Math.round(sd * 100) / 100,
      topGroup: topCount,
      bottomGroup: topCount,
      cronbachAlpha: alpha,
      items,
    };
  }

  // GV cập nhật thiết lập thi (pass_mark, practice, cổng đáp án, extra time...)
  async updateSettings(examId: string, teacherId: string, body: any) {
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      select: { teacherId: true },
    });
    if (!exam || exam.teacherId !== teacherId) {
      throw new ForbiddenException('Bạn không sở hữu đề thi này');
    }
    const data: any = {};
    if (body.passMark !== undefined)
      data.passMark = body.passMark === '' || body.passMark == null ? null : Number(body.passMark);
    if (body.practiceMode !== undefined) data.practiceMode = !!body.practiceMode;
    if (body.answersAtEnd !== undefined) data.answersAtEnd = !!body.answersAtEnd;
    if (body.oneTimeResults !== undefined) data.oneTimeResults = !!body.oneTimeResults;
    if (body.hideAnswersAt !== undefined)
      data.hideAnswersAt = body.hideAnswersAt ? new Date(body.hideAnswersAt) : null;
    if (body.extraTime !== undefined) data.extraTime = Number(body.extraTime) || 0;
    if (body.maxAttempts !== undefined) data.maxAttempts = Number(body.maxAttempts) || 0;
    return this.prisma.exam.update({ where: { id: examId }, data });
  }

  // Điểm tự động (mọi loại câu trừ tự luận) khi bài làm nộp ngoài phòng thi online.
  // Bài làm có thể ghi theo mã mục đề (item.id) hoặc mã câu hỏi (question.id).
  autoScoreObjective(exam: any, answers: any): number {
    let sum = 0;
    for (const item of exam?.items || []) {
      const q = item.question;
      if (q.type === QuestionType.ESSAY) continue;
      const a = answers?.[item.id] ?? answers?.[q.id];
      if (a === undefined || a === null || a === '') continue;
      sum +=
        q.type === QuestionType.TRUE_FALSE
          ? (item.score || 0) * this.tfFraction(q, a, this.isTsa(exam)).fraction
          : this.gradeQuestion(q, a)
            ? item.score || 0
            : 0;
    }
    return round2(sum);
  }

  // AI chấm các câu tự luận của một lượt thi rồi ghi điểm vào lượt thi.
  // rubrics: barem theo mã mục đề; thiếu → barem đã duyệt của câu ngân hàng → chấm chung cả câu.
  async gradeAttemptEssays(
    attemptId: string,
    rubrics: Record<string, { steps: RubricStep[]; note?: string | null }> = {},
  ): Promise<{
    units: GradedUnit[];
    notes: string[];
    errors: string[];
    model: string;
    inputTokens: number;
    outputTokens: number;
    score: number | null;
  }> {
    const out = {
      units: [] as GradedUnit[],
      notes: [] as string[],
      errors: [] as string[],
      model: '',
      inputTokens: 0,
      outputTokens: 0,
      score: null as number | null,
    };
    const attempt = await this.prisma.examAttempt.findUnique({ where: { id: attemptId } });
    if (!attempt) return out;
    const exam = await this.prisma.exam.findUnique({
      where: { id: attempt.examId },
      include: { items: { include: { question: true }, orderBy: { order: 'asc' } } },
    });
    if (!exam) return out;
    const essays = (exam.items as any[])
      .map((item, i) => ({ item, no: i + 1 }))
      .filter((x) => x.item.question.type === QuestionType.ESSAY);
    const saved = await this.prisma.gradingRubric.findMany({
      where: { key: { in: essays.map((x) => 'q:' + x.item.question.id) }, approved: true },
    });
    const byKey = new Map<string, any>(saved.map((r: any) => [r.key, r]));
    const answers = (attempt.answers as any) || {};

    for (const { item, no } of essays) {
      const q = item.question;
      const raw = answers[item.id];
      const text = typeof raw === 'string' ? raw : raw?.text || '';
      const images: string[] = Array.isArray(raw?.images) ? raw.images : [];
      if (!text.trim() && !images.length) continue; // bỏ trống

      const bank = byKey.get('q:' + q.id);
      const bankOk = bank && bank.contentHash === contentHash(q.content, q.solution);
      const steps =
        rubrics[item.id]?.steps ||
        (bankOk ? fitSteps(bank.steps, item.score) : []);
      const label = `Câu ${no}`;
      try {
        const r = await this.ai.gradeWithRubric(
          [
            {
              key: item.id,
              label,
              content: q.content,
              solution: q.solution,
              maxScore: item.score,
              steps: steps.length ? steps : wholeQuestionStep(item.score),
              note: rubrics[item.id]?.note ?? (bankOk ? bank.note : null),
            },
          ],
          text,
          () => loadEssayImages(images),
        );
        out.units.push(...r.units);
        out.notes.push(...r.notes.map((n) => `${label}: ${n}`));
        out.model = r.model;
        out.inputTokens += r.inputTokens;
        out.outputTokens += r.outputTokens;
      } catch (e) {
        out.errors.push(`${label}: ${(e as Error).message}`);
      }
    }
    if (!out.units.length) return out;

    // Chấm mất vài phút → đọc lại bản mới nhất để không đè điểm GV vừa chốt
    const fresh = await this.prisma.examAttempt.findUnique({ where: { id: attemptId } });
    if (!fresh) return out;
    const cur = (fresh.answers as any) || {};
    let delta = 0;
    for (const u of out.units) {
      const raw = cur[u.key];
      const obj = raw && typeof raw === 'object' ? raw : { text: raw || '', images: [] };
      const hasFinal = typeof obj.finalScore === 'number';
      if (!hasFinal) delta += u.score - (typeof obj.aiScore === 'number' ? obj.aiScore : 0);
      cur[u.key] = {
        ...obj,
        aiScore: u.score,
        aiFeedback: feedbackText([u]) || null,
        finalScore: obj.finalScore ?? null,
        finalComment: obj.finalComment ?? null,
      };
    }
    out.score = round2((fresh.score ?? 0) + delta);
    await this.prisma.examAttempt.update({
      where: { id: attemptId },
      data: { answers: cur as any, score: out.score },
    });
    return out;
  }

  // Chấm AI các câu tự luận + phân tích điểm mạnh/yếu (chạy nền sau khi nộp)
  private async processPostSubmit(
    examId: string,
    studentId: string,
    attemptId: string,
  ) {
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      include: {
        items: {
          include: { question: { include: { topic: true } } },
          orderBy: { order: 'asc' },
        },
      },
    });
    const attempt = await this.prisma.examAttempt.findUnique({
      where: { id: attemptId },
    });
    if (!exam || !attempt) return;

    const answers = (attempt.answers as any) || {};
    const analysisItems: { topic: string; difficulty: string; correct: boolean }[] = [];
    for (const item of exam.items) {
      const q = item.question as any;
      const stuAns = answers[item.id];
      const essay = q.type === QuestionType.ESSAY;
      analysisItems.push({
        topic: q.topic?.name || (essay ? 'Tự luận' : 'Chưa phân loại'),
        difficulty: q.difficulty || '',
        correct: essay
          ? !!(typeof stuAns === 'string' ? stuAns.trim() : stuAns?.text?.trim() || stuAns?.images?.length)
          : this.gradeQuestion(q, stuAns),
      });
    }

    // Công tắc của giáo viên (Cài đặt): tắt → câu tự luận chờ thầy cô chấm, không gửi bài sang AI
    const owner = await this.prisma.user.findUnique({
      where: { id: exam.teacherId },
      select: { aiAutoGrade: true },
    });
    const hasEssay = exam.items.some(
      (i) => i.question.type === QuestionType.ESSAY && answers[i.id] !== undefined && answers[i.id] !== null,
    );
    const auto = owner?.aiAutoGrade !== false;
    const graded = auto ? await this.gradeAttemptEssays(attemptId) : null;
    const waiting = hasEssay && (!graded || graded.errors.length > 0);
    if (graded?.errors.length) {
      console.error(`[AI chấm tự luận] lượt thi ${attemptId}: ${graded.errors.join(' | ')}`);
    }

    // Phân tích điểm mạnh/yếu
    let analysis: any = null;
    try {
      analysis = await this.ai.analyzeStrengths(analysisItems);
    } catch (e) {
      analysis = { strengths: [], weaknesses: [], advice: '' };
    }

    const newScore = graded?.score ?? attempt.score ?? 0;
    await this.prisma.examAttempt.update({
      where: { id: attemptId },
      data: { perPart: { aiAnalysis: analysis } as any },
    });
    // Đề học sinh tự luyện: kết quả hiện ngay trên màn hình, không gửi thông báo / email
    if (exam.source === 'PRACTICE') return;

    await this.prisma.notification.create({
      data: {
        userId: studentId,
        title: waiting ? '📝 Bài thi đã nộp' : '✅ Bài thi đã chấm xong',
        body: waiting
          ? 'Phần tự luận đang chờ thầy cô chấm. Phân tích điểm mạnh/yếu xem trong Lịch sử làm bài.'
          : 'Điểm tự luận (AI) và phân tích điểm mạnh/yếu đã sẵn sàng. Xem trong Lịch sử làm bài.',
        link: '/student/attempts',
      },
    });

    // Gửi email thông báo (nếu học sinh bật nhận email + SMTP đã cấu hình)
    try {
      const student = await this.prisma.user.findUnique({
        where: { id: studentId },
        select: { email: true, fullName: true, emailNotify: true },
      });
      if (student?.emailNotify) {
        const webUrl = (process.env.WEB_URL || 'http://localhost:3000').replace(/\/$/, '');
        this.mail
          .sendNotification(
            student.email,
            waiting ? 'Bài thi của bạn đã được ghi nhận' : 'Bài thi của bạn đã được chấm xong',
            waiting
              ? `Điểm tạm tính: ${newScore}/${exam.totalScore}. Phần tự luận đang chờ thầy cô chấm.`
              : `Điểm của bạn: ${newScore}/${exam.totalScore}. Điểm tự luận (AI) và phân tích điểm mạnh/yếu đã sẵn sàng.`,
            `${webUrl}/student/attempts`,
          )
          .catch(() => {});
      }
    } catch (e) {
      /* bỏ qua */
    }
  }

  // Chấm câu Đúng/Sai theo bậc thang chương trình Việt Nam:
  // Đúng 4/4 = 100%, 3/4 = 50%, 2/4 = 25%, 1/4 = 10%, 0 = 0%
  // Đề luyện TSA chấm "đúng hết mới được điểm" cho câu nhiều ý
  private isTsa(exam: any): boolean {
    return exam?.examKind === 'PRACTICE_TSA';
  }

  private tfFraction(
    q: any,
    stuAns: any,
    strict = false, // đề TSA: phải đúng HẾT các ý mới được điểm (không chia bậc thang)
  ): { fraction: number; correctCount: number; total: number } {
    const ans = q?.answer as any;
    const opts = (q?.options as any[]) || [];
    const keys = opts?.length
      ? opts.map((o: any) => o.id)
      : ans && typeof ans === 'object'
        ? Object.keys(ans)
        : ['A', 'B', 'C', 'D'];
    const total = keys.length || 4;

    let correctCount = 0;
    if (ans && typeof ans === 'object' && stuAns && typeof stuAns === 'object') {
      // Bài làm cũ (chỉ tick ý ĐÚNG): không tick = Sai. Bài trống hoàn toàn = 0 điểm.
      const answered = Object.keys(stuAns).length > 0;
      if (answered) {
        for (const k of keys) {
          const trueAns = ans[k] === true; // mệnh đề này ĐÚNG hay SAI
          const stuTrue = stuAns[k] === true; // HS chọn ĐÚNG (bỏ trống = Sai)
          if (stuTrue === trueAns) correctCount++;
        }
      }
    }

    const ratio = total > 0 ? correctCount / total : 0;
    let fraction = 0;
    if (strict) return { fraction: ratio === 1 ? 1 : 0, correctCount, total };
    if (ratio === 1) fraction = 1;
    else if (ratio >= 0.75) fraction = 0.5;
    else if (ratio >= 0.5) fraction = 0.25;
    else if (ratio > 0) fraction = 0.1;

    return { fraction, correctCount, total };
  }

  // Công khai cho module khác kiểm tra đúng/sai 1 đáp án (phân tích điểm mạnh/yếu)
  isAnswerCorrect(q: any, stuAns: any): boolean {
    return this.gradeQuestion(q, stuAns);
  }

  private gradeQuestion(q: any, stuAns: any): boolean {
    if (q.type === QuestionType.MCQ) {
      return stuAns === q.answer;
    }
    if (q.type === QuestionType.MULTI_ANSWER) {
      const correct = Array.isArray(q.answer)
        ? q.answer.map((x: any) => String(x))
        : String(q.answer ?? '')
            .split('')
            .filter((c) => c.trim());
      const chosen = Array.isArray(stuAns)
        ? stuAns.map((x: any) => String(x))
        : stuAns
          ? [String(stuAns)]
          : [];
      if (!correct.length || chosen.length !== correct.length) return false;
      return correct.every((c) => chosen.includes(c));
    }
    if (q.type === QuestionType.TRUE_FALSE) {
      const ans = q.answer as any;
      if (!ans || typeof ans !== 'object' || !stuAns || typeof stuAns !== 'object') {
        return false;
      }
      for (const k of Object.keys(ans)) {
        if (stuAns[k] !== ans[k]) return false;
      }
      return true;
    }
    if (q.type === QuestionType.SHORT_ANSWER) {
      // 1 ô (chuỗi) hoặc nhiều ô (mảng, đề TSA) — nhiều ô phải đúng hết
      return gradeShortAnswer(q.answer, stuAns);
    }
    if ((q.type as string) === 'DRAG_DROP') {
      return gradeDragDrop(q.options, q.answer, stuAns);
    }
    return false;
  }
}
