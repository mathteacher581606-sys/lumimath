'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { apiFetch, downloadFile } from '@/lib/api';
import AttemptReview from '@/components/AttemptReview';
import LatexRenderer from '@/components/LatexRenderer';
import { ArenaDialog } from '@/components/arena/ChallengeDialog';
import { clock, num, Rank, TYPE_LABEL } from '@/components/arena/shared';
import { countdown, Histogram, STATE_LABEL, Stats, when } from '@/components/mock/shared';
import WatchLog, { watchText } from '@/components/mock/WatchLog';

const STATUS: Record<string, string> = { doing: 'Đang làm', waiting: 'Đang ở phòng chờ', absent: 'Chưa vào', submitted: 'Đã nộp' };

export default function TeacherMockDetail() {
  const { id } = useParams() as { id: string };
  const router = useRouter();
  const [tab, setTab] = useState<'live' | 'report' | null>(null);
  const [live, setLive] = useState<any>(null);
  const [rep, setRep] = useState<any>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [open, setOpen] = useState<any>(null);
  const [byWrong, setByWrong] = useState(true);
  const first = useRef(true);

  const load = useCallback(() => {
    apiFetch(`/mock/${id}/live`)
      .then((d) => {
        setLive(d);
        if (first.current) {
          first.current = false;
          setTab(d.state === 'closed' || d.state === 'published' ? 'report' : 'live');
        }
      })
      .catch((e) => setError(e.message || 'Chưa tải được kỳ thi'));
  }, [id]);
  const loadReport = useCallback(() => {
    apiFetch(`/mock/${id}/report`).then(setRep).catch((e) => setError(e.message || 'Chưa tải được kết quả'));
  }, [id]);

  useEffect(load, [load]);
  // Theo dõi: 10 giây một lần, chỉ khi trang đang mở trước mặt
  useEffect(() => {
    if (tab !== 'live' || !live || live.state === 'published') return;
    const t = setInterval(() => !document.hidden && load(), 10000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, live?.state, load]);
  useEffect(() => {
    if (tab === 'report') loadReport();
  }, [tab, loadReport]);

  async function act(f: () => Promise<any>, done = '') {
    setBusy(true);
    setError('');
    setNote('');
    try {
      await f();
      setNote(done);
      load();
      if (tab === 'report') loadReport();
    } catch (e: any) {
      setError(e.message || 'Chưa làm được, thầy cô thử lại');
    } finally {
      setBusy(false);
      setConfirm('');
    }
  }
  const patch = (body: any) => apiFetch(`/mock/${id}`, { method: 'PATCH', body: JSON.stringify(body) });

  async function review(r: any) {
    const base = { r };
    setOpen(base);
    try {
      const d = await apiFetch(`/exams/${rep.examId}/attempts/${r.attemptId}/review`);
      setOpen((c: any) => (c === base ? { r, d } : c));
    } catch (e: any) {
      setOpen((c: any) => (c === base ? { r, error: e.message } : c));
    }
  }

  if (!live)
    return (
      <div className="page-container ar">
        {error ? <p className="sh-error" role="alert">{error}</p> : <p className="ar-note">Đang tải…</p>}
        <Link href="/teacher/mock">Về danh sách kỳ thi</Link>
      </div>
    );

  const n = (s: string) => live.rows.filter((r: any) => r.status === s).length;
  const now = +new Date(live.now);
  const questions = rep ? (byWrong ? [...rep.questions].sort((a: any, b: any) => a.average - b.average) : rep.questions) : [];
  return (
    <div className="page-container ar">
      <header>
        <Link href="/teacher/mock">Về danh sách kỳ thi</Link>
        <h1 className="page-title" style={{ marginTop: 8 }}>{live.title}</h1>
        <p className="page-subtitle">
          {STATE_LABEL[live.state]}. Mở {when(live.openAt)}, đóng {when(live.closeAt)}, công bố điểm {when(live.resultsAt)}. {live.minutes} phút, {live.count} câu.
        </p>
      </header>
      {error && <p className="sh-error" role="alert">{error}</p>}
      {note && <p role="status">{note}</p>}

      <div className="ar-map-head">
        <div className="pb-chips" role="group" aria-label="Chế độ xem">
          <button type="button" className={`pb-chip${tab === 'live' ? ' on' : ''}`} aria-pressed={tab === 'live'} onClick={() => setTab('live')}>Theo dõi</button>
          <button type="button" className={`pb-chip${tab === 'report' ? ' on' : ''}`} aria-pressed={tab === 'report'} onClick={() => setTab('report')}>Kết quả và phân tích</button>
        </div>
        {live.state === 'open' && <button type="button" className="btn btn-outline" disabled={busy} onClick={() => setConfirm('close')}>Đóng kỳ thi ngay</button>}
        {live.state === 'closed' && <button type="button" className="btn" disabled={busy} onClick={() => setConfirm('publish')}>Công bố điểm ngay</button>}
        {live.state === 'upcoming' && <button type="button" className="btn btn-outline" disabled={busy} onClick={() => setConfirm('remove')}>Xóa kỳ thi</button>}
      </div>

      {tab === 'live' && (
        <section className="card" aria-labelledby="ml-h">
          <h2 id="ml-h">
            {n('doing')} đang làm, {n('submitted')} đã nộp, {n('waiting')} ở phòng chờ, {n('absent')} chưa vào
          </h2>
          <p className="ar-note" style={{ marginBottom: 8 }}>
            {live.state === 'upcoming' ? `Mở sau ${countdown(+new Date(live.openAt) - now)}. ` : ''}Tự cập nhật mỗi 10 giây. Rời trang quá {live.maxLeaves} lần thì bài tự nộp.
          </p>
          {live.rows.length ? (
            <div className="ar-scroll">
              <table className="ar-table">
                <thead><tr><th scope="col">Học sinh</th><th scope="col">Trạng thái</th><th scope="col" className="n">Đã trả lời</th><th scope="col" className="n">Còn lại</th><th scope="col">Ghi nhận</th></tr></thead>
                <tbody>
                  {live.rows.map((r: any) => (
                    <tr key={r.id}>
                      <td>{r.name}{r.className && <><br /><span className="ar-note">{r.className}</span></>}</td>
                      <td>{r.away ? <strong className="mk-away">Đang rời trang</strong> : STATUS[r.status]}</td>
                      <td className="n">{r.status === 'doing' || r.status === 'submitted' ? `${r.answered}/${live.count}` : '—'}</td>
                      <td className="n">{r.remaining != null ? clock(r.remaining) : '—'}</td>
                      <td>{watchText(r) || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>Chưa có học sinh nào trong khóa học được chọn.</p>
          )}
        </section>
      )}

      {tab === 'report' && !rep && !error && <p className="ar-note">Đang tải kết quả…</p>}
      {tab === 'report' && rep && !rep.summary && <section className="card"><p>Chưa có bài nào được nộp.</p></section>}
      {tab === 'report' && rep?.summary && (
        <>
          <section className="card" aria-labelledby="mr-h">
            <h2 id="mr-h">Phổ điểm</h2>
            {rep.doing > 0 && <p className="pb-warn" style={{ marginBottom: 10 }}>Còn {rep.doing} em đang làm, số liệu sẽ thay đổi.</p>}
            <Stats s={rep.summary} max={rep.totalScore} />
            <Histogram bins={rep.bins} />
          </section>

          <section className="card" aria-labelledby="mq-h">
            <div className="ar-filters">
              <h2 id="mq-h" style={{ margin: 0 }}>Từng câu hỏi</h2>
              <div className="pb-chips" role="group" aria-label="Sắp xếp câu hỏi">
                <button type="button" className={`pb-chip${byWrong ? ' on' : ''}`} aria-pressed={byWrong} onClick={() => setByWrong(true)}>Khó nhất trước</button>
                <button type="button" className={`pb-chip${!byWrong ? ' on' : ''}`} aria-pressed={!byWrong} onClick={() => setByWrong(false)}>Theo thứ tự</button>
              </div>
            </div>
            <ul className="mk-qs">
              {questions.map((x: any) => (
                <li key={x.itemId}>
                  <details>
                    <summary>
                      <span><strong>Câu {x.order}</strong> <span className="ar-note">{TYPE_LABEL[x.type]}{x.topic ? `, ${x.topic}` : ''}</span></span>
                      <span className="mk-meter" aria-hidden="true"><i style={{ width: `${x.right}%` }} /></span>
                      <span className="mk-pct">{x.right}% đúng</span>
                    </summary>
                    <div className="mk-q">
                      <LatexRenderer content={x.content} />
                      <p>
                        {x.type !== 'TRUE_FALSE' && <>Đáp án: <strong>{x.answer}</strong>. </>}
                        {x.topWrong && <>Sai nhiều nhất: <strong>{x.topWrong.answer}</strong> ({x.topWrong.count} em). </>}
                        {x.parts && `Đúng từng ý: ${x.parts.map((p: any) => `${p.key.toLowerCase()}) ${p.right}%`).join(', ')}. `}
                        {x.blank > 0 && `Bỏ trống: ${x.blank} em.`}
                      </p>
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          </section>

          <section className="card" aria-labelledby="mb-h">
            <div className="ar-map-head" style={{ marginBottom: 12 }}>
              <h2 id="mb-h" style={{ margin: 0 }}>Bảng điểm</h2>
              <button type="button" className="btn btn-outline" disabled={busy} onClick={() => act(() => downloadFile(`/mock/${id}/export`, `${live.title}.xlsx`))}>Tải Excel</button>
              <button type="button" className="btn btn-outline" disabled={busy} onClick={() => act(() => apiFetch(`/exams/${rep.examId}/regrade-all`, { method: 'POST' }), 'Đã chấm lại theo đáp án hiện tại trong ngân hàng.')}>Chấm lại</button>
            </div>
            <div className="ar-scroll">
              <table className="ar-table">
                <thead><tr><th scope="col">Hạng</th><th scope="col">Học sinh</th><th scope="col" className="n">Điểm</th><th scope="col" className="n">Thời gian</th><th scope="col">Ghi nhận</th></tr></thead>
                <tbody>
                  {rep.rows.map((r: any) => (
                    <tr key={r.studentId}>
                      <td><Rank n={r.rank} /></td>
                      <td><button type="button" className="ar-link" onClick={() => review(r)}>{r.name}</button>{r.className && <><br /><span className="ar-note">{r.className}</span></>}</td>
                      <td className="n">{num(r.score)}</td>
                      <td className="n">{clock(r.seconds)}</td>
                      <td>{watchText(r.watch) || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {confirm && (
        <ArenaDialog title={{ close: 'Đóng kỳ thi ngay?', publish: 'Công bố điểm ngay?', remove: 'Xóa kỳ thi?' }[confirm]!} onClose={() => setConfirm('')}>
          <p>
            {confirm === 'close' && `${n('doing')} em đang làm sẽ bị nộp bài bằng phần đã lưu. Không mở lại được.`}
            {confirm === 'publish' && 'Học sinh xem được điểm, lời giải và xếp hạng ngay. Không ẩn lại được.'}
            {confirm === 'remove' && 'Kỳ thi và thông báo đã gửi sẽ bị xóa. Đề gốc trong Kho đề vẫn giữ nguyên.'}
          </p>
          <div className="ar-go">
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() =>
                confirm === 'remove'
                  ? act(async () => {
                      await apiFetch(`/mock/${id}`, { method: 'DELETE' });
                      router.replace('/teacher/mock');
                    })
                  : act(() => patch(confirm === 'close' ? { closeNow: true } : { publishNow: true }), confirm === 'close' ? 'Đã đóng kỳ thi.' : 'Đã công bố điểm.')
              }
            >
              {busy ? 'Đang xử lý…' : { close: 'Đóng kỳ thi', publish: 'Công bố điểm', remove: 'Xóa' }[confirm]}
            </button>
            <button type="button" className="btn btn-outline" onClick={() => setConfirm('')}>Hủy</button>
          </div>
        </ArenaDialog>
      )}
      {open && (
        <ArenaDialog title={open.r.name} wide onClose={() => setOpen(null)}>
          <p><strong>{num(open.r.score)}/{num(rep.totalScore)} điểm</strong>, làm trong {clock(open.r.seconds)}.</p>
          <WatchLog w={open.r.watch} />
          {open.error ? <p className="sh-error" role="alert">{open.error}</p> : open.d ? <AttemptReview results={open.d.results} answersVisible /> : <p className="ar-note">Đang tải bài làm…</p>}
        </ArenaDialog>
      )}
    </div>
  );
}
