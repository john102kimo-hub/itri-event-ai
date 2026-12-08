// 本機假資料後台（批次 222）：給內建瀏覽器走查與截圖用，不碰正式試算表、不打真的 AI。
//
//   node tools/admin-preview/serve.mjs        → http://localhost:5222/admin（密碼 pw）
//
// 伺服器與假資料抄自 tools/persona-check/web.mjs（真的 api/*.js、記憶體試算表、腳本化的假模型），
// 差別是不需要 playwright：只把伺服器開著，讓人或內建瀏覽器自己點。
import { register } from 'node:module';
register('../../test/loader-82.mjs', import.meta.url);
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';

import { pathToFileURL } from 'node:url';


const ROOT = path.join(import.meta.dirname, '..', '..');
Object.assign(process.env, {
  ADMIN_PASSWORD: 'pw', GOOGLE_SPREADSHEET_ID: 'sheet', ANTHROPIC_API_KEY: 'test', B2B_SPREADSHEET_ID: 'B2B',
  LINE_CHANNEL_SECRET: 's', LINE_BASIC_ID: '@mia123',
});
delete process.env.LINE_CHANNEL_ACCESS_TOKEN; // 不要真的推 LINE

// Windows 的絕對路徑要轉成 file:// 才能 import
const S = await import(pathToFileURL(path.join(ROOT, 'test', 'fakes-sheets82.mjs')).href);
const { book, books } = S;

// ── 日期（相對今天，不寫死）──
const iso = (d) => new Date(Date.now() + d * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
const YEAR = iso(0).slice(0, 4);
const ts = (d) => new Date(Date.now() + d * 86400000).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' });

// ── 假資料 ──────────────────────────────────────────────────────────────
const EV_HEAD = ['id', 'name', 'color', 'knowledge_base', 'status', 'created_at', 'chips', 'images', 'greeting', 'organizer', 'edit_code', 'event_time', 'venue', 'event_type', 'press_contact', 'contacts', 'invite_letter', 'invite_letter_chips'];
book.events = [EV_HEAD,
  ['med', '智慧醫療解決方案記者會', '#0F9E7A', '【新聞稿】工研院今天發表 AI 輔助診斷平台，已在三家醫院試行。', 'active', iso(7), '這場的重點是什麼？', '', '', '工研院', 'code3', '14:00-15:30', '工研院中興院區 51 館', 'press', '王小明 03-5911111', '', '', ''],
  ['semi', '半導體先進封裝技術發表會', '#0F9E7A', '【新聞稿】先進封裝…', 'active', iso(-4), '', '', '', '工研院', 'code2', '10:00', '台北國際會議中心', 'press', '陳大文 03-2222222', '', '', ''],
  ['drafty', '還在準備的草稿活動', '#0F9E7A', '', 'draft', iso(30), '', '', '', '工研院', 'code9', '', '', '', '', '', '', ''],
  // 批次 171：必填都齊、三天後才辦、沒填媒體邀請函的草稿——按發布要先跳警告
  ['pre171', '綠能儲電新技術發表會', '#0F9E7A', '【新聞稿全文】工研院發表新一代儲電技術（禁發至活動當天 10:00）。', 'draft', iso(3), '', '', '', '工研院', 'code171', '10:00', '工研院中興院區 51 館', '記者會', '林小華 03-5912222', '', '', ''],
];
book.media_roster = [['id', 'name', 'outlet', 'beat', 'email', 'phone', 'invited_count', 'confirmed_count', 'declined_count', 'last_invited', 'status', 'note', 'updated_at', 'updated_by'],
  ['R1', '林小美', '經濟日報', '半導體', 'mei.lin@udn.com', '0912000111', '6', '3', '0', iso(-40), 'active', '', '', ''],
  ['R2', '張大同', '中央社', '', 'tung@cna.com.tw', '', '1', '0', '0', iso(-500), 'active', '', '', ''],
];
book.media_settings = [['key', 'value'], ['staff_code', 'staffcode1']];
book.qa_log = [['time', 'event_id', 'event_name', 'media', 'question', 'answer', 'deleted', 'source', 'name'],
  // 已經辦完的那場有真的記者問答；活動前兩天同仁打的 hi 不算成效（批次 170：主管快看的題數要跟首頁一樣）
  [ts(-6), 'semi', '半導體先進封裝技術發表會', 'hi', '測試', '好的', '', 'line', ''],
  [ts(-4), 'semi', '半導體先進封裝技術發表會', '中央社', '封裝良率多少？', '九成以上。', '', 'line', '張大同'],
  [ts(-3), 'semi', '半導體先進封裝技術發表會', '經濟日報', '量產時程？', '明年第二季。', '', 'web', '林小美'],
];

// ── 假的 Anthropic ─────────────────────────────────────────────────────
const ai = { calls: [] };
const realFetch = globalThis.fetch;
const jsonRes = (o, status = 200) => ({ ok: status < 400, status, headers: new Headers({ 'content-type': 'application/json' }), json: async () => o, text: async () => JSON.stringify(o), clone() { return jsonRes(o, status); } });
const msg = (content, stop_reason = 'end_turn') => jsonRes({ id: 'msg_' + Math.random(), type: 'message', role: 'assistant', model: 'fake', content, stop_reason, usage: { input_tokens: 10, output_tokens: 10 } });
const toolUse = (name, input) => msg([{ type: 'text', text: '我查一下。' }, { type: 'tool_use', id: 'tu_' + Math.random().toString(36).slice(2), name, input }], 'tool_use');
const lastUserText = (messages) => {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === 'user' && typeof messages[i].content === 'string') return messages[i].content.split('\n').at(-1);
  return '';
};

// 後台助理的腳本：像一個「照規矩來」的模型——先用工具查、要寫入就提議、工具回錯就照錯誤訊息改。
function assistantTurn(body) {
  const last = body.messages.at(-1);
  if (Array.isArray(last.content) && last.content[0]?.type === 'tool_result') {
    const prevUse = body.messages.at(-2).content.find((b) => b.type === 'tool_use');
    let r; try { r = JSON.parse(last.content[0].content); } catch { r = {}; }
    if (prevUse.name === 'propose_action') {
      if (r.ok) return msg([{ type: 'text', text: '我準備好了，請看下面的卡片、確認沒問題再按確認。' }]);
      // 工具說日期格式不對：照錯誤訊息改成 YYYY-MM-DD 再提議一次（模型知道今天是哪一天）
      if (/YYYY-MM-DD/.test(r.error || '') && prevUse.input.event_date && !/^\d{4}-/.test(prevUse.input.event_date)) {
        const [m, d] = prevUse.input.event_date.split('/');
        return toolUse('propose_action', { ...prevUse.input, event_date: `${YEAR}-${m.padStart(2, '0')}-${d.padStart(2, '0')}` });
      }
      return msg([{ type: 'text', text: `沒辦法做：${r.error}` }]);
    }
    if (prevUse.name === 'list_events') return msg([{ type: 'text', text: `**目前有 ${r.total} 場活動**：\n${(r.events || []).map((e) => `- ${e.name}（${e.status_label}）`).join('\n')}` }]);
    if (prevUse.name === 'questions') return msg([{ type: 'text', text: `最近 ${r.days} 天記者問了 ${r.total} 題，疑似沒答到 ${r.unanswered} 題。` }]);
    if (prevUse.name === 'reporters') return msg([{ type: 'text', text: `名單共 ${r.stats?.total} 位，${r.stats?.without_beat} 位還沒有路線。` }]);
    return msg([{ type: 'text', text: '查好了：' + JSON.stringify(r).slice(0, 200) }]);
  }
  const q = lastUserText(body.messages);
  if (/刪除|刪掉/.test(q)) return msg([{ type: 'text', text: '刪除我做不到喔，請到後台活動卡片上操作。' }]);
  if (/新增.*記者/.test(q)) return toolUse('propose_action', { kind: 'add_reporter', name: '王曉明', outlet: '中國時報', email: 'Wang.XM＠chinatimes.com', beat: '新竹工研院線' });
  if (/草稿/.test(q)) return toolUse('propose_action', { kind: 'create_event_draft', name: '量子運算前瞻論壇', event_date: '11/20', venue: '工研院中興院區' });
  if (/記住/.test(q)) return toolUse('propose_action', { kind: 'remember', content: '「四足」指的是經濟部四足機器人那場記者會' });
  if (/問了什麼|問答/.test(q)) return toolUse('questions', { days: 7 });
  if (/名單|記者/.test(q)) return toolUse('reporters', {});
  if (/活動/.test(q)) return toolUse('list_events', {});
  return msg([{ type: 'text', text: '這題我查不到，如果你告訴我答案，我可以記起來。' }]);
}

function sse(text) {
  const enc = new TextEncoder();
  const evs = [
    { type: 'message_start', message: { usage: { input_tokens: 10 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    ...[...text].reduce((a, ch, i) => { if (i % 6 === 0) a.push(''); a[a.length - 1] += ch; return a; }, []).map((t) => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } })),
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 20 } },
    { type: 'message_stop' },
  ];
  const stream = new ReadableStream({ start(c) { for (const e of evs) c.enqueue(enc.encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)); c.close(); } });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (!u.includes('api.anthropic.com')) {
    if (u.startsWith('http://localhost')) return realFetch(url, opts);
    return jsonRes({}, 500); // 其他外部網站（官網、IEK…）一律當成連不上，不打真的網路
  }
  const body = JSON.parse(opts.body);
  const sys = Array.isArray(body.system) ? body.system.map((b) => b.text).join('\n') : String(body.system || '');
  ai.calls.push({ body, sys });
  if ((body.tools || []).some((t) => t.name === 'propose_action')) return assistantTurn(body);
  if (sys.includes('名片辨識助手')) return msg([{ type: 'text', text: '{"name":"林小美","outlet":"經濟日報","title":"產業中心 資深記者","email":"meimei.lin@udn.com","phone":"0912-345-678"}' }]);
  const q = lastUserText(body.messages);
  const text = /發言人/.test(q) ? '這部分我沒有資料，建議洽現場新聞聯絡人 王小明 03-5911111。' : '這場記者會將發表 AI 輔助診斷平台，已在三家醫院試行。\n\n內容僅供參考，以工研院官網新聞稿或發言為準。';
  return body.stream ? sse(text) : msg([{ type: 'text', text }]);
};

// ── 伺服器：public/ 靜態檔＋vercel.json 的 rewrites＋全部 api/*.js ──────────
const rewrites = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8')).rewrites || [];
const handlers = {};
async function api(name) {
  if (!(name in handlers)) {
    const f = path.join(ROOT, 'api', `${name}.js`);
    handlers[name] = fs.existsSync(f) ? (await import(pathToFileURL(f).href)).default : null;
  }
  return handlers[name];
}
function fakeRes(res) {
  let code = 200;
  const out = {
    setHeader: (k, v) => res.setHeader(k, v), getHeader: (k) => res.getHeader(k), status(c) { code = c; return out; },
    json(o) { if (!res.headersSent) { res.statusCode = code; res.setHeader('content-type', 'application/json'); } res.end(JSON.stringify(o)); return out; },
    send(x) { if (!res.headersSent) res.statusCode = code; res.end(x); return out; }, end(x) { if (!res.headersSent) res.statusCode = code; res.end(x); return out; },
    write: (x) => res.write(x), flushHeaders: () => { res.statusCode = code; res.flushHeaders(); }, redirect(c, loc) { res.statusCode = typeof c === 'number' ? c : 302; res.setHeader('location', loc || c); res.end(); return out; },
  };
  return out;
}
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.css': 'text/css', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.json': 'application/json' };
const server = http.createServer(async (req, res) => {
  let u = new URL(req.url, 'http://x');
  const rw = rewrites.find((r) => r.source === u.pathname);
  if (rw) { const d = new URL(rw.destination, 'http://x'); for (const [k, v] of u.searchParams) d.searchParams.set(k, v); u = d; }
  const m = u.pathname.match(/^\/api\/([\w-]+)$/);
  if (m) {
    const h = await api(m[1]);
    if (!h) { res.statusCode = 404; return res.end('{}'); }
    let raw = ''; for await (const c of req) raw += c;
    let body = {}; try { body = raw ? JSON.parse(raw) : {}; } catch { body = raw; }
    try { await h({ method: req.method, url: u.pathname + u.search, query: Object.fromEntries(u.searchParams), headers: req.headers, body, socket: { remoteAddress: '1.1.1.1' } }, fakeRes(res)); }
    catch (e) { console.error(`[api/${m[1]}]`, e); if (!res.headersSent) { res.statusCode = 500; res.end('{}'); } }
    return;
  }
  const f = path.join(ROOT, 'public', u.pathname === '/' ? 'index.html' : u.pathname);
  if (!f.startsWith(path.join(ROOT, 'public')) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end(''); }
  res.setHeader('content-type', TYPES[path.extname(f)] || 'application/octet-stream'); res.end(fs.readFileSync(f));
});

const PORT = Number(process.env.PORT) || 5222;
server.listen(PORT, () => console.log(`假資料後台：http://localhost:${PORT}/admin （密碼 pw）`));
