'use client';

import { useEffect, useState } from 'react';
import ClassView from '@/components/insight/ClassView';
import ReviewList from '@/components/insight/ReviewList';

export default function InsightPage() {
  const [tab, setTab] = useState<'class' | 'questions'>('class');
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('muc') === 'cau') setTab('questions');
  }, []);
  return (
    <div className="page-container ar">
      <header>
        <h1 className="page-title">Phân tích lớp</h1>
        <p className="page-subtitle">Lớp đang yếu phần nào, và câu hỏi nào cần thầy cô xem lại.</p>
      </header>
      <div className="pb-chips" role="group" aria-label="Chọn mục">
        <button type="button" className={`pb-chip${tab === 'class' ? ' on' : ''}`} aria-pressed={tab === 'class'} onClick={() => setTab('class')}>Lớp đang yếu gì</button>
        <button type="button" className={`pb-chip${tab === 'questions' ? ' on' : ''}`} aria-pressed={tab === 'questions'} onClick={() => setTab('questions')}>Câu cần xem lại{count ? ` (${count})` : ''}</button>
      </div>
      {tab === 'class' ? <ClassView /> : <ReviewList onCount={setCount} />}
    </div>
  );
}
