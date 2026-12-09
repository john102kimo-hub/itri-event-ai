// 批次 230：朱朱 12/09 四項——
//   一、記者名單接出席紀錄（reg_admin_roster_history，管理員限定、不讀 qa_log、不回 Email／電話）
//   二、機構資料搬到媒體「通則規範」
//   三、後台頁面不再「跳來跳去」（側欄先留位置、標頭固定高度、版本小字先用上次的）
//   四、實際出席補登：輸入重複自動篩選、不重複補登
// 跑真的 api/events.js → lib/registration-api.js → lib/reg-attendance.js，只有 Google Sheets 是假的。
import { register } from 'node:module';
import fs from 'node:fs';
import { runInNewContext } from 'node:vm';
register('./loader-82.mjs', import.meta.url);

process.env.ADMIN_PASSWORD = 'pw';
process.env.GOOGLE_SPREADSHEET_ID = 'sheet';
process.env.LINE_CHANNEL_SECRET = 'testsecret';
process.env.EVENTS_TABLE_TTL_MS = '0';
const STAFF_KEY = 'staff-test-key-0123456789';
process.env.STAFF_LINK_KEY = STAFF_KEY;

// 2026-11-10 中午（台灣）：A1、B1 已辦完，F1（12/20）還沒到
let clock = Date.UTC(2026, 10, 10, 4, 0, 0);
Date.now = () => clock;

const { book, calls, reset, ctl } = await import('./fakes-sheets82.mjs');
const R = await import('../lib/registration.js');
const A = await import('../lib/reg-attendance.js');
const API = await import('../lib/registration-api.js');
const Auth = await import('../lib/auth.js');
const SL = await import('../lib/staff-link.js');
const events = (await import('../api/events.js')).default;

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
  r.send = (s) => { r.body = s; return r; }; r.end = () => r;
  return r;
}
let ipSeq = 0;
const ipHdr = () => ({ 'x-forwarded-for': `10.9.0.${++ipSeq % 250}` });
async function post(body, headers = {}) {
  const res = fakeRes();
  await events({ method: 'POST', headers: { ...ipHdr(), ...headers }, query: {}, body }, res);
  return res;
}
async function get(query, headers = {}) {
  const res = fakeRes();
  await events({ method: 'GET', headers: { ...ipHdr(), ...headers }, query }, res);
  return res;
}
const PW = { 'x-admin-password': 'pw' };
const admin = (b) => post(b, PW);
const aget = (q) => get(q, PW);
const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');

const EV_HEAD = ['id', 'name', 'color', 'knowledge_base', 'status', 'created_at', 'chips', 'images', 'greeting', 'organizer',
  'edit_code', 'event_time', 'venue', 'event_type', 'press_contact', 'contacts', 'invite_letter', 'invite_letter_chips'];
const evRow = (id, name) => [id, name, '', '', 'active', '2026-10-01', '', '', '', '', '', '14:00', '', '', '', '', '', ''];

async function seed() {
  reset(); R.resetRegistrationState(); A.resetAttendanceState(); API.resetRateLimit(); Auth.resetAuthLimiter(); SL.resetStaffLinkLimiter();
  book.events = [EV_HEAD, evRow('ev-tw26', '2026 眺望研討會')];
  book.media_roster = [['id', 'name', 'outlet', 'beat', 'email', 'phone', 'a', 'b', 'c', 'd', 'status'],
    ['M001', '陳小華', '聯合報', '科技', 'chen@udn.example', '0912345678', 0, 0, 0, '', 'active'],
    ['M002', '林大明', '中國時報', '', 'lin@ct.example', '0922222222', 0, 0, 0, '', 'active'],
    ['M003', '張補登', '經濟日報', '', '', '', 0, 0, 0, '', 'active'],
    ['M004', '沒來過', '工商時報', '', 'none@x.example', '', 0, 0, 0, '', 'left']];
  const r1 = await admin({ action: 'reg_admin_save_campaign', status: 'open', closes_at: '2026-10-01 12:00', contact: '行銷傳播處',
    id: 'tw', title: '2026 眺望研討會', event_id: 'ev-tw26',
    sessions_text: 'A1｜2026-10-28｜09:30-12:00｜開幕論壇\nB1｜2026-10-29｜09:30-12:00｜全球AI競局\nF1｜2026-12-20｜09:00-10:00｜年底加場' });
  if (r1.statusCode !== 200) throw new Error('seed 失敗 ' + JSON.stringify(r1.body));
  const add = (o) => admin({ action: 'reg_admin_add', c: 'tw', phone: '', ...o });
  await add({ name: '陳小華', outlet: '聯合報', email: 'chen@udn.example', sessions: ['A1', 'F1'] });
  await add({ name: '林大明', outlet: '中國時報', email: 'lin@ct.example', sessions: ['A1', 'B1'] });
  const regId = (name) => book.registrations.slice(1).find((r) => r[4] === name)[0];
  // A1 記了：陳有來、林沒來；B1 沒記；現場補登張補登（在名單上）
  const s = await admin({ action: 'reg_admin_attendance_save', c: 'tw', session: 'A1',
    marks: [{ reg_id: regId('陳小華'), attended: true }, { reg_id: regId('林大明'), attended: false }],
    walkins: [{ name: '張補登', outlet: '經濟日報' }] });
  if (s.statusCode !== 200) throw new Error('記出席失敗 ' + JSON.stringify(s.body));
}

// ═══ 一、記者名單 × 出席紀錄 ═══════════════════════════════════════
console.log('\n── 一、記者名單接出席紀錄 ──');
await seed();
const res = await aget({ action: 'reg_admin_roster_history' });
check('★ 管理員讀得到', res.statusCode === 200 && res.body.ok, JSON.stringify(res.body));
const P = (name) => res.body.people.find((p) => p.name === name);
const chen = P('陳小華'), lin = P('林大明'), zhang = P('張補登'), none = P('沒來過');
const st = (p, code) => p && (p.events.find((e) => e.session === code) || {}).status;
check('★ 有來：A1 勾了 → attended', st(chen, 'A1') === 'attended' && chen.attended === 1, JSON.stringify(chen));
check('★ 還沒到的場次（F1 12/20）→ upcoming，不算沒來', st(chen, 'F1') === 'upcoming');
check('★ 報了沒來：A1 有記、沒勾 → no_show', st(lin, 'A1') === 'no_show' && lin.no_show === 1, JSON.stringify(lin));
check('★ 報了、場次過了、那一場還沒記 → unrecorded', st(lin, 'B1') === 'unrecorded');
check('★ 現場補登（在名單上）也算有來，標 walkin', st(zhang, 'A1') === 'attended' && zhang.events[0].walkin === true && zhang.registered === 0, JSON.stringify(zhang));
check('　 沒報過名的人也列出來，沒有紀錄；離職標出來', none && none.events.length === 0 && none.left === true);
check('　 有紀錄的排前面', res.body.people.slice(0, 3).every((p) => p.events.length) && res.body.people[3].name === '沒來過');
check('　 每一筆帶活動名稱與場次日期（給前端連到那一場的出席頁）', chen.events.every((e) => e.campaign_id === 'tw' && e.title === '2026 眺望研討會' && e.date));
check('★ 不回 Email、電話', !/@|0912345678/.test(JSON.stringify(res.body)));
check('★ 不讀問答紀錄（qa_log）', !calls.some((c) => /qa_log/.test(JSON.stringify(c))));
const srch = await aget({ action: 'reg_admin_roster_history', q: '中國' });
check('　 搜尋媒體名稱', srch.body.total === 1 && srch.body.people[0].name === '林大明');
const noPw = await get({ action: 'reg_admin_roster_history' });
check('★ 沒密碼 401', noPw.statusCode === 401);
const staff = await get({ action: 'reg_admin_roster_history' }, { 'x-staff-key': STAFF_KEY });
check('★ 同仁金鑰讀不到（跨活動彙整只給管理員）', staff.statusCode === 401, staff.statusCode);
const byMail = await aget({ action: 'reg_admin_roster_history', q: 'udn.example' });
check('　 不拿 Email 搜尋（這一頁不碰 Email）', byMail.body.total === 0, byMail.body.total);
// 審查抓到：沒報這一場、記了出席又勾掉的人，不能算成「報了沒來」。
// 這裡用陳小華（只報 A1、F1）：B1 先記有來、再勾掉
const chenId = book.registrations.slice(1).find((r) => r[4] === '陳小華')[0];
await admin({ action: 'reg_admin_attendance_save', c: 'tw', session: 'B1', walkins: [{ name: '陳小華', outlet: '聯合報' }] });
let h = await aget({ action: 'reg_admin_roster_history', q: '陳小華' });
check('★ 存了出席，記者名單馬上看得到（快取會清）；沒報的場次有來記成現場來的', st(h.body.people[0], 'B1') === 'attended' && h.body.people[0].events.find((e) => e.session === 'B1').walkin === true, JSON.stringify(h.body.people[0]));
await admin({ action: 'reg_admin_attendance_save', c: 'tw', session: 'B1', marks: [{ reg_id: chenId, attended: false }] });
h = await aget({ action: 'reg_admin_roster_history', q: '陳小華' });
check('★ 沒報這一場、又勾掉：整筆不列（不是「報了沒來」），報名場次也不多算', !st(h.body.people[0], 'B1') && h.body.people[0].no_show === 0 && h.body.people[0].registered === 2, JSON.stringify(h.body.people[0]));
// 讀不到試算表：要說讀不到，不能回空名單
ctl.failReads.add('media_roster'); A.resetAttendanceState();
const broken = await aget({ action: 'reg_admin_roster_history' });
check('★ 讀不到記者名單：回錯誤，不假裝名單是空的', broken.statusCode >= 500 && !broken.body.people, `${broken.statusCode} ${JSON.stringify(broken.body).slice(0, 120)}`);
ctl.failReads.delete('media_roster'); A.resetAttendanceState();
// 草稿活動不算
book.reg_campaigns.slice(1).forEach((r) => { if (r[0] === 'tw') r[r.indexOf('open')] = 'draft'; });
R.resetRegistrationState(); A.resetAttendanceState();
const draft = await aget({ action: 'reg_admin_roster_history' });
check('　 草稿活動的報名不算', draft.body.people.every((p) => !p.events.length), JSON.stringify(draft.body.people[0]));

// ═══ 二、機構資料搬到通則規範 ═════════════════════════════════════
console.log('\n── 二、機構資料搬到媒體「通則規範」 ──');
const idx = read('public/index.html');
const viewRules = idx.slice(idx.indexOf('<div id="view-rules"'), idx.indexOf('<div id="view-contacts"'));
const viewContacts = idx.slice(idx.indexOf('<div id="view-contacts"'), idx.indexOf('<!-- 新增/編輯活動 Modal'));
check('★ 機構資料在通則規範那一塊，不在記者與邀訪', /id="org-kb-block"/.test(viewRules) && !/org-kb/.test(viewContacts));
check('★ 放在 #rules-body 外面（那一塊每次重畫會清掉）', viewRules.indexOf('id="org-kb-block"') > viewRules.indexOf('id="rules-body"') && /id="rules-body" aria-live="polite"><\/div>/.test(viewRules));
check('　 只在媒體通則規範顯示、那時才載入', /style\.display = name === 'rules-media' \? 'block' : 'none'/.test(idx) && /if \(name === 'rules-media'\) loadOrgKb\(\);/.test(idx));
check('★ 記者與邀訪下面是記者名單（接出席紀錄）', /id="roster-block"/.test(viewContacts) && viewContacts.indexOf('roster-block') > viewContacts.indexOf('全站技術主題聯絡窗口') && /reg_admin_roster_history/.test(idx));
check('　 記者名單點場次連到那一場的實際出席', /\/registrations#\/c\/\$\{encodeURIComponent\(e\.campaign_id\)\}\/att/.test(idx));
check('　 記者名單一律跳脫（escHtml）', /escHtml\(p\.name\)/.test(idx) && /escHtml\(e\.title\)/.test(idx));

// ═══ 三、不再跳來跳去 ═════════════════════════════════════════════
console.log('\n── 三、後台頁面不再跳來跳去 ──');
const nav = read('public/admin-nav.js');
check('★ 共用側欄標頭固定高度，跟首頁一樣 90px', /\.mn-head\{box-sizing:border-box;min-height:90px;padding:22px 20px 18px/.test(nav) && /box-sizing: border-box; min-height: 90px;\n  padding: 22px 20px 18px;/.test(idx));
check('　 版本小字先佔高度、先顯示上次讀到的', /\.mn-ver\{display:block;min-height:1\.4em/.test(nav) && /localStorage\.getItem\(VER_KEY\)/.test(nav));
check('★ 還是不看 sessionStorage 猜身分', !/sessionStorage\.getItem/.test(nav));
const doc = { documentElement: { classList: { set: new Set(['mia-nav-pending']), remove(c) { this.set.delete(c); } } } };
const navWin = {};
runInNewContext(nav, { window: navWin, document: doc, localStorage: { getItem() { return null; } } });
check('★ render 之後拿掉佔位；不認得的角色不畫也不動', navWin.MiaNav.render({ role: 'nobody' }) === null && doc.documentElement.classList.set.has('mia-nav-pending'));
navWin.MiaNav.draw = () => {};
navWin.MiaNav.render({ role: 'admin', page: 'training' });
check('　 管理員 render 後佔位拿掉', !doc.documentElement.classList.set.has('mia-nav-pending'));
for (const p of ['training', 'b2b', 'registrations', 'geo', 'media', 'report']) {
  const html = read(`public/${p}.html`);
  const head = html.slice(0, html.indexOf('</head>'));
  check(`★ ${p}：head 先留側欄位置（只留空的一條、沒有連結；?code= 不留）`, /classList\.add\('mia-nav-pending'\)/.test(head) && /\[\?&\]code=/.test(head)
    && /html\.mia-nav-pending body\{padding-left:220px\}/.test(head) && /@media print\{html\.mia-nav-pending/.test(head));
  check(`　 ${p}：驗證失敗會拿掉佔位`, /cancelPending\(\)|classList\.remove\('mia-nav-pending'\)/.test(html.slice(html.indexOf('</head>'))));
}

// ═══ 四、實際出席補登去重 ═════════════════════════════════════════
console.log('\n── 四、實際出席：輸入重複自動篩選 ──');
const reg = read('public/registrations.html');
const fnSrc = reg.slice(reg.indexOf('const attKey ='), reg.indexOf('function attFilter('));
const w = { ATT: { sessions: [{ code: 'A1', people: [{ reg_id: 'R1', name: '陳 小華', outlet: '聯合報' }], walkins: [{ name: '張補登', outlet: '經濟日報' }] }] }, ATT_SESS: 'A1' };
runInNewContext(fnSrc + '\nthis.dupes = attDupes; this.key = attKey;', w);
check('★ 比法跟伺服器 nameKey 一樣（空白、標點、大小寫不算）', w.key('陳 小華') === R.nameKey('陳 小華') && w.key('A-b．c') === R.nameKey('A-b．c'));
check('★ 打「陳小華」找到報名者（名單裡是「陳 小華」）', w.dupes('陳小華').length === 1 && w.dupes('陳小華')[0].kind === 'reg');
check('★ 打「張補」找到已補登的人', w.dupes('張補')[0]?.kind === 'walk');
check('　 不相干的名字找不到', w.dupes('王大同').length === 0);
check('★ 補登時姓名＋媒體都一樣：直接勾報名者、不送出', /if \(exact\) \{[\s\S]{0,120}attTick\(exact\.reg_id\)[\s\S]{0,300}return;\s*\}/.test(reg));
check('★ 只有姓名一樣：先問是不是另一個人', /same\.length && !confirm\(/.test(reg));
check('　 打字時把報名名單篩到對得上的那幾位', /attFilter\(q\);/.test(reg) && /classList\.toggle\('att-hide'/.test(reg));
check('　 名單搜尋結果不再列已在這一場的人', /const ms = r\.matches\.filter\(\(m\) => !here\.has/.test(reg));

console.log(`\n${fail ? '❌' : '✅'} 批次 230：${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
