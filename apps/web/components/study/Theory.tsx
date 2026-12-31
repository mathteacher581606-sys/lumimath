'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';
import LatexRenderer from '@/components/LatexRenderer';
import { ArenaDialog } from '@/components/arena/ChallengeDialog';

export type TheoryRef = { topicId: string; name: string; hasContent: boolean; lesson: { id: string; title: string; courseId: string } | null };

/** Nút "Xem lại lý thuyết": có bản tóm tắt thì mở ngay tại chỗ, chỉ có bài giảng thì dẫn sang bài giảng. */
export default function TheoryButton({ theory }: { theory: TheoryRef | null }) {
  const [open, setOpen] = useState(false);
  if (!theory) return null;
  const { lesson } = theory;
  if (!theory.hasContent && lesson)
    return <Link className="ar-link st-go" href={`/student/courses/${lesson.courseId}?lesson=${lesson.id}`}>Xem lại bài giảng: {lesson.title}</Link>;
  return (
    <>
      <button type="button" className="ar-link st-go" onClick={() => setOpen(true)}>Xem lại lý thuyết</button>
      {open && <TheoryDialog theory={theory} onClose={() => setOpen(false)} />}
    </>
  );
}

function TheoryDialog({ theory, onClose }: { theory: TheoryRef; onClose: () => void }) {
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    apiFetch(`/study/theory/${theory.topicId}`)
      .then((d) => live && setContent(d.content))
      .catch((e) => live && setError(e.message || 'Chưa tải được lý thuyết'));
    return () => {
      live = false;
    };
  }, [theory.topicId]);
  return (
    <ArenaDialog title={theory.name} wide onClose={onClose}>
      {error ? <p className="sh-error" role="alert">{error}</p> : content === null ? <p className="ar-note">Đang tải…</p> : <div className="st-theory"><LatexRenderer content={content} /></div>}
      {theory.lesson && (
        <p><Link className="ar-link st-go" href={`/student/courses/${theory.lesson.courseId}?lesson=${theory.lesson.id}`}>Học bài giảng: {theory.lesson.title}</Link></p>
      )}
    </ArenaDialog>
  );
}
