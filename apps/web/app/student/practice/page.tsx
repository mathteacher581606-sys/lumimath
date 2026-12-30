'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';
import PasscodeGate from '@/components/PasscodeGate';
import BackButton from '@/components/BackButton';
import PracticeProgress from '@/components/tsa/PracticeProgress';
import PracticeRanking from '@/components/tsa/PracticeRanking';

const TYPES = [
  {
    key: 'PRACTICE_TSA',
    name: 'Đánh giá tư duy',
    short: 'TSA',
    org: 'ĐH Bách khoa Hà Nội',
    color: 'linear-gradient(120deg, #8f0f19 0%, #b3121f 55%, #d9363e 100%)',
    desc: '3 phần: Tư duy Toán học · Tư duy Đọc hiểu · Tư duy Khoa học (môn Toán đang mở)',
    available: true,
  },
  {
    key: 'PRACTICE_HSA',
    name: 'Đánh giá năng lực',
    short: 'HSA',
    org: 'ĐHQG Hà Nội',
    color: 'linear-gradient(120deg, var(--color-accent) 0%, var(--color-accent) 60%, var(--color-accent) 100%)',
    desc: '3 phần: Tư duy định lượng · Tư duy định tính · Khoa học',
    available: false,
  },
];

type Filter = 'all' | 'todo' | 'doing' | 'done';

function shortTitle(t: string) {
  const m = /(\d+)\s*$/.exec(t || '');
  return m ? m[1] : '•';
}

export default function PracticeRoomPage() {
  return (
    <PasscodeGate title="Phòng luyện đề">
      <PracticeRoomPageBody />
    </PasscodeGate>
  );
}

function PracticeRoomPageBody() {
  const [kind, setKind] = useState('PRACTICE_TSA');
  const [exams, setExams] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<'exams' | 'progress' | 'ranking'>('exams');

  useEffect(() => {
    load(kind);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  async function load(k: string) {
    setLoading(true);
    setError('');
    try {
      const data = await apiFetch(`/exams/practice-room?kind=${k}`);
      setExams(data || []);
    } catch (e) {
      console.error(e);
      setError('Chưa tải được danh sách đề. Thử tải lại trang.');
    } finally {
      setLoading(false);
    }
  }

  const stats = useMemo(() => {
    const done = exams.filter((e) => e.attempts > 0);
    const avg = done.length
      ? done.reduce((s, e) => s + (e.totalScore ? (e.bestScore / e.totalScore) * 100 : 0), 0) / done.length
      : null;
    return { total: exams.length, done: done.length, avg };
  }, [exams]);

  const shown = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return exams.filter((e) => {
      if (kw && !String(e.title).toLowerCase().includes(kw)) return false;
      if (filter === 'todo') return e.attempts === 0 && !e.inProgress;
      if (filter === 'doing') return e.inProgress;
      if (filter === 'done') return e.attempts > 0;
      return true;
    });
  }, [exams, filter, q]);

  const FILTERS: { key: Filter; label: string }[] = [
    { key: 'all', label: 'Tất cả' },
    { key: 'todo', label: 'Chưa làm' },
    { key: 'doing', label: 'Đang làm dở' },
    { key: 'done', label: 'Đã làm' },
  ];

  return (
    <div className="page-container tsa-lobby">
      <BackButton to="/student" label="Về Trang chủ" />
      <h1 className="page-title">🎯 Phòng luyện đề</h1>
      <p className="page-subtitle">
        Luyện đề thi thật — giao diện và thời gian giống hệt khi thi. Chọn kỳ thi rồi chọn đề để bắt đầu.
      </p>

      {/* Chọn kỳ thi */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16, marginBottom: 24 }}>
        {TYPES.map((t) => (
          <div
            key={t.key}
            onClick={() => t.available && setKind(t.key)}
            style={{
              borderRadius: 16,
              padding: 20,
              color: '#fff',
              cursor: t.available ? 'pointer' : 'not-allowed',
              opacity: t.available ? 1 : 0.55,
              background: t.color,
              boxShadow: '0 10px 26px rgba(0,0,0,0.16)',
              border: kind === t.key ? '3px solid #ffd27a' : '3px solid transparent',
            }}
          >
            <div style={{ fontSize: 13, opacity: 0.85, fontWeight: 700 }}>{t.org}</div>
            <div style={{ fontSize: 26, fontWeight: 800, margin: '4px 0 2px' }}>{t.short}</div>
            <div style={{ fontSize: 15, fontWeight: 700 }}>{t.name}</div>
            <div style={{ fontSize: 12.5, opacity: 0.9, marginTop: 8, lineHeight: 1.5 }}>{t.desc}</div>
            {!t.available && (
              <div style={{ marginTop: 10, fontSize: 12, fontWeight: 800, background: 'rgba(255,255,255,0.2)', display: 'inline-block', padding: '3px 10px', borderRadius: 999 }}>
                🚧 Sắp ra mắt
              </div>
            )}
          </div>
        ))}
      </div>

      <h2 style={{ fontSize: 18, marginBottom: 12 }}>
        {TYPES.find((t) => t.key === kind)?.short} — Tư duy Toán học
      </h2>

      <div className="tsa-tabs" role="tablist">
        {([['exams', 'Đề luyện'], ['progress', 'Tiến bộ của tôi'], ['ranking', 'Xếp hạng lớp']] as const).map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            className={`tsa-tab${tab === k ? ' on' : ''}`}
            onClick={() => setTab(k)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'progress' && <PracticeProgress kind={kind} />}
      {tab === 'ranking' && <PracticeRanking kind={kind} exams={exams} />}

      {tab === 'exams' && (<>
      {/* Tổng quan tiến độ */}
      {!loading && stats.total > 0 && (
        <div className="tsa-lobby-stats">
          <div>
            <b>{stats.done}/{stats.total}</b>
            <span>đề đã làm</span>
          </div>
          <div>
            <b>{stats.avg == null ? '—' : `${Math.round(stats.avg)}%`}</b>
            <span>điểm cao nhất trung bình</span>
          </div>
          <div className="tsa-lobby-bar" aria-hidden>
            <i style={{ width: `${stats.total ? (stats.done / stats.total) * 100 : 0}%` }} />
          </div>
        </div>
      )}

      {/* Lọc + tìm */}
      {!loading && stats.total > 0 && (
        <div className="tsa-lobby-tools">
          <div className="tsa-lobby-chips" role="tablist">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                role="tab"
                aria-selected={filter === f.key}
                className={`tsa-chip${filter === f.key ? ' on' : ''}`}
                onClick={() => setFilter(f.key)}
              >
                {f.label}
              </button>
            ))}
          </div>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Tìm đề (ví dụ: 12)"
            aria-label="Tìm đề"
            style={{ maxWidth: 220 }}
          />
        </div>
      )}

      {/* Danh sách đề */}
      {loading ? (
        <p>Đang tải…</p>
      ) : error ? (
        <div className="card" style={{ padding: 24, color: 'var(--color-danger)' }}>{error}</div>
      ) : exams.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: 40, color: 'var(--color-muted)' }}>
          <p style={{ fontSize: 15, marginBottom: 8 }}>Chưa có đề luyện cho kỳ thi này</p>
          <p style={{ fontSize: 13 }}>Giáo viên đang soạn đề — quay lại sau nhé!</p>
        </div>
      ) : shown.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: 32, color: 'var(--color-muted)' }}>
          Không có đề nào khớp bộ lọc.
        </div>
      ) : (
        <div className="tsa-lobby-grid">
          {shown.map((e) => {
            const pct = e.bestScore != null && e.totalScore ? Math.round((e.bestScore / e.totalScore) * 100) : null;
            return (
              <div key={e.id} className="tsa-lobby-card">
                <div className="tsa-lobby-num" aria-hidden>{shortTitle(e.title)}</div>
                <div className="tsa-lobby-main">
                  <h3>{e.title}</h3>
                  <div className="tsa-lobby-meta">
                    <span>{e.questionCount} câu</span>
                    <span>⏱ {e.duration} phút</span>
                    {e.attempts > 0 && <span>Đã làm {e.attempts} lần</span>}
                  </div>
                  {e.inProgress ? (
                    <div className="tsa-lobby-state doing">Đang làm dở — vào lại để làm tiếp</div>
                  ) : pct != null ? (
                    <div className="tsa-lobby-state done">
                      Cao nhất: {e.bestScore}/{e.totalScore} ({pct}%)
                    </div>
                  ) : (
                    <div className="tsa-lobby-state">Chưa làm</div>
                  )}
                </div>
                <div className="tsa-lobby-actions">
                  <Link href={`/student/exams/${e.id}/take`} className="tsa-lobby-go">
                    {e.inProgress ? 'Làm tiếp' : e.attempts > 0 ? 'Làm lại' : 'Vào thi'}
                  </Link>
                  {e.attempts > 0 && (
                    <Link href={`/student/attempts?exam=${e.id}`} className="tsa-lobby-link">
                      Xem lại + lời giải
                    </Link>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      </>)}
    </div>
  );
}
