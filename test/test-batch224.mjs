// 批次 224：後台「新增活動」直接進「一步步帶我」。
//   一、畫面：新增活動的按鈕（含行事曆點日期）都開小視窗，完整表單還在
//   二、行為：用真的 public/index.html 程式＋真的 api/events.js（假試算表）走一次
//       建成草稿、不會發布、日期是選的那天、知識庫是範本、帶著這一場的編輯碼進 guide=1
//   三、精靈接得起來：建好的那一列給 webGuide 看，是草稿、第一題是活動類型、日期不算缺
//   四、改用完整表單：名稱與日期帶過去；完整表單照舊能建
//   五、不准碰：LINE 的 GUIDE_ORDER、events 表欄位數
import { register } from 'node:module';
register('./loader-82.mjs', import.meta.url);
import fs from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';

process.env.ADMIN_PASSWORD = 'pw';
process.env.ANTHROPIC_API_KEY = 'x';
process.env.GOOGLE_SPREADSHEET_ID = 'sheet';

const ROOT = path.join(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const { book, reset } = await import('./fakes-sheets82.mjs');
const G = await import('../lib/event-guide.js');
const events = (await import('../api/events.js')).default;

let pass = 0, fail = 0;
const check = (l, c, d) => { c ? (pass++, console.log('✅ ' + l)) : (fail++, console.log('❌ ' + l + (d !== undefined ? '\n   ' + String(d).slice(0, 400) : ''))); };
const inDays = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
const TODAY = inDays(0);

const html = read('public/index.html');

/* ───────── 一、畫面 ───────── */
console.log('\n── 一、畫面 ──');
check('「新增活動」「新增第一場活動」都開小視窗（不再直接開完整表單）', (html.match(/onclick="showQuickCreate\(\)"/g) || []).length === 3 && !/onclick="showCreateModal\(\)"/.test(html));
check('行事曆點空白日期也走小視窗、帶那一天', /function calCellClick\(dateKey\) \{\n  showQuickCreate\(dateKey\);/.test(html));
const qcBlock = html.slice(html.indexOf('<div id="quick-create-modal"'), html.indexOf('<div id="invite-warn-modal"'));
check('小視窗只問名稱與日期', [...qcBlock.matchAll(/<(input|textarea|select)\b/g)].length === 2 && /id="qc-name"/.test(qcBlock) && /id="qc-date"[^>]*type="date"/.test(qcBlock));
check('小視窗有「改用完整表單」', /onclick="quickCreateToFullForm\(\)"[^>]*>改用完整表單</.test(qcBlock));
check('小視窗說清楚建好是未發布', /未發布/.test(qcBlock));
check('完整表單（event-modal）還在', /<div id="event-modal"/.test(html) && /function showCreateModal\(prefillDate\)/.test(html));
check('Esc 關得掉小視窗', /\['quick-create-modal', closeQuickCreate\]/.test(html));

/* ───────── 二、行為（真的程式＋真的 API） ───────── */
console.log('\n── 二、行為 ──');
const scripts = [...html.matchAll(/<script(?![^>]*src=)([^>]*)>([\s\S]*?)<\/script>/g)].filter((m) => !/module/.test(m[1])).map((m) => m[2]);
const code = scripts.sort((a, b) => b.length - a.length)[0];
const els = new Map();
const makeEl = (id) => ({
  id, value: '', textContent: '', innerHTML: '', disabled: false, hidden: false, style: {}, dataset: {},
  addEventListener() {}, removeEventListener() {}, click() {}, focus() {}, append() {}, replaceChildren() {},
  classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setAttribute() {},
  querySelector: () => null, querySelectorAll: () => [], appendChild() {}, remove() {},
});
const toasts = [];
const apiCalls = [];
function fakeRes() {
  const r = { statusCode: 200, body: undefined };
  r.setHeader = () => r; r.status = (c) => { r.statusCode = c; return r; };
  r.json = (o) => { r.body = o; return r; }; r.send = r.json; r.end = () => r;
  return r;
}
const sandbox = {
  console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, setInterval, clearInterval,
  Date, // SHIFT_DAYS 會把測試行程的 Date 往後推；沙盒要用同一個，不然「今天」對不上
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  location: { reload() {}, href: '', search: '', origin: 'http://x' },
  confirm: () => true, alert() {}, addEventListener() {}, removeEventListener() {},
  fetch: async (url, opts = {}) => {
    const u = String(url);
    if (u.startsWith('/api/events') && opts.method === 'POST') {
      const body = JSON.parse(opts.body);
      apiCalls.push(body.action);
      const r = fakeRes();
      await events({ method: 'POST', query: {}, body, headers: { 'x-admin-password': 'pw' } }, r);
      return { ok: r.statusCode < 400, status: r.statusCode, json: async () => r.body };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  },
  document: {
    getElementById(id) { if (!els.has(id)) els.set(id, makeEl(id)); return els.get(id); },
    querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, createElement: makeEl, contains: () => true,
  },
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
runInNewContext(code + '\n;globalThis.__state = state; globalThis.__toastLog = (m) => {};', sandbox);
sandbox.toast = (m, t) => toasts.push([t, m]);
sandbox.__state.password = 'pw';
const $ = (id) => sandbox.document.getElementById(id);

reset();
book.events = [['id', 'name', 'color', 'knowledge_base', 'status', 'created_at', 'chips', 'images', 'greeting', 'organizer', 'edit_code', 'event_time', 'venue', 'event_type', 'press_contact', 'contacts', 'invite_letter', 'invite_letter_chips']];
const before = book.events.length;
const DATE = inDays(20);
sandbox.calCellClick(DATE);
check('行事曆點日期：小視窗打開、日期是那一天', $('quick-create-modal').style.display === 'flex' && $('qc-date').value === DATE, $('qc-date').value);
sandbox.showQuickCreate();
check('一般按鈕打開：日期預設今天、名稱清空', $('qc-date').value === TODAY && $('qc-name').value === '');

// 沒填名稱：不送出
await sandbox.quickCreate();
check('沒填名稱不送出', apiCalls.length === 0 && toasts.some(([, m]) => /活動名稱/.test(m)));
// 日期被清空：不送出（create 沒收到日期會把建立時間寫進日期欄）
$('qc-name').value = '示範新技術發表會'; $('qc-date').value = '';
await sandbox.quickCreate();
check('日期空白不送出', apiCalls.length === 0 && toasts.some(([, m]) => /日期/.test(m)));

$('qc-date').value = DATE;
await sandbox.quickCreate();
const created = book.events.slice(before);
const row = created[0] || [];
check('只建了一場、只呼叫 create（沒有 update／發布）', created.length === 1 && apiCalls.join() === 'create', apiCalls.join());
check('★ 狀態是草稿（draft）', row[4] === 'draft', row[4]);
check('名稱照打的', row[1] === '示範新技術發表會');
check('日期是選的那一天', row[5] === DATE, row[5]);
const { KB_TEMPLATE } = await import('../lib/kb-template.js');
check('知識庫放固定範本（跟完整表單一樣，精靈靠它分小節）', row[3] === KB_TEMPLATE.trim() || row[3] === KB_TEMPLATE, JSON.stringify(row[3]).slice(0, 80));
check('欄數照舊 18 欄（沒有新增 events 欄位）', row.length === 18, row.length);
const href = sandbox.location.href;
check('★ 帶這一場的編輯碼進編輯頁的「一步步帶我」', href === `/edit?id=${encodeURIComponent(row[0])}&code=${encodeURIComponent(row[10])}&guide=1`, href);
check('換頁中按鈕維持停用（不會連點建兩場）', $('qc-go').disabled === true);

/* ───────── 三、精靈接得起來 ───────── */
console.log('\n── 三、精靈 ──');
const g = G.webGuide(row, TODAY);
check('精靈可用（草稿）', g.available === true);
check('第一題是活動類型、日期不算缺', g.steps[0] === 'type' && !g.missing.includes('date'), JSON.stringify(g));
check('知識庫還算缺（範本是空的，精靈會問）', g.missing.includes('kb'));

/* ───────── 四、改用完整表單 ───────── */
console.log('\n── 四、完整表單 ──');
sandbox.showQuickCreate(DATE);
$('qc-name').value = '改用完整表單的活動';
sandbox.quickCreateToFullForm();
check('名稱與日期帶進完整表單、小視窗關掉', $('input-name').value === '改用完整表單的活動' && $('input-date').value === DATE && $('quick-create-modal').style.display === 'none' && $('event-modal').style.display === 'flex');
apiCalls.length = 0;
const n0 = book.events.length;
$('input-kb').value = KB_TEMPLATE; $('input-status').value = 'draft';
await sandbox.saveEvent();
check('完整表單照舊能建（草稿）', apiCalls.join() === 'create' && book.events.length === n0 + 1 && book.events.at(-1)[4] === 'draft' && book.events.at(-1)[1] === '改用完整表單的活動', apiCalls.join());

/* ───────── 五、不准碰 ───────── */
console.log('\n── 五、不准碰 ──');
check('LINE 的 GUIDE_ORDER 照舊', G.GUIDE_ORDER.join() === 'date,invite,venue,contact');
check('網頁精靈順序照舊', G.WEB_GUIDE_ORDER.join() === 'type,date,invite,kb,venue,contact');
const qcFn = (code.match(/async function quickCreate\(\) \{[\s\S]*?\n\}/) || [''])[0];
check('小視窗不帶 ack_no_invite、不送 active（不繞過發布閘門與邀請函提醒）', !/ack_no_invite/.test(qcFn) && /status: 'draft'/.test(qcFn) && !/status: 'active'/.test(qcFn));

console.log(`\n批次 224：通過 ${pass}，失敗 ${fail}`);
process.exit(fail ? 1 : 0);
