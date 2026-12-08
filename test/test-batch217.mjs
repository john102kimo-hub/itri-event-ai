// 批次 217：企業洽案的「總覽」與「廠商名單」。
//   一、收件匣摘要只多兩個時間欄，仍然沒有任何個資；業務窗口只拿到自己的；沒設 B2B 就沒有
//   二、數字算法、工作天跟伺服器同一條
//   三、公司名稱分組：寧可分兩列，不併錯
//   四、畫面接法
import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';
register('./loader-reg.mjs', import.meta.url);

process.env.ADMIN_PASSWORD = 'pw';
process.env.GOOGLE_SPREADSHEET_ID = 'MAIN';
process.env.ANTHROPIC_API_KEY = 'test';
delete process.env.B2B_SPREADSHEET_ID;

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
const get = async (action, headers = { 'x-admin-password': 'pw' }) => {
  const r = res();
  await events({ method: 'GET', query: { action }, body: {}, headers, socket: {} }, r);
  return r;
};

console.log('\n── 一、收件匣摘要 ──');
{
  let r = await get('b2b_list');
  check('★ 沒設 B2B_SPREADSHEET_ID：b2b_list 503、什麼都沒有', r.statusCode === 503 && !r.body.inquiries, JSON.stringify(r.body));
  process.env.B2B_SPREADSHEET_ID = 'B2B';
  B.resetB2BState();
  const made = await B.createInquiryByStaff({ admin: true, member: { id: 'admin', name: '系統管理員', role: 'admin' } },
    { company: '示範科技股份有限公司', name: '聯絡人甲', title: '經理', email: 'demo@example.com', phone: '0900000000', need: '機密需求內容', contact_ok: true, status: 'new' });
  check('　 建一筆示範洽詢', made.ok, JSON.stringify(made));
  r = await get('b2b_list');
  const q = r.body.inquiries?.[0] || {};
  // 批次 225 再多 need_brief（需求一句話，聯絡方式遮掉）與 page_event_id；聯絡人、職稱、Email、電話仍然不在清單
  const keys = ['id', 'created_at', 'status', 'company', 'topic', 'source', 'owner', 'owner_name', 'due_at', 'overdue', 'updated_at', 'first_contact_at', 'need_brief', 'page_event_id'];
  check('★ 摘要欄位白名單：只多 updated_at、first_contact_at（批次 225 再多 need_brief、page_event_id）', Object.keys(q).join() === keys.join(), Object.keys(q));
  const dump = JSON.stringify(r.body);
  check('★ 摘要沒有聯絡人、職稱、Email、電話（需求只有 need_brief 那一句，批次 225）', !['聯絡人甲', '經理', 'demo@example.com', '0900000000'].some((x) => dump.includes(x)) && q.need_brief === '機密需求內容', dump);
  check('　 看清單不寫稽核（只有看單筆才寫）', !(S.books?.B2B?.b2b_audit || []).some((row) => row.includes('view')));
}

console.log('\n── 二、數字 ──');
const T = (d, h = 10) => `2026-10-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00+08:00`;
const item = (id, o = {}) => ({ id, company: '甲公司', status: 'new', created_at: T(5), updated_at: T(5), first_contact_at: '', due_at: T(7), overdue: false, owner_name: '', topic: '', ...o });
{
  const list = [item('1', { overdue: true, due_at: T(8) }), item('2', { due_at: T(6) }), item('3', { status: 'proposing' }), item('4', { status: 'won' }), item('5', { status: 'closed' }), item('6', { status: 'spam' })];
  check('★ 四格：待聯繫 2、逾期 1、提案中 1、目前成案 1（結案、無效不算）', JSON.stringify(O.counts(list)) === JSON.stringify({ waiting: 2, overdue: 1, proposing: 1, won: 1 }), JSON.stringify(O.counts(list)));
  check('　 待辦依期限排', O.todo(list).map((q) => q.id).join() === '2,1');
  let same = true;
  const base = Date.parse(T(1));
  for (let a = 0; a < 10; a++) for (let b = 0; b < 16; b++) {
    const from = base + a * 86400e3, to = from + b * 86400e3 + 3600e3;
    if (O.businessDays(from, to) !== B.businessDaysBetween(from, to)) same = false;
  }
  check('★ 工作天算法跟伺服器一致', same);
  // 2026-10-05 是週一
  const resp = O.responseBuckets([
    item('a', { status: 'contacted', first_contact_at: T(7) }),
    item('b', { status: 'won', first_contact_at: T(9) }),
    item('c', { status: 'proposing', first_contact_at: T(14) }),
    item('d', { status: 'closed', first_contact_at: T(6) }),
    item('e', { status: 'spam', first_contact_at: T(6) }),
    item('f', { status: 'contacted', first_contact_at: T(5) }),
    item('g', { status: 'contacted', first_contact_at: '' }),
  ]);
  check('★ 時效只算確定聯繫過的；結案、無效、補登即聯繫、沒時間的不算', JSON.stringify(resp) === JSON.stringify({ total: 3, fast: 1, mid: 1, slow: 1 }), JSON.stringify(resp));
}

console.log('\n── 三、公司名稱分組 ──');
{
  const same = [
    ['示範科技股份有限公司', '示範科技', ' 示範 科技（股）公司', '示範科技有限公司'],
    ['臺灣示範', '台灣示範股份有限公司'],
    ['ＡＣＭＥ Co., Ltd.', 'acme', 'ACME Inc.', 'Acme Corporation'],
    ['鴻海', '鴻海股份有限公司'],
  ];
  for (const g of same) check(`★ 併成一家：${g.join('／')}`, new Set(g.map(O.companyKey)).size === 1, g.map(O.companyKey).join('|'));
  const diff = [['示範科技', '示範工業'], ['Zinc', 'Z'], ['台灣公司', '台灣科技公司'], ['科技公司', '科技股份有限公司', '企業公司'].slice(1), ['Acme', 'Acme Taiwan']];
  for (const g of diff) check(`★ 不併：${g.join('／')}`, new Set(g.map(O.companyKey)).size === g.length, g.map(O.companyKey).join('|'));
  for (const p of ['個人', '無', '自由業', '-', 'N/A', ' ', '學生']) check(`　 佔位詞「${p}」不分組`, O.companyKey(p) === '', O.companyKey(p));
  const v = O.vendors([
    item('1', { company: '示範科技股份有限公司', created_at: T(1), updated_at: T(20), status: 'won', owner_name: '甲' }),
    item('2', { company: '示範科技', created_at: T(9), updated_at: T(9), status: 'contacted', owner_name: '乙' }),
    item('3', { company: '示範科技', created_at: T(12), status: 'spam' }),
    item('4', { company: '個人', created_at: T(2), updated_at: '' }),
    item('5', { company: '個人', created_at: T(3), updated_at: T(3) }),
    item('6', { company: 'constructor' }),
  ]);
  check('★ 佔位詞各自一列、特殊字串當公司名不會壞', v.length === 4, v.map((x) => x.name));
  const d = v.find((x) => x.name === '示範科技');
  check('★ 一家一列：最新看建立時間、最近更新看更新時間、無效不算', d && d.total === 2 && d.open === 1 && d.latest === 'contacted' && d.updated === T(20) && d.aliases.join() === '示範科技股份有限公司' && d.owners.join() === '乙,甲', JSON.stringify(d));
  check('　 沒有更新時間就用建立時間', v.find((x) => x.items[0].id === '4')?.updated === T(2));
  check('　 搜尋認全半形、臺台、別名', O.searchVendors(v, '股份').length === 1 && O.searchVendors(v, 'ＣＯＮＳＴ').length === 1 && O.searchVendors(v, '').length === 4);
}

console.log('\n── 四、畫面 ──');
{
  const html = read('public/b2b.html');
  // 批次 225：總覽併進洽案管理（原收件匣），廠商名單改叫客戶名單；洽案管理仍是第一個與預設
  check('★ 洽案管理是第一個與預設分頁，客戶名單第二', /TABS = \[\['inbox', '洽案管理'\], \['clients', '客戶名單'\]/.test(html) && /await go\(START_TAB \|\| 'inbox'\);/.test(html));
  check('　 逾期可以篩選', html.includes('<option value="overdue">已過期限</option>') && html.includes("FILTER === 'overdue' ? q.overdue"));
  const block = html.slice(html.indexOf('/* ── 客戶名單'), html.indexOf('/* ── 成員（管理員）'));
  // 批次 226：客戶名單長成一家一頁，其他動作的限制由 test-batch226 把關；清單本身仍只讀摘要
  check('★ 客戶名單清單只讀摘要：b2b_list ＋ b2b_clients', block.length > 500 && /Promise\.all\(\[call\('GET', 'b2b_list'\), call\('GET', 'b2b_clients'\)\]\)/.test(block));
  check('　 單筆只在人點了之後才開（openFromList 只掛在點擊事件）', !/for \(|forEach\(\(q\) => openInquiry/.test(block));
}

console.log(`\n${fail ? '❌' : '✅'} 批次 217 測試：${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
