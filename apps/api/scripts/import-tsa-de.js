// Nhập 31 đề TSA – Tư duy Toán học (file .tex theo template TSA-Toan) vào Ngân hàng + Kho đề thi.
//
// Chạy trên VPS SAU KHI đã: prisma db push (có loại DRAG_DROP) + build API (cần dist/).
//   cd /opt/lumimath/apps/api
//   node scripts/import-tsa-de.js <email-giáo-viên>            # chạy thử: chỉ in kết quả, KHÔNG ghi gì
//   node scripts/import-tsa-de.js <email-giáo-viên> --apply    # ghi vào database
//   node scripts/import-tsa-de.js <email-giáo-viên> --apply --update
//        # SAU KHI thầy/cô điền đáp án vào file .tex (\True, \oktha{9}, \otraloi{13}, \loigiai{...}):
//        # cập nhật đáp án + lời giải cho các câu của đề đã nhập (theo thứ tự câu), không tạo đề mới.
//
// - Tên đề: "Đề TSA Đề 1" … "Đề TSA Đề 31", thư mục "Đề TSA" trong Kho đề thi.
// - 60 phút, làm lại không giới hạn, không điểm sàn, xuất bản ngay vào Phòng luyện TSA.
// - Mỗi câu 1 điểm; câu nhiều ý phải đúng hết mới được điểm (chế độ PRACTICE_TSA).
// - Chạy lại an toàn: đề đã có (cùng tên, cùng giáo viên, chưa lưu trữ) thì bỏ qua.
const fs = require('fs');
const path = require('path');

function loadEnv() {
  for (const f of ['/opt/lumimath/.env', path.resolve(__dirname, '..', '..', '..', '.env'), path.resolve(process.cwd(), '.env')]) {
    if (!fs.existsSync(f)) continue;
    for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const eq = t.indexOf('=');
      if (eq === -1) continue;
      const k = t.slice(0, eq).trim();
      let v = t.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (!(k in process.env)) process.env[k] = v;
    }
  }
}
loadEnv();

const { PrismaClient } = require('@prisma/client');
const { BankService } = require(process.env.LM_BANK_SERVICE || '../dist/bank/bank.service');

const DATA_DIR = path.join(__dirname, 'data', 'tsa-toan');
const FOLDER_NAME = 'Đề TSA';
const SECTION = { title: 'Tư duy Toán học', duration: 60 };

async function main() {
  const email = process.argv[2];
  const apply = process.argv.includes('--apply');
  const update = process.argv.includes('--update');
  const prisma = new PrismaClient();
  try {
    if (!email || email.startsWith('--')) {
      const teachers = await prisma.user.findMany({ where: { role: 'TEACHER' }, select: { email: true, fullName: true } });
      console.log('Cần email giáo viên. Các tài khoản giáo viên:');
      for (const t of teachers) console.log(' -', t.email, '|', t.fullName);
      return;
    }
    const teacher = await prisma.user.findUnique({ where: { email } });
    if (!teacher) throw new Error('Không tìm thấy giáo viên ' + email);

    const bankSvc = new BankService(prisma, null, null);
    // Chạy thử không ghi gì (kể cả không tạo ngân hàng)
    const bank = apply ? await bankSvc.getBank(teacher.id) : null;

    let folder = await prisma.examFolder.findFirst({ where: { teacherId: teacher.id, name: FOLDER_NAME, parentId: null } });
    if (!folder && apply) folder = await prisma.examFolder.create({ data: { teacherId: teacher.id, name: FOLDER_NAME } });

    const files = fs.readdirSync(DATA_DIR).filter((f) => /^de\d+\.tex$/.test(f)).sort();
    let created = 0, skipped = 0, missingAnswer = 0;
    for (const f of files) {
      const n = Number(f.match(/\d+/)[0]);
      const title = `Đề TSA Đề ${n}`;
      const exists = await prisma.exam.findFirst({ where: { teacherId: teacher.id, title, archivedAt: null } });
      const tex = fs.readFileSync(path.join(DATA_DIR, f), 'utf8');
      const failures = [];
      const qs = bankSvc.parseTex(tex, failures);
      if (exists && update) {
        // Cập nhật đáp án/lời giải cho câu đã có đáp án trong file (giữ nguyên câu chưa có)
        const items = await prisma.examItem.findMany({ where: { examId: exists.id }, orderBy: { order: 'asc' } });
        let changed = 0;
        for (let i = 0; i < Math.min(items.length, qs.length); i++) {
          const q = qs[i];
          const hasAns = !q.answerMissing && q.type !== 'ESSAY';
          if (!hasAns && !q.solution) continue;
          const data = {};
          if (hasAns) {
            data.type = q.type;
            data.answer = q.answer;
            if (q.options) data.options = q.options;
            data.content = q.content;
          }
          if (q.solution) data.solution = q.solution;
          if (apply) await prisma.question.update({ where: { id: items[i].questionId }, data });
          changed++;
        }
        console.log(`~ ${title}: cập nhật ${changed} câu có đáp án/lời giải`);
        skipped++;
        continue;
      }
      if (exists) {
        console.log(`= ${title}: đã có, bỏ qua`);
        skipped++;
        continue;
      }
      // Câu không có phương án/ô trả lời trong file gốc → coi là trả lời ngắn (đề TSA không có tự luận)
      for (const q of qs) {
        if (q.type === 'ESSAY') {
          q.type = 'SHORT_ANSWER';
          q.answer = '';
          q.answerMissing = true;
        }
      }
      const miss = qs.filter((q) => q.answerMissing).length;
      missingAnswer += miss;
      const byType = qs.reduce((m, q) => ((m[q.type] = (m[q.type] || 0) + 1), m), {});
      console.log(`+ ${title}: ${qs.length} câu ${JSON.stringify(byType)} · thiếu đáp án ${miss}` + (failures.length ? ` · lỗi đọc ${failures.length}` : ''));
      if (!apply) continue;

      const items = [];
      for (let i = 0; i < qs.length; i++) {
        const q = qs[i];
        const code = await bankSvc.generateUniqueCode(q.type);
        const question = await prisma.question.create({
          data: {
            code,
            bankId: bank.id,
            type: q.type,
            content: q.content,
            options: q.options ?? undefined,
            answer: q.answer ?? '',
            solution: q.solution || null,
            grade: 12,
            source: title,
            form: 'Luyện đề TSA — Tư duy Toán học',
            texSource: q.source || null,
          },
        });
        items.push({ questionId: question.id, part: 1, order: i + 1, score: 1 });
      }
      await prisma.exam.create({
        data: {
          teacherId: teacher.id,
          title,
          description: 'Đề luyện thi Đánh giá tư duy (TSA) — Tư duy Toán học, 40 câu, 60 phút.',
          grade: 12,
          duration: SECTION.duration,
          totalScore: items.length,
          folderId: folder ? folder.id : null,
          status: 'PUBLISHED',
          published: true,
          maxAttempts: 0, // làm lại không giới hạn
          passMark: null, // không điểm sàn
          practiceMode: false,
          answersAtEnd: true,
          oneTimeResults: false,
          hideAnswersAt: null,
          examKind: 'PRACTICE_TSA',
          sections: [{ ...SECTION, count: items.length }],
          items: { create: items },
        },
      });
      created++;
    }
    console.log(
      `\n${apply ? 'ĐÃ GHI' : 'CHẠY THỬ (chưa ghi)'}: tạo ${apply ? created : files.length - skipped} đề, bỏ qua ${skipped}, ` +
        `${missingAnswer} câu chưa có đáp án.` + (apply ? '' : '\nThêm --apply để ghi thật.'),
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error('LỖI:', e.message);
  process.exit(1);
});
