// Nhập bộ đề ôn thi tốt nghiệp vào ĐẤU TRƯỜNG từ gói dữ liệu (de.json + thư mục img).
// Gói dữ liệu có đáp án nên KHÔNG để trong git: chép riêng lên VPS.
//
//   cd /opt/lumimath/apps/api                       (sau khi đã build API)
//   node scripts/import-arena-de.js <thư-mục-gói> <email-giáo-viên>           # chạy thử, KHÔNG ghi gì
//   node scripts/import-arena-de.js <thư-mục-gói> <email-giáo-viên> --apply   # ghi thật
//   thêm --loai3=4 để đưa bộ "Đề thi thử TN 2027" vào loại 4 (nâng cao) thay vì loại 3
//
// Chạy lại an toàn: đề trùng tên (chưa lưu trữ) thì bỏ qua. Mỗi đề ghi trọn vẹn hoặc không ghi gì.
const fs = require('fs');
const path = require('path');

for (const f of ['/opt/lumimath/.env', path.resolve(__dirname, '..', '..', '..', '.env')]) {
  if (!fs.existsSync(f)) continue;
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_]\w*)\s*=\s*(.*)$/.exec(line);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  }
}
const { PrismaClient } = require('@prisma/client');
const { BankService } = require('../dist/bank/bank.service');

const PART = { MCQ: 1, TRUE_FALSE: 2, SHORT_ANSWER: 3 };
const SCORE = { MCQ: 0.25, TRUE_FALSE: 1, SHORT_ANSWER: 0.5 };
const MINUTES = { 1: 50, 2: 90, 3: 90, 4: 90 };
const FOLDERS = { 1: 'Loại 1: Đề 7 điểm', 2: 'Loại 2: Đề 8 điểm', 3: 'Loại 3: Đề thi thử TN 2027' };

async function main() {
  const [dir, email] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const apply = process.argv.includes('--apply');
  const level3 = process.argv.includes('--loai3=4') ? 4 : 3;
  const prisma = new PrismaClient();
  try {
    if (!dir || !email) {
      const ts = await prisma.user.findMany({ where: { role: 'TEACHER' }, select: { email: true, fullName: true } });
      console.log('Cách dùng: node scripts/import-arena-de.js <thư-mục-gói> <email-giáo-viên> [--apply]\nTài khoản giáo viên:');
      ts.forEach((t) => console.log(' -', t.email, '|', t.fullName));
      return;
    }
    const data = JSON.parse(fs.readFileSync(path.join(dir, 'de.json'), 'utf8'));
    const teacher = await prisma.user.findUnique({ where: { email } });
    if (!teacher || teacher.role !== 'TEACHER') throw new Error('Không tìm thấy giáo viên ' + email);
    const svc = new BankService(prisma, null, null);
    let bank = await prisma.questionBank.findFirst({ where: { teacherId: teacher.id } });
    if (!bank && apply) bank = await svc.getBank(teacher.id);

    // ---- Ảnh
    const need = new Set(JSON.stringify(data).match(/dt-[0-9a-f]+\.(?:png|jpg)/g) || []);
    const missing = [...need].filter((n) => !fs.existsSync(path.join(dir, 'img', n)));
    if (missing.length) throw new Error(`Gói thiếu ${missing.length} ảnh, ví dụ ${missing[0]}`);
    const up = path.join(process.cwd(), 'storage', 'uploads');
    if (!fs.existsSync(up)) throw new Error('Không thấy thư mục ' + up + ' — hãy đứng ở apps/api khi chạy');
    if (apply) for (const n of need) if (!fs.existsSync(path.join(up, n))) fs.copyFileSync(path.join(dir, 'img', n), path.join(up, n));

    // ---- Chủ đề: dùng lại "Bài N" cùng khối đang có trong ngân hàng, thiếu mới tạo
    const topics = bank ? await prisma.topic.findMany({ where: { bankId: bank.id } }) : [];
    const byId = new Map(topics.map((t) => [t.id, t]));
    const gradeOf = (t) => {
      for (let x = t, i = 0; x && i < 9; x = byId.get(x.parentId), i++) {
        if (x.grade) return x.grade;
        const m = /(?:lớp|toán|khối)\s*(1[0-2])\b/i.exec(x.name);
        if (m) return Number(m[1]);
      }
      return null;
    };
    const found = new Map();
    for (const t of topics) {
      const m = /^\s*(?:§\s*)?bài\s*0*(\d+)\b/i.exec(t.name.normalize('NFC'));
      const g = m && gradeOf(t);
      if (g && !found.has(`${g}.${Number(m[1])}`)) found.set(`${g}.${Number(m[1])}`, t.id);
    }
    const used = [...new Set(data.exams.flatMap((e) => e.questions.map((q) => `${q.grade}.${q.bai}`)))].sort((a, b) => {
      const [x, y] = [a, b].map((k) => k.split('.').map(Number));
      return x[0] - y[0] || x[1] - y[1];
    });
    const make = used.filter((k) => !found.has(k));
    console.log(`Bài học: dùng lại ${used.length - make.length} bài đang có, tạo mới ${make.length} bài.`);
    for (const k of used.filter((x) => found.has(x)).slice(0, 60)) console.log(`  = lớp ${k.split('.')[0]} · ${data.names[k]}  →  ${byId.get(found.get(k)).name}`);
    for (const k of make) console.log(`  + lớp ${k.split('.')[0]} · Bài ${k.split('.')[1]}. ${data.names[k]}`);
    if (apply) {
      const roots = {};
      for (const k of make) {
        const [g, b] = k.split('.').map(Number);
        if (!roots[g]) {
          const name = `Đấu trường: Toán ${g}`;
          roots[g] =
            topics.find((t) => t.name === name && !t.parentId) ||
            (await prisma.topic.create({ data: { name, grade: g, bankId: bank.id } }));
        }
        const t = await prisma.topic.create({
          data: { name: `Bài ${b}. ${data.names[k]}`, grade: g, bankId: bank.id, parentId: roots[g].id, order: b },
        });
        found.set(k, t.id);
      }
    }

    // ---- Thư mục trong Kho đề thi
    const folder = async (name, parentId) =>
      (await prisma.examFolder.findFirst({ where: { teacherId: teacher.id, name, parentId } })) ||
      (await prisma.examFolder.create({ data: { teacherId: teacher.id, name, parentId } }));
    const dirs = {};
    if (apply) {
      const root = await folder('Đấu trường', null);
      for (const l of [1, 2, 3]) dirs[l] = (await folder(FOLDERS[l], root.id)).id;
    }

    // ---- Đề
    let done = 0;
    let skip = 0;
    for (const e of data.exams) {
      const level = e.level === 3 ? level3 : e.level;
      const old = await prisma.exam.findFirst({ where: { teacherId: teacher.id, title: e.title, archivedAt: null }, select: { id: true } });
      if (old) {
        skip++;
        continue;
      }
      done++;
      if (!apply) continue;
      const codes = [];
      for (const q of e.questions) {
        let c = await svc.generateUniqueCode(q.type);
        while (codes.includes(c)) c = await svc.generateUniqueCode(q.type);
        codes.push(c);
      }
      await prisma.$transaction(
        async (tx) => {
          const items = [];
          for (const [i, q] of e.questions.entries()) {
            const row = await tx.question.create({
              data: {
                code: codes[i],
                bankId: bank.id,
                type: q.type,
                content: q.content,
                options: q.options ?? undefined,
                answer: q.answer,
                solution: q.solution,
                grade: q.grade,
                topicId: found.get(`${q.grade}.${q.bai}`),
                difficulty: q.difficulty,
                source: e.title,
                texSource: q.source,
              },
              select: { id: true },
            });
            items.push({ questionId: row.id, part: PART[q.type], order: i + 1, score: SCORE[q.type] });
          }
          await tx.exam.create({
            data: {
              teacherId: teacher.id,
              title: e.title,
              grade: 12,
              duration: MINUTES[level],
              totalScore: items.reduce((s, x) => s + x.score, 0),
              folderId: dirs[e.level],
              examKind: `ARENA_${level}`, // chỉ hiện trong Đấu trường, không hiện ở Thi thử
              status: 'DRAFT',
              published: false,
              maxAttempts: 0,
              items: { create: items },
            },
          });
        },
        { timeout: 60000 },
      );
      if (done % 10 === 0) console.log(`  đã ghi ${done} đề`);
    }
    console.log(
      `\n${apply ? 'ĐÃ GHI' : 'CHẠY THỬ (chưa ghi gì)'}: ${done} đề mới, bỏ qua ${skip} đề đã có, ${need.size} ảnh.` +
        (apply ? '' : '\nThêm --apply để ghi thật.'),
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error('LỖI:', e.message);
  process.exit(1);
});
