import { HttpException, Injectable, Logger } from '@nestjs/common';
import {
  draftPrompt,
  fitSteps,
  gradePrompt,
  parseAiJson,
  readGrades,
  type GradedUnit,
  type GradeUnit,
  type RubricStep,
} from './essay-rubric';

type Provider = { name: string; base: string; key: string; model: string };
type AiReply = { text: string; model: string; inputTokens: number; outputTokens: number };
type CallOpts = { maxTokens: number; temperature?: number; thinking?: boolean; timeoutMs?: number };

// DeepSeek đã khai tử các tên này từ 24/07/2026
const RETIRED_DEEPSEEK = ['deepseek-chat', 'deepseek-reasoner'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

@Injectable()
export class AiService {
  private readonly log = new Logger('AI');

  // ============ NGUỒN AI (cấu hình trong .env) ============

  private deepseek(): Provider | null {
    const key = process.env.DEEPSEEK_API_KEY;
    if (!key || key.startsWith('sk-chua')) return null;
    const base = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/$/, '');
    const official = base.includes('deepseek.com');
    let model = process.env.DEEPSEEK_MODEL || (official ? 'deepseek-flash' : 'deepseek-chat');
    if (official && RETIRED_DEEPSEEK.includes(model)) model = 'deepseek-flash';
    return { name: 'DeepSeek', base, key, model };
  }

  private envProvider(prefix: string, name: string): Provider | null {
    const key = process.env[`${prefix}_API_KEY`];
    const base = process.env[`${prefix}_BASE_URL`];
    const model = process.env[`${prefix}_MODEL`];
    return key && base && model ? { name, base: base.replace(/\/$/, ''), key, model } : null;
  }

  // Nguồn đọc được ảnh, theo thứ tự ưu tiên: VISION → model dự phòng của VISION → DeepSeek → Cloudflare
  private visionProviders(): Provider[] {
    const v = this.envProvider('VISION', 'VISION');
    const fb = process.env.VISION_MODEL_FALLBACK;
    return [
      v,
      v && fb && fb !== v.model ? { ...v, name: 'VISION dự phòng', model: fb } : null,
      this.deepseek(),
      this.envProvider('CF_VISION', 'Cloudflare'),
    ].filter((x): x is Provider => !!x);
  }

  // Nguồn chấm tự luận: đặt GRADE_API_KEY / GRADE_BASE_URL / GRADE_MODEL để dùng riêng một AI cho việc chấm
  private gradeProviders(): Provider[] {
    const g = this.envProvider('GRADE', 'GRADE');
    return g ? [g, ...this.visionProviders()] : this.visionProviders();
  }

  // Gọi một nguồn (chuẩn OpenAI chat/completions). Lỗi → ném Error có nội dung đọc được, không lộ khóa.
  private async call(p: Provider, messages: any[], o: CallOpts): Promise<AiReply> {
    const body: any = { model: p.model, messages, max_tokens: o.maxTokens };
    // Claude đời mới từ chối temperature khác mặc định → không gửi
    if (o.temperature !== undefined && !p.base.includes('anthropic.com')) body.temperature = o.temperature;
    if (o.thinking === false && p.base.includes('deepseek.com')) body.thinking = { type: 'disabled' };

    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await fetch(`${p.base}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.key}` },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(o.timeoutMs ?? 90000),
        });
      } catch (e) {
        const timeout = (e as Error).name === 'TimeoutError';
        throw new Error(timeout ? 'quá thời gian chờ' : 'không kết nối được');
      }
      if ([429, 500, 502, 503, 529].includes(res.status) && attempt < 2) {
        await res.text().catch(() => '');
        await sleep(2500 * (attempt + 1));
        continue;
      }
      if (!res.ok) {
        const t = (await res.text().catch(() => '')).split(p.key).join('***');
        throw new Error(`mã ${res.status}: ${t.replace(/\s+/g, ' ').slice(0, 200)}`);
      }
      const data: any = await res.json();
      const choice = data?.choices?.[0];
      const text = String(choice?.message?.content || '');
      if (choice?.finish_reason === 'length') throw new Error('câu trả lời quá dài, bị cắt giữa chừng');
      if (!text.trim()) throw new Error('trả về rỗng');
      return {
        text,
        model: p.model,
        inputTokens: Number(data?.usage?.prompt_tokens) || 0,
        outputTokens: Number(data?.usage?.completion_tokens) || 0,
      };
    }
  }

  // Thử lần lượt các nguồn, mỗi nguồn trả JSON hợp lệ mới tính là được. Hỏng hết → báo rõ từng nguồn lỗi gì.
  private async askJson<T>(
    providers: Provider[],
    messages: any[],
    o: CallOpts,
    read: (json: any) => T | null,
  ): Promise<{ value: T; reply: AiReply }> {
    if (!providers.length) throw new HttpException('Chưa cấu hình khóa AI trên máy chủ', 503);
    const errors: string[] = [];
    for (const p of providers) {
      try {
        const reply = await this.call(p, messages, o);
        let value: T | null = null;
        try {
          value = read(parseAiJson(reply.text));
        } catch {
          /* JSON hỏng → coi như nguồn này lỗi */
        }
        if (value !== null) return { value, reply };
        errors.push(`${p.name} (${p.model}): trả lời sai định dạng`);
      } catch (e) {
        errors.push(`${p.name} (${p.model}): ${(e as Error).message}`);
      }
      this.log.warn(errors[errors.length - 1]);
    }
    throw new HttpException('AI không trả được kết quả. ' + errors.join(' · '), 502);
  }

  private async chat(
    messages: { role: string; content: string }[],
  ): Promise<string> {
    const p = this.deepseek();
    if (!p) throw new HttpException('Chưa cấu hình DeepSeek API key', 500);
    try {
      return (await this.call(p, messages, { maxTokens: 4000, temperature: 0.3, thinking: false })).text;
    } catch (e) {
      throw new HttpException('DeepSeek API lỗi: ' + (e as Error).message, 502);
    }
  }

  private parseJson(text: string): any {
    return parseAiJson(text);
  }

  // ============ CHẤM TỰ LUẬN THEO BAREM ============

  // Tối đa 2 bài chấm cùng lúc (VPS 2GB; mỗi bài giữ vài MB ảnh trong bộ nhớ)
  private running = 0;
  private waiting: (() => void)[] = [];
  private async slot<T>(fn: () => Promise<T>): Promise<T> {
    if (this.running >= 2) await new Promise<void>((r) => this.waiting.push(r));
    else this.running++;
    try {
      return await fn();
    } finally {
      const next = this.waiting.shift();
      if (next) next(); // nhường chỗ cho bài kế tiếp
      else this.running--;
    }
  }

  gradingConfigured(): boolean {
    return this.gradeProviders().length > 0;
  }

  /** Soạn nháp barem cho một câu. Thầy cô phải duyệt trước khi dùng để chấm. */
  async draftRubric(
    u: { content: string; solution?: string | null; maxScore: number; note?: string | null },
    images: string[] = [],
  ): Promise<{ steps: RubricStep[]; warning: string }> {
    return this.slot(async () => {
      const content = [
        { type: 'text', text: draftPrompt(u) },
        ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
      ];
      const { value } = await this.askJson(
        this.gradeProviders(),
        [{ role: 'user', content }],
        { maxTokens: 16000, timeoutMs: 180000 },
        (j) => {
          const steps = fitSteps(j?.steps, u.maxScore);
          return steps.length ? { steps, warning: String(j?.warning || '').trim() } : null;
        },
      );
      return value;
    });
  }

  /** Chấm các câu theo barem trong MỘT lần gọi (ảnh chỉ gửi một lần). Hỏng → ném lỗi, không trả điểm giả. */
  async gradeWithRubric(
    units: GradeUnit[],
    studentText: string,
    load: () => Promise<{ images: string[]; examImages?: string[]; notes?: string[] }>,
  ): Promise<{ units: GradedUnit[]; notes: string[]; model: string; inputTokens: number; outputTokens: number }> {
    return this.slot(async () => {
      const { images, examImages = [], notes = [] } = await load();
      if (!images.length && !studentText.trim()) {
        throw new HttpException('Không mở được bài làm (không có chữ, ảnh hoặc PDF đọc được)', 422);
      }
      const pic = (url: string) => ({ type: 'image_url', image_url: { url } });
      const content: any[] = [{ type: 'text', text: gradePrompt(units, studentText) }];
      if (examImages.length) {
        content.push({ type: 'text', text: 'ẢNH ĐỀ BÀI (không phải bài làm):' }, ...examImages.map(pic));
      }
      images.forEach((url, i) => {
        content.push({ type: 'text', text: `ẢNH BÀI LÀM — trang ${i + 1}/${images.length}:` }, pic(url));
      });
      const { value, reply } = await this.askJson(
        this.gradeProviders(),
        [{ role: 'user', content }],
        { maxTokens: 24000, timeoutMs: 240000 },
        (j) => {
          const g = readGrades(j, units);
          // Không đọc được bước nào → coi như trả lời hỏng, chuyển nguồn khác
          return g.some((x) => x.steps.some((s) => s.got !== null)) ? g : null;
        },
      );
      return {
        units: value,
        notes,
        model: reply.model,
        inputTokens: reply.inputTokens,
        outputTokens: reply.outputTokens,
      };
    });
  }

  // ============ ĐỌC ẢNH CÔNG THỨC ============

  visionConfigured(): boolean {
    return this.visionProviders().length > 0;
  }

  // Thử lần lượt các nguồn đọc ảnh; hỏng hết → null
  private async visionChat(contentParts: any[], maxTokens = 1500): Promise<string | null> {
    for (const p of this.visionProviders()) {
      try {
        const r = await this.call(p, [{ role: 'user', content: contentParts }], {
          maxTokens: Math.max(maxTokens, 4000),
          temperature: 0.1,
          thinking: false,
        });
        const text = r.text
          .trim()
          .replace(/^```(?:latex|tex)?\s*/i, '')
          .replace(/\s*```$/, '')
          .trim();
        if (text) return text;
      } catch (e) {
        this.log.warn(`Đọc ảnh — ${p.name} (${p.model}): ${(e as Error).message}`);
      }
    }
    return null;
  }

  // Đọc ảnh công thức toán (PNG) → LaTeX. Trả null nếu lỗi
  async imageToLatex(pngBuffer: Buffer): Promise<string | null> {
    if (!this.visionConfigured() || !pngBuffer || !pngBuffer.length) return null;
    const mkParts = (extraRules: string[]): any[] => [
      {
        type: 'text',
        text: [
          'Bạn là bộ chuyển đổi công thức toán học trong ĐỀ THI TOÁN VIỆT NAM.',
          'Ảnh dưới là MỘT công thức toán (có thể chứa vectơ, phân số, căn, giới hạn,',
          'tích phân, tổng sigma, ma trận, chỉ số trên/dưới, ký tự Hy Lạp...).',
          'Trả về CHÍNH XÁC mã LaTeX của công thức.',
          'QUY TẮC BẮT BUỘC:',
          '1. CHỈ trả về mã LaTeX, không bọc trong dấu $, không thêm chữ giải thích.',
          '2. Chỉ MỘT dòng, KHÔNG BAO GIỜ xuống dòng.',
          '3. Tọa độ điểm LUÔN dùng dấu chấm phẩy: M(1;2;3). KHÔNG dùng dấu hai chấm.',
          '4. Sao chép chính xác từng ký tự trong ảnh, không tự ý thêm bớt.',
          '5. Dùng lệnh chuẩn: \\frac, \\sqrt, \\overrightarrow, \\vec, \\lim, \\sum,',
          '\\int, \\begin{pmatrix}...\\end{pmatrix} cho ma trận.',
          '6. Nếu không chắc một ký hiệu, dùng lệnh gần đúng nhất.',
          ...extraRules,
        ].join(' '),
      },
      {
        type: 'image_url',
        image_url: {
          url: 'data:image/png;base64,' + pngBuffer.toString('base64'),
        },
      },
    ];

    const clean = (t: string): string | null => {
      let s = String(t)
        .trim()
        .replace(/```(?:latex|tex)?/gi, '')
        .replace(/^\$+|\$+$/g, '')
        .trim();
      // Bỏ xuống dòng trong công thức
      s = s.replace(/[\r\n]+/g, ' ');
      // Trong cặp ngoặc toạ độ, dấu hai chấm giữa các số → dấu chấm phẩy
      s = s.replace(/\(([^()]*)\)/g, (m, inner: string) => {
        const fixed = inner.replace(/(-?\d):(-?\d)/g, '$1;$2');
        return '(' + fixed + ')';
      });
      s = s.replace(/\s+/g, ' ').trim();
      if (!s || s.length > 2000) return null;
      if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(s)) return null;
      return s;
    };

    let text = await this.visionChat(mkParts([]), 1500);
    let latex = text ? clean(text) : null;
    // Nghi ngờ đọc sai (rác fence, lặp chuỗi, ký tự vectơ lỗi) → đọc lại 1 lần
    const hasJunk =
      latex !== null &&
      (/```/.test(String(text)) ||
        /(\$[^$]{1,60}\$)\s*\1/.test(latex) ||
        /\\vec\{[^}]*\s|u\s*e|a\s*c\b/.test(latex));
    if (hasJunk) {
      const retry = await this.visionChat(
        mkParts([
          'CẢNH BÁO: lần trước bạn trả lời có chỗ SAI hoặc THỪA. Đọc lại ảnh thật kỹ,',
          'trả về ĐÚNG MỘT công thức duy nhất, không lặp lại, không thêm khung code.',
        ]),
        1500,
      );
      const r2 = retry ? clean(retry) : null;
      if (r2) latex = r2;
    }
    return latex;
  }

  async classifyQuestion(content: string) {
    const system =
      'Bạn là chuyên gia phân loại câu hỏi Toán theo chương trình GDPT 2018 Việt Nam. Chỉ trả về JSON hợp lệ.';
    const user = [
      'Câu hỏi: ' + content,
      '',
      'Hãy trả về JSON với đúng các trường sau:',
      '{"grade": <số lớp từ 6 đến 12>, "topic": "<tên chủ đề>", "difficulty": "<NHAN_BIET | THONG_HIEU | VAN_DUNG | VAN_DUNG_CAO>"}',
    ].join('\n');

    const content2 = await this.chat([
      { role: 'system', content: system },
      { role: 'user', content: user },
    ]);

    try {
      return this.parseJson(content2);
    } catch (e) {
      return { raw: content2, grade: null, topic: '', difficulty: null };
    }
  }

  // Đoán LỚP (6–12) cho các câu chưa có lớp. Trả null khi không chắc — không đoán bừa.
  // hints: ngữ cảnh mục lục của từng câu (VD: "Ôn thi vào 10 › Chương I") giúp AI định hướng.
  async guessGrades(questions: string[], hints: string[] = []): Promise<(number | null)[]> {
    const BATCH = 10;
    const out: (number | null)[] = [];
    for (let i = 0; i < questions.length; i += BATCH) {
      const chunk = questions.slice(i, i + BATCH);
      const numbered = chunk
        .map((q, j) => {
          const h = hints[i + j];
          return `Câu ${j + 1}${h ? ` (thuộc mục: ${h})` : ''}: ${String(q).slice(0, 1200)}`;
        })
        .join('\n\n');
      const user = [
        'Xác định câu hỏi Toán sau thuộc kiến thức LỚP mấy (6–12) theo chương trình GDPT 2018 Việt Nam.',
        'Chỉ trả lời số lớp nếu khá chắc chắn; không chắc thì để null. Tên mục chỉ là gợi ý, không phải căn cứ duy nhất.',
        '',
        numbered,
        '',
        `Trả về MẢNG JSON đúng ${chunk.length} phần tử theo thứ tự câu: [{"grade": 6|7|8|9|10|11|12|null}]`,
      ].join('\n');
      try {
        const raw = await this.chat([
          { role: 'system', content: 'Bạn là giáo viên Toán Việt Nam. Chỉ trả về JSON hợp lệ.' },
          { role: 'user', content: user },
        ]);
        const arr = this.parseJson(raw);
        for (let j = 0; j < chunk.length; j++) {
          const g = Number(Array.isArray(arr) ? arr[j]?.grade : null);
          out.push(Number.isInteger(g) && g >= 6 && g <= 12 ? g : null);
        }
      } catch {
        out.push(...chunk.map(() => null));
      }
    }
    return out;
  }

  // Phân loại thô một lô câu hỏi trong MỘT lần gọi AI
  async classifyQuestionsBatch(
    questions: string[],
    context?: { topics?: { name: string; grade: number | null }[]; forms?: string[] },
  ): Promise<any[]> {
    // Chia nhỏ theo lô (8 câu/lần) để tránh JSON đầu ra bị cắt khi có nhiều câu
    const BATCH = 8;
    if (questions.length > BATCH) {
      const out: any[] = [];
      for (let i = 0; i < questions.length; i += BATCH) {
        const chunk = questions.slice(i, i + BATCH);
        try {
          const res = await this.classifyQuestionsBatch(chunk, context);
          out.push(...res);
        } catch {
          out.push(
            ...chunk.map(() => ({
              grade: null,
              topic: '',
              difficulty: null,
              form: '',
            })),
          );
        }
      }
      return out;
    }

    const topics = context?.topics || [];
    const forms = context?.forms || [];
    const topicLines = topics.length
      ? Array.from(new Set(topics.map((t) => t.grade ?? 0)))
          .sort((a, b) => a - b)
          .map((g) => {
            const names = topics
              .filter((t) => (t.grade ?? 0) === g)
              .map((t) => t.name);
            return `CHỦ ĐỀ LỚP ${g || '?'}: ${names.join(' | ')}`;
          })
          .join('\n')
      : '(chưa có chủ đề nào)';
    const formLines = forms.length ? forms.join(', ') : '(chưa có dạng bài nào)';

    const system =
      'Bạn là chuyên gia phân loại câu hỏi Toán theo chương trình GDPT 2018 Việt Nam. Chỉ trả về JSON hợp lệ.';
    const numbered = questions
      .map((q, i) => `Câu ${i + 1}: ${q}`)
      .join('\n\n');
    const user = [
      'Phân loại từng câu hỏi sau (chủ đề, lớp, độ khó, dạng bài):',
      numbered,
      '',
      'DANH SÁCH DẠNG BÀI TRONG MỤC LỤC NGÂN HÀNG (mỗi dòng là các dạng của 1 lớp) — CHỈ được chọn ĐÚNG NGUYÊN TÊN một dạng trong danh sách này nếu câu hỏi thuộc dạng đó, KHÔNG thêm tiền tố hay hậu tố:',
      topicLines,
      'Nếu câu hỏi không thuộc dạng nào trong danh sách → topic = "" (để trống) và tự đề xuất form ngắn gọn.',
      '',
      'DANH SÁCH DẠNG BÀI ĐÃ CÓ — ưu tiên dùng nếu trùng ý:',
      formLines,
      'Nếu chưa có dạng bài phù hợp → đề xuất tên dạng bài NGẮN GỌN chuẩn SGK, ví dụ: "Phương trình mặt phẳng", "Khoảng cách từ điểm đến mặt phẳng", "Tìm m để hàm số đồng biến", "Tính thể tích khối chóp"; nếu không xác định được → form = "".',
      '',
      'Trả về MẢNG JSON, mỗi phần tử theo đúng thứ tự câu hỏi:',
      '[{"grade": 6|7|8|9|10|11|12|null, "topic": "tên chủ đề trong danh sách", "difficulty": "NHAN_BIET|THONG_HIEU|VAN_DUNG|VAN_DUNG_CAO", "form": "tên dạng bài"}]',
    ].join('\n');

    const raw = await this.chat([
      { role: 'system', content: system },
      { role: 'user', content: user },
    ]);

    const fallback = () =>
      questions.map(() => ({
        grade: null,
        topic: '',
        difficulty: null,
        form: '',
      }));
    try {
      const parsed = this.parseJson(raw);
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && Array.isArray(parsed.results)
          ? parsed.results
          : null;
      if (!list) return fallback();
      return list.map((r: any) => ({
        grade: r.grade ?? null,
        topic: typeof r.topic === 'string' ? r.topic : '',
        difficulty: r.difficulty ?? null,
        form: typeof r.form === 'string' ? r.form : '',
      }));
    } catch (e) {
      return fallback();
    }
  }

  // Phân tích điểm mạnh / điểm yếu của học sinh sau bài thi
  async analyzeStrengths(
    items: { topic: string; difficulty: string; correct: boolean }[],
  ) {
    const correct = items.filter((i) => i.correct);
    const wrong = items.filter((i) => !i.correct);

    const summarize = (list: { topic: string; difficulty: string }[]) => {
      const byTopic: Record<string, number> = {};
      for (const it of list) {
        const key = it.topic || 'Chưa phân loại';
        byTopic[key] = (byTopic[key] || 0) + 1;
      }
      return Object.entries(byTopic)
        .sort((a, b) => b[1] - a[1])
        .map(([t, n]) => `${t} (${n} câu)`)
        .join(', ');
    };

    const system =
      'Bạn là chuyên gia phân tích năng lực học Toán THPT. Chỉ trả về JSON hợp lệ.';
    const user = [
      'Kết quả bài thi của một học sinh:',
      `- Số câu đúng: ${correct.length}`,
      `- Số câu sai: ${wrong.length}`,
      correct.length ? `- Chủ đề làm đúng: ${summarize(correct)}` : '- Chủ đề làm đúng: không có',
      wrong.length ? `- Chủ đề làm sai: ${summarize(wrong)}` : '- Chủ đề làm sai: không có',
      '',
      'Hãy trả về JSON với đúng các trường sau (tiếng Việt):',
      '{"strengths": ["<2-3 điểm mạnh>"], "weaknesses": ["<2-3 điểm yếu theo chủ đề>"], "advice": "<lời khuyên ngắn gọn>"}',
    ].join('\n');

    try {
      const raw = await this.chat([
        { role: 'system', content: system },
        { role: 'user', content: user },
      ]);
      return this.parseJson(raw);
    } catch (e) {
      return {
        strengths: [],
        weaknesses: [],
        advice: '',
      };
    }
  }

  // Tạo nhận xét NGẮN GỌN cho nhiều học sinh trong 1 lần gọi AI (lô 10 em)
  // Dùng cho cột "Nhận xét của GV" khi GV chưa nhận xét.
  // Định dạng: Điểm mạnh / Điểm yếu / Lời khuyên
  async generateShortComments(
    items: {
      fullName: string;
      score: number | null;
      status: string;
      correctTopics?: string[];
      wrongTopics?: string[];
      weakTypes?: string[];
    }[],
  ): Promise<(string | null)[]> {
    const out: (string | null)[] = [];
    const BATCH = 10;
    for (let i = 0; i < items.length; i += BATCH) {
      const chunk = items.slice(i, i + BATCH);
      const lines = chunk.map((it, j) => {
        const strong = (it.correctTopics || []).slice(0, 6).join('; ');
        const weak = (it.wrongTopics || []).slice(0, 6).join('; ');
        const wt = (it.weakTypes || []).slice(0, 4).join(', ');
        return [
          `${j + 1}. ${it.fullName} — điểm ${it.score != null ? it.score : 'chưa có'}, ${it.status}`,
          strong ? `   Dạng làm ĐÚNG: ${strong}` : '',
          weak ? `   Dạng làm SAI: ${weak}` : '',
          wt ? `   Loại câu làm sai: ${wt}` : '',
        ]
          .filter(Boolean)
          .join('\n');
      });
      const system =
        'Bạn là giáo viên Toán THPT Việt Nam. Viết nhận xét ngắn gọn cho từng học sinh theo ĐÚNG 3 mục: Điểm mạnh, Điểm yếu, Lời khuyên. Giọng chân thành, khích lệ, KHÔNG nhắc đến AI. Chỉ trả về JSON array.';
      const user = [
        'Với mỗi học sinh dưới đây, hãy viết:',
        '- "strength" (Điểm mạnh): nắm chắc phần/dạng bài nào (dựa trên các dạng làm đúng + điểm)',
        '- "weakness" (Điểm yếu): dạng bài còn yếu, lỗi tính toán/ẩu, phần cần củng cố (dựa trên dạng làm sai + điểm)',
        '- "advice" (Lời khuyên): 1 câu khuyên cụ thể',
        'Mỗi mục 1 câu ngắn (tối đa 20 từ). Nếu không có dữ liệu dạng bài, dựa vào điểm để nhận xét.',
        '',
        ...lines,
        '',
        'Trả về JSON array đúng thứ tự: [{"strength":"...","weakness":"...","advice":"..."}]',
      ].join('\n');
      try {
        const raw = await this.chat([
          { role: 'system', content: system },
          { role: 'user', content: user },
        ]);
        const parsed = this.parseJson(raw);
        const arr: any[] = Array.isArray(parsed) ? parsed : [];
        for (let j = 0; j < chunk.length; j++) {
          const v = arr[j];
          if (v && (v.strength || v.weakness || v.advice)) {
            const text = [
              `Điểm mạnh: ${String(v.strength || '—').trim()}`,
              `Điểm yếu: ${String(v.weakness || '—').trim()}`,
              `Lời khuyên: ${String(v.advice || '—').trim()}`,
            ].join('\n');
            out.push(text.slice(0, 600));
          } else {
            out.push(null);
          }
        }
      } catch {
        for (let j = 0; j < chunk.length; j++) out.push(null);
      }
    }
    return out;
  }
}
