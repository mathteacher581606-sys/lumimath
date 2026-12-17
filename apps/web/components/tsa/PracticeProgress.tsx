'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';
import { TYPE_NAME } from './TsaQuestion';

type Hist = {
  attemptId: string;
  examId: string;
  title: string;
  score: number;
  totalScore: number;
  pct: number;
  submittedAt: string;
  timeSpent: number | null;
};

/** Biểu đồ đường điểm (%) qua các lần thi — SVG thuần, không thêm thư viện. */
function ScoreChart({ data }: { data: Hist[] }) {
  const W = 640;
  const H = 220;
  const L = 36;
  const R = 14;
  const T = 14;
  const B = 28;
  const n = data.length;
  const x = (i: number) => (n === 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (n - 1));
  const y = (v: number) => T + ((100 - v) * (H - T - B)) / 100;
  const pts = data.map((d, i) => `${x(i)},${y(d.pct)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="tsa-chart" role="img" aria-label="Biểu đồ điểm qua các lần thi">
      {[0, 25, 50, 75, 100].map((g) => (
        <g key={g}>
          <line x1={L} x2={W - R} y1={y(g)} y2={y(g)} className="grid" />
          <text x={L - 6} y={y(g) + 4} textAnchor="end" className="tick">{g}%</text>
        </g>
      ))}
      {n > 1 && <polyline points={pts} className="line" fill="none" />}
      {data.map((d, i) => (
        <g key={d.attemptId}>
          <circle cx={x(i)} cy={y(d.pct)} r={4.5} className="dot" />
          <title>
            {d.title} — {d.score}/{d.totalScore} ({d.pct}%) · {new Date(d.submittedAt).toLocaleDateString('vi-VN')}
          </title>
        </g>
      ))}
      {n > 0 && (
        <text x={x(n - 1)} y={Math.max(y(data[n - 1].pct) - 10, 12)} textAnchor="end" className="last">
          {data[n - 1].pct}%
        </text>
      )}
      <text x={L} y={H - 8} className="tick">Lần 1</text>
      {n > 1 && <text x={W - R} y={H - 8} textAnchor="end" className="tick">Lần {n}</text>}
    </svg>
  );
}

function Bars({ rows, labelOf }: { rows: any[]; labelOf: (r: any) => string }) {
  return (
    <div className="tsa-bars">
      {rows.map((r) => (
        <div key={labelOf(r)} className="tsa-bar-row">
          <div className="tsa-bar-label">{labelOf(r)}</div>
          <div className="tsa-bar-track" aria-hidden>
            <i className={r.pct < 50 ? 'weak' : ''} style={{ width: `${Math.max(r.pct, 2)}%` }} />
          </div>
          <div className="tsa-bar-val">
            {r.correct}/{r.total} <b>{r.pct}%</b>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function PracticeProgress({ kind }: { kind: string }) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    setData(null);
    setError('');
    apiFetch(`/exams/practice-room/progress?kind=${kind}`)
      .then((d) => live && setData(d))
      .catch(() => live && setError('Chưa tải được thống kê. Thử tải lại trang.'));
    return () => {
      live = false;
    };
  }, [kind]);

  if (error) return <div className="card" style={{ padding: 24, color: 'var(--color-danger)' }}>{error}</div>;
  if (!data) return <p>Đang tải…</p>;
  const s = data.summary;
  if (!s.attempts) {
    return (
      <div className="card" style={{ textAlign: 'center', padding: 36, color: 'var(--color-muted)' }}>
        <p style={{ fontSize: 15, marginBottom: 6 }}>Bạn chưa nộp bài nào trong phòng luyện này</p>
        <p style={{ fontSize: 13 }}>Làm một đề ở tab "Đề luyện", thống kê sẽ hiện ở đây.</p>
      </div>
    );
  }
  const recent = [...data.history].reverse().slice(0, 12) as Hist[];
  const weakest = data.byType.length ? data.byType[0] : null;
  return (
    <div>
      <div className="tsa-lobby-stats">
        <div><b>{s.attempts}</b><span>lượt thi</span></div>
        <div><b>{s.examsDone}/{s.examsTotal}</b><span>đề đã làm</span></div>
        <div><b>{s.avgBestPct}%</b><span>điểm cao nhất trung bình</span></div>
        <div><b>{s.bestPct}%</b><span>điểm cao nhất</span></div>
        <div><b>{s.totalMinutes}</b><span>phút luyện tập</span></div>
      </div>

      <h3 className="tsa-sec">Điểm qua các lần thi</h3>
      <div className="card tsa-chart-wrap" style={{ padding: 12 }}>
        <ScoreChart data={data.history.slice(-30)} />
        {data.history.length > 30 && <p className="tsa-note">Hiển thị 30 lượt gần nhất.</p>}
      </div>

      <h3 className="tsa-sec">Thống kê theo dạng câu</h3>
      <div className="card" style={{ padding: 16 }}>
        <Bars rows={data.byType} labelOf={(r) => TYPE_NAME[r.type] || r.type} />
        {weakest && weakest.pct < 70 && (
          <p className="tsa-note">
            Dạng cần luyện thêm: <b>{TYPE_NAME[weakest.type] || weakest.type}</b> ({weakest.pct}% đúng). Tính trên lần làm gần nhất của mỗi đề.
          </p>
        )}
        {(!weakest || weakest.pct >= 70) && <p className="tsa-note">Tính trên lần làm gần nhất của mỗi đề.</p>}
      </div>

      <h3 className="tsa-sec">Thống kê theo chuyên đề</h3>
      <div className="card" style={{ padding: 16 }}>
        {data.byTopic.length ? (
          <Bars rows={data.byTopic} labelOf={(r) => r.topic} />
        ) : (
          <p className="tsa-note" style={{ margin: 0 }}>
            Các đề trong phòng này chưa được gắn chuyên đề nên chưa thống kê được. Khi thầy cô gắn chuyên đề cho câu hỏi, mục này sẽ tự hiện.
          </p>
        )}
      </div>

      <h3 className="tsa-sec">Các lần thi gần đây</h3>
      <div className="tsa-hist">
        {recent.map((h) => (
          <div key={h.attemptId} className="tsa-hist-row">
            <div style={{ minWidth: 0 }}>
              <strong>{h.title}</strong>
              <div className="tsa-note" style={{ margin: 0 }}>
                {new Date(h.submittedAt).toLocaleString('vi-VN')}
                {h.timeSpent ? ` · ${Math.floor(h.timeSpent / 60)} phút` : ''}
              </div>
            </div>
            <span className={`badge ${h.pct >= 50 ? 'badge-success' : 'badge-danger'}`}>
              {h.score}/{h.totalScore} ({h.pct}%)
            </span>
            <Link href={`/student/attempts?exam=${h.examId}&attempt=${h.attemptId}`} className="tsa-lobby-go sm">
              Xem lại + lời giải
            </Link>
          </div>
        ))}
      </div>
    </div>
  );
}
