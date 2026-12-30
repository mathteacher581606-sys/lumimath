'use client';

import { sanitizeHtml } from '@/lib/sanitize-html';
import { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { apiFetch } from '@/lib/api';
import { formatAnswer } from '@/lib/answer';
import BackButton from '@/components/BackButton';
import LatexRenderer from '@/components/LatexRenderer';
import GradingBoard, { type BoardMap } from '@/components/GradingBoard';
import { usePdfDoc } from '@/lib/pdf-doc';
import AiGradingPanel, { type StepScores } from '@/components/AiGradingPanel';
import { downloadBlob, exportMarkedPdf } from '@/lib/board-export';

type Stroke = {
  tool: 'pen' | 'eraser' | 'highlight';
  color: string;
  size: number;
  points: { x: number; y: number }[];
};

function PdfInline({
  url,
  value,
  templates,
  onChange,
  onAutosave,
  onScoreNet,
}: {
  url: string;
  value: BoardMap;
  templates: { id: string; text: string }[];
  onChange: (m: BoardMap) => void;
  onAutosave: (m: BoardMap) => Promise<void>;
  onScoreNet: (n: number) => void;
}) {
  const { doc, error, loading } = usePdfDoc(url);
  if (error) {
    return <div style={{ padding: 24, color: 'var(--color-danger)' }}>Không mở được PDF: {error}</div>;
  }
  if (loading || !doc) {
    return <div style={{ padding: 24, color: 'var(--color-muted)' }}>Đang mở PDF…</div>;
  }
  const pages = doc.pages.map((p) => ({ key: String(p.pageNo), kind: 'pdf' as const, doc, pageNo: p.pageNo, w: p.w, h: p.h }));
  return (
    <GradingBoard
      inline
      height="82vh"
      pages={pages}
      value={value}
      templates={templates}
      onChange={onChange}
      onAutosave={onAutosave}
      onScoreNet={onScoreNet}
    />
  );
}

export default function GradeAssignmentPage() {
  const params = useParams();
  const search = useSearchParams();
  const courseId = params.id as string;
  const assignmentId = params.assignmentId as string;

  const [detail, setDetail] = useState<any>(null);
  const [submission, setSubmission] = useState<any>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Công cụ vẽ
  const [tool, setTool] = useState<'pen' | 'eraser' | 'highlight'>('pen');
  const [color, setColor] = useState('#e11d48');
  const [size, setSize] = useState(3);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [redoStack, setRedoStack] = useState<Stroke[]>([]);
  const [zoom, setZoom] = useState(1);
  const drawing = useRef(false);
  const current = useRef<Stroke | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);

  // Panel chấm
  const [score, setScore] = useState('');
  const [assessment, setAssessment] = useState('');
  const [comment, setComment] = useState('');
  const [published, setPublished] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dlBusy, setDlBusy] = useState(false);
  const [focusItem, setFocusItem] = useState(''); // chế độ chấm theo câu: itemId câu đang chấm cho cả lớp
  const [stepScores, setStepScores] = useState<StepScores>({});

  // Chấm đề thi (trắc nghiệm + tự luận từng phần)
  const [examReview, setExamReview] = useState<any>(null);
  const [essayScores, setEssayScores] = useState<Record<string, number[]>>({});

  // Chú thích trực tiếp trên ảnh tự luận của đề thi
  const [annoImage, setAnnoImage] = useState<string | null>(null);
  const [annoStrokes, setAnnoStrokes] = useState<Record<string, Stroke[]>>({});
  const [annoRedo, setAnnoRedo] = useState<Record<string, Stroke[]>>({});
  const [tldrawSnapshots, setTldrawSnapshots] = useState<Record<string, any>>({});
  const [useTldraw, setUseTldraw] = useState(true);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [pdfBoard, setPdfBoard] = useState<Record<number, any[]>>({});
  const [imgIndex, setImgIndex] = useState(0);
  const [viewMode, setViewMode] = useState<'images' | 'pdf'>('images');
  const commentRef = useRef<HTMLDivElement>(null);
  // Ngân hàng nhận xét gợi ý
  const [templates, setTemplates] = useState<{ id: string; text: string }[]>([]);
  const [tplOpen, setTplOpen] = useState(false);
  const [tplQuery, setTplQuery] = useState('');
  const [tplNew, setTplNew] = useState('');

  async function loadTemplates() {
    try {
      const data = await apiFetch('/comment-templates');
      setTemplates(data || []);
    } catch (e) {
      /* bỏ qua */
    }
  }
  useEffect(() => {
    loadTemplates();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function addTemplate() {
    const text = tplNew.trim();
    if (!text) return;
    try {
      const t = await apiFetch('/comment-templates', {
        method: 'POST',
        body: JSON.stringify({ text }),
      });
      setTemplates((p) => [t, ...p]);
      setTplNew('');
    } catch (e: any) {
      showToast('❌ ' + e.message);
    }
  }
  async function delTemplate(id: string) {
    try {
      await apiFetch(`/comment-templates/${id}`, { method: 'DELETE' });
      setTemplates((p) => p.filter((t) => t.id !== id));
    } catch (e: any) {
      showToast('❌ ' + e.message);
    }
  }

  // Gợi ý theo từ đang gõ (cuối cùng)
  const suggestionList = (() => {
    const q = tplQuery.trim().toLowerCase();
    if (!q) return [];
    const lastWord = q.split(/[\s,.;:]+/).pop() || '';
    if (lastWord.length < 2) return [];
    return templates
      .filter((t) => t.text.toLowerCase().includes(lastWord))
      .slice(0, 6);
  })();

  function insertTemplate(text: string) {
    const el = commentRef.current;
    if (el) {
      el.innerHTML = text.replace(/</g, '&lt;').replace(/>/g, '&gt;');
      setComment(el.innerHTML);
    }
    setTplQuery('');
  }
  const [annotatedImages, setAnnotatedImages] = useState<Record<string, string>>({});
  const annoCanvasRef = useRef<HTMLCanvasElement>(null);
  const annoImgRef = useRef<HTMLImageElement>(null);
  const annoDrawing = useRef(false);
  const annoCurrent = useRef<Stroke | null>(null);

  // ===== Lưu nét chấm tự động + dấu điểm (bảng chấm GradingBoard) =====
  // Mỗi bài nộp có bản annotations riêng (khoá theo id) để lưu nền không lẫn sang bài khác khi đổi học sinh.
  const annoRawBySub = useRef<Record<string, any>>({});
  const stampApplied = useRef<Record<string, number>>({});

  async function boardAutosave(sid: string, key: 'boardSnapshots' | 'pdfBoard', map: Record<string, any[]>) {
    const base = annoRawBySub.current[sid] || {};
    const next = { ...base, [key]: { ...(base[key] || {}), ...map } };
    annoRawBySub.current[sid] = next;
    await apiFetch(
      `/courses/${courseId}/assignments/${assignmentId}/submissions/${sid}/annotations`,
      { method: 'POST', body: JSON.stringify({ annotations: next }) },
    );
  }

  const round2 = (v: number) => Math.round(v * 100) / 100;

  // Tổng dấu điểm thay đổi → cộng/trừ phần chênh vào ô điểm
  function applyNet(group: string, net: number, apply: (delta: number) => void) {
    const prev = stampApplied.current[group] || 0;
    const delta = round2(net - prev);
    stampApplied.current = { ...stampApplied.current, [group]: net };
    if (delta) apply(delta);
  }
  function applyToScore(d: number) {
    setScore((p) => String(Math.max(0, round2((Number(p) || 0) + d))));
  }
  function applyToEssay(it: any, d: number) {
    if (!it) return;
    setEssayScores((p) => {
      const arr = [...(p[it.itemId] || [0])];
      const others = arr.slice(1).reduce((a, b) => a + (Number(b) || 0), 0);
      const max = it.maxScore != null ? Number(it.maxScore) : Infinity;
      arr[0] = Math.min(Math.max(0, round2((Number(arr[0]) || 0) + d)), Math.max(0, max - others));
      return { ...p, [it.itemId]: arr };
    });
  }

  async function saveAnnotatedImage(originalUrl: string, dataUrl: string) {
    try {
      const res = await fetch(dataUrl);
      const blob = await res.blob();
      const token = localStorage.getItem('token');
      const up = await fetch('/api/uploads/image', {
        method: 'POST',
        headers: { 'Content-Type': 'image/png', Authorization: `Bearer ${token}` },
        body: blob,
      });
      if (!up.ok) throw new Error('Không tải ảnh đã chấm lên được');
      const { url } = await up.json();
      const map = { ...annotatedImages, [originalUrl]: url };
      setAnnotatedImages(map);
      await apiFetch(
        `/courses/${courseId}/assignments/${assignmentId}/submissions/${submission?.id}/annotations`,
        {
          method: 'POST',
          body: JSON.stringify({
            annotations: {
              strokes,
              essayStrokes: annoStrokes,
              boardSnapshots: tldrawSnapshots,
              pdfBoard,
              annotatedImages: map,
            },
          }),
        },
      );
      showToast('✅ Đã lưu ảnh đã chấm cho học sinh');
    } catch (e: any) {
      showToast('❌ ' + e.message);
    }
  }

  async function persistPdfBoard(map: Record<number, any[]>) {
    setPdfBoard(map);
    try {
      await apiFetch(
        `/courses/${courseId}/assignments/${assignmentId}/submissions/${submission?.id}/annotations`,
        {
          method: 'POST',
          body: JSON.stringify({
            annotations: {
              strokes,
              essayStrokes: annoStrokes,
              boardSnapshots: tldrawSnapshots,
              pdfBoard: map,
            },
          }),
        },
      );
      showToast('✅ Đã lưu nét vẽ trên PDF');
    } catch (e: any) {
      showToast('❌ ' + e.message);
    }
  }

  async function persistTldraw(imageUrl: string, snapshot: any) {
    setTldrawSnapshots((p) => ({ ...p, [imageUrl]: snapshot }));
    // Lưu ngay về server để không mất nét vẽ
    try {
      await apiFetch(
        `/courses/${courseId}/assignments/${assignmentId}/submissions/${submission?.id}/annotations`,
        {
          method: 'POST',
          body: JSON.stringify({
            annotations: {
              strokes,
              essayStrokes: annoStrokes,
              boardSnapshots: { ...tldrawSnapshots, [imageUrl]: snapshot },
            },
          }),
        },
      );
      showToast('✅ Đã lưu nét vẽ');
    } catch (e: any) {
      showToast('❌ ' + e.message);
    }
  }

  function annoRedraw() {
    const canvas = annoCanvasRef.current;
    const img = annoImgRef.current;
    if (!canvas || !img || !annoImage) return;
    canvas.width = img.clientWidth;
    canvas.height = img.clientHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const s of annoStrokes[annoImage] || []) {
      if (!s.points.length) continue;
      ctx.beginPath();
      ctx.moveTo(s.points[0].x, s.points[0].y);
      for (const p of s.points) ctx.lineTo(p.x, p.y);
      ctx.lineWidth = s.size;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (s.tool === 'eraser') {
        ctx.globalCompositeOperation = 'destination-out';
        ctx.strokeStyle = 'rgba(0,0,0,1)';
      } else if (s.tool === 'highlight') {
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = 'rgba(250,204,21,0.45)';
        ctx.lineWidth = s.size * 4;
      } else {
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = s.color;
      }
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  function annoPos(e: React.PointerEvent) {
    const rect = annoCanvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function annoDown(e: React.PointerEvent) {
    if (!annoImage) return;
    e.preventDefault();
    annoDrawing.current = true;
    annoCurrent.current = {
      tool,
      color,
      size,
      points: [annoPos(e)],
    };
    setAnnoRedo((p) => ({ ...p, [annoImage!]: [] }));
  }

  function annoMove(e: React.PointerEvent) {
    if (!annoDrawing.current || !annoCurrent.current || !annoImage) return;
    annoCurrent.current.points.push(annoPos(e));
    const cur = annoCurrent.current;
    setAnnoStrokes((prev) => {
      const list = [...(prev[annoImage!] || [])];
      const idx = list.indexOf(cur);
      if (idx >= 0) list[idx] = { ...cur, points: [...cur.points] };
      else list.push(cur);
      return { ...prev, [annoImage!]: list };
    });
    requestAnimationFrame(annoRedraw);
  }

  function annoUp() {
    if (annoDrawing.current && annoCurrent.current && annoCurrent.current.points.length > 0) {
      const s = { ...annoCurrent.current, points: [...annoCurrent.current.points] };
      setAnnoStrokes((prev) => ({
        ...prev,
        [annoImage!]: [...(prev[annoImage!] || []).filter((x) => x !== annoCurrent.current), s],
      }));
      annoCurrent.current = null;
    }
    annoDrawing.current = false;
    annoRedraw();
  }

  function annoUndo() {
    if (!annoImage) return;
    setAnnoStrokes((prev) => {
      const list = [...(prev[annoImage] || [])];
      if (!list.length) return prev;
      const last = list.pop()!;
      setAnnoRedo((r) => ({ ...r, [annoImage]: [...(r[annoImage] || []), last] }));
      return { ...prev, [annoImage]: list };
    });
    setTimeout(annoRedraw, 20);
  }

  function annoRedoFn() {
    if (!annoImage) return;
    setAnnoRedo((r) => {
      const list = [...(r[annoImage] || [])];
      if (!list.length) return r;
      const last = list.pop()!;
      setAnnoStrokes((prev) => ({ ...prev, [annoImage]: [...(prev[annoImage] || []), last] }));
      return { ...r, [annoImage]: list };
    });
    setTimeout(annoRedraw, 20);
  }

  function partLabel(i: number) {
    return String.fromCharCode(97 + i); // a, b, c, d...
  }

  function essayTotal(): number {
    let s = 0;
    for (const k of Object.keys(essayScores)) {
      for (const v of essayScores[k]) s += Number(v) || 0;
    }
    return Math.round(s * 100) / 100;
  }

  // Lấy điểm + nhận xét AI đề xuất vào ô chấm (GV vẫn phải bấm Lưu)
  function applyAi(a: { total: number; perUnit: Record<string, number>; comment: string }) {
    if (examReview) {
      setEssayScores((p) => {
        const next = { ...p };
        for (const k of Object.keys(a.perUnit)) if (k in next) next[k] = [a.perUnit[k]];
        return next;
      });
    } else {
      setScore(String(a.total));
    }
    const el = commentRef.current;
    if (a.comment && el) {
      const had = (el.textContent || '').trim();
      if (!had || confirm('Ô nhận xét đang có nội dung. Thay bằng nhận xét của AI?')) {
        el.innerText = a.comment;
        setComment(el.innerHTML);
      }
    }
    showToast('Đã điền điểm AI đề xuất. Kiểm tra rồi bấm Lưu dữ liệu');
  }

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  }

  async function load(selectedId?: string) {
    try {
      const d = await apiFetch(`/courses/${courseId}/assignments/${assignmentId}`);
      setDetail(d);
      const sid = selectedId || search.get('submission') || d.submissions?.[0]?.id;
      if (sid) await openSubmission(d, sid);
    } catch (e: any) {
      showToast('❌ ' + e.message);
    }
  }

  async function openSubmission(d: any, sid: string) {
    const sub = d.submissions.find((s: any) => s.id === sid);
    setSubmission(sub);
    setScore(sub?.score != null ? String(sub.score) : '');
    setAssessment(sub?.assessment || '');
    setComment(sub?.teacherComment || '');
    setViewMode('images');
    setImgIndex(0);
    // Đặt nội dung khung nhận xét (contentEditable không điều khiển)
    setTimeout(() => {
      if (commentRef.current) commentRef.current.innerHTML = sanitizeHtml(sub?.teacherComment);
    }, 0);
    setPublished(!!sub?.published);
    // Nạp nét vẽ đã lưu
    setStrokes([]);
    setRedoStack([]);
    if (sub?.annotations?.strokes) {
      setStrokes(sub.annotations.strokes);
    }
    setTimeout(redraw, 50);

    // Bài nộp từ hệ thống thi online → tải chi tiết bài làm (TN + TL) để chấm
    setExamReview(null);
    setEssayScores({});
    if (sub?.answers?.__fromExam) {
      try {
        const review = await apiFetch(
          `/courses/${courseId}/assignments/${d.id}/submissions/${sub.id}/exam-review`,
        );
        setExamReview(review);
        const stored: Record<string, number[]> = review.essayScores || {};
        const init: Record<string, number[]> = {};
        for (const r of review.results || []) {
          if (r.type === 'ESSAY') {
            init[r.itemId] = stored[r.itemId] && stored[r.itemId].length
              ? stored[r.itemId]
              : [r.aiScore != null && r.aiScore !== '' ? Number(r.aiScore) : 0];
          }
        }
        setEssayScores(init);
      } catch (e: any) {
        showToast('❌ ' + e.message);
      }
    }
    // Nét vẽ trên ảnh tự luận
    setAnnoImage(null);
    setAnnoStrokes((sub?.annotations?.essayStrokes as any) || {});
    setTldrawSnapshots(
      (sub?.annotations?.boardSnapshots as any) || {},
    );
    setPdfBoard((sub?.annotations?.pdfBoard as any) || {});
    setAnnotatedImages((sub?.annotations?.annotatedImages as any) || {});
    setPdfOpen(false);
    if (sub) {
      annoRawBySub.current[sub.id] = sub.annotations ? { ...(sub.annotations as any) } : {};
      stampApplied.current = { ...(((sub.annotations as any)?.stampApplied as Record<string, number>) || {}) };
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function redraw() {
    const canvas = canvasRef.current;
    const img = viewRef.current?.querySelector('img');
    if (!canvas || !img) return;
    canvas.width = img.clientWidth;
    canvas.height = img.clientHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const s of strokes) {
      if (!s.points.length) continue;
      ctx.beginPath();
      ctx.moveTo(s.points[0].x, s.points[0].y);
      for (const p of s.points) ctx.lineTo(p.x, p.y);
      ctx.lineWidth = s.size;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (s.tool === 'eraser') {
        ctx.globalCompositeOperation = 'destination-out';
        ctx.strokeStyle = 'rgba(0,0,0,1)';
      } else if (s.tool === 'highlight') {
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = 'rgba(250,204,21,0.45)';
        ctx.lineWidth = s.size * 4;
      } else {
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = s.color;
      }
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  function pos(e: React.PointerEvent): { x: number; y: number } {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / zoom, y: (e.clientY - rect.top) / zoom };
  }

  function onDown(e: React.PointerEvent) {
    if (!submission) return;
    e.preventDefault();
    drawing.current = true;
    const p = pos(e);
    current.current = { tool, color, size, points: [p] };
    setRedoStack([]);
  }

  function onMove(e: React.PointerEvent) {
    if (!drawing.current || !current.current) return;
    current.current.points.push(pos(e));
    setStrokes((prev) => {
      const next = [...prev];
      if (next[next.length - 1] !== current.current) next.push(current.current!);
      else next[next.length - 1] = { ...current.current!, points: [...current.current!.points] };
      return next;
    });
    requestAnimationFrame(redraw);
  }

  function onUp() {
    if (drawing.current && current.current && current.current.points.length > 0) {
      const s = { ...current.current, points: [...current.current.points] };
      setStrokes((prev) => [...prev.filter((x) => x !== current.current), s]);
      setRedoStack([]);
      current.current = null;
    }
    drawing.current = false;
    redraw();
  }

  function undo() {
    setStrokes((prev) => {
      if (!prev.length) return prev;
      const last = prev[prev.length - 1];
      setRedoStack((r) => [...r, last]);
      return prev.slice(0, -1);
    });
    setTimeout(redraw, 20);
  }

  function redo() {
    setRedoStack((r) => {
      if (!r.length) return r;
      const last = r[r.length - 1];
      setStrokes((prev) => [...prev, last]);
      return r.slice(0, -1);
    });
    setTimeout(redraw, 20);
  }

  async function save(nextId?: string) {
    if (!submission) return;
    setSaving(true);
    try {
      await apiFetch(
        `/courses/${courseId}/assignments/${assignmentId}/submissions/${submission.id}/annotations`,
        {
          method: 'POST',
          body: JSON.stringify({
            annotations: {
              ...(annoRawBySub.current[submission.id] || {}),
              strokes,
              essayStrokes: annoStrokes,
              boardSnapshots: tldrawSnapshots,
              pdfBoard,
              stampApplied: stampApplied.current,
            },
          }),
        },
      );
      // Đọc nhận xét (rich text) từ khung contentEditable
      const commentHtml =
        (commentRef.current && commentRef.current.innerHTML) || comment || null;
      await apiFetch(
        `/courses/${courseId}/assignments/${assignmentId}/submissions/${submission.id}/grade`,
        {
          method: 'POST',
          body: JSON.stringify(
            examReview
              ? {
                  essayScores,
                  assessment: assessment || null,
                  teacherComment: commentHtml,
                  published,
                  stepScores: Object.keys(stepScores).length ? stepScores : undefined,
                }
              : {
                  score: score === '' ? null : Number(score),
                  assessment: assessment || null,
                  teacherComment: commentHtml,
                  published,
                  stepScores: Object.keys(stepScores).length ? stepScores : undefined,
                },
          ),
        },
      );
      showToast('✅ Đã lưu điểm + nét chấm bài');
      load(nextId || submission.id);
    } catch (e: any) {
      showToast('❌ ' + e.message);
    } finally {
      setSaving(false);
    }
  }

  async function downloadMarked() {
    if (!submission) return;
    setDlBusy(true);
    try {
      const blob = await exportMarkedPdf({
        imageUrls: submission.imageUrls || [],
        pdfUrl: submission.pdfUrl,
        boardSnapshots: tldrawSnapshots as any,
        pdfBoard: pdfBoard as any,
      });
      downloadBlob(blob, 'bai-da-cham.pdf');
    } catch (e: any) {
      showToast('❌ ' + (e?.message || 'Không xuất được PDF'));
    } finally {
      setDlBusy(false);
    }
  }

  // Chuyển sang học sinh kế tiếp (dùng cho chế độ chấm theo câu)
  function neighborId(dir: 1 | -1): string | null {
    const subs: any[] = detail?.submissions || [];
    const i = subs.findIndex((x: any) => x.id === submission?.id);
    const n = subs[i + dir];
    return n ? n.id : null;
  }

  async function requestReturn() {
    if (!submission) return;
    const note = prompt('Ghi chú cho học sinh (tùy chọn):') || undefined;
    try {
      await apiFetch(
        `/courses/${courseId}/assignments/${assignmentId}/submissions/${submission.id}/return`,
        { method: 'POST', body: JSON.stringify({ note }) },
      );
      showToast('🔁 Đã yêu cầu học sinh nộp lại');
      load(submission.id);
    } catch (e: any) {
      showToast('❌ ' + e.message);
    }
  }

  function zoomBy(delta: number) {
    setZoom((z) => Math.min(3, Math.max(0.5, Math.round((z + delta) * 10) / 10)));
    setTimeout(redraw, 30);
  }

  function fullscreen() {
    viewRef.current?.requestFullscreen?.().catch(() => {});
  }

  // Lịch sử các lần nộp/sửa của bài nộp đang chọn
  const [history, setHistory] = useState<{ forId: string; rows: any[] } | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  // ===== Phím tắt chấm bài cho giáo viên =====
  const [showKeys, setShowKeys] = useState(false);
  const saveRef = useRef<() => void>(() => {});
  saveRef.current = () => save();
  const openRef = useRef<(d: any, sid: string) => void>(() => {});
  openRef.current = openSubmission;

  useEffect(() => {
    function isTyping(el: any) {
      if (!el) return false;
      const tag = String(el.tagName || '').toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select' || !!el.isContentEditable;
    }
    function onKey(e: KeyboardEvent) {
      if (!detail || !detail.submissions?.length) return;
      if (isTyping(document.activeElement)) return;
      const subs: any[] = detail.submissions;
      const idx = subs.findIndex((s: any) => s.id === submission?.id);

      // Cmd/Ctrl + Enter → Lưu điểm
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        saveRef.current();
        return;
      }
      if (e.key === '?') {
        e.preventDefault();
        setShowKeys((v) => !v);
        return;
      }
      if (e.key === 'j' || e.key === 'ArrowDown') {
        const n = subs[Math.min(subs.length - 1, idx + 1)];
        if (n && n.id !== submission?.id) {
          e.preventDefault();
          openRef.current(detail, n.id);
        }
        return;
      }
      if (e.key === 'k' || e.key === 'ArrowUp') {
        const p = subs[Math.max(0, idx - 1)];
        if (p && p.id !== submission?.id) {
          e.preventDefault();
          openRef.current(detail, p.id);
        }
        return;
      }
      // 1..9 → điểm 1..9 ; 0 → 10
      if (/^[0-9]$/.test(e.key)) {
        setScore(e.key === '0' ? '10' : e.key);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [detail, submission]);

  async function loadHistory() {
    if (!submission?.id) return;
    try {
      const rows = await apiFetch(
        `/courses/${courseId}/assignments/${assignmentId}/submissions/${submission.id}/history`,
      );
      setHistory({ forId: submission.id, rows: Array.isArray(rows) ? rows : [] });
      setShowHistory(true);
    } catch (e: any) {
      alert(e.message);
    }
  }

  const images = submission?.imageUrls || [];
  const firstImage = images[0] || submission?.pdfUrl ? null : null;
  // Lịch sử của ĐÚNG bài nộp đang chọn (null nếu chưa tải / khác bài)
  const histRows: any[] | null =
    history && submission?.id && history.forId === submission.id ? history.rows : null;

  return (    <div className="page-container" style={{ maxWidth: 1300 }}>
      {toast && <div className="toast" style={{ position: 'fixed', top: 20, right: 20, zIndex: 60 }}>{toast}</div>}

      {/* Gợi ý phím tắt chấm bài */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
        <button
          type="button"
          className="lm-filter-btn"
          style={{ padding: '5px 12px', fontSize: 12, fontWeight: 700 }}
          onClick={() => setShowKeys((v) => !v)}
          title="Xem phím tắt chấm bài"
        >
          ⌨️ Phím tắt {showKeys ? '▲' : '▼'}
        </button>
      </div>
      {showKeys && (
        <div
          className="card"
          style={{ padding: '10px 14px', marginBottom: 12, fontSize: 12.5, lineHeight: 1.9, color: 'var(--color-muted)' }}
        >
          <b style={{ color: 'var(--color-ink)' }}>Phím tắt chấm bài:</b>{' '}
          <kbd>J</kbd> / <kbd>↓</kbd> bài kế tiếp · <kbd>K</kbd> / <kbd>↑</kbd> bài trước ·{' '}
          <kbd>1</kbd>–<kbd>9</kbd> nhập điểm nhanh (<kbd>0</kbd> = 10) ·{' '}
          <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>Enter</kbd> lưu điểm · <kbd>?</kbd> ẩn/hiện gợi ý
        </div>
      )}
      <div className="lm-band">
        <div style={{ flex: 1, minWidth: 220 }}>
          <h2>
            <BackButton to={`/teacher/courses/${courseId}/assignments`} label="Về giao bài tập" />
            🖊 Chấm bài — {detail?.title || '…'}
          </h2>
          <p className="lm-band-sub">
            {submission?.student?.fullName || 'Chọn bài nộp bên phải'}
          </p>
        </div>
        {detail?.postManually && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', flexShrink: 0 }}>
            <span className="badge" style={{ background: 'rgba(255,255,255,0.18)', color: '#fff' }}>
              {detail.gradesPosted ? '✅ Đã công bố' : detail.postAt ? '⏰ Hẹn công bố' : '🔒 Chưa công bố'}
            </span>
            <input
              type="datetime-local"
              defaultValue={detail.postAt ? String(detail.postAt).slice(0, 16) : ''}
              onChange={async (e) => {
                try {
                  await apiFetch(
                    `/courses/${courseId}/assignments/${assignmentId}/post-grades`,
                    {
                      method: 'POST',
                      body: JSON.stringify({ postAt: e.target.value ? new Date(e.target.value).toISOString() : null }),
                    },
                  );
                  showToast(e.target.value ? '✅ Đã đặt hẹn giờ công bố' : '✅ Đã bỏ hẹn giờ');
                } catch (err: any) {
                  showToast('❌ ' + err.message);
                }
              }}
              style={{ padding: '5px 8px', borderRadius: 8, border: 'none', fontSize: 12 }}
              title="Hẹn giờ tự công bố điểm"
            />
            <button
              className={detail.gradesPosted ? 'btn-lm ghost' : 'btn-lm amber'}
              style={{ width: 'auto', padding: '8px 16px', fontSize: 13, fontWeight: 800 }}
              onClick={async () => {
                try {
                  const r = await apiFetch(
                    `/courses/${courseId}/assignments/${assignmentId}/post-grades`,
                    { method: 'POST', body: JSON.stringify({ posted: !detail.gradesPosted }) },
                  );
                  showToast(detail.gradesPosted ? '🔒 Đã ẩn điểm khỏi học sinh' : `📢 Đã công bố điểm cho ${r.notified} học sinh`);
                  load(submission?.id);
                } catch (err: any) {
                  showToast('❌ ' + err.message);
                }
              }}
            >
              {detail.gradesPosted ? '🔒 Ẩn điểm' : '📢 Công bố điểm'}
            </button>
          </div>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 360px', gap: 16, alignItems: 'start', marginTop: 20 }}>
        {/* ===== TRÌNH XEM BÀI LÀM + VẼ ===== */}
        <div>
          <div className="card" style={{ padding: 10 }}>
            {/* ===== XEM BÀI LÀM ĐỀ THI (trắc nghiệm + tự luận) ===== */}
            {examReview && (
              <div style={{ marginBottom: 12 }}>
                {examReview.results.some((r: any) => r.type === 'ESSAY') && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10, padding: '8px 10px', border: '1px solid var(--color-rule)', borderRadius: 10, background: 'var(--color-surface)' }}>
                    <label htmlFor="focus-item" style={{ fontSize: 12.5, fontWeight: 700 }}>Chấm theo câu</label>
                    <select
                      id="focus-item"
                      value={focusItem}
                      onChange={(e) => setFocusItem(e.target.value)}
                      style={{ padding: '6px 8px', borderRadius: 8, border: '1px solid var(--color-rule-2)', fontSize: 13, minHeight: 36 }}
                    >
                      <option value="">Tất cả các câu của từng học sinh</option>
                      {examReview.results.map((r: any, i: number) =>
                        r.type === 'ESSAY' ? (
                          <option key={r.itemId} value={r.itemId}>
                            Chỉ câu {i + 1} (tự luận) — lần lượt cả lớp
                          </option>
                        ) : null,
                      )}
                    </select>
                    {focusItem && (
                      <>
                        <span style={{ flex: 1 }} />
                        <button className="btn btn-outline" style={{ width: 'auto', padding: '6px 12px', minHeight: 36 }} disabled={!neighborId(-1)} onClick={() => { const id = neighborId(-1); if (id) openSubmission(detail, id); }}>
                          Học sinh trước
                        </button>
                        <button className="btn-lm amber" style={{ width: 'auto', padding: '6px 14px', minHeight: 36 }} disabled={saving || !neighborId(1)} onClick={() => { const id = neighborId(1); if (id) save(id); }}>
                          Lưu và chấm học sinh sau
                        </button>
                      </>
                    )}
                  </div>
                )}
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                  <span className="badge badge-accent">📝 Trắc nghiệm: {examReview.mcqScore}đ</span>
                  <span className="badge badge-warning">✍️ Tự luận (thủ công): {essayTotal()}đ / {examReview.essayMaxScore}đ</span>
                  <span className="badge badge-success">Tổng: {Math.round((examReview.mcqScore + essayTotal()) * 100) / 100}đ / {examReview.totalScore}đ</span>
                  <span className="badge">Hệ thống: {examReview.attemptScore}đ</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {examReview.results.map((r: any, i: number) => (focusItem && r.itemId !== focusItem) ? null : (
                    <div
                      key={r.itemId}
                      style={{
                        padding: 12,
                        background: 'var(--color-surface)',
                        border: '1px solid var(--color-rule)',
                        borderRadius: 10,
                        borderLeft: r.type === 'ESSAY' ? '3px solid var(--lm-amber)' : r.correct === false ? '3px solid var(--color-danger)' : '3px solid var(--color-success)',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6, gap: 8 }}>
                        <span style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                          <span className="q-type-badge" style={{ fontSize: 10.5 }}>
                            {r.type === 'MCQ' ? 'Trắc nghiệm' : r.type === 'TRUE_FALSE' ? 'Đúng/Sai' : r.type === 'SHORT_ANSWER' ? 'Đáp án ngắn' : 'Tự luận'}
                          </span>
                          {r.code && (
                            <span
                              className="mono"
                              style={{ fontSize: 10.5, color: 'var(--color-muted)' }}
                              title="Mã câu hỏi — dùng để đối chiếu khi học sinh khiếu nại"
                            >
                              #{r.code}
                            </span>
                          )}
                        </span>
                        <span className="mono" style={{ fontSize: 11, color: 'var(--color-muted)' }}>
                          {r.type === 'ESSAY' ? `${r.maxScore} điểm` : `${r.earned}/${r.maxScore ?? ''} điểm`}
                        </span>
                      </div>
                      <div style={{ fontSize: 13.5, marginBottom: 6 }}>
                        <b>Câu {i + 1}.</b> <LatexRenderer content={r.content} />
                      </div>

                      {r.type === 'ESSAY' ? (
                        <>
                          <div style={{ padding: 8, background: 'var(--color-paper-2)', borderRadius: 8, fontSize: 13, whiteSpace: 'pre-wrap' }}>
                            {r.studentText || <span style={{ color: 'var(--color-muted)' }}>(học sinh không gõ chữ)</span>}
                          </div>
                          {r.images?.length > 0 && (
                            <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                              {r.images.map((u: string, j: number) => (
                                <div key={j} style={{ position: 'relative', cursor: 'pointer' }} title="Bấm để chấm trực tiếp trên ảnh" onClick={() => { setAnnoImage(u); setTimeout(annoRedraw, 50); }}>
                                  <img src={annotatedImages[u] || u} alt="" style={{ width: 110, height: 110, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--color-rule)' }} />
                                  {annotatedImages[u] && (
                                    <span style={{ position: 'absolute', top: 4, left: 4, background: 'var(--color-success)', color: '#fff', fontSize: 10, padding: '1px 6px', borderRadius: 8 }}>
                                      ✓ đã chấm
                                    </span>
                                  )}
                                  {(tldrawSnapshots[u] || []).length > 0 && (
                                    <span style={{ position: 'absolute', top: 4, right: 4, background: 'var(--color-danger)', color: '#fff', fontSize: 10, padding: '1px 6px', borderRadius: 8 }}>
                                      ✏️ {(tldrawSnapshots[u] || []).length}
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                          {r.aiScore != null && (
                            <div style={{ fontSize: 11.5, color: 'var(--color-muted)', marginTop: 6 }}>
                              🤖 AI gợi ý: {r.aiScore}đ {r.aiFeedback ? `— ${String(r.aiFeedback).slice(0, 120)}` : ''}
                            </div>
                          )}
                          {/* Chấm điểm từng phần (a, b, c...) */}
                          <div style={{ marginTop: 8 }}>
                            <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--lm-maroon)', marginBottom: 6 }}>
                              ✍️ Chấm từng phần (tối đa {r.maxScore}đ):
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                              {(essayScores[r.itemId] || [0]).map((v: number, pi: number) => (
                                <div key={pi} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                                  <span style={{ fontWeight: 800, fontSize: 12.5, minWidth: 52 }}>
                                    Phần {partLabel(pi)})
                                  </span>
                                  <input
                                    type="number"
                                    min={0}
                                    step={0.25}
                                    value={v}
                                    onChange={(e) =>
                                      setEssayScores((p) => ({
                                        ...p,
                                        [r.itemId]: (p[r.itemId] || [0]).map((x, j) => (j === pi ? e.target.value : x)),
                                      }))
                                    }
                                    style={{ width: 90, padding: '6px 8px', borderRadius: 6, border: '1px solid var(--color-rule)', fontSize: 13 }}
                                    placeholder="điểm"
                                  />
                                  {(essayScores[r.itemId] || [0]).length > 1 && (
                                    <button
                                      type="button"
                                      className="lm-filter-btn"
                                      style={{ padding: '3px 8px', fontSize: 11, color: 'var(--color-danger)' }}
                                      onClick={() =>
                                        setEssayScores((p) => ({
                                          ...p,
                                          [r.itemId]: (p[r.itemId] || [0]).filter((_, j) => j !== pi),
                                        }))
                                      }
                                    >
                                      ✕
                                    </button>
                                  )}
                                </div>
                              ))}
                              <button
                                type="button"
                                className="lm-filter-btn"
                                style={{ width: 'auto', padding: '4px 12px', fontSize: 12 }}
                                onClick={() =>
                                  setEssayScores((p) => ({
                                    ...p,
                                    [r.itemId]: [...(p[r.itemId] || [0]), 0],
                                  }))
                                }
                              >
                                ＋ Thêm phần ({partLabel((essayScores[r.itemId] || [0]).length)})
                              </button>
                            </div>
                          </div>
                        </>
                      ) : (
                        <div style={{ fontSize: 12.5 }}>
                          {/* MCQ — hiện TOÀN BỘ phương án, tô màu lựa chọn của HS */}
                          {r.type === 'MCQ' && Array.isArray(r.options) && r.options.length > 0 && (
                            <div style={{ margin: '4px 0 8px' }}>
                              <div
                                style={{
                                  marginBottom: 6,
                                  fontWeight: 800,
                                  fontSize: 12.5,
                                  color: r.correct ? 'var(--color-success)' : 'var(--color-danger)',
                                }}
                              >
                                {r.correct ? '✅ HS chọn đúng' : '❌ HS chọn sai'}
                                {' — '}
                                <span style={{ fontWeight: 700 }}>
                                  HS chọn:{' '}
                                  <span className="mono">
                                    {formatAnswer(r.studentAnswer) || 'bỏ trống'}
                                  </span>
                                </span>
                              </div>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                                {r.options.map((opt: any) => {
                                  const norm = (v: any) =>
                                    String(v ?? '')
                                      .replace(/[^a-zA-Z0-9]/g, '')
                                      .toLowerCase();
                                  const chosen = norm(r.studentAnswer) !== '' && norm(r.studentAnswer) === norm(opt.id);
                                  const isCorrect = norm(r.correctAnswer) !== '' && norm(r.correctAnswer) === norm(opt.id);
                                  const good = chosen && isCorrect;
                                  const bad = chosen && !isCorrect;
                                  return (
                                    <div
                                      key={opt.id}
                                      style={{
                                        display: 'flex',
                                        gap: 8,
                                        alignItems: 'flex-start',
                                        padding: '6px 10px',
                                        borderRadius: 8,
                                        background: good
                                          ? 'color-mix(in oklch, var(--color-success) 16%, var(--color-paper))'
                                          : bad
                                            ? 'color-mix(in oklch, var(--color-danger) 14%, var(--color-paper))'
                                            : isCorrect
                                              ? 'color-mix(in oklch, var(--color-success) 8%, var(--color-paper))'
                                              : 'transparent',
                                        border: `1.5px solid ${
                                          good || isCorrect
                                            ? 'var(--color-success)'
                                            : bad
                                              ? 'var(--color-danger)'
                                              : 'transparent'
                                        }`,
                                      }}
                                    >
                                      <span
                                        className="stt-badge"
                                        style={{
                                          background:
                                            good || isCorrect
                                              ? 'var(--color-success)'
                                              : bad
                                                ? 'var(--color-danger)'
                                                : undefined,
                                          color: good || isCorrect || bad ? '#fff' : undefined,
                                          borderColor:
                                            good || isCorrect
                                              ? 'var(--color-success)'
                                              : bad
                                                ? 'var(--color-danger)'
                                                : undefined,
                                        }}
                                      >
                                        {String(opt.id).toLowerCase()}
                                      </span>
                                      <span
                                        style={{
                                          flex: 1,
                                          minWidth: 0,
                                          fontWeight: good || isCorrect ? 700 : undefined,
                                        }}
                                      >
                                        <LatexRenderer content={opt.text} />
                                      </span>
                                      {chosen && isCorrect && (
                                        <span style={{ color: 'var(--color-success)', fontWeight: 800, whiteSpace: 'nowrap' }}>
                                          ✓ Đã chọn
                                        </span>
                                      )}
                                      {chosen && !isCorrect && (
                                        <span style={{ color: 'var(--color-danger)', fontWeight: 800, whiteSpace: 'nowrap' }}>
                                          ✗ Đã chọn
                                        </span>
                                      )}
                                      {!chosen && isCorrect && (
                                        <span style={{ color: 'var(--color-success)', fontWeight: 700, fontSize: 11.5, whiteSpace: 'nowrap' }}>
                                          Đáp án đúng
                                        </span>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {/* TRUE_FALSE — bảng từng mệnh đề, tô màu lựa chọn của HS */}
                          {r.type === 'TRUE_FALSE' && Array.isArray(r.options) && r.options.length > 0 && (
                            <table style={{ width: '100%', borderCollapse: 'collapse', margin: '4px 0 8px', fontSize: 12.5 }}>
                              <thead>
                                <tr style={{ background: 'var(--color-track)' }}>
                                  <th style={{ padding: '6px 8px', textAlign: 'left' }}>Mệnh đề</th>
                                  <th style={{ padding: '6px 8px', width: 72 }}>HS chọn</th>
                                  <th style={{ padding: '6px 8px', width: 72 }}>Đáp án</th>
                                  <th style={{ padding: '6px 8px', width: 52 }}>KQ</th>
                                </tr>
                              </thead>
                              <tbody>
                                {r.options.map((opt: any) => {
                                  const picked = r.studentAnswer?.[opt.id];
                                  const right = r.correctAnswer?.[opt.id] === true;
                                  const ok = picked !== undefined && picked === right;
                                  return (
                                    <tr
                                      key={opt.id}
                                      style={{
                                        borderTop: '1px solid var(--color-rule-2)',
                                        background: ok
                                          ? 'color-mix(in oklch, var(--color-success) 8%, transparent)'
                                          : picked !== undefined
                                            ? 'color-mix(in oklch, var(--color-danger) 8%, transparent)'
                                            : undefined,
                                      }}
                                    >
                                      <td style={{ padding: '6px 8px' }}>
                                        <strong>{String(opt.id).toUpperCase()}.</strong>{' '}
                                        <LatexRenderer content={opt.text} />
                                      </td>
                                      <td
                                        style={{
                                          padding: '6px 8px',
                                          textAlign: 'center',
                                          fontWeight: 800,
                                          color:
                                            picked === undefined
                                              ? 'var(--color-muted)'
                                              : ok
                                                ? 'var(--color-success)'
                                                : 'var(--color-danger)',
                                        }}
                                      >
                                        {picked === undefined ? '—' : picked ? 'Đ' : 'S'}
                                      </td>
                                      <td style={{ padding: '6px 8px', textAlign: 'center', fontWeight: 700 }}>
                                        {right ? 'Đ' : 'S'}
                                      </td>
                                      <td style={{ padding: '6px 8px', textAlign: 'center' }}>{ok ? '✅' : '❌'}</td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          )}

                          {/* Câu trả lời ngắn: so đáp án */}
                          {r.type === 'SHORT_ANSWER' && (
                            <div style={{ marginBottom: 6 }}>
                              <span>
                                {r.correct ? '✅ Đúng' : '❌ Sai'} · HS trả lời:{' '}
                                <b className="mono">{formatAnswer(r.studentAnswer) || '—'}</b>
                              </span>
                              <span style={{ color: 'var(--color-muted)', marginLeft: 8 }}>
                                · Đáp án: <b className="mono">{formatAnswer(r.correctAnswer) || '—'}</b>
                              </span>
                            </div>
                          )}

                          {r.type === 'TRUE_FALSE' && r.tfDetail && (
                            <div style={{ color: 'var(--color-muted)', marginBottom: 4 }}>
                              Đúng {r.tfDetail.correctCount}/{r.tfDetail.total} ý · Điểm bậc thang {r.earned}/{r.maxScore}
                            </div>
                          )}

                          {r.solution && (
                            <div style={{ color: 'var(--color-muted)' }}>
                              💡 <LatexRenderer content={r.solution} />
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* ===== TRÌNH XEM + CHẤM BÀI LÀM (ảnh hoặc PDF) — bảng chấm thống nhất ===== */}
            {(() => {
              const imgs: string[] = submission?.imageUrls || [];
              const hasPdf = !!submission?.pdfUrl;
              const both = imgs.length > 0 && hasPdf;
              const tab: 'images' | 'pdf' = !hasPdf ? 'images' : imgs.length === 0 ? 'pdf' : viewMode;
              if (!submission || (!imgs.length && !hasPdf)) {
                return (
                  <div style={{ padding: 20, color: 'var(--color-muted)', textAlign: 'center' }}>
                    Bài nộp không có ảnh hoặc PDF.
                  </div>
                );
              }
              const sid = submission.id;
              const picked: Record<string, any[]> = {};
              for (const u of imgs) picked[u] = (tldrawSnapshots[u] as any) || [];
              return (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
                    <button className="btn btn-outline" style={{ width: 'auto', padding: '6px 14px', minHeight: 40 }} disabled={dlBusy} onClick={downloadMarked}>
                      {dlBusy ? 'Đang tạo PDF…' : 'Tải bài đã chấm (PDF)'}
                    </button>
                  </div>
                  {both && (
                    <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
                      <button className={`lm-filter-btn${tab === 'images' ? ' on' : ''}`} style={{ padding: '6px 16px', fontSize: 13, fontWeight: 800 }} onClick={() => setViewMode('images')}>
                        Ảnh bài làm ({imgs.length})
                      </button>
                      <button className={`lm-filter-btn${tab === 'pdf' ? ' on' : ''}`} style={{ padding: '6px 16px', fontSize: 13, fontWeight: 800 }} onClick={() => setViewMode('pdf')}>
                        PDF bài làm
                      </button>
                    </div>
                  )}
                  {tab === 'images' ? (
                    <GradingBoard
                      key={sid + ':img'}
                      inline
                      height="82vh"
                      pages={imgs.map((u) => ({ key: u, kind: 'img' as const, url: u }))}
                      value={picked}
                      templates={templates}
                      onChange={(m) => setTldrawSnapshots((p) => ({ ...p, ...m }))}
                      onAutosave={(m) => boardAutosave(sid, 'boardSnapshots', m)}
                      onScoreNet={(n) => applyNet('img', n, applyToScore)}
                    />
                  ) : (
                    <PdfInline
                      key={sid + ':pdf'}
                      url={submission.pdfUrl}
                      value={pdfBoard as any}
                      templates={templates}
                      onChange={(m) => setPdfBoard((p) => ({ ...p, ...m }))}
                      onAutosave={(m) => boardAutosave(sid, 'pdfBoard', m)}
                      onScoreNet={(n) => applyNet('pdf', n, applyToScore)}
                    />
                  )}
                </div>
              );
            })()}
            {submission?.content && (
              <div style={{ marginTop: 10, padding: 10, background: 'var(--color-paper-2)', borderRadius: 8, fontSize: 13.5, whiteSpace: 'pre-wrap' }}>
                {submission.content}
              </div>
            )}

            {/* ===== LỊCH SỬ NỘP BÀI (đối chiếu các lần sửa) ===== */}
            {submission?.id && (
              <div style={{ marginTop: 14, borderTop: '1px dashed var(--color-rule)', paddingTop: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="lm-filter-btn"
                    style={{ padding: '6px 14px', fontSize: 12.5, fontWeight: 700 }}
                    onClick={() => (showHistory && histRows ? setShowHistory(false) : loadHistory())}
                  >
                    📜 Lịch sử nộp bài
                    {histRows ? ` (${histRows.length})` : ''}
                  </button>
                  {histRows && (
                    <span style={{ fontSize: 12, color: 'var(--color-muted)' }}>
                      {histRows.length} lần nộp
                      {histRows.length > 1 ? ` · đã sửa ${histRows.length - 1} lần` : ''}
                    </span>
                  )}
                </div>

                {showHistory && histRows && (
                  <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {histRows.length === 0 ? (
                      <p style={{ fontSize: 12.5, color: 'var(--color-muted)' }}>
                        Chưa có lịch sử (bài nộp trước khi bật tính năng này).
                      </p>
                    ) : (
                      histRows.map((h: any) => (
                        <div
                          key={h.id}
                          style={{
                            border: '1px solid var(--color-rule)',
                            borderRadius: 10,
                            padding: 10,
                            background: 'var(--color-surface)',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                            <b style={{ fontSize: 12.5, color: 'var(--lm-maroon)' }}>
                              Lần {h.version}
                              {h.version === 1 ? ' (nộp đầu)' : ' (sửa)'}
                            </b>
                            <span style={{ fontSize: 11.5, color: 'var(--color-muted)' }}>
                              {h.submittedAt ? new Date(h.submittedAt).toLocaleString('vi-VN') : ''}
                            </span>
                          </div>
                          {h.content && (
                            <div style={{ fontSize: 12.5, whiteSpace: 'pre-wrap', background: 'var(--color-paper-2)', borderRadius: 6, padding: 8, marginBottom: 6 }}>
                              {h.content}
                            </div>
                          )}
                          {Array.isArray(h.imageUrls) && h.imageUrls.length > 0 && (
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              {h.imageUrls.map((u: string, k: number) => (
                                <a key={k} href={u} target="_blank" rel="noreferrer" title={`Trang ${k + 1}`}>
                                  <img
                                    src={u}
                                    alt={`Trang ${k + 1}`}
                                    style={{ width: 74, height: 74, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--color-rule)' }}
                                  />
                                </a>
                              ))}
                            </div>
                          )}
                          {h.pdfUrl && (
                            <a href={h.pdfUrl} target="_blank" rel="noreferrer" style={{ fontSize: 12, color: 'var(--color-accent)' }}>
                              📄 PDF đính kèm
                            </a>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* ===== PANEL CHẤM ===== */}
        <div className="card" style={{ padding: 16, position: 'sticky', top: 16 }}>
          <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 4 }}>🧑‍🎓 Học sinh</div>
          {detail?.submissions?.length ? (
            <select
              value={submission?.id || ''}
              onChange={(e) => openSubmission(detail, e.target.value)}
              style={{ width: '100%', padding: '8px', borderRadius: 8, border: '1px solid var(--color-rule)', fontSize: 13, marginBottom: 12 }}
            >
              {detail.submissions.map((s: any) => (
                <option key={s.id} value={s.id}>
                  {s.student?.fullName} {s.score != null ? `(${s.score}đ)` : ''} {s.published ? '✓' : ''}
                </option>
              ))}
            </select>
          ) : (
            <p style={{ fontSize: 12.5, color: 'var(--color-muted)' }}>Chưa có bài nộp nào.</p>
          )}

          {submission && (
            <>
              {examReview ? (
                <div style={{ padding: 12, borderRadius: 10, background: 'var(--color-paper-2)', marginBottom: 12 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 800, color: 'var(--color-warning)', marginBottom: 6 }}>
                    📊 Điểm đề thi ({examReview.totalScore}đ)
                  </div>
                  <div style={{ fontSize: 13, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span>📝 Trắc nghiệm (tự động): <b className="mono">{examReview.mcqScore}đ</b></span>
                    <span>✍️ Tự luận (bạn chấm): <b className="mono">{essayTotal()}đ</b> / {examReview.essayMaxScore}đ</span>
                    <span style={{ fontWeight: 800, fontSize: 15, color: 'var(--lm-maroon)' }}>
                      Tổng: {Math.round((examReview.mcqScore + essayTotal()) * 100) / 100}đ
                    </span>
                    {(submission?.penaltyPoints || 0) > 0 && (
                      <span style={{ color: 'var(--color-danger)', fontSize: 12.5 }}>
                        ⏰ Phạt nộp muộn: −{submission.penaltyPoints}đ
                        {submission.score != null && submission.score !== Math.round((examReview.mcqScore + essayTotal()) * 100) / 100 && (
                          <> → điểm sau phạt: <b className="mono">{submission.score}đ</b></>
                        )}
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                    <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }} title="Cộng/trừ điểm tay cho bài này (điểm cuối = điểm chấm + nới − phạt)">
                      ✋ Nới điểm:
                      <input
                        type="number"
                        step={0.25}
                        value={examReview.fudgePoints ?? 0}
                        onChange={async (e) => {
                          const f = Number(e.target.value);
                          setExamReview((er: any) => ({ ...er, fudgePoints: f }));
                          try {
                            const r = await apiFetch(
                              `/exams/${detail?.examId}/attempts/${examReview.attemptId}/fudge`,
                              { method: 'PATCH', body: JSON.stringify({ fudgePoints: f }) },
                            );
                            showToast(`✅ Điểm sau nới: ${r.score}đ`);
                            await load(submission?.id);
                          } catch (err: any) {
                            showToast('❌ ' + err.message);
                          }
                        }}
                        style={{ width: 64, padding: 4, borderRadius: 6, border: '1px solid var(--color-rule)' }}
                      />
                    </label>
                    <button
                      className="lm-filter-btn"
                      title="Chấm lại riêng bài làm đang mở, theo đáp án hiện tại của đề"
                      style={{ padding: '5px 12px', fontSize: 12.5, fontWeight: 700 }}
                      onClick={async () => {
                        if (!confirm('Chấm lại bài làm đang mở? Nếu điểm thay đổi, học sinh sẽ được thông báo.')) return;
                        try {
                          const r = await apiFetch(
                            `/exams/${detail?.examId}/attempts/${examReview.attemptId}/regrade`,
                            { method: 'POST' },
                          );
                          showToast(r.changed ? `↻ Điểm mới: ${r.score}đ (cũ ${r.oldScore}đ)` : '✅ Chấm lại xong — điểm không đổi');
                          load(submission?.id);
                        } catch (err: any) {
                          showToast('❌ ' + err.message);
                        }
                      }}
                    >
                      ↻ Chấm lại bài này
                    </button>
                    <button
                      className="lm-filter-btn"
                      title="Chấm lại mọi bài nộp CỦA BÀI TẬP NÀY (chỉ học sinh trong khóa học đã nộp bài tập này)"
                      style={{ padding: '5px 12px', fontSize: 12.5, fontWeight: 700 }}
                      onClick={async () => {
                        if (!confirm('Chấm lại TẤT CẢ bài đã nộp của bài tập này? Học sinh bị đổi điểm sẽ được thông báo.')) return;
                        try {
                          const r = await apiFetch(
                            `/courses/${courseId}/assignments/${assignmentId}/regrade`,
                            { method: 'POST' },
                          );
                          showToast(
                            r.message ||
                              `↻ Đã chấm lại ${r.total} bài — ${r.changed} bài đổi điểm`,
                          );
                          load(submission?.id);
                        } catch (err: any) {
                          showToast('❌ ' + err.message);
                        }
                      }}
                    >
                      ↻ Chấm lại cả bài tập
                    </button>
                    <button
                      className="lm-filter-btn"
                      title="Chấm lại MỌI bài đã nộp của đề thi này — kể cả các lớp khác đang dùng cùng đề"
                      style={{ padding: '5px 12px', fontSize: 12.5, fontWeight: 700 }}
                      onClick={async () => {
                        if (!confirm('Chấm lại MỌI bài đã nộp của đề thi này (kể cả lớp khác)? Học sinh bị đổi điểm sẽ được thông báo.')) return;
                        try {
                          const r = await apiFetch(`/exams/${detail?.examId}/regrade-all`, { method: 'POST' });
                          showToast(`↻ Đã chấm lại ${r.total} bài — ${r.changed} bài đổi điểm`);
                          load(submission?.id);
                        } catch (err: any) {
                          showToast('❌ ' + err.message);
                        }
                      }}
                    >
                      ↻ Chấm lại toàn bộ đề
                    </button>
                  </div>
                </div>
              ) : (
              <div className="form-group">
                <label>Điểm</label>
                <input type="number" min={0} step={0.25} value={score} onChange={(e) => setScore(e.target.value)} placeholder="VD: 8.5" style={{ fontSize: 18, fontWeight: 800 }} />
              </div>
              )}

              <div className="form-group">
                <label>Đánh giá nhanh</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  {[
                    ['Đ', 'Đạt'],
                    ['CĐ', 'Chưa đạt'],
                    ['HT', 'Hoàn thành'],
                    ['CHT', 'Chưa hoàn thành'],
                    ['HTT', 'Hoàn thành tốt'],
                  ].map(([code, title]) => (
                    <button
                      key={code}
                      type="button"
                      title={title}
                      className="lm-filter-btn"
                      style={{
                        padding: '6px 10px',
                        fontSize: 12.5,
                        fontWeight: 800,
                        background: assessment === code ? 'var(--lm-amber)' : undefined,
                        color: assessment === code ? '#fff' : undefined,
                      }}
                      onClick={() => setAssessment(assessment === code ? '' : code)}
                    >
                      {code}
                    </button>
                  ))}
                </div>
              </div>

              <div className="form-group">
                <label>Nhận xét (học sinh chỉ thấy sau khi chốt)</label>
                <div style={{ display: 'flex', gap: 4, marginBottom: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button type="button" className="lm-filter-btn" style={{ padding: '3px 9px', fontSize: 12, fontWeight: 800 }} onMouseDown={(e) => { e.preventDefault(); document.execCommand('bold'); }}>B</button>
                  <button type="button" className="lm-filter-btn" style={{ padding: '3px 9px', fontSize: 12, fontStyle: 'italic' }} onMouseDown={(e) => { e.preventDefault(); document.execCommand('italic'); }}>I</button>
                  <button type="button" className="lm-filter-btn" style={{ padding: '3px 9px', fontSize: 12, textDecoration: 'underline' }} onMouseDown={(e) => { e.preventDefault(); document.execCommand('underline'); }}>U</button>
                  <label style={{ fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 4, marginLeft: 4 }}>
                    Màu chữ
                    <input
                      type="color"
                      defaultValue="#e11d48"
                      style={{ width: 26, height: 22, border: 'none', background: 'none' }}
                      onChange={(e) => document.execCommand('foreColor', false, e.target.value)}
                    />
                  </label>
                  <label style={{ fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 4 }}>
                    Cỡ
                    <select
                      defaultValue={3}
                      style={{ padding: '2px 4px', borderRadius: 6, fontSize: 12 }}
                      onChange={(e) => document.execCommand('fontSize', false, e.target.value)}
                    >
                      {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                        <option key={n} value={n}>{n}</option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="lm-filter-btn"
                    style={{ padding: '3px 10px', fontSize: 12, fontWeight: 700 }}
                    onClick={() => setTplOpen(!tplOpen)}
                  >
                    ⭐ Ngân hàng nhận xét ({templates.length})
                  </button>
                </div>
                {/* Gợi ý nhận xét khi đang gõ */}
                {suggestionList.length > 0 && (
                  <div style={{ marginBottom: 6, border: '1px solid var(--color-rule)', borderRadius: 8, overflow: 'hidden', background: 'var(--color-surface)' }}>
                    {suggestionList.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => insertTemplate(t.text)}
                        style={{
                          display: 'block',
                          width: '100%',
                          textAlign: 'left',
                          padding: '7px 12px',
                          border: 'none',
                          borderBottom: '1px solid var(--color-rule)',
                          background: 'var(--color-surface)',
                          cursor: 'pointer',
                          fontSize: 12.5,
                        }}
                      >
                        💬 {t.text}
                      </button>
                    ))}
                  </div>
                )}
                {/* Quản lý ngân hàng nhận xét */}
                {tplOpen && (
                  <div style={{ marginBottom: 8, padding: 10, border: '1px dashed var(--color-rule)', borderRadius: 8, background: 'var(--color-paper-2)' }}>
                    <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                      <input
                        value={tplNew}
                        onChange={(e) => setTplNew(e.target.value)}
                        placeholder='Thêm câu nhận xét mới (VD: "Sai dấu khi bình phương")'
                        style={{ flex: 1, padding: 6, borderRadius: 6, border: '1px solid var(--color-rule)', fontSize: 12.5 }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addTemplate();
                          }
                        }}
                      />
                      <button type="button" className="lm-filter-btn" style={{ padding: '4px 12px', fontSize: 12 }} onClick={addTemplate}>
                        ＋ Thêm
                      </button>
                    </div>
                    <div style={{ maxHeight: 150, overflowY: 'auto' }}>
                      {templates.length === 0 ? (
                        <p style={{ fontSize: 12.5, color: 'var(--color-muted)' }}>
                          Chưa có câu nhận xét nào — thêm câu đầu tiên để dùng lại nhanh khi chấm bài.
                        </p>
                      ) : (
                        templates.map((t) => (
                          <div key={t.id} style={{ display: 'flex', gap: 6, alignItems: 'center', padding: '4px 0', borderBottom: '1px solid var(--color-rule)' }}>
                            <button
                              type="button"
                              onClick={() => insertTemplate(t.text)}
                              style={{ flex: 1, textAlign: 'left', background: 'none', border: 'none', cursor: 'pointer', fontSize: 12.5, color: 'inherit' }}
                            >
                              💬 {t.text}
                            </button>
                            <button type="button" onClick={() => delTemplate(t.id)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 13 }} title="Xóa">
                              🗑
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
                <div
                  ref={commentRef}
                  contentEditable
                  suppressContentEditableWarning
                  onBlur={(e) => setComment((e.currentTarget as HTMLElement).innerHTML)}
                  onInput={(e) => setTplQuery((e.currentTarget as HTMLElement).textContent || '')}
                  style={{
                    minHeight: 96,
                    padding: 8,
                    borderRadius: 8,
                    border: '1px solid var(--color-rule)',
                    fontSize: 13.5,
                    background: 'var(--color-surface)',
                    lineHeight: 1.6,
                  }}
                />
              </div>

              {(!examReview || examReview.results.some((r: any) => r.type === 'ESSAY')) && (
                <AiGradingPanel
                  base={`/courses/${courseId}/assignments/${assignmentId}`}
                  submissionId={submission.id}
                  values={stepScores}
                  onValues={setStepScores}
                  onApply={applyAi}
                  onToast={showToast}
                />
              )}

              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, marginBottom: 14, cursor: 'pointer' }}>
                <input type="checkbox" checked={published} onChange={(e) => setPublished(e.target.checked)} style={{ width: 'auto' }} />
                ✅ Hiển thị điểm (chốt — học sinh sẽ nhận kết quả + thông báo)
              </label>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <button className="btn" style={{ width: '100%' }} disabled={saving} onClick={() => save()}>
                  {saving ? '⏳ Đang lưu…' : '💾 Lưu dữ liệu'}
                </button>
                <button className="btn btn-outline" style={{ width: '100%', color: 'var(--color-warning)', borderColor: 'var(--color-rule-2)' }} onClick={requestReturn}>
                  🔁 Yêu cầu nộp lại
                </button>
                <Link href={`/teacher/courses/${courseId}/assignments`} className="btn btn-outline" style={{ width: '100%', textDecoration: 'none' }}>
                  ← Quay lại
                </Link>
              </div>
            </>
          )}
        </div>
      </div>

      {/* ===== BẢNG CHẤM TRỰC TIẾP TRÊN ẢNH TỰ LUẬN (đề thi) ===== */}
      {annoImage && submission && (() => {
        const sid = submission.id;
        const it: any = (examReview?.results || []).find((r: any) => r.type === 'ESSAY' && (r.images || []).includes(annoImage));
        return (
          <GradingBoard
            key={sid + ':' + annoImage}
            title={it ? 'Chấm ảnh bài tự luận' : 'Chấm trực tiếp trên ảnh bài làm'}
            pages={[{ key: annoImage, kind: 'img' as const, url: annoImage }]}
            value={{ [annoImage]: (tldrawSnapshots[annoImage] as any) || [] }}
            templates={templates}
            onChange={(m) => setTldrawSnapshots((p) => ({ ...p, ...m }))}
            onAutosave={(m) => boardAutosave(sid, 'boardSnapshots', m)}
            onScoreNet={(n) => applyNet('item:' + (it ? it.itemId : annoImage), n, (d) => applyToEssay(it, d))}
            onClose={() => setAnnoImage(null)}
          />
        );
      })()}
    </div>
  );
}
