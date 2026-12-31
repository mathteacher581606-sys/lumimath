'use client';

// Phòng thi TSA kiểu thi trên máy tính (CBT): giới thiệu → hướng dẫn → làm bài theo từng phần
// (đồng hồ riêng mỗi phần) → xác nhận kết thúc → kết quả. Dữ liệu từ POST /exams/:id/start.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api';
import AttemptReview from '@/components/AttemptReview';
import TsaQuestion, { answerState, normalizeForSubmit, TsaQ, TYPE_NAME } from './TsaQuestion';

type Section = { title: string; duration: number; count: number };
type Screen = 'intro' | 'guide' | 'exam' | 'result';

const GUIDE_KEY = 'lm_tsa_guide_done';
const LOCAL_KEY = (attemptId: string) => `lm_tsa_${attemptId}`;

function fmt(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(r).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function clock(d: Date): string {
  return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

// Câu mẫu cho màn hướng dẫn (không lưu, không chấm)
const GUIDE: TsaQ[] = [
  {
    itemId: 'g1',
    type: 'MCQ',
    content: 'Nghiệm của phương trình $2x - 6 = 0$ là',
    options: [
      { id: 'A', text: '$x = 2$' },
      { id: 'B', text: '$x = 3$' },
      { id: 'C', text: '$x = -3$' },
      { id: 'D', text: '$x = 6$' },
    ],
  },
  {
    itemId: 'g2',
    type: 'MULTI_ANSWER',
    content: 'Những số nào sau đây là số nguyên tố?',
    options: [
      { id: 'A', text: '$2$' },
      { id: 'B', text: '$9$' },
      { id: 'C', text: '$11$' },
      { id: 'D', text: '$15$' },
    ],
  },
  {
    itemId: 'g3',
    type: 'TRUE_FALSE',
    content: 'Cho hàm số $y = x^2$. Mỗi phát biểu sau đây là đúng hay sai?',
    options: [
      { id: 'a', text: 'Hàm số đồng biến trên $(0;+\\infty)$.' },
      { id: 'b', text: 'Đồ thị hàm số đi qua điểm $(1;2)$.' },
      { id: 'c', text: 'Hàm số đạt cực tiểu tại $x = 0$.' },
    ],
  },
  {
    itemId: 'g4',
    type: 'DRAG_DROP',
    content: 'Cấp số cộng $2, 5, 8, \\ldots$ có công sai bằng \\oktha{} và số hạng thứ năm bằng \\oktha{}.',
    options: [
      { id: '1', text: '$3$' },
      { id: '2', text: '$14$' },
      { id: '3', text: '$11$' },
      { id: '4', text: '$5$' },
    ],
  },
  {
    itemId: 'g5',
    type: 'SHORT_ANSWER',
    content: '\\yeucau{Điền số thích hợp vào chỗ trống.}\nGiá trị của $\\log_2 8$ là \\otraloi{}.',
    options: null,
  },
];

export default function TsaExamRoom({ data, examId }: { data: any; examId: string }) {
  const router = useRouter();
  const questions: (TsaQ & { order: number; score: number })[] = data.questions || [];
  const total = questions.length;

  // ---- Các phần thi: theo cấu hình đề; không có thì 1 phần duy nhất ----
  const sections: Section[] = useMemo(() => {
    const cfg: Section[] = Array.isArray(data.sections) ? data.sections : [];
    const sum = cfg.reduce((t, s) => t + (Number(s.count) || 0), 0);
    if (cfg.length && sum === total) return cfg;
    return [{ title: cfg[0]?.title || 'Bài thi', duration: Number(data.duration) || 60, count: total }];
  }, [data.sections, data.duration, total]);
  const secStart = useMemo(() => {
    const out: number[] = [];
    let k = 0;
    for (const s of sections) {
      out.push(k);
      k += s.count;
    }
    return out;
  }, [sections]);
  const secOf = (i: number) => {
    for (let s = sections.length - 1; s >= 0; s--) if (i >= secStart[s]) return s;
    return 0;
  };

  // ---- Trạng thái ----
  const [screen, setScreen] = useState<Screen>('intro');
  const [answers, setAnswers] = useState<Record<string, any>>(() => data.savedAnswers || {});
  const [marked, setMarked] = useState<string[]>([]);
  const [sec, setSec] = useState(0); // phần đang làm
  const [secUsed, setSecUsed] = useState<number[]>(() => sections.map(() => 0)); // giây đã dùng mỗi phần
  const [cur, setCur] = useState(0);
  const [confirm, setConfirm] = useState<null | 'section' | 'timeup'>(null);
  const [saveState, setSaveState] = useState<{ at: Date | null; err: boolean; busy: boolean }>({ at: null, err: false, busy: false });
  const [toast, setToast] = useState('');
  const [result, setResult] = useState<any>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitErr, setSubmitErr] = useState('');
  const [showReview, setShowReview] = useState(false);
  const [guideIdx, setGuideIdx] = useState(0);
  const [guideAns, setGuideAns] = useState<Record<string, any>>({});
  const [now, setNow] = useState(Date.now());

  const answersRef = useRef(answers);
  answersRef.current = answers;
  const dirtyRef = useRef(false);
  const secStartedAt = useRef<number>(0); // mốc bắt đầu tính giờ phần hiện tại
  const secUsedRef = useRef(secUsed);
  secUsedRef.current = secUsed;
  const secRef = useRef(sec);
  secRef.current = sec;
  const submittedRef = useRef(false);
  const warned = useRef<Record<string, boolean>>({});

  // ---- Khôi phục bài làm dở (máy chủ + bản sao trên máy) ----
  useEffect(() => {
    try {
      const raw = localStorage.getItem(LOCAL_KEY(data.attemptId));
      if (raw) {
        const loc = JSON.parse(raw);
        if (Array.isArray(loc.marked)) setMarked(loc.marked);
        if (Array.isArray(loc.secUsed) && loc.secUsed.length === sections.length) setSecUsed(loc.secUsed);
        if (typeof loc.sec === 'number' && loc.sec < sections.length) setSec(loc.sec);
        if (typeof loc.cur === 'number' && loc.cur < total) setCur(loc.cur);
        // bản trên máy mới hơn (mất mạng chưa kịp lưu) → ưu tiên
        if (loc.answers && loc.savedAt && (!data.resume || loc.savedAt > Date.now() - 6 * 3600 * 1000)) {
          setAnswers((a) => ({ ...a, ...loc.answers }));
        }
        return;
      }
    } catch {
      /* bỏ qua */
    }
    // Không có bản trên máy: suy ra phần đang làm từ thời gian đã dùng
    if (data.resume && data.savedTimeSpent) {
      let left = Number(data.savedTimeSpent) || 0;
      const used = sections.map(() => 0);
      let s = 0;
      for (; s < sections.length; s++) {
        const d = sections[s].duration * 60;
        if (left >= d && s < sections.length - 1) {
          used[s] = d;
          left -= d;
        } else {
          used[s] = Math.min(left, d);
          break;
        }
      }
      setSecUsed(used);
      setSec(Math.min(s, sections.length - 1));
      setCur(secStart[Math.min(s, sections.length - 1)] || 0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Đồng hồ ----
  useEffect(() => {
    if (screen !== 'exam' || result) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [screen, result]);

  const usedNow = (s: number) => {
    const base = secUsedRef.current[s] || 0;
    if (s === secRef.current && secStartedAt.current) return base + (now - secStartedAt.current) / 1000;
    return base;
  };
  const secLeft = sections[sec] ? sections[sec].duration * 60 - usedNow(sec) : 0;
  const totalUsed = sections.reduce((t, _s, i) => t + usedNow(i), 0);

  // Dừng / chạy lại mốc tính giờ khi mở hộp xác nhận (thời gian vẫn tính như phòng thi thật)
  const pauseClock = useCallback(() => {
    if (!secStartedAt.current) return;
    const add = (Date.now() - secStartedAt.current) / 1000;
    secStartedAt.current = Date.now();
    setSecUsed((u) => u.map((v, i) => (i === secRef.current ? v + add : v)));
  }, []);

  // Cảnh báo sắp hết giờ + hết giờ
  useEffect(() => {
    if (screen !== 'exam' || result || submitting) return;
    const key = `${sec}`;
    if (secLeft <= 300 && secLeft > 60 && !warned.current[key + '5']) {
      warned.current[key + '5'] = true;
      flash('Còn 5 phút cho phần thi này');
    }
    if (secLeft <= 60 && secLeft > 0 && !warned.current[key + '1']) {
      warned.current[key + '1'] = true;
      flash('Còn 1 phút!');
    }
    if (secLeft <= 0 && !warned.current[key + '0']) {
      warned.current[key + '0'] = true;
      pauseClock();
      setConfirm('timeup');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now]);

  function flash(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  }

  // ---- Lưu tự động ----
  const persistLocal = useCallback(() => {
    try {
      localStorage.setItem(
        LOCAL_KEY(data.attemptId),
        JSON.stringify({
          answers: answersRef.current,
          marked,
          sec: secRef.current,
          cur,
          secUsed: secUsedRef.current.map((v, i) =>
            i === secRef.current && secStartedAt.current ? v + (Date.now() - secStartedAt.current) / 1000 : v,
          ),
          savedAt: Date.now(),
        }),
      );
    } catch {
      /* bộ nhớ trình duyệt đầy / bị chặn */
    }
  }, [data.attemptId, marked, cur]);

  const saveServer = useCallback(async () => {
    if (submittedRef.current) return;
    dirtyRef.current = false;
    setSaveState((s) => ({ ...s, busy: true }));
    const used = secUsedRef.current.reduce(
      (t, v, i) => t + v + (i === secRef.current && secStartedAt.current ? (Date.now() - secStartedAt.current) / 1000 : 0),
      0,
    );
    try {
      await apiFetch(`/exams/${data.examId}/attempts/${data.attemptId}/autosave`, {
        method: 'POST',
        body: JSON.stringify({ answers: answersRef.current, timeSpent: Math.round(used) }),
      });
      setSaveState({ at: new Date(), err: false, busy: false });
    } catch {
      dirtyRef.current = true;
      setSaveState((s) => ({ ...s, err: true, busy: false }));
    }
  }, [data.examId, data.attemptId]);

  useEffect(() => {
    if (screen !== 'exam' || result) return;
    const t = setInterval(() => {
      persistLocal();
      if (dirtyRef.current) saveServer();
    }, 8000);
    return () => clearInterval(t);
  }, [screen, result, persistLocal, saveServer]);

  function setAnswer(itemId: string, v: any) {
    setAnswers((a) => {
      const next = { ...a };
      if (v === null || v === undefined) delete next[itemId];
      else next[itemId] = v;
      return next;
    });
    dirtyRef.current = true;
  }

  function goto(i: number) {
    if (i < 0 || i >= total) return;
    if (secOf(i) !== sec) return; // phần khác: không chuyển được (phần trước đã khoá, phần sau chưa mở)
    setCur(i);
    persistLocal();
    if (dirtyRef.current) saveServer();
  }

  function toggleMark(itemId: string) {
    setMarked((m) => (m.includes(itemId) ? m.filter((x) => x !== itemId) : [...m, itemId]));
  }

  // ---- Bắt đầu ----
  async function begin() {
    secStartedAt.current = Date.now();
    setNow(Date.now());
    setScreen('exam');
    setCur((c) => (secOf(c) === sec ? c : secStart[sec] || 0));
    try {
      await document.documentElement.requestFullscreen?.();
    } catch {
      /* trình duyệt không hỗ trợ toàn màn hình */
    }
  }

  // ---- Kết thúc phần / nộp bài ----
  function openEndSection() {
    pauseClock();
    setConfirm('section');
  }
  function cancelEnd() {
    secStartedAt.current = Date.now();
    setConfirm(null);
  }
  async function endSection() {
    pauseClock();
    secStartedAt.current = 0;
    if (sec < sections.length - 1) {
      const nx = sec + 1;
      setSec(nx);
      setCur(secStart[nx]);
      setConfirm(null);
      secStartedAt.current = Date.now();
      setNow(Date.now());
      persistLocal();
      saveServer();
      flash(`Bắt đầu phần ${nx + 1}: ${sections[nx].title}`);
      return;
    }
    await submit();
  }

  async function submit() {
    if (submittedRef.current) return;
    submittedRef.current = true;
    setSubmitting(true);
    setSubmitErr('');
    const finalAnswers: Record<string, any> = {};
    for (const q of questions) {
      const v = answersRef.current[q.itemId];
      if (v === undefined || v === null) continue;
      finalAnswers[q.itemId] = normalizeForSubmit(q, v);
    }
    const timeSpent = Math.round(secUsedRef.current.reduce((t, v) => t + v, 0));
    try {
      const r = await apiFetch(`/exams/${examId}/submit`, {
        method: 'POST',
        body: JSON.stringify({ attemptId: data.attemptId, answers: finalAnswers, timeSpent }),
      });
      setResult({ ...r, timeSpent });
      setConfirm(null);
      setScreen('result');
      try {
        localStorage.removeItem(LOCAL_KEY(data.attemptId));
      } catch {
        /* bỏ qua */
      }
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
      apiFetch(`/exam-assignments/${examId}/sync`, { method: 'POST' }).catch(() => {});
    } catch (e: any) {
      submittedRef.current = false;
      setSubmitErr(e?.message || 'Nộp bài không thành công. Bài làm vẫn được lưu, em bấm nộp lại nhé.');
    } finally {
      setSubmitting(false);
    }
  }

  // ---- Phím tắt: ← → chuyển câu ----
  useEffect(() => {
    if (screen !== 'exam' || confirm) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowRight') goto(cur + 1);
      if (e.key === 'ArrowLeft') goto(cur - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // =========================== GIAO DIỆN ===========================
  const cand = data.candidate || { name: 'Thí sinh', code: '' };
  const header = (
    <header className="tsa-head">
      <div className="tsa-brand">
        <div className="tsa-brand-mark" aria-hidden="true">
          TSA
        </div>
        <div style={{ minWidth: 0 }}>
          <div className="tsa-brand-title">BÀI THI ĐÁNH GIÁ TƯ DUY</div>
          <div className="tsa-brand-sub">{data.title}</div>
        </div>
      </div>
      <div className="tsa-cand">
        <div style={{ minWidth: 0 }}>
          Thí sinh<b>{cand.name}</b>
        </div>
        <div>
          Mã thí sinh<b className="mono">{cand.code}</b>
        </div>
      </div>
      <div className="tsa-head-right">
        {screen === 'exam' && (
          <>
            <div
              className={`tsa-timer${secLeft <= 300 ? ' is-low' : ''}${secLeft <= 60 ? ' is-critical' : ''}`}
              role="timer"
              aria-label={`Thời gian còn lại ${fmt(secLeft)}`}
            >
              <small>Còn lại</small>
              <span>{fmt(secLeft)}</span>
            </div>
            <button type="button" className="tsa-btn tsa-btn-primary" onClick={openEndSection} disabled={submitting}>
              {sec < sections.length - 1 ? 'Kết thúc phần thi' : 'Nộp bài'}
            </button>
          </>
        )}
      </div>
    </header>
  );

  const sectionBar = (
    <nav className="tsa-sections" aria-label="Các phần thi">
      {sections.map((s, i) => {
        const st = screen === 'result' || i < sec ? 'is-done' : i === sec && screen === 'exam' ? 'is-current' : '';
        return (
          <div key={i} className={`tsa-sec ${st}`} aria-current={st === 'is-current' ? 'step' : undefined}>
            <span className="tsa-sec-dot">{st === 'is-done' ? '✓' : i + 1}</span>
            <span>
              {s.title} <span className="tsa-sec-meta">· {s.count} câu · {s.duration} phút</span>
            </span>
          </div>
        );
      })}
    </nav>
  );

  // ----- 1. Giới thiệu -----
  if (screen === 'intro') {
    const guideDone = typeof window !== 'undefined' && localStorage.getItem(GUIDE_KEY) === '1';
    return (
      <div className="tsa-room">
        {header}
        <div className="tsa-page">
          <div className="tsa-panel">
            <h1>BÀI THI ĐÁNH GIÁ TƯ DUY</h1>
            <div style={{ color: 'var(--tsa-muted)' }}>
              {data.title} · {data.practiceMode ? 'Chế độ luyện tập' : 'Chế độ thi mô phỏng'}
            </div>
            <div className="tsa-info">
              <div>
                Thí sinh<b>{cand.name}</b>
              </div>
              <div>
                Mã thí sinh<b className="mono">{cand.code}</b>
              </div>
              <div>
                Tổng số câu<b>{total} câu</b>
              </div>
              <div>
                Tổng thời gian<b>{sections.reduce((t, s) => t + s.duration, 0)} phút</b>
              </div>
            </div>

            <h2>Cấu trúc bài thi</h2>
            <table className="tsa-table">
              <thead>
                <tr>
                  <th>Phần thi</th>
                  <th className="num">Số câu</th>
                  <th className="num">Thời gian</th>
                </tr>
              </thead>
              <tbody>
                {sections.map((s, i) => (
                  <tr key={i}>
                    <td>
                      Phần {i + 1}. {s.title}
                    </td>
                    <td className="num">{s.count}</td>
                    <td className="num">{s.duration} phút</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <h2>Hướng dẫn làm bài</h2>
            <ul>
              <li>Mỗi phần thi có đồng hồ đếm ngược riêng. Hết giờ, phần thi đó tự kết thúc.</li>
              {sections.length > 1 && <li>Đã kết thúc một phần thi thì không quay lại phần đó được.</li>}
              <li>
                Bài có 5 dạng câu hỏi: chọn một đáp án, chọn nhiều đáp án, Đúng/Sai, kéo thả và điền đáp án. Câu có
                nhiều ý phải trả lời đúng <b>tất cả các ý</b> mới được tính điểm.
              </li>
              <li>Bấm số câu ở bảng bên phải để chuyển nhanh; dùng nút “Đánh dấu xem lại” cho câu cần xem lại.</li>
              <li>Câu trả lời được lưu tự động. Nếu mất mạng hoặc tải lại trang, em vào lại đề để làm tiếp.</li>
              <li>Đáp án và lời giải chỉ hiện sau khi nộp bài.</li>
            </ul>
            {data.resume && (
              <p className="tsa-note">Em đang có bài làm dở. Bấm “Tiếp tục làm bài” để làm tiếp từ chỗ đã lưu.</p>
            )}
            <div className="tsa-actions">
              {!guideDone && (
                <button type="button" className="tsa-btn tsa-btn-lg" onClick={() => setScreen('guide')}>
                  Xem hướng dẫn thao tác
                </button>
              )}
              <button type="button" className="tsa-btn tsa-btn-primary tsa-btn-lg" onClick={begin}>
                {data.resume ? 'TIẾP TỤC LÀM BÀI' : 'BẮT ĐẦU LÀM BÀI'}
              </button>
            </div>
            {guideDone && (
              <p style={{ textAlign: 'center', marginTop: 10, fontSize: 13 }}>
                <button type="button" className="tsa-btn" onClick={() => setScreen('guide')}>
                  Xem lại hướng dẫn thao tác
                </button>
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ----- 2. Hướng dẫn tương tác -----
  if (screen === 'guide') {
    const g = GUIDE[guideIdx];
    const done = () => {
      try {
        localStorage.setItem(GUIDE_KEY, '1');
      } catch {
        /* bỏ qua */
      }
      setScreen('intro');
    };
    return (
      <div className="tsa-room">
        {header}
        <div className="tsa-page">
          <div className="tsa-panel">
            <h1>Làm quen thao tác</h1>
            <p style={{ color: 'var(--tsa-muted)' }}>
              Thử trả lời các câu mẫu dưới đây. Câu mẫu không được chấm và không tính thời gian.
            </p>
            <div className="tsa-guide-tabs" role="tablist">
              {GUIDE.map((x, i) => (
                <button
                  key={x.itemId}
                  type="button"
                  role="tab"
                  aria-selected={i === guideIdx}
                  className="tsa-btn"
                  onClick={() => setGuideIdx(i)}
                >
                  {i + 1}. {TYPE_NAME[x.type]}
                </button>
              ))}
            </div>
            <div className="tsa-guide-box">
              <TsaQuestion q={g} value={guideAns[g.itemId]} onChange={(v) => setGuideAns((a) => ({ ...a, [g.itemId]: v }))} />
            </div>
            <div className="tsa-actions">
              <button type="button" className="tsa-btn" onClick={done}>
                Bỏ qua hướng dẫn
              </button>
              {guideIdx < GUIDE.length - 1 ? (
                <button type="button" className="tsa-btn tsa-btn-primary" onClick={() => setGuideIdx(guideIdx + 1)}>
                  Dạng tiếp theo →
                </button>
              ) : (
                <button type="button" className="tsa-btn tsa-btn-primary" onClick={done}>
                  Đã hiểu, quay lại
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ----- 5. Kết quả -----
  if (screen === 'result' && result) {
    const rs: any[] = result.results || [];
    const isBlank = (v: any) =>
      v === null || v === undefined || v === '' || (Array.isArray(v) && !v.some((x) => String(x ?? '').trim())) ||
      (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length);
    const right = rs.filter((r) => r.correct === true).length;
    const pending = rs.filter((r) => r.pending).length;
    const blank = rs.filter((r) => !r.pending && r.correct !== true && isBlank(r.studentAnswer)).length;
    const wrong = rs.length - right - pending - blank;
    const pct = (k: number) => (rs.length ? (k / rs.length) * 100 : 0);
    const byItem = new Map(rs.map((r) => [r.itemId, r]));
    const types = Array.from(new Set(questions.map((q) => q.type)));
    return (
      <div className="tsa-room">
        {header}
        {sectionBar}
        <div className="tsa-page">
          <div className="tsa-panel">
            <h1>KẾT QUẢ BÀI THI</h1>
            <div style={{ color: 'var(--tsa-muted)' }}>
              {data.title} · {data.practiceMode ? 'Chế độ luyện tập' : 'Chế độ thi mô phỏng'}
            </div>
            <div className="tsa-score" aria-label={`Đạt ${result.score} trên ${result.totalScore} điểm`}>
              <b>{result.score}</b>
              <span>/ {result.totalScore} điểm</span>
            </div>
            <div className="tsa-info">
              <div>
                Số câu đúng<b>{right} / {rs.length}</b>
              </div>
              <div>
                Số câu sai<b>{wrong}</b>
              </div>
              <div>
                Bỏ trống<b>{blank}</b>
              </div>
              <div>
                Thời gian làm bài<b>{fmt(result.timeSpent || 0)}</b>
              </div>
            </div>

            <h2>Tỉ lệ câu trả lời</h2>
            <div className="tsa-bar" role="img" aria-label={`Đúng ${right}, sai ${wrong}, bỏ trống ${blank}`}>
              <div className="is-right" style={{ width: `${pct(right)}%` }} />
              <div className="is-wrong" style={{ width: `${pct(wrong)}%` }} />
              <div className="is-pending" style={{ width: `${pct(pending)}%` }} />
              <div className="is-blank" style={{ width: `${pct(blank)}%` }} />
            </div>
            <div className="tsa-bar-legend">
              <span>
                <i style={{ background: 'var(--tsa-green)' }} />
                Đúng {right}
              </span>
              <span>
                <i style={{ background: 'var(--tsa-red)' }} />
                Sai {wrong}
              </span>
              {pending > 0 && (
                <span>
                  <i style={{ background: 'var(--tsa-amber)' }} />
                  Chờ chấm {pending}
                </span>
              )}
              <span>
                <i style={{ background: '#c6ccd4' }} />
                Bỏ trống {blank}
              </span>
            </div>

            <h2>Điểm từng phần</h2>
            <table className="tsa-table">
              <thead>
                <tr>
                  <th>Phần thi</th>
                  <th className="num">Đúng</th>
                  <th className="num">Điểm</th>
                </tr>
              </thead>
              <tbody>
                {sections.map((s, i) => {
                  const qs = questions.slice(secStart[i], secStart[i] + s.count);
                  const rr = qs.map((q) => byItem.get(q.itemId)).filter(Boolean);
                  const ok = rr.filter((r: any) => r.correct === true).length;
                  const pts = Math.round(rr.reduce((t: number, r: any) => t + (Number(r.earned) || 0), 0) * 100) / 100;
                  const max = qs.reduce((t, q) => t + (Number(q.score) || 0), 0);
                  return (
                    <tr key={i}>
                      <td>
                        Phần {i + 1}. {s.title}
                      </td>
                      <td className="num">
                        {ok}/{qs.length}
                      </td>
                      <td className="num">
                        {pts}/{max}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <h2>Theo dạng câu hỏi</h2>
            {types.map((t) => {
              const qs = questions.filter((q) => q.type === t);
              const ok = qs.filter((q) => byItem.get(q.itemId)?.correct === true).length;
              return (
                <div key={t} className="tsa-typebar">
                  <span>{TYPE_NAME[t] || t}</span>
                  <div className="tsa-bar">
                    <div className="is-right" style={{ width: `${qs.length ? (ok / qs.length) * 100 : 0}%` }} />
                  </div>
                  <span className="mono">
                    {ok}/{qs.length}
                  </span>
                </div>
              );
            })}

            {result.answersVisible === false && (
              <p className="tsa-note">Đáp án của đề này đang được thầy cô khoá, em chỉ xem được câu đúng/sai.</p>
            )}
            <div className="tsa-actions">
              <button type="button" className="tsa-btn" onClick={() => router.push('/student/practice')}>
                Về phòng luyện đề
              </button>
              <button type="button" className="tsa-btn tsa-btn-primary" onClick={() => setShowReview((x) => !x)}>
                {showReview ? 'Ẩn bài làm' : 'Xem lại bài làm và đáp án'}
              </button>
              <button type="button" className="tsa-btn" onClick={() => window.location.reload()}>
                Làm lại đề
              </button>
            </div>
          </div>
          {showReview && (
            <div className="tsa-panel" style={{ marginTop: 16 }}>
              <AttemptReview results={rs} answersVisible={result.answersVisible !== false} attemptId={result.attemptId} />
            </div>
          )}
        </div>
      </div>
    );
  }

  // ----- 3. Màn hình làm bài -----
  const q = questions[cur];
  const from = secStart[sec];
  const to = from + (sections[sec]?.count || 0);
  const inSec = questions.slice(from, to);
  const stats = {
    done: inSec.filter((x) => answerState(x, answers[x.itemId]) === 'full').length,
    partial: inSec.filter((x) => answerState(x, answers[x.itemId]) === 'partial').length,
    marked: inSec.filter((x) => marked.includes(x.itemId)).length,
  };
  const empty = inSec.length - stats.done - stats.partial;
  const isLastSec = sec === sections.length - 1;

  return (
    <div className="tsa-room">
      {header}
      {sectionBar}
      <div className="tsa-body">
        <main className="tsa-main">
          <div className="tsa-qscroll" key={q?.itemId}>
            {q && (
              <article className="tsa-qcard" aria-labelledby="tsa-qno">
                <div className="tsa-qhead">
                  <span className="tsa-qno" id="tsa-qno">
                    Câu {cur + 1}
                  </span>
                  <span className="tsa-qtype">{TYPE_NAME[q.type] || q.type}</span>
                  {marked.includes(q.itemId) && <span className="tsa-qflag">● Đánh dấu xem lại</span>}
                </div>
                <TsaQuestion q={q} value={answers[q.itemId]} onChange={(v) => setAnswer(q.itemId, v)} />
              </article>
            )}
          </div>
          <div className="tsa-foot">
            <button type="button" className="tsa-btn" onClick={() => goto(cur - 1)} disabled={cur <= from}>
              ← Câu trước
            </button>
            <div className="tsa-foot-mid">
              <button
                type="button"
                className="tsa-btn tsa-btn-flag"
                aria-pressed={!!q && marked.includes(q.itemId)}
                onClick={() => q && toggleMark(q.itemId)}
              >
                ⚑ Đánh dấu xem lại
              </button>
              <button
                type="button"
                className="tsa-btn"
                onClick={() => q && setAnswer(q.itemId, null)}
                disabled={!q || answerState(q, answers[q.itemId]) === 'empty'}
              >
                Xoá lựa chọn
              </button>
            </div>
            <span className={`tsa-save${saveState.err ? ' is-err' : ''}`} aria-live="polite">
              {saveState.busy
                ? 'Đang lưu…'
                : saveState.err
                  ? 'Chưa lưu được — sẽ thử lại'
                  : saveState.at
                    ? `Đã lưu lúc ${clock(saveState.at)}`
                    : 'Tự động lưu'}
            </span>
            <button type="button" className="tsa-btn tsa-btn-primary" onClick={() => goto(cur + 1)} disabled={cur >= to - 1}>
              Câu tiếp theo →
            </button>
          </div>
        </main>

        <aside className="tsa-side" aria-label="Bảng câu hỏi">
          <div className="tsa-side-head">
            <div className="tsa-side-title">
              {sections[sec]?.title} — {inSec.length} câu
            </div>
            <div className="tsa-legend">
              <span>
                <i />
                Chưa trả lời
              </span>
              <span>
                <i className="is-answered" />
                Đã trả lời
              </span>
              <span>
                <i className="is-partial" />
                Trả lời chưa đủ
              </span>
              <span>
                <i className="is-flag" />
                Xem lại
              </span>
              <span>
                <i className="is-current" />
                Đang xem
              </span>
            </div>
          </div>
          <div className="tsa-grid">
            {inSec.map((x, k) => {
              const i = from + k;
              const st = answerState(x, answers[x.itemId]);
              const cls = [
                'tsa-cell',
                st === 'full' ? 'is-answered' : st === 'partial' ? 'is-partial' : '',
                i === cur ? 'is-current' : '',
                marked.includes(x.itemId) ? 'is-flag' : '',
              ].join(' ');
              return (
                <button
                  key={x.itemId}
                  type="button"
                  className={cls}
                  onClick={() => goto(i)}
                  aria-current={i === cur ? 'true' : undefined}
                  aria-label={`Câu ${i + 1}: ${st === 'full' ? 'đã trả lời' : st === 'partial' ? 'trả lời chưa đủ' : 'chưa trả lời'}${
                    marked.includes(x.itemId) ? ', đánh dấu xem lại' : ''
                  }`}
                >
                  {i + 1}
                </button>
              );
            })}
          </div>
          <div className="tsa-side-foot">
            <span>
              Đã trả lời: <b>{stats.done}</b> / {inSec.length}
            </span>
            <span>
              Chưa trả lời: <b>{empty}</b> · Chưa đủ: <b>{stats.partial}</b> · Xem lại: <b>{stats.marked}</b>
            </span>
            <span>Đã dùng: {fmt(totalUsed)}</span>
          </div>
        </aside>
      </div>

      {toast && (
        <div className="tsa-toast" role="status">
          {toast}
        </div>
      )}

      {confirm && (
        <div className="tsa-modal-bg" role="dialog" aria-modal="true" aria-labelledby="tsa-confirm-title">
          <div className="tsa-modal">
            <h2 id="tsa-confirm-title">
              {confirm === 'timeup'
                ? `Hết giờ ${sections[sec]?.title}`
                : isLastSec
                  ? 'Nộp bài thi?'
                  : `Kết thúc ${sections[sec]?.title}?`}
            </h2>
            <div className="tsa-stats">
              <div className="tsa-stat">
                <b>{stats.done}</b>
                <span>Đã trả lời</span>
              </div>
              <div className={`tsa-stat${empty + stats.partial ? ' is-warn' : ''}`}>
                <b>{empty + stats.partial}</b>
                <span>Chưa trả lời{stats.partial ? ` (${stats.partial} chưa đủ ý)` : ''}</span>
              </div>
              <div className="tsa-stat">
                <b>{stats.marked}</b>
                <span>Đánh dấu xem lại</span>
              </div>
            </div>
            {confirm === 'timeup' ? (
              <p>
                Thời gian của phần này đã hết. {isLastSec ? 'Bấm nộp bài để xem kết quả.' : 'Bấm tiếp tục để sang phần sau.'}
              </p>
            ) : (
              <p>
                {isLastSec
                  ? 'Sau khi nộp, em không sửa được câu trả lời nữa.'
                  : 'Sau khi kết thúc, em không quay lại phần này được nữa.'}
              </p>
            )}
            {submitErr && <p style={{ color: 'var(--tsa-red)', fontWeight: 600 }}>{submitErr}</p>}
            <div className="tsa-modal-actions">
              {confirm === 'section' && (
                <button type="button" className="tsa-btn" onClick={cancelEnd} disabled={submitting} autoFocus>
                  Quay lại làm bài
                </button>
              )}
              <button type="button" className="tsa-btn tsa-btn-primary" onClick={endSection} disabled={submitting}>
                {submitting ? 'Đang nộp…' : isLastSec ? 'Nộp bài' : confirm === 'timeup' ? 'Sang phần tiếp theo' : 'Kết thúc phần thi'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
