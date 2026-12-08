// 本機看企業洽案後台（/b2b）的假資料環境（批次 225、226）。
//
//   node tools/b2b-ui-check/serve.mjs          （預設 http://localhost:5225）
//   管理員：打開 /b2b，密碼 pw
//   業務窗口：/b2b#k=bd-demo-key-0000000000（只看到分給「王業務」的洽案）
//
// 後端是真的 api/events.js → lib/b2b-api.js；Google Sheets 換成記憶體假試算表（test/fakes-sheets82.mjs），
// 名片辨識的模型回固定的假名片。資料全是虛構的。
//
// ⚠️ 護欄：這支只能碰假資料。環境變數裡有任何真的金鑰（LINE、Anthropic、Google、正式的 B2B 試算表）就拒絕啟動；
// 不讀 .env；本機以外的網路請求一律丟錯（LINE 推播、模型、Google 都到不了）。
import { register } from 'node:module';
register('../../test/loader-82.mjs', import.meta.url);
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';

const REAL = ['LINE_CHANNEL_ACCESS_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_API_KEY_BUSINESS', 'GOOGLE_SERVICE_ACCOUNT_EMAIL', 'GOOGLE_PRIVATE_KEY', 'GOOGLE_SPREADSHEET_ID', 'B2B_SPREADSHEET_ID', 'OPENAI_API_KEY', 'GEMINI_API_KEY']
  .filter((k) => process.env[k]);
if (REAL.length) { console.error(`拒絕啟動：環境變數裡有 ${REAL.join('、')}。這支只能用假資料，請在乾淨的終端機執行。`); process.exit(1); }

Object.assign(process.env, { ADMIN_PASSWORD: 'pw', GOOGLE_SPREADSHEET_ID: 'MAIN', B2B_SPREADSHEET_ID: 'B2B', ANTHROPIC_API_KEY: 'fake-local', LINE_BASIC_ID: '@mia-demo', SITE_URL: 'http://localhost:5225' });
const ROOT = path.join(import.meta.dirname, '..', '..');
process.chdir(ROOT);

// 假名片：模型永遠讀出這一張
const FAKE_CARD = { name: '林小華', outlet: '示範精密股份有限公司', title: '研發處 經理', email: 'lin@example.com', phone: '0912-000-111' };
let externalCalls = 0;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.startsWith('https://api.anthropic.com/')) {
    return new Response(JSON.stringify({ stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: JSON.stringify(FAKE_CARD) }] }), { headers: { 'content-type': 'application/json' } });
  }
  externalCalls++;
  throw new Error(`本機假資料環境不連外：${u.slice(0, 60)}`);
};

const { book, books, reset } = await import('../../test/fakes-sheets82.mjs');
const B = await import('../../lib/b2b.js');
const handler = (await import('../../api/events.js')).default;
const { nowIso } = await import('../../lib/registration.js');

reset(); B.resetB2BState();
const now = Date.now();
const iso = (dayOffset, h = 0) => nowIso(now + dayOffset * 86400e3 + h * 3600e3);
const ADMIN_KEY = 'admin-demo-key-000000000', BD_KEY = 'bd-demo-key-0000000000';
const member = (id, name, role, key, topics) => [id, name, '', '示範所', role, topics, B.hashKey(key), '', 'active', iso(-30), iso(-30)];
books.B2B = {
  b2b_members: [B.B2B_HEADERS.b2b_members, member('MADM1', '陳管理', 'admin', ADMIN_KEY, ''), member('MBD01', '王業務', 'bd', BD_KEY, '半導體, 散熱, 封裝'), member('MBD02', '李業務', 'bd', 'other-demo-key-00000000', '電池, 儲能')],
  b2b_settings: [B.B2B_HEADERS.b2b_settings, ['intake_open', '1', iso(-30), 'MADM1'], ['privacy', B.INQUIRY_PRIVACY_TEMPLATE, iso(-30), 'MADM1'], ['default_owner', 'MBD01', iso(-30), 'MADM1'], ['topics', '半導體\n電池與儲能\n智慧醫療', iso(-30), 'MADM1']],
  b2b_audit: [B.B2B_HEADERS.b2b_audit],
  b2b_inquiries: [B.B2B_HEADERS.b2b_inquiries]
};
const q = (id, o) => B.B2B_HEADERS.b2b_inquiries.map((h) => String(({ id, consent_at: o.created_at, last_reminded: '', notes: '', title: '', ...o })[h] ?? ''));
books.B2B.b2b_inquiries.push(
  q('QDEMO1', { created_at: iso(-1), updated_at: iso(-1), status: 'new', company: '示範精密股份有限公司', name: '林小華', email: 'lin@example.com', phone: '0912-000-111', topic: '半導體', need: '想了解先進封裝的散熱模組能不能導入我們的產線，聯絡我 0912-000-111\n希望下週電話細談。', source: 'web', owner: 'MBD01', due_at: iso(1), first_contact_at: '' }),
  q('QDEMO2', { created_at: iso(-6), updated_at: iso(-6), status: 'new', company: '範例光電有限公司', name: '張先生', email: 'chang@example.com', phone: '', topic: '半導體', need: '晶片量測設備的技術授權，想知道合作方式。', source: '企業場 biz-demo', owner: 'MBD01', due_at: iso(-3), first_contact_at: '' }),
  q('QDEMO3', { created_at: iso(-12), updated_at: iso(-4), status: 'contacted', company: '示範精密', name: '林小華', email: 'lin@example.com', phone: '', topic: '散熱', need: '展場來看散熱攤位，約好下週拜訪。', source: '業務新增', owner: 'MBD01', due_at: iso(-10), first_contact_at: iso(-11) }),
  q('QDEMO4', { created_at: iso(-20), updated_at: iso(-2), status: 'proposing', company: '虛構能源科技股份有限公司', name: '周經理', email: 'chou@example.com', phone: '', topic: '電池與儲能', need: '儲能系統的電池管理技術合作，已寄需求規格。', source: '報名 reg-demo', owner: 'MBD02', due_at: iso(-18), first_contact_at: iso(-17), page_event_id: 'biz-demo' }),
  q('QDEMO5', { created_at: iso(-40), updated_at: iso(-8), status: 'won', company: '範例光電', name: '張先生', email: 'chang@example.com', phone: '', topic: '半導體', need: '量測設備技轉，已簽約。', source: 'web', owner: 'MBD01', due_at: iso(-38), first_contact_at: iso(-39), page_event_id: 'biz-optics' }),
  q('QDEMO6', { created_at: iso(-3), updated_at: iso(-3), status: 'spam', company: 'test', name: 'x', email: 'x@example.com', phone: '', topic: '', need: '測試測試測試測試測試', source: 'web', owner: '', due_at: iso(-1), first_contact_at: '' })
);
const ev = (id, name, status, code, type) => [id, name, '#0F9E7A', '【技術介紹】虛構內容', status, '2026/12/1', '', '', '', '工研院', code, '', '', type, '示範所 王業務', '', '', ''];
// 活動表在記者會那本（fakes 的預設 book），不是 books.MAIN
book.events = [['id'], ev('biz-demo', '虛構能源科技 技術洽談', 'draft', 'democode000000001', '技術媒合會'), ev('biz-optics', '範例光電 技術洽談', 'active', 'democode000000002', '技術媒合會')];

// 批次 226：客戶頁的名片、筆記、會談紀錄（全是虛構）
const C = await import('../../lib/b2b-clients.js');
const rec = (H, o) => H.map((h) => String(o[h] ?? ''));
books.B2B.b2b_contacts = [C.CONTACT_HEADERS,
  rec(C.CONTACT_HEADERS, { id: 'CDEMO1', created_at: iso(-5), updated_at: iso(-5), created_by: 'MBD01', status: 'active', inquiry_id: 'QDEMO1', company: '示範精密股份有限公司', topic: '半導體', name: '林小華', title: '研發處 經理', email: 'lin@example.com', phone: '0912-000-111', source: 'card', consent_note: '名片；同仁確認對方同意聯絡' })];
books.B2B.b2b_notes = [C.NOTE_HEADERS,
  rec(C.NOTE_HEADERS, { id: 'NDEMO1', created_at: iso(-4), updated_at: iso(-4), created_by: 'MBD01', status: 'active', inquiry_id: 'QDEMO1', company: '示範精密股份有限公司', topic: '半導體', kind: 'meeting', meet_date: iso(-4).slice(0, 10), attendees: '林經理、王業務', body: '客戶想在明年第二季試產，擔心散熱模組的導入時程；下次帶技轉規範過去。', recording_place: '個人電腦', recording_label: '王業務的筆電', sensitive: '1' }),
  rec(C.NOTE_HEADERS, { id: 'NDEMO2', created_at: iso(-2), updated_at: iso(-2), created_by: 'MBD01', status: 'active', inquiry_id: '', company: '示範精密股份有限公司', topic: '', kind: 'note', body: '展場遇到對方採購，提到年底前要決定供應商。' }),
  rec(C.NOTE_HEADERS, { id: 'NDEMO3', created_at: iso(-3), updated_at: iso(-3), created_by: 'MADM1', status: 'active', inquiry_id: 'QDEMO4', company: '虛構能源科技股份有限公司', topic: '電池與儲能', kind: 'meeting', meet_date: iso(-3).slice(0, 10), attendees: '周經理、陳管理', body: '對方已寄需求規格，下週回覆合作方式。', recording_place: '未保存', recording_label: '', sensitive: '1' })];

const PORT = Number(process.env.PORT) || 5225;
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/api/events') {
    let raw = ''; for await (const c of req) raw += c;
    const out = {
      get headersSent() { return res.headersSent; },
      setHeader: (k, v) => res.setHeader(k, v), status(c) { res.statusCode = c; return out; }, end(x) { res.end(x); return out; },
      json(o) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); return out; }
    };
    try { await handler({ method: req.method, headers: req.headers, socket: req.socket, query: Object.fromEntries(u.searchParams), body: raw ? JSON.parse(raw) : {} }, out); }
    catch (e) { console.error(e); res.statusCode = 500; res.end('{}'); }
    return;
  }
  if (u.pathname === '/__external') return res.end(String(externalCalls)); // 走查結束時確認沒有連外
  // 無頭 Chrome 的視窗最窄約 500px：手機寬度的截圖改成把頁面放進 390px 寬的 iframe
  if (u.pathname === '/__phone') {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    const src = String(u.searchParams.get('u') || '/b2b').replace(/"/g, '');
    return res.end(`<!doctype html><body style="margin:0;background:#fff"><iframe src="${src.startsWith('/') ? src : '/b2b'}" style="width:390px;height:1600px;border:0;display:block"></iframe>`);
  }
  const PAGES = { '/b2b': 'b2b.html', '/training': 'training.html' };
  const f = path.join(ROOT, 'public', PAGES[u.pathname] || u.pathname);
  if (!f.startsWith(path.join(ROOT, 'public') + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end(''); }
  const type = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' }[path.extname(f)];
  if (type) res.setHeader('content-type', type);
  res.end(fs.readFileSync(f));
}).listen(PORT, () => console.log(`http://localhost:${PORT}/b2b （管理員密碼 pw）\nhttp://localhost:${PORT}/b2b#k=${BD_KEY} （業務窗口 王業務）`));
