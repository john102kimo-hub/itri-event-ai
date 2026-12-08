// 批次 223：通則規範頁的「同仁交代的回答偏好」——api/events.js 的 answer_prefs（唯讀）。
//   管理員才讀得到；只回生效中的語氣偏好（等確認、已忘記、補資料都不回）；不回「誰交代的」；
//   一筆都不寫（分頁不存在也不建）；後台頁面讀它、/rules（不需密碼）不讀。
import { register } from 'node:module';
register('./loader-82.mjs', import.meta.url);

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
process.env.ADMIN_PASSWORD = 'pw';
process.env.GOOGLE_SPREADSHEET_ID = 'sheet';

const { book, calls, ctl, reset } = await import('./fakes-sheets82.mjs');
const events = (await import('../api/events.js')).default;
const { formatStyleRules, parseMemoryRows } = await import('../lib/bot-memory.js');

let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log(`✅ ${label}`); }
  else { fail++; console.log(`❌ ${label}${detail !== undefined ? '\n   ' + String(detail).slice(0, 600) : ''}`); }
}
function fakeRes() {
  const r = { statusCode: 200, headers: {}, body: undefined };
  r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; return r; };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (o) => { r.body = o; return r; };
  r.send = (o) => { r.body = o; return r; };
  r.end = () => r;
  return r;
}
let seq = 0;
const call = async (headers) => {
  const r = fakeRes();
  await events({ method: 'GET', query: { action: 'answer_prefs' }, body: {}, headers: { ...headers, 'x-forwarded-for': `10.8.0.${++seq}` }, socket: {} }, r);
  return r;
};
const asAdmin = { 'x-admin-password': 'pw' };
const writes = () => calls.filter((c) => c[0] !== 'read').length;

console.log('\n── 一、誰讀得到 ──');
reset();
book.events = [['id']];
book.bot_memory = [
  ['建立時間', '範圍', '類型', '內容', '建立者', '狀態'],
  ['2026/12/1', 'global', 'style', '回答再短一點', '王小明', 'on'],
  ['2026/12/2', 'global', 'style', '不要用表情符號', '王小明', 'pending'],
  ['2026/12/3', 'global', 'style', '開頭先打招呼', '王小明', 'off'],
  ['2026/12/4', 'evt1', 'fact', '地點改成南港展覽館', '王小明', 'on'],
  ['2026/12/5', 'global', 'style', '數字一律用阿拉伯數字', '李小華', ''],
];
let r = await call({});
check('★ 沒有管理員密碼 → 401，什麼都不回', r.statusCode === 401 && !(r.body && r.body.prefs), JSON.stringify([r.statusCode, r.body]));
r = await call({ 'x-admin-password': 'wrong' });
check('　 密碼錯 → 401', r.statusCode === 401, r.statusCode);

console.log('\n── 二、回什麼 ──');
const before = writes();
r = await call(asAdmin);
const texts = (r.body?.prefs || []).map((p) => p.text);
check('★ 管理員：只回生效中的語氣偏好（狀態空白也算生效，跟 parseMemoryRows 一樣）', r.statusCode === 200 && texts.join('|') === '回答再短一點|數字一律用阿拉伯數字', JSON.stringify(r.body));
check('★ 等確認（pending）、已忘記（off）的不回', !texts.includes('不要用表情符號') && !texts.includes('開頭先打招呼'));
check('　 補資料（fact）不算回答偏好，不回', !texts.includes('地點改成南港展覽館'));
check('　 畫面看到的＝每次模型呼叫實際收到的（跟 formatStyleRules 同一套篩法）', texts.every((t) => formatStyleRules(parseMemoryRows(book.bot_memory.slice(1))).includes(t)) && !formatStyleRules(parseMemoryRows(book.bot_memory.slice(1))).includes('不要用表情符號'));
check('　 不回「誰交代的」（LINE 名稱）', !JSON.stringify(r.body).includes('王小明') && !JSON.stringify(r.body).includes('李小華'));
check('★ 一筆都沒寫（唯讀）', writes() === before, calls.slice(-5));

console.log('\n── 三、分頁還不存在 ──');
reset();
book.events = [['id']];
ctl.strictTabs = true;
r = await call(asAdmin);
check('★ 還沒有人用過「記住」（沒有 bot_memory 分頁）→ 回空清單，不建分頁、不寫任何東西', r.statusCode === 200 && Array.isArray(r.body.prefs) && r.body.prefs.length === 0 && !book.bot_memory && writes() === 0, JSON.stringify([r.statusCode, r.body, calls]));
ctl.strictTabs = false;

console.log('\n── 四、畫面 ──');
const idx = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
const rv = fs.readFileSync(path.join(ROOT, 'public/rules-view.js'), 'utf8');
const rules = fs.readFileSync(path.join(ROOT, 'public/rules.html'), 'utf8');
check('★ 後台通則規範頁用管理員身分讀 answer_prefs（authedFetch），讀不到不擋整頁', /authedFetch\('\/api\/events\?action=answer_prefs'\)/.test(idx) && /\.catch\(\(\) => null\)/.test(idx));
check('★ /rules（不需密碼）不讀回答偏好，那一節不畫', !/answer_prefs/.test(rules) && /if \(prefs === undefined\) return;/.test(rv));
const pub = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/constitution.json'), 'utf8'));
check('★ 公開的 constitution.json 只有憲法、法規、法案（沒有回答偏好那一類的欄位），產生器也不讀 bot_memory', Object.keys(pub).sort().join() === 'acts,articles,note,regulations,source,ta_label' && !/bot_memory|bot-memory|answer_prefs/.test(fs.readFileSync(path.join(ROOT, 'tools/build-constitution.mjs'), 'utf8')), Object.keys(pub).join());
check('★ 不需密碼的 /rules 整頁不打任何 API（只讀靜態檔）', !/\/api\//.test(rules + rv));
check('　 沒有偏好時寫下一步（在 LINE 怎麼交代）', /目前沒有生效中的偏好。在 LINE 進入職員模式/.test(rv));
check('　 只能看：畫面沒有修改、刪除的按鈕', !/button/i.test(rv.slice(rv.indexOf('function renderTa'))));
const api = fs.readFileSync(path.join(ROOT, 'api/events.js'), 'utf8');
const block = api.slice(api.indexOf("if (action === 'answer_prefs')"), api.indexOf("if (action === 'answer_prefs')") + 900);
check('　 這個動作只讀：不呼叫任何寫入（append／update／ensure）', /requireAdmin/.test(block) && !/appendRows|updateRange|ensureSheets|ensureMemorySheet|addMemory|setMemoryStatus/.test(block));
check('　 api/ 仍是 11 支（搭在 events.js 上）', fs.readdirSync(path.join(ROOT, 'api')).filter((f) => f.endsWith('.js')).length === 11);

console.log(`\n批次 223（回答偏好）：通過 ${pass}，失敗 ${fail}`);
process.exit(fail ? 1 : 0);
