'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { apiFetch, deviceId } from '@/lib/api';
import { formatAnswer } from '@/lib/answer';
import LatexRenderer from '@/components/LatexRenderer';
import ImageUploader, { UpImage } from '@/components/ImageUploader';
import { uploadImage } from '@/lib/image-upload';
import AttemptReview from '@/components/AttemptReview';
import TsaExamRoom from '@/components/tsa/TsaExamRoom';
import TsaQuestion, { blankCount } from '@/components/tsa/TsaQuestion';

const PART_LABEL: Record<number, string> = {
  1: 'Trắc nghiệm',
  2: 'Đúng/Sai',
  3: 'Trả lời ngắn',
  4: 'Tự luận',
};

// Phòng thi: gọi /start MỘT lần rồi chọn giao diện — đề luyện TSA dùng phòng thi kiểu máy tính (CBT)
export default function TakeExamPage() {
  const params = useParams();
  const router = useRouter();
  const examId = params.id as string;
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    apiFetch(`/exams/${examId}/start`, { method: 'POST', body: JSON.stringify({ device: deviceId() }) })
      .then((d) => {
        // Đã rời trang quá số lần: máy chủ nộp bài rồi, chuyển sang trang kết quả
        if (d.closed) router.replace(d.mock ? `/student/mock/${d.mock.sessionId}` : `/student/arena/${d.arena?.matchId}`);
        else setData(d);
      })
      .catch((e: any) => setErr(e?.message || 'Không mở được đề thi'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examId]);
  if (err) {
    return (
      <div className="page-container ex-msg-page">
        <div className="sh-box">
          <h1 style={{ fontSize: 22 }}>Không mở được đề thi</h1>
          <p className="sh-muted">{err}</p>
          <button type="button" className="btn" style={{ width: 'auto' }} onClick={() => router.push('/student/exams')}>
            Về danh sách đề thi
          </button>
        </div>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="page-container ex-msg-page" aria-busy="true">
        <div className="skeleton" style={{ height: 72, borderRadius: 'var(--radius-card)' }} />
        <div className="skeleton" style={{ height: 260, borderRadius: 'var(--radius-card)' }} />
        <span className="sr-only">Đang tải đề thi…</span>
      </div>
    );
  }
  if (data.examKind === 'PRACTICE_TSA') return <TsaExamRoom data={data} examId={examId} />;
  return <TakeExam preloaded={data} />;
}

function TakeExam({ preloaded }: { preloaded?: any }) {
  const params = useParams();
  const router = useRouter();
  const examId = params.id as string;

  const [exam, setExam] = useState<any>(null);
  const [answers, setAnswers] = useState<any>({});
  const [result, setResult] = useState<any>(null);
  const [submitting, setSubmitting] = useState(false);
  const [timeLeft, setTimeLeft] = useState(0);
  const [warnings, setWarnings] = useState(0);
  const startTimeRef = useRef<number>(Date.now());
  const submittedRef = useRef(false);
  const answersRef = useRef<any>({});
  // Chấm ngay từng câu (chế độ luyện tập / xem đáp án từng câu)
  const [checks, setChecks] = useState<Record<string, any>>({});
  // Phòng thi: câu đang xem + câu đánh dấu (flag)
  const [current, setCurrent] = useState(0);
  const [marked, setMarked] = useState<Set<string>>(new Set());
  // Hạn nộp tính theo đồng hồ thật (không trôi khi tab bị trình duyệt làm chậm)
  const deadlineRef = useRef<number>(0);
  // Cảnh báo chống gian lận hiển thị ngay trong trang (không dùng alert chặn màn hình)
  const [warnMsg, setWarnMsg] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [submitError, setSubmitError] = useState('');

  function toggleMark(itemId: string) {
    setMarked((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  }

  answersRef.current = answers;
  const examRef = useRef<any>(null);
  examRef.current = exam;

  useEffect(() => {
    startExam();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function startExam() {
    try {
      const data = preloaded || (await apiFetch(`/exams/${examId}/start`, { method: 'POST', body: JSON.stringify({ device: deviceId() }) }));
      setExam(data);
      // Làm tiếp bài dở: chỉ còn phần thời gian chưa dùng
      const totalSec = (data.duration || 45) * 60;
      const usedSec = data.resume ? Math.max(0, data.savedTimeSpent || 0) : 0;
      // Số lần rời trang do máy chủ đếm: tải lại trang không về 0
      warningsRef.current = data.leaves || 0;
      setWarnings(data.leaves || 0);
      // Đấu trường, kỳ thi thử: giờ do máy chủ giữ, thoát ra vẫn trôi
      const timed = data.arena || data.mock;
      const remain = timed ? timed.remaining : Math.max(0, totalSec - usedSec);
      deadlineRef.current = Date.now() + remain * 1000;
      setTimeLeft(data.untimed ? usedSec : remain);
      // RESUME: khôi phục đáp án + thời gian đã làm dở
      if (data.resume && data.savedAnswers) {
        setAnswers(data.savedAnswers);
        const et: Record<string, string> = {};
        const ef: Record<string, UpImage[]> = {};
        for (const [k, v] of Object.entries(data.savedAnswers)) {
          if (v && typeof v === 'object' && (v as any).text) {
            et[k] = (v as any).text;
          }
          // Ảnh đã tải lên trước khi trang bị tải lại (VD: điện thoại đóng trang lúc mở camera)
          const imgs = v && typeof v === 'object' && Array.isArray((v as any).images) ? (v as any).images : [];
          if (imgs.length) {
            ef[k] = imgs
              .filter((u: any) => typeof u === 'string' && u)
              .map((u: string, i: number) => ({ id: `saved-${k}-${i}`, preview: u, url: u, status: 'done' as const }));
          }
        }
        setEssayTexts(et);
        setEssayFiles(ef);
        startTimeRef.current = Date.now() - (data.savedTimeSpent || 0) * 1000;
      }
      // Đề tự luyện làm tiếp: hiện lại đúng/sai của các câu trắc nghiệm đã chọn
      if (data.selfPractice && data.savedAnswers) {
        const ck: Record<string, any> = {};
        for (const q of data.questions) {
          const a = data.savedAnswers[q.itemId];
          if (q.type === 'MCQ' && a) {
            ck[q.itemId] = { itemId: q.itemId, correct: a === q.answer, answer: q.answer, solution: q.solution || null };
          }
        }
        setChecks(ck);
      }
      // Bật toàn màn hình khi bắt đầu thi (trừ chế độ luyện tập)
      if (!data.practiceMode) {
        try {
          await document.documentElement.requestFullscreen?.();
        } catch (e) {
          /* trình duyệt không hỗ trợ */
        }
      }
    } catch (e: any) {
      setLoadError(e.message || 'Không mở được đề thi');
    }
  }

  // Bài vừa được mở ở máy / cửa sổ khác: khóa phòng thi ở đây
  const [seatLost, setSeatLost] = useState(false);
  function lostSeat(e: any): boolean {
    if (e?.status !== 409) return false;
    submittedRef.current = true; // không lưu, không nộp, không đếm rời trang từ máy này nữa
    setSeatLost(true);
    return true;
  }

  // Báo rời trang / quay lại cho máy chủ (trận Đấu trường, kỳ thi thử)
  function reportLeave(body: any) {
    const ex = examRef.current;
    if (!ex?.seat) return;
    apiFetch(`/exams/${ex.examId}/attempts/${ex.attemptId}/leave`, {
      method: 'POST',
      keepalive: true, // vẫn gửi được khi trang đang đóng
      body: JSON.stringify({ ...body, seat: ex.seat }),
    })
      .then((r) => {
        if (body.back) return;
        warningsRef.current = Math.max(warningsRef.current, r.count);
        setWarnings(warningsRef.current);
        if (r.submitted) doSubmitRef.current(); // máy chủ đã nộp: chuyển sang trang kết quả
      })
      .catch(lostSeat);
  }

  // ===== TỰ LƯU TIẾN TRÌNH MỖI 15 GIÂY (resume nếu mất mạng/tắt máy) =====
  useEffect(() => {
    if (!exam || result) return;
    const autosave = async () => {
      if (submittedRef.current) return;
      try {
        await apiFetch(`/exams/${exam.examId}/attempts/${exam.attemptId}/autosave`, {
          method: 'POST',
          body: JSON.stringify({
            answers: withEssayText(answersRef.current),
            timeSpent: Math.round((Date.now() - startTimeRef.current) / 1000),
            seat: exam.seat,
          }),
        });
      } catch (e: any) {
        if (lostSeat(e)) return;
        // Thầy cô đóng kỳ thi sớm: nộp luôn phần đã lưu
        if (e?.status === 403 && exam.mock) doSubmitRef.current();
        /* lỗi mạng: bỏ qua, lần sau thử lại */
      }
    };
    const t = setInterval(autosave, 15000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exam, result]);

  // Chấm ngay 1 câu (chế độ luyện tập): gọi API rồi lưu kết quả hiển thị
  // Chỉ câu trắc nghiệm 1 đáp án được chấm ngay; Đúng/Sai, nhiều đáp án, trả lời ngắn
  // chấm sau khi nộp bài (chấm giữa chừng sẽ lộ đáp án các ý còn lại).
  async function checkItem(itemId: string, value: any) {
    if (!exam || !(exam.practiceMode || exam.answersAtEnd === false)) return;
    const q = exam.questions.find((x: any) => x.itemId === itemId);
    if (!q || q.type !== 'MCQ') return;
    try {
      const r = await apiFetch(`/exams/${exam.examId}/check`, {
        method: 'POST',
        body: JSON.stringify({ itemId, answer: value }),
      });
      setChecks((p) => ({ ...p, [itemId]: r }));
    } catch (e) {
      /* bỏ qua */
    }
  }

  // Đồng hồ đếm ngược
  useEffect(() => {
    if (!exam || result) return;
    const tick = () => {
      if (exam.untimed) {
        setTimeLeft(Math.round((Date.now() - startTimeRef.current) / 1000)); // không giới hạn giờ: đếm lên
        return;
      }
      const left = Math.max(0, Math.ceil((deadlineRef.current - Date.now()) / 1000));
      setTimeLeft(left);
      if (left <= 0) {
        clearInterval(t);
        doSubmitRef.current();
      }
    };
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exam, result]);

  // Đang mở camera / thư viện ảnh để nộp bài tự luận: điện thoại sẽ ẩn trang và thoát
  // toàn màn hình — KHÔNG tính là rời trang. Ân hạn tối đa 3 phút khi đang chọn ảnh,
  // và thêm 4 giây sau khi quay lại (các sự kiện ẩn/hiện, toàn màn hình đến trễ).
  const pickingUntilRef = useRef(0);
  const MAX_WARNINGS = 5; // số lần cảnh báo được phép; vi phạm lần kế tiếp thì tự nộp
  const warningsRef = useRef(0);
  const lastStrikeRef = useRef(0);
  const submittingRef = useRef(false);
  submittingRef.current = submitting;
  const [needFullscreen, setNeedFullscreen] = useState(false);
  const onPickStart = useCallback(() => {
    pickingUntilRef.current = Date.now() + 3 * 60 * 1000;
  }, []);
  const onPickEnd = useCallback(() => {
    pickingUntilRef.current = Date.now() + 8000;
    // Android thoát toàn màn hình khi mở camera → mời bật lại (cần một lần chạm)
    setTimeout(() => {
      if (document.fullscreenEnabled && !document.fullscreenElement && !submittedRef.current) setNeedFullscreen(true);
    }, 600);
  }, []);

  // Chống gian lận: phát hiện chuyển tab + thoát toàn màn hình (không áp dụng khi luyện tập)
  useEffect(() => {
    if (!exam || result || exam.practiceMode) return;
    const strike = (reason: string) => {
      if (submittedRef.current) return; // đã nộp (vd. thoát toàn màn hình sau khi nộp)
      if (Date.now() < pickingUntilRef.current) return; // đang chụp/chọn ảnh bài làm
      // Đang nộp bài / tải ảnh lên thì không tính cảnh báo
      if (submittingRef.current) return;
      // Mỗi lần rời trang chỉ tính 1 cảnh báo (ẩn trang + thoát toàn màn hình thường đến cùng lúc)
      const now = Date.now();
      if (now - lastStrikeRef.current < 1500) return;
      lastStrikeRef.current = now;
      const nw = warningsRef.current + 1;
      warningsRef.current = nw;
      setWarnings(nw);
      reportLeave({ reason, answers: withEssayText(answersRef.current) });
      if (nw > MAX_WARNINGS) {
        setWarnMsg(`${reason} quá ${MAX_WARNINGS} lần cảnh báo — bài thi đang được tự động nộp.`);
        // Máy chủ nộp và ghi lý do (reportLeave); 4 giây không thấy trả lời thì trình duyệt tự nộp
        if (exam.seat) setTimeout(() => doSubmitRef.current(), 4000);
        else doSubmitRef.current();
      } else if (nw === MAX_WARNINGS) {
        setWarnMsg(`Cảnh báo ${nw}/${MAX_WARNINGS}: ${reason}. Đây là cảnh báo cuối — vi phạm thêm 1 lần nữa bài sẽ tự nộp.`);
      } else {
        setWarnMsg(`Cảnh báo ${nw}/${MAX_WARNINGS}: ${reason}. Còn ${MAX_WARNINGS - nw} lần cảnh báo nữa trước khi bài tự nộp.`);
      }
    };
    const onVisibility = () => {
      if (document.hidden) strike('Em đã rời khỏi trang làm bài');
    };
    const onVisibilityBack = () => {
      if (!document.hidden && !submittedRef.current) reportLeave({ back: true });
      // Quay lại từ camera mà trình duyệt không báo "cancel"/"change" → vẫn gia hạn ngắn
      if (!document.hidden && Date.now() < pickingUntilRef.current) pickingUntilRef.current = Date.now() + 8000;
    };
    const onFullscreenChange = () => {
      if (document.fullscreenElement) setNeedFullscreen(false);
      if (!document.fullscreenElement && document.fullscreenEnabled) {
        if (Date.now() < pickingUntilRef.current) {
          setNeedFullscreen(true);
          return;
        }
        strike('Em đã thoát chế độ toàn màn hình');
      }
    };
    const onCopy = (e: ClipboardEvent) => {
      e.preventDefault();
      setWarnMsg('Không được sao chép nội dung đề khi đang làm bài.');
    };
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('visibilitychange', onVisibilityBack);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('copy', onCopy);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('visibilitychange', onVisibilityBack);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('copy', onCopy);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exam, result]);

  function setAnswer(itemId: string, value: any) {
    // Đề tự luyện: đã xem đáp án câu trắc nghiệm thì không đổi được nữa (để thống kê câu sai đúng thực tế)
    if (exam?.selfPractice && checks[itemId]) return;
    setAnswers((prev: any) => ({ ...prev, [itemId]: value }));
    checkItem(itemId, value);
  }

  // Trắc nghiệm NHIỀU đáp án: bật/tắt một lựa chọn (mảng)
  function toggleMulti(itemId: string, optId: string) {
    const cur: string[] = Array.isArray(answers[itemId])
      ? answers[itemId]
      : answers[itemId]
        ? [answers[itemId]]
        : [];
    const next = cur.includes(optId)
      ? cur.filter((x) => x !== optId)
      : [...cur, optId];
    setAnswer(itemId, next);
  }

  function setTrueFalse(itemId: string, key: string, value: boolean) {
    const next = { ...(answersRef.current[itemId] || {}), [key]: value };
    answersRef.current = { ...answersRef.current, [itemId]: next };
    setAnswers((prev: any) => ({ ...prev, [itemId]: next }));
  }

  // Ảnh cho câu tự luận (giữ file + xem trước, nộp mới tải lên)
  const [essayTexts, setEssayTexts] = useState<Record<string, string>>({});
  const [essayFiles, setEssayFiles] = useState<Record<string, UpImage[]>>({});
  const [uploadingItem, setUploadingItem] = useState<string | null>(null);
  // Ref luôn giữ bản mới nhất — tránh mất bài tự luận khi tự nộp lúc hết giờ
  const essayTextsRef = useRef<Record<string, string>>({});
  const essayFilesRef = useRef<Record<string, UpImage[]>>({});
  essayTextsRef.current = essayTexts;
  essayFilesRef.current = essayFiles;

  // Gộp chữ tự luận vào đáp án (để tự lưu và khôi phục được cả bài tự luận)
  // Ảnh tải lên xong (có URL) cũng được tự lưu → mở lại trang không mất ảnh
  function withEssayText(base: any) {
    const out: any = { ...base };
    const ids = new Set([...Object.keys(essayTextsRef.current), ...Object.keys(essayFilesRef.current)]);
    ids.forEach((itemId) => {
      const text = essayTextsRef.current[itemId] || '';
      const images = (essayFilesRef.current[itemId] || []).filter((x) => x.url).map((x) => x.url as string);
      if (text || images.length) out[itemId] = { text, images };
    });
    return out;
  }

  // Lượt tải đang chạy của từng ảnh — lúc nộp bài đợi xong thay vì tải lại lần nữa
  const uploadsRef = useRef<Map<string, Promise<string>>>(new Map());
  const uploadEssayImage = useCallback((img: UpImage) => {
    const p = uploadImage(img.file as File);
    uploadsRef.current.set(img.id, p);
    p.catch(() => uploadsRef.current.delete(img.id));
    return p;
  }, []);

  async function doSubmit() {
    if (submittedRef.current) return;
    submittedRef.current = true;
    setSubmitting(true);
    try {
      const timeSpent = Math.round((Date.now() - startTimeRef.current) / 1000);
      // Câu tự luận: tải ảnh (đúng thứ tự) + gộp chữ thành object { text, images }
      const finalAnswers: any = { ...answersRef.current };
      const essayTextsNow = essayTextsRef.current;
      for (const [itemId, files] of Object.entries(essayFilesRef.current)) {
        if (files.length === 0) continue;
        setUploadingItem(itemId);
        const images: string[] = [];
        for (const f of files) {
          // Đã tải xong → dùng luôn; đang tải → đợi; lỗi/chưa tải → tải lại
          let url = f.url;
          if (!url) {
            const inflight = uploadsRef.current.get(f.id);
            url = inflight ? await inflight.catch(() => undefined) : undefined;
          }
          if (!url && f.file) {
            try {
              url = await uploadImage(f.file);
            } catch (e: any) {
              throw new Error(`Ảnh ${images.length + 1} chưa tải lên được: ${e?.message || 'lỗi mạng'}`);
            }
          }
          if (url) images.push(url);
        }
        finalAnswers[itemId] = {
          text: essayTextsNow[itemId] || '',
          images,
        };
      }
      for (const [itemId, text] of Object.entries(essayTextsNow)) {
        if (!finalAnswers[itemId]) {
          finalAnswers[itemId] = { text, images: [] };
        }
      }
      const data = await apiFetch(`/exams/${examId}/submit`, {
        method: 'POST',
        body: JSON.stringify({
          attemptId: examRef.current.attemptId,
          answers: finalAnswers,
          timeSpent,
          seat: examRef.current.seat,
        }),
      });
      if (data.mock) {
        if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
        router.replace(`/student/mock/${data.mock.sessionId}`);
        return;
      }
      if (data.arena) {
        if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
        router.replace(`/student/arena/${data.arena.matchId}`);
        return;
      }
      setResult(data);
      // Nộp xong thì thoát toàn màn hình để học sinh xem kết quả thoải mái
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});

      // ===== TỰ ĐỘNG NỘP ĐIỂM vào bài tập (nếu đề được giao trong khóa học) =====
      // Học sinh không cần bấm "Nộp kết quả" nữa — điểm tự đồng bộ lên web.
      try {
        await apiFetch(`/exam-assignments/${examId}/sync`, { method: 'POST' });
      } catch (e) {
        /* đề không thuộc bài giao nào → bỏ qua */
      }
    } catch (e: any) {
      if (lostSeat(e)) return;
      setSubmitError(e.message || 'Nộp bài không thành công, em thử lại nhé');
      submittedRef.current = false;
    } finally {
      setSubmitting(false);
      setUploadingItem(null);
    }
  }
  const doSubmitRef = useRef(doSubmit);
  doSubmitRef.current = doSubmit;

  // ===== TỰ ĐỘNG NỘP BÀI khi học sinh THỰC SỰ thoát ra (đóng tab / rời trang) =====
  // KHÔNG nộp khi chỉ chuyển tab (học sinh thường mở máy tính/ghi chú) — tránh nộp non.
  useEffect(() => {
    if (!exam || result) return;
    const token = localStorage.getItem('token');
    const submitNow = () => {
      if (submittedRef.current || result) return;
      // Đang mở camera / chọn ảnh (trình duyệt điện thoại có thể tải lại trang) → KHÔNG tự nộp
      if (Date.now() < pickingUntilRef.current) return;
      // Có ảnh tự luận chưa nộp → không nộp non (sẽ mất ảnh); giữ bài để học sinh vào lại
      if (Object.values(essayFilesRef.current).some((arr) => arr.length > 0)) return;
      const timeSpent = Math.round((Date.now() - startTimeRef.current) / 1000);
      // Đề tự luyện, Đấu trường: đóng trang chỉ LƯU để lần sau làm tiếp, không nộp
      if (exam.selfPractice || exam.arena || exam.mock) {
        fetch(`/api/exams/${examId}/attempts/${exam.attemptId}/autosave`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ answers: withEssayText(answersRef.current), timeSpent, seat: exam.seat }),
          keepalive: true,
        }).catch(() => {});
        return;
      }
      submittedRef.current = true;
      const body = JSON.stringify({
        attemptId: exam.attemptId,
        answers: withEssayText(answersRef.current),
        timeSpent,
      });
      try {
        fetch(`/api/exams/${examId}/submit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body,
          keepalive: true,
        });
      } catch (e) {
        /* bỏ qua — đã có autosave */
      }
    };
    window.addEventListener('beforeunload', submitNow);
    return () => {
      window.removeEventListener('beforeunload', submitNow);
      // Bấm sang trang khác trong web: lưu ngay đề tự luyện, không đợi lần tự lưu kế tiếp
      if (exam.selfPractice || exam.arena || exam.mock) submitNow();
      // Bấm sang mục khác trong web cũng là rời phòng thi
      if (exam.seat && !submittedRef.current) reportLeave({ reason: 'Em đã sang trang khác', answers: withEssayText(answersRef.current) });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exam, result, examId]);

  function formatTime(sec: number): string {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  // Chờ AI chấm tự luận + phân tích điểm mạnh/yếu (chạy nền sau khi nộp)
  const [analysisReady, setAnalysisReady] = useState(false);
  useEffect(() => {
    if (!result?.pending || !result?.attemptId) return;
    let tries = 0;
    const timer = setInterval(async () => {
      tries++;
      try {
        const detail = await apiFetch(
          `/exams/${result.examId}/attempts/${result.attemptId}`,
        );
        if (detail.aiAnalysis) {
          clearInterval(timer);
          setAnalysisReady(true);
          setResult((prev: any) => ({
            ...prev,
            score: detail.score,
            passed: detail.score >= detail.totalScore * 0.5,
            results: detail.results,
            answersVisible: detail.answersVisible,
            aiAnalysis: detail.aiAnalysis,
          }));
        }
      } catch (e) {
        /* thử lại */
      }
      if (tries >= 12) clearInterval(timer); // tối đa ~60 giây
    }, 5000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result?.pending, result?.attemptId]);

  // Tải PDF đáp án & lời giải của chính bài vừa nộp (server tự sửa lỗi LaTeX khi biên dịch)
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfMsg, setPdfMsg] = useState('');
  async function downloadAnswersPdf() {
    if (!result?.attemptId) return;
    setPdfBusy(true);
    setPdfMsg('');
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`/api/exams/${examId}/attempts/${result.attemptId}/answers-pdf`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setPdfMsg(String(err.message || 'Không tạo được PDF đáp án').slice(-300));
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `dap-an-${String(exam?.title || 'de-thi').slice(0, 40)}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (e: any) {
      setPdfMsg(e?.message || 'Lỗi tải PDF');
    } finally {
      setPdfBusy(false);
    }
  }

  if (seatLost) {
    return (
      <div className="page-container ex-msg-page">
        <div className="sh-box" role="alert">
          <h1 style={{ fontSize: 22 }}>Bài thi đang mở ở máy hoặc cửa sổ khác</h1>
          <p>Phần em đã làm vẫn được lưu. Em làm tiếp ở máy kia, hoặc bấm nút dưới để chuyển về máy này. Thầy cô sẽ thấy bài có đổi máy.</p>
          <button type="button" className="btn" style={{ width: 'auto' }} onClick={() => window.location.reload()}>Làm tiếp ở máy này</button>
        </div>
      </div>
    );
  }

  // ============ KẾT QUẢ ============
  if (result) {
    return (
      <div className="page-container" style={{ maxWidth: 900 }}>
        <div className="card ex-result" style={{ textAlign: 'center', marginBottom: 20 }}>
          <div
            className="sh-ring ex-result-ring"
            role="img"
            aria-label={`Đạt ${result.score} trên ${result.totalScore} điểm`}
            style={{ ['--p' as any]: `${result.totalScore ? Math.round((result.score / result.totalScore) * 100) : 0}%` }}
          >
            <div className="sh-ring-inner">
              <span className="ex-result-score">{result.score}</span>
              <span className="sh-ring-cap">/ {result.totalScore}</span>
            </div>
          </div>
          <h1 style={{ fontSize: 26 }}>{result.passed ? 'Hoàn thành tốt!' : 'Đã nộp bài'}</h1>
          {result.passMark != null && (
            <p
              style={{
                marginTop: 6,
                fontSize: 14,
                fontWeight: 700,
                color: result.passed ? 'var(--color-success)' : 'var(--color-danger)',
              }}
            >
              {result.passed ? 'ĐẠT' : 'CHƯA ĐẠT'} · điểm chuẩn {result.passMark}/{result.totalScore}
            </p>
          )}
          {result.late && (
            <p style={{ fontSize: 12.5, color: 'var(--color-warning)', marginTop: 4 }}>Đã nộp sau hạn</p>
          )}

          {/* Thưởng XP + level */}
          {result.xp && (
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 14,
                marginTop: 12,
                padding: '8px 18px',
                border: '1px solid var(--color-rule)',
                borderRadius: 8,
                background: 'var(--color-paper)',
              }}
            >
              <span className="mono" style={{ fontWeight: 700, color: 'var(--color-accent)' }}>
                {exam?.selfPractice && result.xp.xpEarned === 0 && result.score > 0 ? 'Đã đủ 50 XP luyện tập hôm nay' : `+${result.xp.xpEarned} XP`}
              </span>
              <span style={{ color: 'var(--color-muted)', fontSize: 13 }}>
                Level {result.xp.level} · Tổng {result.xp.xp} XP
              </span>
            </div>
          )}

          {/* Thành tích mới */}
          {result.xp?.newAchievements?.length > 0 && (
            <div
              style={{
                marginTop: 14,
                padding: 12,
                border: '1px solid color-mix(in oklch, var(--color-accent) 40%, transparent)',
                borderRadius: 8,
                background: 'color-mix(in oklch, var(--color-accent) 8%, var(--color-paper))',
              }}
            >
              <strong style={{ color: 'var(--color-accent)' }}>
                Thành tích mới mở khóa!
              </strong>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center', marginTop: 8 }}>
                {result.xp.newAchievements.map((a: any) => (
                  <span key={a.code} className="badge badge-accent">
                    {a.icon} {a.name}
                  </span>
                ))}
              </div>
            </div>
          )}

          <p style={{ color: 'var(--color-muted)', marginTop: 8 }}>
            {result.passed
              ? 'Chúc mừng! Bạn đã hoàn thành bài thi.'
              : 'Cố gắng luyện tập thêm nhé!'}
          </p>
          <button
            className="btn"
            style={{ width: 'auto', marginTop: 16 }}
            onClick={() => router.push(exam?.arenaPractice ? `/student/arena?loai=${exam.arenaLevel}` : '/student/exams')}
          >
            {exam?.arenaPractice ? 'Về Đấu trường' : exam?.selfPractice ? 'Tạo đề luyện khác' : 'Về danh sách đề thi'}
          </button>
          {result.answersVisible !== false && (
            <button
              className="btn btn-outline"
              style={{ width: 'auto', marginTop: 16, marginLeft: 10 }}
              disabled={pdfBusy}
              onClick={downloadAnswersPdf}
            >
              {pdfBusy ? 'Đang tạo PDF…' : 'Tải đáp án PDF'}
            </button>
          )}
          {pdfMsg && (
            <p className="sh-error" role="alert" style={{ marginTop: 10 }}>
              {pdfMsg}
            </p>
          )}
        </div>

        {/* Đang chấm AI tự luận + phân tích */}
        {result.pending && !analysisReady && (
          <div className="card" style={{ marginBottom: 16, textAlign: 'center', padding: 20 }}>
            <p style={{ fontSize: 14 }}>
              🤖 AI đang chấm câu tự luận và phân tích điểm mạnh/yếu…
            </p>
            <p className="mono" style={{ fontSize: 12, color: 'var(--color-muted)', marginTop: 4 }}>
              Kết quả sẽ tự cập nhật trong vài giây. Bạn có thể xem trước các câu trắc nghiệm bên dưới.
            </p>
          </div>
        )}

        {/* Phân tích điểm mạnh/yếu */}
        {result.aiAnalysis && (
          <div className="card" style={{ marginBottom: 16, padding: 18 }}>
            <h2 style={{ fontSize: 16, marginBottom: 10 }}>📈 Phân tích năng lực (AI)</h2>
            {result.aiAnalysis.strengths?.length > 0 && (
              <div style={{ marginBottom: 8 }}>
                <strong style={{ color: 'var(--color-success)', fontSize: 14 }}>Điểm mạnh:</strong>
                <ul style={{ paddingLeft: 20, marginTop: 4, fontSize: 14 }}>
                  {result.aiAnalysis.strengths.map((s: string, i: number) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              </div>
            )}
            {result.aiAnalysis.weaknesses?.length > 0 && (
              <div style={{ marginBottom: 8 }}>
                <strong style={{ color: 'var(--color-danger)', fontSize: 14 }}>Cần cải thiện:</strong>
                <ul style={{ paddingLeft: 20, marginTop: 4, fontSize: 14 }}>
                  {result.aiAnalysis.weaknesses.map((w: string, i: number) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
            {result.aiAnalysis.advice && (
              <div
                style={{
                  fontSize: 14,
                  padding: 10,
                  background: 'color-mix(in oklch, var(--color-accent) 8%, var(--color-paper))',
                  borderRadius: 8,
                  marginTop: 6,
                }}
              >
                <strong>💡 Lời khuyên:</strong> {result.aiAnalysis.advice}
              </div>
            )}
          </div>
        )}

        {result.answersVisible === false && exam?.oneTimeResults ? (
          <AttemptReview
            results={result.results || []}
            answersVisible={false}
            lockedMessage="Đáp án của đề này chỉ được xem đúng 1 lần — em đã xem rồi. Em vẫn xem được câu nào đúng, câu nào sai."
          />
        ) : (
          <AttemptReview results={result.results || []} answersVisible={result.answersVisible !== false} attemptId={exam?.attemptId} />
        )}
      </div>
    );
  }

  // ============ LÀM BÀI ============
  if (loadError) {
    return (
      <div className="page-container ex-msg-page">
        <div className="sh-box">
          <h1 style={{ fontSize: 22 }}>Không mở được đề thi</h1>
          <p className="sh-muted">{loadError}</p>
          <button type="button" className="btn" style={{ width: 'auto' }} onClick={() => router.push('/student/exams')}>
            Về danh sách đề thi
          </button>
        </div>
      </div>
    );
  }
  if (!exam) {
    return (
      <div className="page-container ex-msg-page" aria-busy="true">
        <div className="skeleton" style={{ height: 72, borderRadius: 'var(--radius-card)' }} />
        <div className="skeleton" style={{ height: 260, borderRadius: 'var(--radius-card)' }} />
        <span className="sr-only">Đang tải đề thi…</span>
      </div>
    );
  }

  const isAnswered = (qq: any) => {
    const a = answers[qq.itemId];
    if (qq.type === 'ESSAY') {
      return !!(essayTexts[qq.itemId] || '').trim() || (essayFiles[qq.itemId] || []).length > 0;
    }
    if (qq.type === 'TRUE_FALSE') {
      return !!a && (qq.options || []).every((o: any) => typeof a[o.id] === 'boolean');
    }
    return a !== undefined && a !== '' && !(Array.isArray(a) && a.length === 0);
  };
  const total = exam.questions.length;
  const doneCount = exam.questions.filter(isAnswered).length;
  const unanswered = exam.questions
    .map((qq: any, i: number) => ({ n: i + 1, qq }))
    .filter((x: any) => !isAnswered(x.qq));
  const timerCls = exam.untimed ? '' : timeLeft < 60 ? 'is-danger' : timeLeft < 300 ? 'is-warn' : '';

  function goTo(i: number) {
    setCurrent(i);
    setNavOpen(false);
    document
      .getElementById(`q-${exam.questions[i].itemId}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const navGrid = (
    <div className="ex-nav-grid" role="list">
      {exam.questions.map((qq: any, i: number) => {
        const done = isAnswered(qq);
        const isMarked = marked.has(qq.itemId);
        const state = `${done ? 'đã làm' : 'chưa làm'}${isMarked ? ', đánh dấu xem lại' : ''}`;
        return (
          <button
            key={qq.itemId}
            type="button"
            role="listitem"
            onClick={() => goTo(i)}
            aria-label={`Câu ${i + 1}: ${state}`}
            aria-current={current === i ? 'true' : undefined}
            className={`ex-nav-btn${done ? ' is-done' : ''}${isMarked ? ' is-marked' : ''}${current === i ? ' is-current' : ''}`}
          >
            {i + 1}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="page-container ex">
      {/* ===== Thanh trên cùng: tên đề, tiến độ, đồng hồ, nộp bài ===== */}
      <header className="ex-bar">
        <div className="ex-bar-info">
          <strong className="ex-bar-title">{exam.title}</strong>
          <span className="ex-bar-sub">
            {doneCount}/{total} câu đã làm · {exam.totalScore} điểm
          </span>
          <div className="ex-progress" aria-hidden="true">
            <span style={{ width: `${total ? (doneCount / total) * 100 : 0}%` }} />
          </div>
        </div>
        <div className={`ex-timer ${timerCls}`} role="timer" aria-label={`Thời gian ${exam.untimed ? 'đã làm' : 'còn lại'} ${formatTime(timeLeft)}`}>
          <span className="ex-timer-num">{formatTime(timeLeft)}</span>
          <span className="ex-timer-cap">
            {exam.untimed ? 'Đã làm' : timeLeft < 60 ? 'Sắp hết giờ' : timeLeft < 300 ? 'Còn dưới 5 phút' : 'Còn lại'}
          </span>
        </div>
        <button type="button" className="btn sh-btn-accent ex-submit-top" onClick={() => setConfirmOpen(true)} disabled={submitting}>
          Nộp bài
        </button>
      </header>

      {needFullscreen && !exam.practiceMode && (
        <div className="ex-alert is-warn" role="status">
          <span>Ảnh đã được thêm. Bấm để quay lại chế độ toàn màn hình rồi làm tiếp.</span>
          <button
            type="button"
            className="btn sh-btn-accent"
            style={{ width: 'auto', minHeight: 34, padding: '0 14px', fontSize: 13 }}
            onClick={() => {
              pickingUntilRef.current = Date.now() + 4000;
              document.documentElement.requestFullscreen?.().catch(() => {});
              setNeedFullscreen(false);
            }}
          >
            Toàn màn hình
          </button>
        </div>
      )}
      {exam.shuffled && !exam.resume && (
        <div className="ex-alert" role="note">
          <span>Đề của em được xáo thứ tự riêng. Khi xem lại bài, câu hỏi và phương án hiện theo thứ tự gốc.</span>
        </div>
      )}
      {warnMsg && (
        <div className="ex-alert is-warn" role="alert">
          <span>{warnMsg}</span>
          <button type="button" className="ex-alert-x" aria-label="Đóng cảnh báo" onClick={() => setWarnMsg('')}>
            ×
          </button>
        </div>
      )}
      {submitError && (
        <div className="ex-alert is-danger" role="alert">
          <span>{submitError}</span>
          <button type="button" className="ex-alert-x" aria-label="Đóng thông báo lỗi" onClick={() => setSubmitError('')}>
            ×
          </button>
        </div>
      )}
      {exam.resume && (
        <div className="ex-alert is-ok">
          <span>
            <strong>Đã khôi phục bài làm dở.</strong>{' '}
            {exam.arena
              ? 'Đáp án đã lưu được giữ nguyên. Đồng hồ trận đấu vẫn chạy trong lúc em thoát ra.'
              : 'Đáp án và thời gian đã làm được giữ nguyên, bài được tự lưu mỗi 15 giây.'}
          </span>
        </div>
      )}
      {exam.practiceMode && (
        <div className="ex-alert">
          <span>
            <strong>Chế độ luyện tập:</strong> câu trắc nghiệm chọn xong là biết đúng/sai và xem lời giải ngay; câu Đúng/Sai, trả lời ngắn được chấm khi nộp bài.{' '}
            {exam.arenaPractice
              ? 'Không giới hạn thời gian, không tính điểm tích lũy. Thoát ra lúc nào cũng được, bài tự lưu.'
              : exam.selfPractice
              ? 'Điểm chỉ để em tự theo dõi, thầy cô không thấy trong báo cáo. Thoát ra lúc nào cũng được, bài tự lưu.'
              : 'Không tính điểm.'}
          </span>
        </div>
      )}
      {!exam.practiceMode && exam.answersAtEnd === false && (
        <div className="ex-alert">
          <span>
            <strong>Xem đáp án từng câu:</strong> câu trắc nghiệm biết đúng/sai ngay khi chọn; câu Đúng/Sai, trả lời ngắn được chấm khi nộp bài.
          </span>
        </div>
      )}

      <div className="ex-layout">
        {/* ===== Câu hỏi ===== */}
        <div className="ex-questions">
          {exam.questions.map((q: any, idx: number) => {
            const ck = checks[q.itemId];
            return (
              <section
                key={q.itemId}
                id={`q-${q.itemId}`}
                className={`ex-q${marked.has(q.itemId) ? ' is-marked' : ''}`}
                aria-labelledby={`q-h-${q.itemId}`}
                onFocusCapture={() => setCurrent(idx)}
              >
                <div className="ex-q-head">
                  <h2 id={`q-h-${q.itemId}`} className="ex-q-num">
                    Câu {idx + 1}
                  </h2>
                  <span className="chip">{PART_LABEL[q.part] || 'Phần'}</span>
                  <span className="ex-q-score">{q.score} điểm</span>
                  <button
                    type="button"
                    className={`ex-flag${marked.has(q.itemId) ? ' is-on' : ''}`}
                    aria-pressed={marked.has(q.itemId)}
                    onClick={() => toggleMark(q.itemId)}
                  >
                    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M5 21V4h11l-1.5 4L16 12H5" />
                    </svg>
                    {marked.has(q.itemId) ? 'Đã đánh dấu' : 'Xem lại sau'}
                  </button>
                </div>

                <div className="ex-q-content">
                  <LatexRenderer content={q.content} />
                </div>

                {q.type === 'MCQ' && q.options && (
                  <div className="ex-opts" role="radiogroup" aria-labelledby={`q-h-${q.itemId}`}>
                    {q.options.map((opt: any, oi: number) => {
                      const letter = exam.shuffled ? 'ABCDEFGH'[oi] : opt.id;
                      const sel = answers[q.itemId] === opt.id;
                      const right = ck && ck.answer === opt.id;
                      const wrong = ck && sel && !ck.correct;
                      return (
                        <label
                          key={opt.id}
                          className={`ex-opt${sel ? ' is-sel' : ''}${right ? ' is-right' : ''}${wrong ? ' is-wrong' : ''}`}
                        >
                          <input
                            type="radio"
                            className="sr-only"
                            name={`q-${q.itemId}`}
                            checked={sel}
                            onChange={() => setAnswer(q.itemId, opt.id)}
                          />
                          <span className="ex-opt-key" aria-hidden="true">
                            {letter}
                          </span>
                          <span className="ex-opt-text">
                            <span className="sr-only">{letter}. </span>
                            <LatexRenderer content={opt.text} />
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}

                {q.type === 'MULTI_ANSWER' && q.options && (
                  <div className="ex-opts">
                    <p className="ex-hint">Chọn tất cả các đáp án đúng (có thể chọn nhiều)</p>
                    {q.options.map((opt: any, oi: number) => {
                      const letter = exam.shuffled ? 'ABCDEFGH'[oi] : opt.id;
                      const selected = Array.isArray(answers[q.itemId])
                        ? answers[q.itemId].includes(opt.id)
                        : answers[q.itemId] === opt.id;
                      return (
                        <label key={opt.id} className={`ex-opt is-multi${selected ? ' is-sel' : ''}`}>
                          <input
                            type="checkbox"
                            className="sr-only"
                            checked={selected}
                            onChange={() => toggleMulti(q.itemId, opt.id)}
                          />
                          <span className="ex-opt-key" aria-hidden="true">
                            {letter}
                          </span>
                          <span className="ex-opt-text">
                            <span className="sr-only">{letter}. </span>
                            <LatexRenderer content={opt.text} />
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}

                {q.type === 'TRUE_FALSE' && q.options && (
                  <div className="ex-tf">
                    {q.options.map((opt: any) => {
                      const cur = answers[q.itemId] || {};
                      const val: boolean | undefined = cur[opt.id];
                      return (
                        <div key={opt.id} className="ex-tf-row" role="group" aria-label={`Mệnh đề ${opt.id}`}>
                          <div className="ex-tf-text">
                            <strong>{opt.id})</strong> <LatexRenderer content={opt.text} />
                          </div>
                          <div className="ex-tf-btns">
                            <button
                              type="button"
                              className={`ex-tf-btn is-true${val === true ? ' is-on' : ''}`}
                              aria-pressed={val === true}
                              onClick={() => setTrueFalse(q.itemId, opt.id, true)}
                            >
                              Đúng
                            </button>
                            <button
                              type="button"
                              className={`ex-tf-btn is-false${val === false ? ' is-on' : ''}`}
                              aria-pressed={val === false}
                              onClick={() => setTrueFalse(q.itemId, opt.id, false)}
                            >
                              Sai
                            </button>
                          </div>
                        </div>
                      );
                    })}
                    <p className="ex-hint">
                      Chấm bậc thang: đúng 4/4 ý = trọn điểm, 3/4 = 50%, 2/4 = 25%, 1/4 = 10%
                    </p>
                  </div>
                )}

                {/* Kéo thả / trả lời ngắn nhiều ô (câu kiểu TSA trong đề thường): dùng điều khiển của phòng TSA */}
                {(q.type === 'DRAG_DROP' || (q.type === 'SHORT_ANSWER' && blankCount(q) > 1)) && (
                  <div className="tsa-room tsa-inline">
                    <TsaQuestion q={q} hideContent value={answers[q.itemId]} onChange={(v) => setAnswer(q.itemId, v)} />
                  </div>
                )}
                {q.type === 'SHORT_ANSWER' && blankCount(q) <= 1 && (
                  <div className="st-field">
                    <label htmlFor={`sa-${q.itemId}`} className="sr-only">
                      Đáp án câu {idx + 1}
                    </label>
                    <input
                      id={`sa-${q.itemId}`}
                      className="ex-input"
                      value={answers[q.itemId] || ''}
                      onChange={(e) => setAnswer(q.itemId, e.target.value)}
                      placeholder="Nhập đáp án…"
                      inputMode="decimal"
                      autoComplete="off"
                    />
                  </div>
                )}

                {q.type === 'ESSAY' && (
                  <div className="ex-essay">
                    <label htmlFor={`es-${q.itemId}`} className="sr-only">
                      Bài làm câu {idx + 1}
                    </label>
                    <textarea
                      id={`es-${q.itemId}`}
                      className="ex-input"
                      value={essayTexts[q.itemId] || ''}
                      onChange={(e) => setEssayTexts((prev) => ({ ...prev, [q.itemId]: e.target.value }))}
                      rows={6}
                      placeholder="Viết bài làm (hoặc chụp ảnh bài làm và tải lên bên dưới)…"
                    />
                    <ImageUploader
                      images={essayFiles[q.itemId] || []}
                      onChange={(next) => {
                        essayFilesRef.current = { ...essayFilesRef.current, [q.itemId]: next };
                        setEssayFiles((prev) => ({ ...prev, [q.itemId]: next }));
                      }}
                      disabled={uploadingItem === q.itemId || submitting}
                      upload={uploadEssayImage}
                      onPickStart={exam.practiceMode ? undefined : onPickStart}
                      onPickEnd={exam.practiceMode ? undefined : onPickEnd}
                    />
                  </div>
                )}

                {ck && (
                  <div className={`ex-check ${ck.correct ? 'is-right' : 'is-wrong'}`} role="status">
                    <strong>{ck.correct ? 'Chính xác!' : 'Chưa đúng'}</strong>
                    <span className="mono"> · Đáp án: {formatAnswer(ck.answer)}</span>
                    {ck.solution && (
                      <div className="ex-check-sol">
                        <LatexRenderer content={ck.solution} />
                      </div>
                    )}
                  </div>
                )}
              </section>
            );
          })}

          <div className="ex-end">
            <p className="sh-muted">
              Em đã làm {doneCount}/{total} câu{marked.size ? ` · ${marked.size} câu đánh dấu xem lại` : ''}.
            </p>
            <button type="button" className="sh-cta" onClick={() => setConfirmOpen(true)} disabled={submitting}>
              {submitting ? 'Đang nộp bài…' : 'Nộp bài'}
            </button>
          </div>
        </div>

        {/* ===== Bảng điều hướng: cột phải trên máy tính, ngăn kéo dưới trên điện thoại ===== */}
        <aside className={`ex-nav${navOpen ? ' is-open' : ''}`} aria-label="Danh sách câu hỏi">
          <div className="ex-nav-head">
            <strong>Danh sách câu</strong>
            <span className="sh-muted sh-small">
              {doneCount}/{total} đã làm · {marked.size} đánh dấu
            </span>
          </div>
          {navGrid}
          <ul className="ex-legend" aria-hidden="true">
            <li><span className="ex-nav-btn is-done" />Đã làm</li>
            <li><span className="ex-nav-btn is-marked" />Xem lại</li>
            <li><span className="ex-nav-btn" />Chưa làm</li>
          </ul>
        </aside>
      </div>

      {/* Thanh dưới cho điện thoại */}
      <div className="ex-mobilebar">
        <button type="button" className="btn btn-outline" aria-expanded={navOpen} onClick={() => setNavOpen(!navOpen)}>
          Câu {current + 1}/{total}
        </button>
        <button type="button" className="btn sh-btn-accent" onClick={() => setConfirmOpen(true)} disabled={submitting}>
          Nộp bài
        </button>
      </div>

      {/* ===== Hộp xác nhận nộp bài ===== */}
      {confirmOpen && (
        <div className="ex-modal-backdrop" onClick={() => !submitting && setConfirmOpen(false)}>
          <div
            className="ex-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ex-confirm-h"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !submitting) setConfirmOpen(false);
            }}
          >
            <h2 id="ex-confirm-h">Nộp bài ngay?</h2>
            {unanswered.length > 0 ? (
              <p>
                Em còn <strong>{unanswered.length} câu chưa làm</strong>:{' '}
                {unanswered.slice(0, 12).map((x: any, k: number) => (
                  <span key={x.n}>
                    {k > 0 && ', '}
                    <button
                      type="button"
                      className="ex-link"
                      onClick={() => {
                        setConfirmOpen(false);
                        goTo(x.n - 1);
                      }}
                    >
                      {x.n}
                    </button>
                  </span>
                ))}
                {unanswered.length > 12 ? '…' : ''}
              </p>
            ) : (
              <p>Em đã làm đủ {total} câu.</p>
            )}
            {marked.size > 0 && <p className="sh-muted">{marked.size} câu đang được đánh dấu xem lại.</p>}
            <p className="sh-muted">Sau khi nộp, em không sửa được bài nữa.</p>
            <div className="st-actions">
              <button type="button" className="btn btn-outline" autoFocus disabled={submitting} onClick={() => setConfirmOpen(false)}>
                Làm tiếp
              </button>
              <button
                type="button"
                className="btn sh-btn-accent"
                disabled={submitting}
                onClick={async () => {
                  await doSubmit();
                  setConfirmOpen(false);
                }}
              >
                {submitting ? (uploadingItem ? 'Đang tải ảnh…' : 'Đang nộp…') : 'Nộp bài'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
