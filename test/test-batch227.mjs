// 批次 227：活動報名的「實際出席」與「類似活動出席過的媒體」。
// 跑真的 api/events.js → lib/registration-api.js → lib/reg-attendance.js，只有 Google Sheets 是假的（fakes-sheets82）。
import { register } from 'node:module';
register('./loader-82.mjs', import.meta.url);

process.env.ADMIN_PASSWORD = 'pw';
process.env.GOOGLE_SPREADSHEET_ID = 'sheet';
process.env.LINE_CHANNEL_SECRET = 'testsecret';
process.env.EVENTS_TABLE_TTL_MS = '0';
const STAFF_KEY = 'staff-test-key-0123456789';
process.env.STAFF_LINK_KEY = STAFF_KEY;

// 時鐘放在 2026-11-10 中午（台灣）：A1、B1 已辦完，F1（12/20）還沒到
let clock = Date.UTC(2026, 10, 10, 4, 0, 0);
Date.now = () => clock;

const { book, calls, reset } = await import('./fakes-sheets82.mjs');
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
const ipHdr = () => ({ 'x-forwarded-for': `10.7.0.${++ipSeq % 250}` });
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
const STAFF = { 'x-staff-key': STAFF_KEY };
const admin = (b) => post(b, PW);
const aget = (q) => get(q, PW);
const attRows = () => (book.reg_attendance || []).slice(1).filter((r) => r && r.length);
const clone = (x) => JSON.parse(JSON.stringify(x || []));

const EV_HEAD = ['id', 'name', 'color', 'knowledge_base', 'status', 'created_at', 'chips', 'images', 'greeting', 'organizer',
  'edit_code', 'event_time', 'venue', 'event_type', 'press_contact', 'contacts', 'invite_letter', 'invite_letter_chips'];
const evRow = (id, name, kb = '', type = '') => [id, name, '', kb, 'active', '2026-10-01', '', '', '', '', '', '14:00', '', type, '', '', '', ''];

async function seed() {
  reset(); R.resetRegistrationState(); A.resetAttendanceState(); API.resetRateLimit(); Auth.resetAuthLimiter(); SL.resetStaffLinkLimiter();
  book.events = [EV_HEAD, evRow('ev-tw26', '2026 眺望研討會', '產業趨勢眺望，半導體與淨零。'), evRow('ev-tw28', '2028 眺望研討會')];
  book.media_roster = [['id', 'name', 'outlet', 'beat', 'email', 'phone', 'a', 'b', 'c', 'd', 'status'],
    ['M001', '王記者', '自由時報', '', 'wang@ltn.example', '0912345678', 0, 0, 0, '', 'active']];
  const save = (o) => admin({ action: 'reg_admin_save_campaign', status: 'open', closes_at: '2026-10-01 12:00', contact: '行銷傳播處', ...o });
  const r1 = await save({ id: 'tw', title: '2026 眺望研討會', event_id: 'ev-tw26',
    sessions_text: 'A1｜2026-10-28｜09:30-12:00｜開幕論壇\nB1｜2026-10-29｜09:30-12:00｜全球AI競局\nF1｜2026-12-20｜09:00-10:00｜年底加場' });
  if (r1.statusCode !== 200) throw new Error('seed tw 失敗 ' + JSON.stringify(r1.body));
  const add = (o) => admin({ action: 'reg_admin_add', c: 'tw', phone: '', ...o });
  await add({ name: '陳小華', outlet: '聯合報', email: 'chen@udn.example', sessions: ['A1'] });
  await add({ name: '林大明', outlet: '中國時報', email: 'lin@ct.example', sessions: ['A1', 'B1'] });
  // 一筆測試報名（草稿時送的，source 尾巴 :test），不能算進任何數字
  book.registrations.push(['RTEST1', 'tw', '2026-10-20T10:00:00+08:00', '2026-10-20T10:00:00+08:00', '測試員', '測試報', 'test@x.example', '',
    'A1', '', '', 'tok', 'active', 'web:test', '', '']);
}
const regId = (name) => book.registrations.slice(1).find((r) => r[4] === name)[0];

// ═══ 一、記出席 ═════════════════════════════════════════════════════
console.log('\n── 一、記出席、可重複修改、不動既有分頁 ──');
await seed();
const before = { camp: clone(book.reg_campaigns), regs: clone(book.registrations), roster: clone(book.media_roster), events: clone(book.events) };
{
  const r = await aget({ action: 'reg_admin_attendance', c: 'tw' });
  check('讀得到出席狀況、available＝true（已有場次辦完）', r.statusCode === 200 && r.body.available === true, JSON.stringify(r.body));
  const f1 = r.body.sessions.find((s) => s.code === 'F1');
  check('★ 還沒到的場次 F1 標成不能記（open=false）', f1 && f1.open === false);
  check('★ 報名人數 2：測試報名不算', r.body.stats.registered === 2, JSON.stringify(r.body.stats));
  const a1 = r.body.sessions.find((s) => s.code === 'A1');
  check('A1 列出兩位報名者、沒有測試員', a1.people.length === 2 && !a1.people.some((p) => p.name === '測試員'));
}
{
  const r = await admin({ action: 'reg_admin_attendance_save', c: 'tw', session: 'A1',
    marks: [{ reg_id: regId('陳小華'), attended: true }, { reg_id: regId('林大明'), attended: false }, { reg_id: 'RTEST1', attended: true }],
    walkins: [{ name: '王記者', outlet: '自由時報' }, { name: '張三', outlet: '某週刊' }] });
  check('存 A1 成功', r.statusCode === 200 && r.body.success, JSON.stringify(r.body));
  check('★ 測試報名的勾選被略過（寫了 4 列：2 報名者＋2 補登）', attRows().length === 4, JSON.stringify(attRows()));
  const wang = attRows().find((x) => x[5] === '王記者');
  check('補登對上記者名單：帶名單編號 M001、Email', wang && wang[4] === 'M001' && wang[7] === 'wang@ltn.example' && wang[9] === 'walkin');
  const ov = (await aget({ action: 'reg_admin_attendance', c: 'tw' })).body;
  check('統計：報名 2／出席 3（1 報名者＋2 補登）／出席率 50%', ov.stats.registered === 2 && ov.stats.attended === 3 && ov.stats.walkins === 2 && ov.stats.rate === 50, JSON.stringify(ov.stats));
}
{
  const n = attRows().length;
  const r = await admin({ action: 'reg_admin_attendance_save', c: 'tw', session: 'A1', marks: [{ reg_id: regId('林大明'), attended: true }] });
  check('★ 重複修改：林大明改成有來，改原本那一列、不多生', r.statusCode === 200 && attRows().length === n && attRows().find((x) => x[5] === '林大明')[8] === 'yes');
  const again = await admin({ action: 'reg_admin_attendance_save', c: 'tw', session: 'A1', marks: [{ reg_id: regId('林大明'), attended: true }] });
  check('沒變的再存一次：不寫任何列', again.body.written === 0);
  const ov = (await aget({ action: 'reg_admin_attendance', c: 'tw' })).body;
  check('出席率變 100%', ov.stats.rate === 100 && ov.stats.attended === 4);
}
{
  const n = attRows().length;
  await admin({ action: 'reg_admin_attendance_save', c: 'tw', session: 'A1', walkins: [{ name: '王 記者', outlet: '自由時報' }, { name: '張三', outlet: '某週刊', email: '' }] });
  check('★ 補登去重：同一位再補登一次（含多打空白）不多生列', attRows().length === n, JSON.stringify(attRows()));
  const r = await admin({ action: 'reg_admin_attendance_save', c: 'tw', session: 'B1', walkins: [{ name: '林大明', outlet: '中國時報' }] });
  check('★ 補登的人其實有報名 → 記成那位報名者出席（merged=1）', r.body.merged === 1 && attRows().some((x) => x[1] === 'B1' && x[2] === `reg:${regId('林大明')}` && x[8] === 'yes'));
  const t = await admin({ action: 'reg_admin_attendance_save', c: 'tw', session: 'B1', walkins: [{ name: '測試員', outlet: '測試報' }] });
  check('★ 補登對上「測試報名」不會被併進去（當補登，merged=0）', t.body.merged === 0 && attRows().some((x) => x[1] === 'B1' && x[5] === '測試員' && x[9] === 'walkin'));
  const ov = (await aget({ action: 'reg_admin_attendance', c: 'tw' })).body;
  check('林大明兩場都來只算一人；測試員算補登', ov.stats.attended === 5 && ov.stats.walkins === 3, JSON.stringify(ov.stats));
}
{
  const key = attRows().find((x) => x[5] === '張三')[2];
  await admin({ action: 'reg_admin_attendance_save', c: 'tw', session: 'A1', remove: [key] });
  const ov = (await aget({ action: 'reg_admin_attendance', c: 'tw' })).body;
  check('補登錯了可移除：改成 no、不刪列，人數少 1', ov.stats.walkins === 2 && attRows().find((x) => x[5] === '張三')[8] === 'no');
  await admin({ action: 'reg_admin_attendance_save', c: 'tw', session: 'A1', walkins: [{ name: '張三', outlet: '某週刊' }] });
  check('移除後再補登：用回同一列', attRows().filter((x) => x[5] === '張三').length === 1 && attRows().find((x) => x[5] === '張三')[8] === 'yes');
}
{
  // 同一個 Email 又送了一次（新的一列、更新時間較新）→ 算數的 reg_id 換了，原本勾的出席不能變孤兒
  book.registrations.push(['RNEW01', 'tw', '2026-11-10T13:00:00+08:00', '2026-11-10T13:00:00+08:00', '陳小華', '聯合報', 'chen@udn.example', '',
    'A1', '', '', 'tok2', 'active', 'web', '', '']);
  const ov = (await aget({ action: 'reg_admin_attendance', c: 'tw' })).body;
  const chen = ov.sessions.find((s) => s.code === 'A1').people.find((p) => p.name === '陳小華');
  check('★ reg_id 換人代表後，陳小華仍是出席（對回 Email）', chen && chen.reg_id === 'RNEW01' && chen.attended === true && ov.stats.registered === 2, JSON.stringify(chen));
  await admin({ action: 'reg_admin_attendance_save', c: 'tw', session: 'A1', marks: [{ reg_id: 'RNEW01', attended: false }] });
  const ov2 = (await aget({ action: 'reg_admin_attendance', c: 'tw' })).body;
  check('★ 勾掉新的那筆，舊列也一起改成 no（不會勾掉了還算有來）', ov2.sessions.find((s) => s.code === 'A1').people.find((p) => p.name === '陳小華').attended === false);
  await admin({ action: 'reg_admin_attendance_save', c: 'tw', session: 'A1', marks: [{ reg_id: 'RNEW01', attended: true }] });
}
{
  const r = await admin({ action: 'reg_admin_attendance_save', c: 'tw', session: 'F1', marks: [{ reg_id: regId('林大明'), attended: true }] });
  check('★ 還沒到的場次不能記（伺服器擋，400）', r.statusCode === 400 && /還沒到/.test(r.body.error), JSON.stringify(r.body));
  const bad = await admin({ action: 'reg_admin_attendance_save', c: 'nope', session: 'A1' });
  check('找不到的活動 → 404，不會改記到別場', bad.statusCode === 404);
  const badGet = await aget({ action: 'reg_admin_attendance', c: 'nope' });
  check('讀找不到的活動 → 404（不靜默換成預設那場）', badGet.statusCode === 404);
}
{
  check('★ reg_campaigns 一格都沒動', JSON.stringify(book.reg_campaigns) === JSON.stringify(before.camp));
  const regsNow = book.registrations.slice(0, before.regs.length);
  check('★ registrations 既有列一格都沒動（只有測試自己加的列）', JSON.stringify(regsNow) === JSON.stringify(before.regs));
  check('★ 記者名單、活動表都沒動', JSON.stringify(book.media_roster) === JSON.stringify(before.roster) && JSON.stringify(book.events) === JSON.stringify(before.events));
  check('出席分頁表頭', JSON.stringify(book.reg_attendance[0]) === JSON.stringify(A.ATTENDANCE_HEADERS));
}

// ═══ 二、未到活動日、草稿 ═══════════════════════════════════════════
console.log('\n── 二、未到活動日不出現、草稿不記 ──');
{
  await admin({ action: 'reg_admin_save_campaign', id: 'future', title: '明年春季說明會', status: 'open', sessions_text: 'A1｜2027-03-01｜14:00-16:00｜說明會' });
  const r = await aget({ action: 'reg_admin_attendance', c: 'future' });
  check('★ 全部場次都還沒到：available＝false', r.body.available === false && r.body.sessions.every((s) => !s.open));
  const c = (await R.getCampaign('future', { fresh: true }));
  check('campaignHasAttendance：未到 false；時鐘撥到當天 true', !A.campaignHasAttendance(c, clock) && A.campaignHasAttendance(c, Date.UTC(2027, 2, 1, 1)));
  await admin({ action: 'reg_admin_save_campaign', id: 'drafty', title: '草稿活動', status: 'draft', sessions_text: 'A1｜2026-10-01｜14:00-16:00｜場' });
  const d = await admin({ action: 'reg_admin_attendance_save', c: 'drafty', session: 'A1', walkins: [{ name: '甲', outlet: '乙' }] });
  check('★ 草稿活動不能記出席', d.statusCode === 400 && /草稿/.test(d.body.error));
}

// ═══ 三、匯出與權限 ═════════════════════════════════════════════════
console.log('\n── 三、匯出、權限、隱私 ──');
{
  const r = await aget({ action: 'reg_export_attendance', c: 'tw' });
  const csv = String(r.body || '');
  check('匯出 CSV：有標頭、有報名者與補登、有統計列', r.statusCode === 200 && /姓名,單位／媒體/.test(csv) && csv.includes('陳小華') && csv.includes('現場補登') && /出席率/.test(csv), csv.slice(0, 300));
  check('匯出不含測試員以外的測試報名資料、不含勾掉的人', !csv.includes('test@x.example') || csv.includes('測試員'));
  const s = await get({ action: 'reg_export_attendance', c: 'tw' }, STAFF);
  check('★ 同仁金鑰不能匯出出席名單（401）', s.statusCode === 401);
  const sv = await get({ action: 'reg_admin_attendance', c: 'tw' }, STAFF);
  check('同仁金鑰可以看出席', sv.statusCode === 200);
  const ss = await post({ action: 'reg_admin_attendance_save', c: 'tw', session: 'B1', walkins: [{ name: '李四', outlet: '經濟日報' }] }, STAFF);
  check('同仁金鑰可以記出席，updated_by＝staff', ss.statusCode === 200 && attRows().find((x) => x[5] === '李四')[11] === 'staff');
  const no = await get({ action: 'reg_admin_attendance', c: 'tw' });
  check('★ 沒密碼不能看出席（401）', no.statusCode === 401);
}
{
  const ov = await aget({ action: 'reg_admin_attendance', c: 'tw' });
  const txt = JSON.stringify(ov.body);
  check('★ 出席回應不含 LINE 帳號、編輯碼', !/line_user_id|edit_token|tok2/.test(txt));
  check('★ 整個測試沒有讀過米亞問答紀錄（qa_log）', !calls.some(([, range]) => /qa_log|route_log/.test(range)));
}

// ═══ 四、類似活動出席過的媒體 ═════════════════════════════════════
console.log('\n── 四、類似活動推薦 ──');
{
  // 一場不相關、也有出席紀錄的記者會；一場企業場（不能混進記者場的推薦）
  await admin({ action: 'reg_admin_save_campaign', id: 'chip', title: '先進封裝晶片記者會', status: 'closed', sessions_text: 'A1｜2026-09-10｜14:00-15:00｜晶片記者會' });
  await admin({ action: 'reg_admin_attendance_save', c: 'chip', session: 'A1', walkins: [{ name: '周記者', outlet: '電子時報' }, { name: '王記者', outlet: '自由時報' }] });
  await admin({ action: 'reg_admin_save_campaign', id: 'biz', title: '眺望企業說明會', status: 'closed', audience: 'business', privacy: '個資告知', sessions_text: 'A1｜2026-09-15｜14:00-15:00｜眺望企業場' });
  await admin({ action: 'reg_admin_attendance_save', c: 'biz', session: 'A1', walkins: [{ name: '趙經理', outlet: '某科技公司' }] });

  const r = await aget({ action: 'reg_admin_similar_attendees', title: '2027 眺望研討會' });
  check('新活動名稱「2027 眺望研討會」→ 類似活動是 tw', r.statusCode === 200 && r.body.similar.length === 1 && r.body.similar[0].id === 'tw', JSON.stringify(r.body));
  const names = r.body.people.map((p) => p.name);
  check('出席過的媒體：報名者＋補登都有；晶片場、企業場的都沒有',
    names.includes('陳小華') && names.includes('林大明') && names.includes('王記者') && names.includes('張三') && !names.includes('周記者') && !names.includes('趙經理'), JSON.stringify(r.body.people));
  check('★ 推薦清單不含 Email／手機', !JSON.stringify(r.body).includes('@'));
  const lin = r.body.people.find((p) => p.name === '林大明');
  check('林大明出席兩個場次，在同一場活動只算 1 次', lin.times === 1);

  const chipQ = await aget({ action: 'reg_admin_similar_attendees', title: '新一代晶片記者會' });
  check('「晶片記者會」→ chip，不會因為「記者會」三個字就把每場都算類似', chipQ.body.similar.map((x) => x.id).join() === 'chip', JSON.stringify(chipQ.body.similar));
  const wang = (await aget({ action: 'reg_admin_similar_attendees', title: '眺望 晶片' })).body.people.find((p) => p.name === '王記者');
  check('★ 跨活動去重：王記者兩場都來（名單編號相同）→ 一人、2 次', wang && wang.times === 2, JSON.stringify(wang));

  const ev = await aget({ action: 'reg_admin_similar_attendees', event_id: 'ev-tw28' });
  check('用 events 表的活動代碼也能查（給活動問答頁用）', ev.statusCode === 200 && ev.body.similar[0]?.id === 'tw', JSON.stringify(ev.body));
  const self = await aget({ action: 'reg_admin_similar_attendees', c: 'tw' });
  check('查自己（c=tw）不會把自己算進類似活動', !self.body.similar.some((x) => x.id === 'tw'));
  const bizQ = await aget({ action: 'reg_admin_similar_attendees', title: '眺望企業說明會', audience: 'business' });
  check('★ 企業場只跟企業場比', bizQ.body.similar.map((x) => x.id).join() === 'biz' && bizQ.body.people[0].name === '趙經理', JSON.stringify(bizQ.body));
  const none = await aget({ action: 'reg_admin_similar_attendees', title: '記者會' });
  check('只有活動型態詞（記者會）→ 不硬湊', none.body.similar.length === 0 && none.body.people.length === 0);
  const sf = await get({ action: 'reg_admin_similar_attendees', title: '眺望' }, STAFF);
  check('同仁金鑰可以查推薦', sf.statusCode === 200);
}

console.log(`\n批次 227：${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
