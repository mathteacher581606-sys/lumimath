'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import AskInbox from '@/components/insight/AskInbox';
import ClassView from '@/components/insight/ClassView';
import ReviewList from '@/components/insight/ReviewList';
import TheoryManager from '@/components/insight/TheoryManager';

export default function InsightPage() {
  const [tab, setTab] = useState('');
  const [count, setCount] = useState<Record<string, number>>({});
  useEffect(() => {
    const m = new URLSearchParams(window.location.search).get('muc') || '';
    setTab(['cau', 'hoi', 'lythuyet'].includes(m) ? m : 'lop');
    apiFetch('/study-admin/asks').then((d) => setCount((c) => ({ ...c, hoi: d.open }))).catch(() => {});
  }, []);
  const tabs = [
    { key: 'lop', label: 'Lớp đang yếu gì' },
    { key: 'hoi', label: 'Học sinh hỏi' },
    { key: 'cau', label: 'Câu cần xem lại' },
    { key: 'lythuyet', label: 'Lý thuyết theo chủ đề' },
  ];
  return (
    <div className="page-container ar">
      <header>
        <h1 className="page-title">Phân tích lớp</h1>
        <p className="page-subtitle">Lớp đang yếu phần nào, học sinh hỏi gì và câu hỏi nào cần thầy cô xem lại.</p>
      </header>
      <div className="pb-chips" role="group" aria-label="Chọn mục">
        {tabs.map((t) => (
          <button key={t.key} type="button" className={`pb-chip${tab === t.key ? ' on' : ''}`} aria-pressed={tab === t.key} onClick={() => { setTab(t.key); window.history.replaceState(null, '', `?muc=${t.key}`); }}>
            {t.label}{count[t.key] ? ` (${count[t.key]})` : ''}
          </button>
        ))}
      </div>
      {tab === 'lop' && <ClassView />}
      {tab === 'hoi' && <AskInbox onCount={(n) => setCount((c) => ({ ...c, hoi: n }))} />}
      {tab === 'cau' && <ReviewList onCount={(n) => setCount((c) => ({ ...c, cau: n }))} />}
      {tab === 'lythuyet' && <TheoryManager />}
    </div>
  );
}
