// 批次 234（朱朱 12/11，決賽評審實測前）：
//   一、報名主要數字改「報名人次」：有效報名勾到幾場就算幾次（人數欄位保留給名單與出席率用）
//   二、後台「雲地混合狀態」唯讀卡：只有管理員看得到，而且任何情況都不輸出地端網址
//   三、通則規範：機構資料獨立成一頁；三種對象同一套版面；建議稿「帶入編輯框」不會自動儲存
// 跑的是真的 api/events.js、lib/registration*.js、public/rules-view.js；Google Sheets 與畫面是假的。
import { register } from 'node:module';
register('./loader-82.mjs', import.meta.url);
import fs from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';

process.env.ADMIN_PASSWORD = 'pw';
process.env.STAFF_LINK_KEY = 'staff-key-for-test';
process.env.GOOGLE_SPREADSHEET_ID = 'sheet';
process.env.LINE_CHANNEL_SECRET = 'testsecret';
delete process.env.LOCAL_LLM_URL;

let clock = Date.UTC(2026, 9, 8, 4, 0, 0);
Date.now = () => clock;

const { book, reset } = await import('./fakes-sheets82.mjs');
const R = await import('../lib/registration.js');
const API = await import('../lib/registration-api.js');
const events = (await import('../api/events.js')).default;
const A = await import('../lib/assistant.js');

let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log(`✅ ${label}`); }
  else { fail++; console.log(`❌ ${label}${detail !== undefined ? '\n   ' + String(detail).slice(0, 500) : ''}`); }
}
const ROOT = path.join(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

function fakeRes() {
  const r = { statusCode: 200, headers: {}, body: undefined };
  r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; return r; };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (o) => { r.body = o; return r; };
  r.send = () => r; r.end = () => r;
  return r;
}
let ipSeq = 0;
async function call(method, query, body, headers = {}) {
  const res = fakeRes();
  await events({ method, headers: { 'x-forwarded-for': `10.4.0.${++ipSeq % 250}`, ...headers }, query: query || {}, body }, res);
  return res;
}
const admin = (b) => call('POST', {}, { password: 'pw', ...b });
const adminGet = (q) => call('GET', q, undefined, { 'x-admin-password': 'pw' });

// ═══ 一、報名人次 ═════════════════════════════════════════════════════
console.log('\n── 一、報名人次 ──');
const SESSIONS = 'A1｜2026-11-20｜09:30-12:00｜開幕｜201 廳\nA2｜2026-11-20｜13:30-16:00｜媒合｜202 廳\nB1｜2026-11-21｜09:30-12:00｜閉幕｜201 廳';
const camp = (id, over = {}) => admin({ action: 'reg_admin_save_campaign', id, title: id, status: 'open', sessions_text: SESSIONS,
  options_text: '', intro: '歡迎', contact: '承辦人', closes_at: '2026-11-19', venue: '會議中心', ...over });
const submit = (c, email, name, sessions) => call('POST', {}, { action: 'reg_submit', c, name, outlet: '甲報', email, phone: '0912345678', sessions, elapsed: 5000 });
// 欄位順序同 REG_HEADERS
const row = (id, email, sessions, { updated = '2026-10-01T10:00:00+08:00', status = 'active', source = 'web' } = {}) =>
  [id, 'tw', '2026-10-01T10:00:00+08:00', updated, '記者' + id, '甲報', email, "'0912345678", sessions, '', '', 't', status, source, '', ''];

reset(); API.resetRateLimit(); R.resetRegistrationState(); R.resetStatusViewCache();
await camp('tw');
await submit('tw', 'a@example.com', '王甲甲', ['A1', 'A2', 'B1']);
await submit('tw', 'b@example.com', '林乙乙', ['A1']);
// 直接塞列：取消、刪除、測試（source=test）、同一個 Email 兩列、勾了場次清單裡沒有的代碼
book.registrations.push(
  row('R-CAN', 'c@example.com', 'A1,A2', { status: 'cancelled' }),
  row('R-DEL', 'd@example.com', 'A1,A2', { status: 'deleted' }),
  row('R-TEST', 'e@example.com', 'A1,B1', { source: 'web:test' }),
  row('R-DUP1', 'f@example.com', 'A1', { updated: '2026-10-01T09:00:00+08:00' }),
  row('R-DUP2', 'f@example.com', 'A1,B1', { updated: '2026-10-02T09:00:00+08:00' }),
  row('R-OLD', 'g@example.com', 'A2,Z9'),
);
R.invalidateCampaignCache(); R.resetStatusViewCache();
const testRows = book.registrations.filter((r) => /:test$/.test(r[13])).length;
check('　 前提：塞進去的測試報名認得出來', testRows === 1);

const one = await adminGet({ action: 'reg_admin_list', c: 'tw' });
const st = one.body.stats;
// 甲 3＋乙 1＋f（取最新那列）2＋g（只算現有的 A2）1＝7；人數＝甲乙 f g＝4
check('★ 單場統計：人次 7（取消、刪除、測試、重複列、不存在的場次代碼都不算）', st.visits === 7, JSON.stringify(st));
check('　 人數欄位照舊（4 位）', st.people === 4, st.people);
check('★ 人次＝各場次數字加總', one.body.per_session.reduce((n, p) => n + p.count, 0) === st.visits, JSON.stringify(one.body.per_session));
check('★ 活動清單卡片也給人次', one.body.campaigns.find((c) => c.id === 'tw').visits === 7, JSON.stringify(one.body.campaigns));
check('　 摘要模式（後台首頁）也給人次', (await adminGet({ action: 'reg_admin_list', summary: '1' })).body.campaigns[0].visits === 7);
const withTest = await adminGet({ action: 'reg_admin_list', c: 'tw', include_test: '1' });
check('　 名單勾「含測試」：主要數字的口徑不被測試報名灌水', withTest.body.campaigns.find((c) => c.id === 'tw').visits === 7);

const share = await admin({ action: 'reg_admin_share', c: 'tw', mode: 'create' });
R.invalidateCampaignCache(); R.resetStatusViewCache();
const view = await call('GET', { action: 'reg_view', c: 'tw', k: share.body.token });
check('★ 唯讀狀況頁：人次跟後台一致', view.body.stats.visits === 7 && view.body.stats.people === 4, JSON.stringify(view.body.stats));
check('　 今天／近 7 天新增也用人次', view.body.stats.today === 4 && view.body.stats.week === 7, JSON.stringify(view.body.stats));

const att = await adminGet({ action: 'reg_admin_attendance', c: 'tw' });
check('★ 出席分頁：多給人次；出席率分母仍是人數', att.body.stats.visits === 7 && att.body.stats.registered === 4, JSON.stringify(att.body.stats));

await camp('solo', { sessions_text: 'S1｜2026-11-20｜09:30-12:00｜記者會｜201 廳' });
await submit('solo', 'a@example.com', '王甲甲', ['S1']);
await submit('solo', 'b@example.com', '林乙乙', ['S1']);
R.invalidateCampaignCache();
const solo = await adminGet({ action: 'reg_admin_list', c: 'solo' });
check('★ 單場活動：人次＝人數', solo.body.stats.visits === 2 && solo.body.stats.people === 2, JSON.stringify(solo.body.stats));

check('★ 米亞助理查報名時拿得到人次', /報名人次/.test(read('lib/assistant.js')) && /visits: c\.visits/.test(read('lib/assistant.js')) && !!A);
const regHtml = read('public/registrations.html'), stHtml = read('public/reg-status.html');
check('★ 後台頁：活動卡片與 KPI 顯示報名人次', /\$\{c\.visits\}<\/b><span>報名人次<\/span>/.test(regHtml) && /\$\{s\.visits\}<\/div><div class="l">報名人次<\/div>/.test(regHtml));
check('　 名單分頁的小數字用人次', /\$\{DATA\.stats\.visits\} 人次<\/small>/.test(regHtml));
check('　 後台頁不再出現「報名人數」', !regHtml.includes('報名人數'));
check('★ 唯讀頁：主要數字是報名人次', /id="k-people">0<\/div><div class="l">報名人次<\/div>/.test(stHtml) && /\$\('k-people'\)\.textContent = st\.visits;/.test(stHtml) && !stHtml.includes('報名人數'));

// ═══ 二、雲地混合狀態 ═════════════════════════════════════════════════
console.log('\n── 二、雲地混合狀態 ──');
const { SHEET_CLASS } = await import('../lib/data-class.js');
let h = await adminGet({ action: 'hybrid_status' });
check('★ 沒設定地端：local_configured=false', h.statusCode === 200 && h.body.local_configured === false, JSON.stringify(h.body).slice(0, 200));
check('　 分級表跟 data-class.js 一張不差', h.body.tables.length === Object.keys(SHEET_CLASS).length && h.body.tables.every((t) => SHEET_CLASS[t.sheet].level === t.level));
check('　 機敏的目標是只放地端', JSON.stringify(h.body.levels.find((l) => l.level === '機敏').storage) === '["地端"]');
check('★ 沒有密碼 401', (await call('GET', { action: 'hybrid_status' })).statusCode === 401);
check('★ 同仁金鑰也讀不到（只有管理員）', (await call('GET', { action: 'hybrid_status' }, undefined, { 'x-admin-password': 'staff-key-for-test', 'x-staff-key': 'staff-key-for-test' })).statusCode === 401);

const SENTINELS = [
  ['合法網址', 'https://sentinel-host.corp.example:8443/v1/SENTINELPATH?key=SENTINELKEY', true],
  ['http 網址', 'http://sentinel-host.corp.example/SENTINELPATH', false],
  ['帶帳號密碼', 'https://SENTINELUSER:SENTINELPW@sentinel-host.corp.example/', false],
  ['亂寫的值', 'SENTINELVALUE', false],
];
for (const [label, value, configured] of SENTINELS) {
  process.env.LOCAL_LLM_URL = value;
  h = await adminGet({ action: 'hybrid_status' });
  const text = JSON.stringify(h.body) + JSON.stringify(h.headers);
  check(`★ ${label}：判斷為${configured ? '已設定' : '未設定'}，回應裡完全沒有網址或值`, h.body.local_configured === configured && !/sentinel/i.test(text), text.slice(0, 300));
}
delete process.env.LOCAL_LLM_URL;
check('　 狀態模組只用 parseLocalUrl，不選路、不連線', !/chooseEndpoint|fetch\(/.test(read('lib/hybrid-status.js')));

const idx = read('public/index.html');
const hybridView = idx.slice(idx.indexOf('<div id="view-hybrid"'), idx.indexOf('<!-- /view-hybrid -->'));
check('★ 後台有雲地混合畫面，寫明沒有功能送地端、現況全在雲端', /分級與接口已備好、預設關閉/.test(hybridView) && /目前沒有功能把資料送地端/.test(hybridView) && /院內主機到位後，機敏資料只送地端/.test(hybridView) && /仍在雲端/.test(hybridView));
check('　 沒有任何開關、按鈕或輸入框', !/<(button|input|select|textarea)/.test(hybridView));
check('　 連到架構文件', /github\.com\/john102kimo-hub\/itri-event-ai\/blob\/main\/docs\/architecture\/hybrid-cloud-onprem\.md/.test(hybridView));

const navWin = {};
runInNewContext(read('public/admin-nav.js'), { window: navWin, sessionStorage: { removeItem() {} }, location: { replace() {} } });
const Nav = navWin.MiaNav;
check('★ 導覽列：雲地混合狀態只給管理員', Nav.footerFor('admin').some((it) => it.id === 'hybrid' && it.label === '雲地混合狀態') && !Nav.footerFor('sales').some((it) => it.id === 'hybrid'));
check('★ 導覽列：機構資料是共用項目，不在任何一組裡', Nav.footerFor('admin').some((it) => it.id === 'org-kb' && /機構資料/.test(it.label)) && Nav.VIEWS.includes('org-kb'));

// ═══ 三、通則規範 ═════════════════════════════════════════════════════
console.log('\n── 三、通則規範 ──');
const viewRules = idx.slice(idx.indexOf('<div id="view-rules"'), idx.indexOf('<div id="view-org-kb"'));
const viewOrg = idx.slice(idx.indexOf('<div id="view-org-kb"'), idx.indexOf('<div id="view-hybrid"'));
check('★ 機構資料有自己的一頁，通則規範頁裡沒有它', /id="input-org-kb"/.test(viewOrg) && !/org-kb/.test(viewRules));
check('　 進機構資料頁才載入', /if \(name === 'org-kb'\) loadOrgKb\(\);/.test(idx));

const { build } = await import('../tools/build-rule-drafts.mjs');
const { RULES_MAX_LEN } = await import('../lib/answer-rules.js');
const drafts = JSON.parse(read('public/answer-rules-draft.json'));
check('★ 三份建議稿都有、都在字數上限內', ['media', 'business', 'public'].every((t) => drafts.drafts[t].length > 50 && drafts.drafts[t].length <= RULES_MAX_LEN), JSON.stringify(Object.keys(drafts.drafts || {})));
check('　 JSON 跟 docs/answer-rules-draft.md 一致', JSON.stringify(build(read('docs/answer-rules-draft.md'))) === JSON.stringify(drafts));
check('　 伺服器端沒有任何程式讀建議稿（不會自己進 prompt）', ['api', 'lib'].every((d) => fs.readdirSync(path.join(ROOT, d)).every((f) => !/answer-rules-draft/.test(read(`${d}/${f}`)))));

// ── 最小假畫面：只做 rules-view.js 用到的東西 ──
class Node {
  constructor(tag) { this.tag = tag; this.children = []; this.listeners = {}; this.className = ''; this.value = ''; this._text = ''; this.attrs = {}; }
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  append(...n) { for (const c of n) this.children.push(typeof c === 'string' ? Object.assign(new Node('#text'), { _text: c }) : c); }
  insertBefore(n, ref) { const i = this.children.indexOf(ref); this.children.splice(i < 0 ? this.children.length : i, 0, n); }
  replaceChildren(...n) { this.children = []; this._text = ''; this.append(...n); }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  click() { for (const f of this.listeners.click || []) f({ preventDefault() {} }); }
  focus() {} scrollIntoView() {}
  *all() { yield this; for (const c of this.children) yield* c.all(); }
  querySelector(sel) { return [...this.all()].find((n) => n.tag === sel || n.className === sel.replace(/^[.#]/, '')) || null; }
}
const fetched = []; let confirms = 0, answer = true;
const win = {};
runInNewContext(read('public/rules-view.js'), {
  window: win, document: { createElement: (t) => new Node(t) },
  fetch: (u) => { fetched.push(u); return Promise.reject(new Error('不該打')); },
  confirm: () => { confirms++; return answer; },
});
const data = JSON.parse(read('public/constitution.json'));
const find = (el, pred) => [...el.all()].filter(pred);
const btn = (el, label) => find(el, (n) => n.tag === 'button' && n.textContent === label)[0];

function renderTa(ta, over = {}) {
  const el = new Node('div'), saved = [];
  win.MiaRules.renderTa(el, data, ta, [], { text: '', updated: '', maxLen: 1500, common: '共通那一句', draft: drafts.drafts[ta],
    onSave: async (t) => { saved.push(t); return {}; }, ...over });
  return { el, saved, area: find(el, (n) => n.tag === 'textarea')[0], text: el.textContent };
}
for (const ta of ['media', 'business', 'public']) {
  const { el, text } = renderTa(ta);
  const heads = find(el, (n) => n.tag === 'h2').map((n) => n.textContent);
  const order = ['適用對象與管道', '共通規範', '通則（可編輯）', 'AI 憲法'].map((k) => heads.findIndex((x) => x.includes(k)));
  check(`★ ${ta}：版面順序＝適用對象 → 共通 → 自己的 → …→ AI 憲法（最後）`, order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1])) && order[3] === heads.length - 1, heads.join('｜'));
  check(`　 ${ta}：顯示共通規範內容、寫明衝突以憲法為準、有建議稿（尚未套用）`, text.includes('共通那一句') && text.includes('跟憲法衝突時以憲法為準') && text.includes('建議稿（尚未套用）'));
}
check('★ 廠商／一般民眾：仍寫明還沒接上、不會生效', /先存著/.test(renderTa('public').text));

const m = renderTa('media');
btn(m.el, '帶入編輯框').click();
check('★ 帶入後編輯框是建議稿', m.area.value === drafts.drafts.media);
check('★ 帶入不會儲存：onSave 沒被叫、沒有任何連線', m.saved.length === 0 && fetched.length === 0);
check('　 畫面寫「尚未儲存」；空的編輯框不用確認', /已帶入建議稿，尚未儲存/.test(m.el.textContent) && confirms === 0);
btn(m.el, '儲存').click();
await new Promise((r) => setImmediate(r));
check('　 按了儲存才送出', m.saved.length === 1 && m.saved[0] === drafts.drafts.media);

answer = false;
const k = renderTa('business', { text: '原本寫好的規範' });
btn(k.el, '帶入編輯框').click();
check('★ 編輯框已有內容：先問，按取消就不覆蓋', confirms === 1 && k.area.value === '原本寫好的規範' && k.saved.length === 0);
const same = renderTa('business', { text: drafts.drafts.business });
check('　 已經照建議稿存檔的：不再說尚未套用', /目前套用中/.test(same.text) && !/尚未套用/.test(same.text));

const pub = new Node('div');
win.MiaRules.renderTa(pub, data, 'business');
check('★ 不用密碼的 /rules：沒有編輯框、沒有建議稿，結尾一樣連到憲法', !find(pub, (n) => n.tag === 'textarea' || n.tag === 'button').length && !pub.textContent.includes('建議稿') && pub.textContent.includes('跟憲法衝突時以憲法為準'));

console.log(`\n${fail ? '❌' : '✅'} 批次 234 測試：${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
