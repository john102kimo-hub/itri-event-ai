// 批次 226：客戶名單（名片、筆記、會談紀錄、相關資料提醒）。
//   一、資料只進業發處那本的新分頁；記者會那本一個字沒動
//   二、權限：業務窗口只看自己建的、或掛在自己承辦洽案上的；寫入也要看得到那一筆
//   三、會談紀錄：機敏、不收錄音檔、存放標籤不准貼路徑網址
//   四、名片辨識：照片不存、草稿過繁體、拒答與失敗
//   五、相關資料提醒：程式比對、只回數字
//   六、畫面
import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';
register('./loader-reg.mjs', import.meta.url);

process.env.ADMIN_PASSWORD = 'pw';
process.env.GOOGLE_SPREADSHEET_ID = 'MAIN';
process.env.B2B_SPREADSHEET_ID = 'B2B';
process.env.ANTHROPIC_API_KEY = 'main-key';
process.env.ANTHROPIC_API_KEY_BUSINESS = 'biz-key';

const S = await import('./fakes-sheets82.mjs');
const B = await import('../lib/b2b.js');
const C = await import('../lib/b2b-clients.js');
const BA = await import('../lib/b2b-api.js');
const events = (await import('../api/events.js')).default;
await import('../public/b2b-overview.js');

const ROOT = path.join(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log(`✅ ${label}`); }
  else { fail++; console.log(`❌ ${label}${detail !== undefined ? '\n   ' + String(detail).slice(0, 500) : ''}`); }
}

// ── 假的模型 ──
const calls = [];
let next = null;
const cardReply = (o) => ({ stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: 5 }, content: [{ type: 'text', text: JSON.stringify(o) }] });
globalThis.fetch = async (url, opts) => {
  calls.push({ url: String(url), body: JSON.parse(opts.body), key: opts.headers['x-api-key'] });
  const r = next ?? cardReply({ name: '林小华', outlet: '示範精密机械股份有限公司', title: '研发处 经理', email: 'lin@example.com', phone: '0912-000-111' }); // zhtw-ok（模型回簡體，驗證出口轉換）
  const status = r.httpStatus || 200;
  return { ok: status < 400, status, headers: new Headers(), json: async () => r, clone() { return this; } };
};

function res() {
  const r = { statusCode: 200, headers: {} };
  r.setHeader = (k, v) => (r.headers[k.toLowerCase()] = v, r);
  r.status = (c) => (r.statusCode = c, r);
  r.json = (o) => (r.body = o, r);
  r.end = () => r;
  return r;
}
const hdr = (who) => (who === 'admin' ? { 'x-admin-password': 'pw' } : { 'x-b2b-key': who });
const get = async (who, action, q = {}) => { const r = res(); await events({ method: 'GET', headers: hdr(who), query: { action, ...q }, socket: {} }, r); return r; };
const post = async (who, body) => { const r = res(); await events({ method: 'POST', headers: hdr(who), body, query: {}, socket: {} }, r); return r; };
const audits = () => S.books.B2B?.b2b_audit || [];

S.reset(); B.resetB2BState(); C.resetClientsState(); BA.resetB2BRateLimit();
const ADMIN = { admin: true, member: { id: 'admin', name: '系統管理員', role: 'admin' } };
const keyOf = (link) => decodeURIComponent(link.split('#k=')[1]);
const m1 = await B.saveMember(ADMIN, { name: '王業務', role: 'bd' });
const m2 = await B.saveMember(ADMIN, { name: '李業務', role: 'bd' });
const K1 = keyOf(m1.link), K2 = keyOf(m2.link);
const A1 = { admin: false, member: m1.member }, A2 = { admin: false, member: m2.member };
const mk = (actor, company, topic, owner) => B.createInquiryByStaff(actor, { company, name: '聯絡人', email: 'c@example.com', need: '想談技術合作', topic, contact_ok: true, owner });
const q1 = (await mk(A1, '示範精密股份有限公司', '半導體')).id;   // 王業務承辦
const q2 = (await mk(A2, '示範精密', '半導體')).id;                // 李業務承辦（同一家公司）
const q3 = (await mk(A2, '範例光電', '半導體')).id;                // 李業務承辦（同領域別家）
const mainBefore = JSON.stringify(S.book);

console.log("\n── 零、剛上線：兩個新分頁還不存在就先被讀 ──");
{
  // 真的 Sheets 讀不存在的分頁會丟錯；客戶名單清單是 Promise.all，一支壞整頁壞
  S.ctl.strictTabs = true;
  const fresh = !S.books.B2B.b2b_contacts && !S.books.B2B.b2b_notes;
  const idx = await get(K1, "b2b_clients");
  const rel = await get(K1, "b2b_related", { id: q1 });
  const page = await get(K1, "b2b_client", { key: C.companyKey("示範精密") });
  check("★ 新分頁還沒建：清單、相關資料提醒、客戶頁都照常回（讀之前先建分頁）",
    fresh && idx.statusCode === 200 && idx.body.clients.length === 0 && rel.statusCode === 200 && rel.body.same.total === 0 && page.statusCode === 200 && page.body.contacts.length === 0,
    JSON.stringify([fresh, idx.body, rel.body, page.statusCode]));
  check("　 建出來的只有表頭，沒有資料列", S.books.B2B.b2b_contacts?.length === 1 && S.books.B2B.b2b_notes?.length === 1);
}

console.log('\n── 一、資料放在哪 ──');
{
  const r = await post(K1, { action: 'b2b_note_save', inquiry_id: q1, kind: 'note', body: '客戶在意散熱模組的導入時程' });
  check('★ 寫筆記成功', r.statusCode === 200 && r.body.ok, JSON.stringify(r.body));
  check('★ 新分頁 b2b_contacts、b2b_notes 建在業發處那本，表頭照規格', S.books.B2B.b2b_notes?.[0]?.join() === C.NOTE_HEADERS.join() && S.books.B2B.b2b_contacts?.[0]?.join() === C.CONTACT_HEADERS.join());
  check('　 會談紀錄沒有任何放錄音檔的欄位（只有存放位置與短標籤）', !C.NOTE_HEADERS.some((h) => /audio|file|url|blob/i.test(h)));
  check('★ 既有分頁的表頭沒動', S.books.B2B.b2b_inquiries[0].join() === B.B2B_HEADERS.b2b_inquiries.join() && S.books.B2B.b2b_members[0].join() === B.B2B_HEADERS.b2b_members.join());
  check('★ 記者會那本一個字沒動', JSON.stringify(S.book) === mainBefore);
}

console.log('\n── 二、權限 ──');
{
  let r = await post(K1, { action: 'b2b_note_save', inquiry_id: q2, kind: 'note', body: '掛到別人的洽案' });
  check('★ 業務窗口不能把紀錄掛到看不到的洽案（404）', r.statusCode === 404, JSON.stringify(r.body));
  r = await post(K1, { action: 'b2b_contact_save', inquiry_id: q1, company: '亂填的公司', name: '林小華', email: 'lin@example.com', consent_ok: true });
  const row = S.books.B2B.b2b_contacts.at(-1);
  check('★ 掛在洽案上的紀錄，公司從那一筆讀（不信用戶端）', r.statusCode === 200 && row[C.CONTACT_HEADERS.indexOf('company')] === '示範精密股份有限公司', JSON.stringify(row));
  r = await post(K1, { action: 'b2b_contact_save', inquiry_id: q1, name: '某人', email: 'x@example.com' });
  check('　 沒勾「對方同意聯絡」不能存名片', r.statusCode === 400 && r.body.field === 'consent_ok');
  await post(K2, { action: 'b2b_note_save', inquiry_id: q2, kind: 'note', body: '李業務自己的筆記' });
  const key = C.companyKey('示範精密');
  const p1 = await get(K1, 'b2b_client', { key });
  check('★ 業務窗口看客戶頁：只看到自己承辦的洽案與紀錄（同公司、別人承辦的看不到）',
    p1.statusCode === 200 && p1.body.inquiries.map((q) => q.id).join() === q1 && p1.body.notes.length === 1 && !JSON.stringify(p1.body).includes('李業務自己的筆記'), JSON.stringify(p1.body));
  const pa = await get('admin', 'b2b_client', { key });
  check('★ 管理員看得到全部', pa.body.inquiries.length === 2 && pa.body.notes.length === 2 && pa.body.contacts.length === 1);
  check('★ 看客戶頁記稽核；清單不記', audits().some((a) => a[2] === 'view_client' && a[3] === key));
  const before = audits().length;
  const idx = await get(K1, 'b2b_clients');
  check('　 公司清單只有公司名稱與數字，不記稽核', idx.statusCode === 200 && audits().length === before && !/c@example|lin@example|林小華/.test(JSON.stringify(idx.body)), JSON.stringify(idx.body));
  r = await get(K1, 'b2b_client', { key: '' });
  check('　 空的客戶鍵不接受', r.statusCode === 400);
  // 佔位公司名不併在一起
  await post(K1, { action: 'b2b_note_save', company: '個人', kind: 'note', body: '甲的筆記' });
  await post(K1, { action: 'b2b_note_save', company: '個人', kind: 'note', body: '乙的筆記' });
  const personal = (await get(K1, 'b2b_clients')).body.clients.filter((c) => c.company === '個人');
  check('★ 「個人」這種佔位公司名各自一列，不會併成同一家', personal.length === 2 && personal.every((c) => c.key.startsWith('#')), JSON.stringify(personal));
}

console.log('\n── 三、會談紀錄 ──');
{
  const base = { action: 'b2b_note_save', inquiry_id: q1, kind: 'meeting', meet_date: '2026-12-05', attendees: '王業務、林經理', body: '客戶希望明年 Q2 試產' };
  let r = await post(K1, { ...base, recording_place: '雲端硬碟' });
  check('★ 錄音存放位置只能選地端／個人電腦／未保存', r.statusCode === 400 && r.body.field === 'recording_place');
  for (const bad of ['\\\\fileserver\\業務\\錄音', 'D:\\錄音\\1205.m4a', 'https://drive.example.com/x', '/home/wang/rec', 'nas.itri.local']) {
    r = await post(K1, { ...base, recording_place: '地端', recording_label: bad });
    check(`　 標籤不准貼路徑或網址：${bad}`, r.statusCode === 400 && r.body.field === 'recording_label');
  }
  r = await post(K1, { ...base, recording_place: '個人電腦', recording_label: '王業務的筆電' });
  const row = S.books.B2B.b2b_notes.at(-1);
  check('★ 會談紀錄存好、標成機敏', r.statusCode === 200 && row[C.NOTE_HEADERS.indexOf('sensitive')] === '1' && row[C.NOTE_HEADERS.indexOf('kind')] === 'meeting');
  r = await post(K1, { action: 'b2b_note_save', inquiry_id: q1, kind: 'meeting', body: '沒有日期', recording_place: '未保存' });
  check('　 會談紀錄要有日期', r.statusCode === 400 && r.body.field === 'meet_date');
  // 管理員在王業務承辦的洽案上記一筆會談：王業務只看到「有一筆」，看不到內容
  await C.saveNote(ADMIN, { ...base, body: '管理員記的機敏內容', recording_place: '地端', recording_label: '' });
  const p = await get(K1, 'b2b_client', { key: C.companyKey('示範精密') });
  const hidden = p.body.notes.find((n) => n.hidden);
  check('★ 別人記的會談紀錄：看得到有這一筆，內容與與會者不給', hidden && hidden.body === '' && hidden.attendees === '' && !JSON.stringify(p.body).includes('管理員記的機敏內容'), JSON.stringify(p.body.notes));
}

console.log('\n── 四、名片辨識 ──');
{
  const png = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200)]).toString('base64');
  const auditBefore = audits().length;
  let r = await post(K1, { action: 'b2b_card_scan', image: png });
  const sent = calls.at(-1);
  check('★ 讀出草稿，姓名、公司、職稱轉成繁體', r.statusCode === 200 && r.body.card.name === '林小華' && r.body.card.company === '示範精密機械股份有限公司' && r.body.card.title === '研發處 經理', JSON.stringify(r.body));
  check('★ 用企業名片的提示詞（不是記者名片），用業發處那把金鑰', sent.body.system === C.BUSINESS_CARD_SYSTEM && !/記者/.test(sent.body.system) && sent.key === 'biz-key');
  check('★ 照片不存進任何分頁、不進稽核；只讀不寫（名片要人按確認才存）',
    !JSON.stringify(S.books).includes(png.slice(30, 90)) && audits().length === auditBefore + 1 && audits().at(-1)[2] === 'card_scan' && !/林小華|lin@/.test(audits().at(-1).join()));
  next = { stop_reason: 'refusal', usage: {}, content: [] };
  r = await post(K1, { action: 'b2b_card_scan', image: png });
  check('　 模型拒答：422、給人看得懂的話', r.statusCode === 422 && /手動填寫/.test(r.body.error));
  next = { httpStatus: 529, error: { message: 'overloaded' } };
  r = await post(K1, { action: 'b2b_card_scan', image: png });
  check('　 模型叫不動：502', r.statusCode === 502);
  next = null;
  r = await post(K1, { action: 'b2b_card_scan', image: 'data:application/pdf;base64,JVBERi0xLjQK' });
  check('　 不是照片：400，不叫模型', r.statusCode === 400);
  // 手機縮到 1600px、JPEG 0.85 的名片照約 300KB～1MB（base64 後更大）：不能被哪一層的長度上限擋掉
  const big = "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(800_000, 7)]).toString("base64");
  r = await post(K1, { action: "b2b_card_scan", image: big });
  check("★ 約 800KB 的照片照常送去讀（base64 約 1.07MB）", r.statusCode === 200 && calls.at(-1).body.messages[0].content.some((c) => c.type === "image" && c.source.data.length > 1_000_000), JSON.stringify(r.body).slice(0, 200));
}

console.log('\n── 五、相關資料提醒 ──');
{
  const callsBefore = calls.length;
  const r = await get(K1, 'b2b_related', { id: q1 });
  check('★ 這家：算的是看得到的（自己的筆記、名片、會談），不呼叫模型', r.statusCode === 200 && r.body.same.notes >= 1 && r.body.same.contacts === 1 && r.body.same.meetings >= 1 && calls.length === callsBefore, JSON.stringify(r.body));
  check('　 別人承辦的同公司洽案不算進來', r.body.same.inquiries === 0);
  const ra = await get('admin', 'b2b_related', { id: q1 });
  check('★ 管理員：同公司另一筆洽案、同領域別家都算到', ra.body.same.inquiries === 1 && ra.body.field.inquiries === 1, JSON.stringify(ra.body));
  check('★ 只回數字：沒有別家公司名稱、沒有聯絡方式與內容', !/範例光電|c@example|lin@example|散熱模組|試產/.test(JSON.stringify(ra.body)));
  const r2 = await get(K1, 'b2b_related', { id: q3 });
  check('　 看不到的洽案問不到', r2.statusCode === 404);
}

console.log('\n── 六、拿掉記錯的紀錄 ──');
{
  const id = S.books.B2B.b2b_contacts.at(-1)[0];
  let r = await post(K1, { action: 'b2b_record_remove', id });
  check('★ 業務窗口不能拿掉', r.statusCode === 403);
  r = await post('admin', { action: 'b2b_record_remove', id });
  const row = S.books.B2B.b2b_contacts.find((x) => x[0] === id);
  check('★ 管理員拿掉＝標成 removed（列還在、稽核留得住），之後看不到', r.statusCode === 200 && row[4] === 'removed' && audits().some((a) => a[2] === 'record_remove' && a[3] === id)
    && !(await get('admin', 'b2b_client', { key: C.companyKey('示範精密') })).body.contacts.some((c) => c.id === id));
}

console.log('\n── 七、公司名稱正規化兩邊一致 ──');
{
  const names = ['示範科技股份有限公司', '示範科技', '臺灣精密', 'ＡＢＣ Co., Ltd.', 'Zinc', 'Acme Inc.', '個人', '台灣', '科技公司', '', 'x'];
  check('★ lib/b2b-clients.js 與 public/b2b-overview.js 的 companyKey 一致', names.every((n) => C.companyKey(n) === globalThis.B2BOverview.companyKey(n)), names.map((n) => `${n}:${C.companyKey(n)}/${globalThis.B2BOverview.companyKey(n)}`).join(' '));
}

console.log('\n── 八、畫面 ──');
{
  const html = read('public/b2b.html');
  const block = html.slice(html.indexOf('/* ── 客戶名單'), html.indexOf('/* ── 成員（管理員）'));
  check('★ 客戶名單清單只呼叫 b2b_list 與 b2b_clients；客戶頁（b2b_client）只在點了之後才開',
    [...block.matchAll(/call\('(?:GET|POST)', '(\w+)'/g)].every((m) => ['b2b_list', 'b2b_clients', 'b2b_client', 'b2b_customer_page', 'b2b_card_scan', 'b2b_contact_save', 'b2b_note_save', 'b2b_record_remove'].includes(m[1]))
    && /async function openClient/.test(block) && !/renderClients[\s\S]{0,2000}await call\('GET', 'b2b_client'/.test(block.slice(0, block.indexOf('async function openClient'))));
  check('★ 應對訓練：只查既有的專屬問答頁（不帶 create），帶 persona=client', /call\('POST', 'b2b_customer_page', \{ id: [^}]*\}\)/.test(block) && !/b2b_customer_page[^\n]*create/.test(block) && /persona=client/.test(block));
  check('★ 會談紀錄表單沒有檔案上傳', !/type="file"[^>]*(audio|錄音)|accept="audio/.test(html) && /recording_place/.test(block));
  check('　 名片照片先縮到 1600px 再上傳', /1600 \/ Math\.max/.test(html));
  check('　 外部來的字（公司、姓名、筆記）都過 esc() 或 textContent', !/\$\{(c|n|p)\.(name|body|company|title|email|attendees)\}/.test(block));
  // 整合：共用側欄（批次 223 的 /admin-nav.js）
  const bootFn = html.slice(html.indexOf('async function boot()'), html.indexOf('function showLogin'));
  check('★ 共用側欄：b2b_me 驗過才畫；個人連結＝sales、後台密碼＝admin；登出清個人連結',
    html.includes('<script src="/admin-nav.js"></script>') && bootFn.indexOf('MiaNav.render') > bootFn.indexOf("call('GET', 'b2b_me')")
    && bootFn.includes("role: store.get('itri_b2b_key') ? 'sales' : 'admin'") && bootFn.includes('MiaNav.onLogout = logout')
    && html.includes("function logout() { store.del('itri_b2b_key')"));
  check('　 側欄連到 /b2b#t=clients：同一頁的 hashchange 讀得懂 #t=，切分頁時更新側欄',
    bootFn.includes("new URLSearchParams(location.hash.slice(1)).get('t')") && html.includes('MiaNav.setActive(NAV_PAGE[tab]'));
  check('★ 洽案詳情有相關資料提醒（b2b_related）', /call\('GET', 'b2b_related'/.test(html));
}

console.log(`\n${fail ? '❌' : '✅'} 批次 226 測試：${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
