'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';
import ArenaRanking from '@/components/arena/ArenaRanking';
import ArenaScores from '@/components/arena/ArenaScores';
import { num, TYPE_LABEL } from '@/components/arena/shared';

export default function TeacherArenaPage() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch('/arena/teacher').then(setData).catch((e) => setError(e.message || 'Chưa tải được Đấu trường'));
  }, []);

  return (
    <div className="page-container ar">
      <header>
        <h1 className="page-title">Đấu trường ôn thi tốt nghiệp</h1>
        <p className="page-subtitle">
          Mỗi đề thầy cô gắn là một thử thách, đánh số theo thứ tự tạo đề. Để gắn đề: vào <Link href="/teacher/exams">Kho đề thi</Link>, bấm sửa đề, chọn “Loại đề”.
        </p>
      </header>
      {error && <p className="sh-error" role="alert">{error}</p>}
      {!data ? (
        !error && <p className="ar-note">Đang tải…</p>
      ) : (
        <>
          <ArenaScores courses={data.courses} classes={data.classes} />

          <section className="card" aria-labelledby="ta-lv-h">
            <h2 id="ta-lv-h">Bốn loại đề</h2>
            <div className="ar-scroll">
              <table className="ar-table">
                <thead>
                  <tr>
                    <th scope="col">Loại đề</th>
                    <th scope="col">Đề ngẫu nhiên</th>
                    <th scope="col" className="n">Thử thách</th>
                    <th scope="col" className="n">Trận mùa này</th>
                  </tr>
                </thead>
                <tbody>
                  {data.levels.map((l: any) => (
                    <tr key={l.level}>
                      <td><strong>Loại {l.level}</strong><br /><span className="ar-note">{l.name}</span></td>
                      <td>
                        {l.missing.length
                          ? `Thiếu ${l.missing.map((x: any) => `${x.need - x.have} câu ${TYPE_LABEL[x.type].toLowerCase()}`).join(', ')}`
                          : 'Đủ câu'}
                      </td>
                      <td className="n">{num(l.exams.length)}</td>
                      <td className="n">{num(l.matches)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card" aria-labelledby="ta-bank-h">
            <h2 id="ta-bank-h">Câu hỏi dùng được để bốc đề</h2>
            <p className="ar-note" style={{ marginBottom: 8 }}>
              Câu lớp 10 đến 12 có đáp án, không tính câu trong đề TSA/HSA. Câu chưa gắn mức độ được coi là thông hiểu; mức nào thiếu thì web lấy mức gần nhất, nên đề loại 4 chỉ thật sự khó khi có đủ câu vận dụng.
            </p>
            <div className="ar-scroll">
              <table className="ar-table">
                <thead>
                  <tr>
                    <th scope="col">Dạng câu</th>
                    {['Nhận biết', 'Thông hiểu', 'Vận dụng', 'Vận dụng cao', 'Chưa gắn mức', 'Tổng'].map((h) => (
                      <th key={h} scope="col" className="n">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.bank.map((b: any) => (
                    <tr key={b.type}>
                      <td>{TYPE_LABEL[b.type]}</td>
                      {[...b.by, b.noLevel, b.total].map((n: number, i: number) => (
                        <td key={i} className="n">{num(n)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <ArenaRanking courses={data.courses} classes={data.classes} />
        </>
      )}
    </div>
  );
}
