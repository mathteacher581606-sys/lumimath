'use client';

import { useEffect, useState } from 'react';
import GoalPlan from '@/components/study/GoalPlan';
import MyAsks from '@/components/study/MyAsks';
import WrongBook from '@/components/study/WrongBook';

const TABS = [
  { key: 'tuan', label: 'Kế hoạch tuần' },
  { key: 'sai', label: 'Sổ câu sai' },
  { key: 'hoi', label: 'Câu em đã hỏi' },
];

export default function StudyPage() {
  const [tab, setTab] = useState('');
  useEffect(() => {
    const m = new URLSearchParams(window.location.search).get('muc') || '';
    setTab(TABS.some((t) => t.key === m) ? m : 'tuan');
  }, []);
  function open(key: string) {
    setTab(key);
    window.history.replaceState(null, '', `?muc=${key}`);
  }
  return (
    <div className="page-container ar">
      <header>
        <h1 className="page-title">Góc ôn tập</h1>
        <p className="page-subtitle">Đặt mục tiêu, ôn lại câu đã sai và hỏi thầy cô chỗ chưa hiểu.</p>
      </header>
      <div className="pb-chips" role="group" aria-label="Chọn mục">
        {TABS.map((t) => <button key={t.key} type="button" className={`pb-chip${tab === t.key ? ' on' : ''}`} aria-pressed={tab === t.key} onClick={() => open(t.key)}>{t.label}</button>)}
      </div>
      {tab === 'tuan' && <GoalPlan onOpenBook={() => open('sai')} />}
      {tab === 'sai' && <WrongBook />}
      {tab === 'hoi' && <MyAsks />}
    </div>
  );
}
