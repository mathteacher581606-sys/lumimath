import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PracticeService } from './practice.service';

type LessonRef = { id: string; title: string; courseId: string };
export type TheoryRef = { topicId: string; name: string; hasContent: boolean; lesson: LessonRef | null };

/** Lý thuyết gắn với chủ đề. Chủ đề chưa có thì dùng của chủ đề cha gần nhất. */
@Injectable()
export class TheoryService {
  constructor(
    private prisma: PrismaService,
    private practice: PracticeService,
  ) {}

  // ===== Học sinh =====

  /** Lý thuyết em xem được cho từng chủ đề (bài giảng chỉ hiện khi em ở trong khóa và bài đã mở). */
  async forTopics(studentId: string, topicIds: (string | null)[]): Promise<Map<string, TheoryRef>> {
    const ids = [...new Set(topicIds.filter((x): x is string => !!x))];
    const out = new Map<string, TheoryRef>();
    if (!ids.length) return out;
    const banks = await this.prisma.topic.findMany({ where: { id: { in: ids } }, distinct: ['bankId'], select: { bankId: true } });
    const inBank = { bankId: { in: banks.map((b) => b.bankId) } };
    const theories = await this.prisma.topicTheory.findMany({
      where: { topic: inBank },
      select: {
        topicId: true,
        content: true,
        topic: { select: { name: true } },
        lesson: { select: { id: true, title: true, courseId: true, hidden: true, publishAt: true } },
      },
    });
    if (!theories.length) return out;
    const [rows, enrolled] = await Promise.all([
      this.prisma.topic.findMany({ where: inBank, select: { id: true, parentId: true } }),
      this.prisma.enrollment.findMany({ where: { studentId }, select: { courseId: true } }),
    ]);
    const mine = new Set(enrolled.map((e) => e.courseId));
    const usable = new Map<string, TheoryRef>();
    for (const t of theories) {
      const l = t.lesson;
      const open = l && mine.has(l.courseId) && !l.hidden && !(l.publishAt && +l.publishAt > Date.now());
      if (!t.content && !open) continue;
      usable.set(t.topicId, {
        topicId: t.topicId,
        name: t.topic.name,
        hasContent: !!t.content,
        lesson: open ? { id: l.id, title: l.title, courseId: l.courseId } : null,
      });
    }
    const parent = new Map(rows.map((r) => [r.id, r.parentId]));
    for (const id of ids) {
      const been = new Set<string>();
      for (let cur: string | null | undefined = id; cur && !been.has(cur); cur = parent.get(cur)) {
        been.add(cur);
        const hit = usable.get(cur);
        if (hit) {
          out.set(id, hit);
          break;
        }
      }
    }
    return out;
  }

  async read(studentId: string, topicId: string) {
    const topic = await this.prisma.topic.findUnique({ where: { id: topicId }, select: { bank: { select: { teacherId: true } } } });
    const mine = topic && (await this.practice.teachers(studentId)).some((t) => t.id === topic.bank.teacherId);
    const ref = mine ? (await this.forTopics(studentId, [topicId])).get(topicId) : null;
    if (!ref) throw new NotFoundException('Thầy cô chưa có lý thuyết cho chủ đề này');
    const t = await this.prisma.topicTheory.findUnique({ where: { topicId: ref.topicId }, select: { content: true } });
    return { ...ref, content: t?.content || '' };
  }

  // ===== Thầy cô =====

  async list(teacherId: string) {
    const [topics, theories, courses, perTopic] = await Promise.all([
      this.practice.topicRows(teacherId),
      this.prisma.topicTheory.findMany({ where: { topic: { bank: { teacherId } } } }),
      this.prisma.course.findMany({
        where: { teacherId },
        orderBy: { createdAt: 'desc' },
        select: { id: true, title: true, lessons: { orderBy: [{ order: 'asc' }], select: { id: true, title: true, chapter: true, hidden: true } } },
      }),
      this.prisma.question.groupBy({ by: ['topicId'], where: { bank: { teacherId }, topicId: { not: null } }, _count: { _all: true } }),
    ]);
    const has = new Map(theories.map((t) => [t.topicId, t]));
    const count = new Map(perTopic.map((w) => [w.topicId, w._count._all]));
    return {
      topics: topics.map((t) => ({
        ...t,
        questions: count.get(t.id) || 0,
        theory: has.has(t.id) ? { content: !!has.get(t.id)!.content, lesson: !!has.get(t.id)!.lessonId } : null,
      })),
      courses: courses.filter((c) => c.lessons.length),
    };
  }

  private async own(teacherId: string, topicId: string) {
    const t = await this.prisma.topic.findFirst({ where: { id: topicId, bank: { teacherId } }, select: { id: true, name: true, theory: true } });
    if (!t) throw new NotFoundException('Không tìm thấy chủ đề');
    return t;
  }

  async get(teacherId: string, topicId: string) {
    const t = await this.own(teacherId, topicId);
    return { topicId: t.id, name: t.name, content: t.theory?.content || '', lessonId: t.theory?.lessonId || null };
  }

  /** Để trống cả hai phần = gỡ lý thuyết của chủ đề. */
  async save(teacherId: string, topicId: string, dto: any) {
    await this.own(teacherId, topicId);
    const content = String(dto?.content || '').trim();
    if (content.length > 40000) throw new BadRequestException('Nội dung dài quá, thầy cô rút gọn hoặc chia sang chủ đề con');
    const lessonId = dto?.lessonId ? String(dto.lessonId) : null;
    if (lessonId && !(await this.prisma.lesson.count({ where: { id: lessonId, course: { teacherId } } }))) {
      throw new NotFoundException('Không tìm thấy bài giảng');
    }
    if (!content && !lessonId) {
      await this.prisma.topicTheory.deleteMany({ where: { topicId } });
      return { theory: null };
    }
    const data = { content: content || null, lessonId };
    await this.prisma.topicTheory.upsert({ where: { topicId }, create: { topicId, ...data }, update: data });
    return { theory: { content: !!content, lesson: !!lessonId } };
  }
}
