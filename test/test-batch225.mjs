// 批次 225：企業洽案「洽案管理看得懂」。
//   一、需求一句話（need_brief）：清單不記稽核，所以聯絡方式一定要遮掉
//   二、白話的狀態、來源、期限、下一步（只改顯示，儲存的代號不動）
//   三、分頁錨點與畫面結構
import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';
register('./loader-reg.mjs', import.meta.url);

process.env.ADMIN_PASSWORD = 'pw';
process.env.GOOGLE_SPREADSHEET_ID = 'MAIN';
process.env.B2B_SPREADSHEET_ID = 'B2B';

const S = await import('./fakes-sheets82.mjs');
const B = await import('../lib/b2b.js');
const events = (await import('../api/events.js')).default;
await import('../public/b2b-overview.js');
const O = globalThis.B2BOverview;

const ROOT = path.join(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log(`✅ ${label}`); }
  else { fail++; console.log(`❌ ${label}${detail !== undefined ? '\n   ' + String(detail).slice(0, 500) : ''}`); }
}
function res() {
  const r = { statusCode: 200, headers: {} };
  r.setHeader = (k, v) => (r.headers[k.toLowerCase()] = v, r);
  r.status = (c) => (r.statusCode = c, r);
  r.json = (o) => (r.body = o, r);
  r.end = () => r;
  return r;
}
const get = async (action) => { const r = res(); await events({ method: 'GET', headers: { 'x-admin-password': 'pw' }, query: { action }, socket: {} }, r); return r; };

console.log('\n── 一、需求一句話 ──');
{
  const cases = [
    ['想了解散熱模組，請打 0912-345-678 或 lin@example.com 聯絡', ['0912', 'lin@example.com', '345']],
    ['市話 (03)591-1234 分機 56，找林經理', ['591', '1234']],
    ['電話０９１２３４５６７８，國際 +886 912 345 678', ['９１２', '886', '912']],
    ['統編 12345678 的公司想合作', ['12345678']],
  ];
  for (const [need, banned] of cases) {
    const b = B.needBrief(need);
    check(`★ 遮掉聯絡方式：${need.slice(0, 16)}…`, !banned.some((x) => b.includes(x)) && b.includes('（已隱藏）'), b);
  }
  check('　 只取第一個有字的行；最多 40 字', B.needBrief('\n\n  第一行\n第二行') === '第一行' && B.needBrief('甲'.repeat(80)).length === 40);
  check('　 先遮再截：電話剛好落在第 40 字前後也不會留下半支', !/\d{3}/.test(B.needBrief('甲'.repeat(34) + '0912-345-678')));
  check('　 年份、數量這種短數字照留（不是聯絡方式）', B.needBrief('2026 年要量產 100 萬片') === '2026 年要量產 100 萬片');

  S.reset(); B.resetB2BState();
  const made = await B.createInquiryByStaff({ admin: true, member: { id: 'admin', name: '系統管理員', role: 'admin' } },
    { company: '示範科技', name: '聯絡人甲', title: '經理', email: 'demo@example.com', phone: '0900000000', need: '請打 0911-222-333 找我，想談散熱', contact_ok: true, status: 'new' });
  const r = await get('b2b_list');
  const q = r.body.inquiries?.[0] || {};
  check('★ 清單帶 need_brief，聯絡方式已遮', made.ok && q.need_brief && !/0911|222-333/.test(q.need_brief), JSON.stringify(q));
  check('★ 清單仍然沒有聯絡人、職稱、Email、電話', !['聯絡人甲', '經理', 'demo@example.com', '0900000000', '0911-222-333'].some((x) => JSON.stringify(r.body).includes(x)));
  check('★ 看清單仍然不寫稽核', !(S.books.B2B.b2b_audit || []).some((row) => row[2] === 'view'));
}

console.log('\n── 二、白話顯示（儲存的代號不動）──');
{
  check('★ 儲存的狀態代號一個沒變', Object.keys(B.INQUIRY_STATUSES).join() === 'new,contacted,proposing,won,closed,spam');
  check('　 每個狀態都有白話說法', Object.keys(B.INQUIRY_STATUSES).every((k) => O.statusText(k) && O.statusText(k) !== k));
  check('　 來源：web、企業場、業務新增、報名都翻成白話；企業場不說成客戶專屬頁（網址參數沒驗證）',
    O.sourceText('web') === '客戶自己填洽詢單' && O.sourceText('企業場 biz-1') === '從企業活動頁來' && O.sourceText('業務新增') === '同仁新增' && O.sourceText('報名 c1') === '活動報名時勾選' && O.sourceText('') === '客戶自己填洽詢單');
  const due = '2026-12-09T10:00:00+08:00';
  check('★ 期限只在「等你聯繫」顯示，寫日期不倒數', O.dueHint({ status: 'new', due_at: due, overdue: false }).text === '請在 12/9（三） 前聯繫' && O.dueHint({ status: 'contacted', due_at: due }) === null);
  check('★ 逾期只看伺服器的 overdue（不在瀏覽器自己算）', O.dueHint({ status: 'new', due_at: due, overdue: true }).late === true && O.dueHint({ status: 'new', due_at: '2000-01-01T00:00:00+08:00', overdue: false }).late === false);
  check('★ 下一步要改成的狀態都是既有代號；結案、無效沒有下一步',
    ['new', 'contacted', 'proposing', 'won'].every((s) => O.nextStep({ status: s }) && (!O.nextStep({ status: s }).to || B.INQUIRY_STATUSES[O.nextStep({ status: s }).to])) && !O.nextStep({ status: 'closed' }) && !O.nextStep({ status: 'spam' }));
}

console.log('\n── 三、畫面 ──');
{
  const html = read('public/b2b.html');
  check('★ 分頁錨點：#inbox 洽案管理、#clients 客戶名單、#pages 客戶專屬問答（只有管理員）',
    /\['inbox', '洽案管理'\], \['clients', '客戶名單'\], \.\.\.\(ME\.admin \? \[\['pages', '客戶專屬問答'\]/.test(html));
  check('　 舊錨點 #overview、#vendors 照樣認得；看不到的分頁回洽案管理', /overview: 'inbox', vendors: 'clients'/.test(html) && /if \(!TABS\.some\(\(\[k\]\) => k === tab\)\) tab = 'inbox'/.test(html));
  check('★ LINE 通知的 #q= 仍然打開那一筆、#k= 仍然記住個人連結', /const OPEN_Q = hash\.get\('q'\)/.test(html) && /if \(OPEN_Q\) openInquiry\(OPEN_Q\)/.test(html) && /store\.set\(KEY, hash\.get\('k'\)\)/.test(html));
  check('　 錨點在讀完 #k= 之後才寫回網址（個人連結不留在網址列）', html.indexOf("store.set(KEY, hash.get('k'))") < html.indexOf("history.replaceState(null, '', `${location.pathname}#${tab}`)"));
  const card = html.slice(html.indexOf('function inquiryCard'), html.indexOf('function inboxFilter'));
  check('★ 卡片上伺服器給的字都過 esc()', /esc\(q\.company/.test(card) && /esc\(q\.need_brief/.test(card) && /esc\(q\.owner_name\)/.test(card) && !/\$\{q\.(company|need_brief|topic|owner_name)\}/.test(card));
  const inbox = html.slice(html.indexOf('async function renderInbox'), html.indexOf('// 電話連結'));
  check('★ 洽案管理清單只呼叫 b2b_list（加上管理員的開通檢查）；單筆只在點了之後才開',
    [...inbox.matchAll(/call\('(?:GET|POST)', '(\w+)'/g)].every((m) => m[1] === 'b2b_list') && !/forEach\([^)]*openInquiry/.test(inbox));
  check('　 逾期不再用紅色粗體，改成暖色字', /\.due\.late \{ color: #92400e/.test(html) && !/pill late">過期/.test(html));
  check('　 第一次使用的說明是三步', (html.slice(html.indexOf('function startGuide'), html.indexOf('async function openNewInquiry')).match(/<li>/g) || []).length === 3);
}

console.log(`\n${fail ? '❌' : '✅'} 批次 225 測試：${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
