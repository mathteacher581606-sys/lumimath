import { BadRequestException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ExamsService } from './exams.service';
import { TheoryService } from './theory.service';
import { WRONG_REASONS } from './study-rules';

const DAY = 86400000;
const ASK_LINK = '/teacher/insight?muc=hoi';
const IMAGE = /^\/api\/uploads\/[\w-]+\.(png|jpe?g|gif|webp|avif)$/i;

const images = (v: any): string[] => (Array.isArray(v) ? v : []).map(String).filter((u) => IMAGE.test(u)).slice(0, 3);
const text = (v: any, max: number) => String(v || '').trim().slice(0, max);

/** "Em chưa hiểu câu này": học sinh hỏi, thầy cô trả lời một lần, các em đã làm câu đó cùng xem. */
@Injectable()
export class AskService {
  constructor(
    private prisma: PrismaService,
    private exams: ExamsService,
    private theory: TheoryService,
  ) {}

  // Bài của em, đã nộp; answersVisible theo đúng cài đặt khóa đáp án của thầy cô
  private async open(studentId: string, attemptId: string) {
    const a = await this.prisma.examAttempt.findFirst({
      where: { id: attemptId, studentId, submittedAt: { not: null } },
      select: { id: true, examId: true },
    });
    if (!a) throw new NotFoundException('Không tìm thấy bài làm');
    const d = await this.exams.getAttemptDetail(studentId, a.examId, a.id, { noMarkViewed: true });
    return { ...a, visible: d.answersVisible };
  }

  /** Phần hỗ trợ dưới mỗi câu khi xem lại bài: lý do sai đã ghi, lý thuyết, câu hỏi và lời giải thích. */
  async forAttempt(studentId: string, attemptId: string) {
    const a = await this.open(studentId, attemptId);
    const items = await this.prisma.examItem.findMany({
      where: { examId: a.examId },
      select: { id: true, questionId: true, question: { select: { topicId: true } } },
    });
    const qids = items.map((i) => i.questionId);
    const [reasons, theory, asks] = await Promise.all([
      this.prisma.wrongReason.findMany({ where: { studentId, questionId: { in: qids } }, select: { questionId: true, reason: true } }),
      this.theory.forTopics(studentId, items.map((i) => i.question.topicId)),
      a.visible
        ? this.prisma.questionAsk.findMany({ where: { studentId, questionId: { in: qids } }, orderBy: { createdAt: 'asc' } })
        : [],
    ]);
    const explains = a.visible
      ? await this.prisma.questionExplain.findMany({
          where: {
            questionId: { in: qids },
            OR: [{ shared: true }, { id: { in: asks.map((x) => x.explainId).filter((x): x is string => !!x) } }],
          },
          orderBy: { createdAt: 'asc' },
          select: { id: true, questionId: true, text: true, images: true, createdAt: true },
        })
      : [];
    const out: Record<string, any> = {};
    for (const i of items) {
      const ask = asks.find((x) => x.questionId === i.questionId && x.status === 'OPEN');
      out[i.id] = {
        reason: reasons.find((r) => r.questionId === i.questionId)?.reason || null,
        theory: (i.question.topicId && theory.get(i.question.topicId)) || null,
        ask: ask ? { id: ask.id, text: ask.text, images: ask.images } : null,
        explains: explains.filter((e) => e.questionId === i.questionId).map(({ questionId: _q, ...e }) => e),
      };
    }
    return {
      canAsk: a.visible,
      reasons: Object.entries(WRONG_REASONS).map(([key, label]) => ({ key, label })),
      items: out,
    };
  }

  async ask(studentId: string, dto: any) {
    const body = text(dto?.text, 1000);
    const pics = images(dto?.images);
    if (!body && !pics.length) throw new BadRequestException('Em ghi chỗ chưa hiểu, hoặc gửi ảnh bài làm nhé');
    const a = await this.open(studentId, String(dto?.attemptId || ''));
    if (!a.visible) throw new ForbiddenException('Đáp án của đề này đang khóa nên chưa hỏi được');
    const item = await this.prisma.examItem.findFirst({
      where: { id: String(dto?.itemId || ''), examId: a.examId },
      select: { id: true, questionId: true, question: { select: { bank: { select: { teacherId: true } } } } },
    });
    if (!item) throw new NotFoundException('Không tìm thấy câu này trong bài');
    const today = await this.prisma.questionAsk.count({ where: { studentId, createdAt: { gte: new Date(Date.now() - DAY) } } });
    if (today >= 15) throw new HttpException('Hôm nay em đã hỏi nhiều câu rồi. Mai hỏi tiếp nhé.', 429);
    const teacherId = item.question.bank.teacherId;
    const data = { text: body, images: pics, examId: a.examId, attemptId: a.id, itemId: item.id };
    // Câu đang chờ trả lời thì cập nhật lời hỏi, không tạo thêm
    const waiting = await this.prisma.questionAsk.findFirst({ where: { studentId, questionId: item.questionId, status: 'OPEN' }, select: { id: true } });
    const saved = waiting
      ? await this.prisma.questionAsk.update({ where: { id: waiting.id }, data })
      : await this.prisma.questionAsk.create({ data: { ...data, studentId, teacherId, questionId: item.questionId } });
    // Thầy cô chưa đọc thông báo cũ thì không gửi thêm
    if (!waiting && !(await this.prisma.notification.count({ where: { userId: teacherId, link: ASK_LINK, isRead: false } }))) {
      await this.prisma.notification.create({
        data: { userId: teacherId, title: 'Học sinh hỏi bài', body: 'Có câu hỏi mới về bài làm. Mở để xem và trả lời.', link: ASK_LINK },
      });
    }
    return { id: saved.id, text: saved.text, images: saved.images };
  }

  async withdraw(studentId: string, id: string) {
    const r = await this.prisma.questionAsk.deleteMany({ where: { id, studentId, status: 'OPEN' } });
    if (!r.count) throw new NotFoundException('Câu hỏi này đã được trả lời hoặc không còn');
    return { ok: true };
  }

  async mine(studentId: string) {
    const rows = await this.prisma.questionAsk.findMany({
      where: { studentId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        question: { select: { content: true, topic: { select: { name: true } } } },
        explain: { select: { text: true, images: true, createdAt: true } },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      text: r.text,
      images: r.images,
      status: r.status,
      at: r.createdAt,
      content: r.question.content,
      topic: r.question.topic?.name || '',
      explain: r.explain,
      link: r.examId && r.attemptId ? `/student/attempts?exam=${r.examId}&attempt=${r.attemptId}&cau=${r.itemId}` : null,
    }));
  }

  // ===== Thầy cô =====

  async inbox(teacherId: string, answered: boolean) {
    const asks = await this.prisma.questionAsk.findMany({
      where: { teacherId, status: answered ? 'ANSWERED' : 'OPEN' },
      orderBy: { createdAt: answered ? 'desc' : 'asc' },
      take: 200,
      include: { student: { select: { fullName: true, className: true } } },
    });
    const qids = [...new Set(asks.map((a) => a.questionId))].slice(0, 60);
    const [questions, explains, open] = await Promise.all([
      this.prisma.question.findMany({
        where: { id: { in: qids } },
        select: { id: true, code: true, type: true, content: true, options: true, answer: true, solution: true, topic: { select: { name: true } } },
      }),
      this.prisma.questionExplain.findMany({ where: { questionId: { in: qids }, teacherId }, orderBy: { createdAt: 'asc' } }),
      this.prisma.questionAsk.count({ where: { teacherId, status: 'OPEN' } }),
    ]);
    return {
      open,
      rows: qids.flatMap((id) => {
        const q = questions.find((x) => x.id === id);
        if (!q) return [];
        const { topic, ...question } = q;
        return [
          {
            question,
            topic: topic?.name || '',
            asks: asks
              .filter((a) => a.questionId === id)
              .map((a) => ({ id: a.id, name: a.student.fullName, className: a.student.className, text: a.text, images: a.images, at: a.createdAt })),
            explains: explains.filter((e) => e.questionId === id).map((e) => ({ id: e.id, text: e.text, images: e.images, shared: e.shared, at: e.createdAt })),
          },
        ];
      }),
    };
  }

  private body(dto: any) {
    const data = { text: text(dto?.text, 8000), images: images(dto?.images), shared: dto?.shared !== false };
    if (!data.text && !data.images.length) throw new BadRequestException('Thầy cô viết lời giải thích hoặc gửi ảnh');
    return data;
  }

  /** Một lời giải thích trả lời cho mọi em đang hỏi câu này. */
  async explain(teacherId: string, questionId: string, dto: any) {
    const data = this.body(dto);
    const q = await this.prisma.question.findFirst({ where: { id: questionId, bank: { teacherId } }, select: { id: true } });
    if (!q) throw new NotFoundException('Không tìm thấy câu hỏi');
    const open = await this.prisma.questionAsk.findMany({ where: { questionId, teacherId, status: 'OPEN' } });
    if (!open.length) throw new BadRequestException('Câu này không còn em nào đang chờ trả lời');
    await this.prisma.$transaction(async (tx) => {
      const e = await tx.questionExplain.create({ data: { ...data, questionId, teacherId } });
      await tx.questionAsk.updateMany({ where: { id: { in: open.map((a) => a.id) } }, data: { status: 'ANSWERED', explainId: e.id } });
      await tx.notification.createMany({
        data: open.map((a) => ({
          userId: a.studentId,
          title: 'Thầy cô đã trả lời câu em hỏi',
          body: 'Mở bài làm để xem lời giải thích.',
          link: a.examId ? `/student/attempts?exam=${a.examId}&attempt=${a.attemptId}&cau=${a.itemId}` : '/student/study?muc=hoi',
        })),
      });
    });
    return { notified: open.length };
  }

  async editExplain(teacherId: string, id: string, dto: any) {
    const data = this.body(dto);
    const r = await this.prisma.questionExplain.updateMany({ where: { id, teacherId }, data });
    if (!r.count) throw new NotFoundException('Không tìm thấy lời giải thích');
    return { ok: true };
  }
}
