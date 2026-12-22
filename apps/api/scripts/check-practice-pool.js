// CHỈ ĐỌC — đếm câu học sinh luyện được, câu bị giữ lại và câu thiếu đáp án, theo từng giáo viên.
// Chạy sau khi build API:  cd apps/api && node scripts/check-practice-pool.js
const { PrismaClient } = require('@prisma/client');
const { PracticeService } = require('../dist/exams/practice.service.js');

(async () => {
  const prisma = new PrismaClient();
  const svc = new PracticeService(prisma, null);
  const banks = await prisma.questionBank.findMany({ include: { teacher: { select: { id: true, fullName: true } } } });
  for (const b of banks) {
    const p = await svc.pool(b.teacherId, 'khong-co-hoc-sinh-nay');
    const drafts = await prisma.exam.count({
      where: { teacherId: b.teacherId, archivedAt: null, published: false, status: { not: 'PUBLISHED' },
        assignments: { none: {} }, lessons: { none: {} }, OR: [{ source: null }, { source: { not: 'PRACTICE' } }] },
    });
    console.log(`${b.teacher.fullName}: luyện được ${p.usable.length} · giữ lại vì đề chưa mở/bài chưa hết hạn ${p.held} · thiếu đáp án ${p.missing} · đề nháp ${drafts}`);
  }
  await prisma.$disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
