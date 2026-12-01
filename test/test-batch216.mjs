// 批次 216：編輯頁「一步步帶我」。
//   一、LINE 那套引導一字不動
//   二、webGuide：只給草稿、缺哪幾步
//   三、知識庫分小節：照範本的才拆、拆了組回去一字不差、不照範本的不准寫
//   四、後端：一題只寫那一題、不會自動發布、沒邀請函照樣 409
//   五、畫面的接法
import { register } from 'node:module';
register('./loader-82.mjs', import.meta.url);

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.join(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

process.env.ADMIN_PASSWORD = 'pw';
process.env.ANTHROPIC_API_KEY = 'x';
process.env.GOOGLE_SPREADSHEET_ID = 'sheet';

const { book, reset } = await import('./fakes-sheets82.mjs');
const G = await import('../lib/event-guide.js');
const { KB_TEMPLATE, BUSINESS_KB_TEMPLATE } = await import('../lib/kb-template.js');
await import('../public/edit-wizard-core.js');
const C = globalThis.EditWizardCore;

let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log(`✅ ${label}`); }
  else { fail++; console.log(`❌ ${label}${detail !== undefined ? '\n   ' + String(detail).slice(0, 400) : ''}`); }
}
const inDays = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
const TODAY = inDays(0);
const row = (o = {}) => [
  o.id || 'e1', o.name || '新技術發表會', '#0F9E7A', o.kb ?? KB_TEMPLATE, o.status || 'draft', o.date ?? '', o.chips || '', o.images || '', o.greeting || '', '工研院',
  o.code || 'cc', o.time || '', o.venue || '', o.type ?? '記者會', o.contact || '', o.contacts || '', o.invite || '', o.inviteChips || ''
];

console.log('\n── 一、LINE 引導不變 ──');
{
  check('★ GUIDE_ORDER 照舊', G.GUIDE_ORDER.join() === 'date,invite,venue,contact');
  const s = G.GUIDE_ORDER.map((k) => G.guideQuestion(k, 'X')).join('|') + G.inviteConfirmText({ eventName: 'X', before: '舊'.repeat(30), after: '新'.repeat(900) });
  const h = crypto.createHash('sha256').update(s).digest('hex');
  check('★ LINE 的問句與邀請函確認訊息逐字不變', h === '31776db39a0db4fb8e7f3fb9f19c77c6f6cf8ce7bd426fd5e6f18012854f2d41', h);
}

console.log('\n── 二、webGuide ──');
{
  const g = G.webGuide(row(), TODAY);
  check('★ 草稿空白場：六步、缺日期邀請函活動資料地點聯絡人', g.available && g.steps.join() === 'type,date,invite,kb,venue,contact' && g.missing.join() === 'date,invite,kb,venue,contact', JSON.stringify(g));
  for (const status of ['active', 'ended', 'archived']) check(`★ ${status} 場次不給精靈`, G.webGuide(row({ status }), TODAY).available === false);
  check('　 舊資料狀態空白＝公開場，不給精靈', G.webGuide([...row().slice(0, 4), '', ...row().slice(5)], TODAY).available === false);
  const done = G.webGuide(row({ date: inDays(3), invite: '誠摯邀請媒體朋友蒞臨採訪。', kb: '【新聞稿全文】\n今天發表。', venue: '中興院區', contact: '王小明' }), TODAY);
  check('★ 都填好的草稿：沒有缺的步驟、沒有發布缺項', done.missing.length === 0 && done.blockers.length === 0, JSON.stringify(done));
  check('　 常問但沒寫的列得出來', ['議程', '受訪者／發言人', '貴賓'].every((x) => done.kb_missing.includes(x)), done.kb_missing);
  check('　 當天之後不再要邀請函', !G.webGuide(row({ date: TODAY }), TODAY).missing.includes('invite'));
  const b = G.webGuide(row({ type: '技術媒合會', kb: BUSINESS_KB_TEMPLATE }), TODAY);
  check('★ 企業場三步：類型、內容、聯絡窗口', b.business && b.steps.join() === 'type,kb,contact' && b.missing.join() === 'kb,contact', JSON.stringify(b));
}

console.log('\n── 三、知識庫分小節 ──');
const split = (kb) => C.splitKb(kb, KB_TEMPLATE, { freeHeading: '新聞稿全文' });
const bsplit = (kb) => C.splitKb(kb, BUSINESS_KB_TEMPLATE, { otherBlanks: [KB_TEMPLATE] });
{
  for (const [label, kb] of [['整格空白', ''], ['原封不動的範本', KB_TEMPLATE], ['範本（頭尾多空白）', '\n' + KB_TEMPLATE + '\n\n']]) {
    const r = split(kb);
    check(`★ ${label} → 當空的、可分欄`, r?.blank === true && r.sections.length === 13, JSON.stringify(r)?.slice(0, 200));
  }
  const r = split('');
  const set = (title, body) => { r.sections.find((s) => s.title === title).body = body; };
  set('新聞稿全文', '【工研院訊】工研院今天發表。\n\n第二段。');
  set('活動議程', '- 10:00　開場');
  const out = C.composeKb(r.sections);
  const asForm = KB_TEMPLATE.replace('- 時間　項目：', '- 10:00　開場').replace('【新聞稿全文】\n', '【新聞稿全文】\n【工研院訊】工研院今天發表。\n\n第二段。\n').trim();
  check('★ 空白知識庫分小節存出來＝在完整表單照範本填的結果', out === asForm, JSON.stringify([out.slice(0, 260), asForm.slice(0, 260)]));
  const again = split(out);
  check('★ 往返一字不少（含新聞稿裡的【工研院訊】）', again && !again.blank && C.composeKb(again.sections) === out);
  const lead = KB_TEMPLATE.replace('【合作廠商】\n', '【合作廠商】\n\n\n').trim();
  check('　 小節開頭有空行也往返一致', C.composeKb(split(lead).sections) === lead);

  const refuse = [
    ['只有禁發提醒的標題', '【本稿禁發至 10/28 上午 10 時】'],
    ['自己的格式', '工研院今天發表新技術。'],
    ['範本前面多一段', '禁發中\n' + KB_TEMPLATE],
    ['多一個自訂標題', KB_TEMPLATE.replace('【合作廠商】', '【口徑外的問題】\n不評論。\n\n【合作廠商】')],
    ['少一個標題', KB_TEMPLATE.replace('【素材連結】\n', '')],
    ['標題順序不同', KB_TEMPLATE.replace('【活動名稱】', '【暫】').replace('【素材連結】', '【活動名稱】').replace('【暫】', '【素材連結】')],
    ['標題同一行接字', KB_TEMPLATE.replace('【活動名稱】', '【活動名稱】工研院發表會')],
    ['Windows 換行', KB_TEMPLATE.replace(/\n/g, '\r\n') + 'x'],
    ['新聞稿裡又出現範本標題', KB_TEMPLATE.replace('【新聞稿全文】\n', '【新聞稿全文】\n【活動名稱】\n')],
    ['只有自訂的空標籤', '主講人：\n地點：'],
  ];
  for (const [label, kb] of refuse) check(`★ ${label} → 不拆（不寫知識庫欄）`, split(kb) === null, JSON.stringify(split(kb))?.slice(0, 200));

  check('★ 企業場：空白、企業範本、舊新聞範本都當空的', [ '', BUSINESS_KB_TEMPLATE, KB_TEMPLATE ].every((k) => bsplit(k)?.blank && bsplit(k).sections.length === 3));
  const biz = '【技術介紹】\n低溫製程。\n\n【技轉與合作規範】\n\n【目前技術進度】\n試量產。';
  check('★ 企業場：照三段寫的往返一字不差', C.composeKb(bsplit(biz).sections) === biz);
  check('★ 企業場：有其他小節或前言 → 不拆', bsplit(biz + '\n\n【補充】\nx') === null && bsplit('前言\n' + biz) === null);

  check('　 沒改的欄位不送（換行格式與頭尾空白不算改）', Object.keys(C.changedFields({ venue: 'A\nB' }, { venue: ' A\r\nB ' })).length === 0);
  check('　 清空算改了', C.changedFields({ venue: 'A' }, { venue: '' }).venue === '');
  check('★ 別人剛改過同一欄 → 認得出來', C.conflicts({ venue: 'A' }, { venue: 'B' }, { venue: 'C' }).join() === 'venue');
  check('　 別人改成跟我一樣的值 → 不算衝突', C.conflicts({ venue: 'A' }, { venue: 'C' }, { venue: 'C' }).length === 0);
}

console.log('\n── 四、後端 ──');
function fakeRes() {
  const r = { statusCode: 200, headers: {}, body: undefined };
  r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; return r; };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (o) => { r.body = o; return r; };
  r.send = r.json; r.end = () => r;
  return r;
}
const events = (await import('../api/events.js')).default;
const call = async (method, data) => {
  const r = fakeRes();
  await events({ method, query: method === 'GET' ? data : {}, body: method === 'GET' ? {} : data, headers: {} }, r);
  return r;
};
const rowOf = (id) => book.events.find((r) => r[0] === id) || [];
{
  reset();
  book.events = [['id'], row({ id: 'd1', code: 'c1', date: inDays(3), chips: '一題？', images: 'https://x/a.jpg', greeting: '您好', contacts: '稿｜王｜1', inviteChips: '時間？', time: '10:00' })];
  let r = await call('GET', { action: 'get_edit', id: 'd1', code: 'c1' });
  const keys = ['id', 'name', 'color', 'knowledge_base', 'status', 'created_at', 'event_date', 'chips', 'images', 'greeting', 'organizer', 'event_time', 'venue', 'event_type', 'press_contact', 'contacts', 'invite_letter', 'invite_letter_chips', 'guide'];
  check('★ get_edit 只多一個 guide，原有欄位照舊、不含編輯碼', Object.keys(r.body).join() === keys.join() && !JSON.stringify(r.body).includes('"c1"'), Object.keys(r.body));
  r = await call('GET', { action: 'get_edit', id: 'd1', code: 'wrong' });
  check('　 編輯碼錯：401、沒有 guide', r.statusCode === 401 && !r.body.guide);

  const fields = [['event_type', 13, '發表會'], ['venue', 12, '中興院區 51 館'], ['press_contact', 14, '王小明 03-1'], ['invite_letter', 16, '誠摯邀請媒體朋友蒞臨採訪。'], ['knowledge_base', 3, '【新聞稿全文】\n今天發表。']];
  for (const [field, col, value] of fields) {
    const before = [...rowOf('d1')];
    r = await call('POST', { action: 'update_edit', id: 'd1', code: 'c1', [field]: value });
    const after = rowOf('d1');
    const others = before.map((v, i) => (i === col ? null : String(v) === String(after[i]) ? null : i)).filter((i) => i !== null);
    check(`★ 只送 ${field}：寫到對的欄、其他 17 欄不動`, r.statusCode === 200 && after[col] === value && others.length === 0, JSON.stringify({ others, body: r.body }));
  }
  check('★ 存了五題之後還是草稿（不自動發布）', rowOf('d1')[4] === 'draft');
  r = await call('POST', { action: 'update_edit', id: 'd1', code: 'c1', invite_letter: '' });
  r = await call('POST', { action: 'update_edit', id: 'd1', code: 'c1', status: 'active' });
  check('★ 只送 status 發布：沒邀請函照樣 409、沒寫入', r.statusCode === 409 && r.body.code === 'pre_event_no_invite' && rowOf('d1')[4] === 'draft', JSON.stringify(r.body));
  const before = [...rowOf('d1')];
  r = await call('POST', { action: 'update_edit', id: 'd1', code: 'c1', status: 'active', ack_no_invite: true });
  check('★ 確認後發布：只有狀態變了', r.statusCode === 200 && rowOf('d1')[4] === 'active' && before.every((v, i) => i === 4 || String(v) === String(rowOf('d1')[i])), rowOf('d1'));
}

console.log('\n── 五、畫面 ──');
{
  const html = read('public/edit.html'), js = read('public/edit-wizard.js');
  check('★ 頁面載入兩支精靈程式（在主程式之前）', html.indexOf('/edit-wizard-core.js') > 0 && html.indexOf('/edit-wizard.js') < html.indexOf('const params = new URLSearchParams'));
  check('★ 精靈的範本跟系統一致', js.includes(`const BIZ_TEMPLATE = '${BUSINESS_KB_TEMPLATE.replace(/\n/g, '\\n')}';`));
  check('★ 精靈只有發布會送 status', (js.match(/status: 'active'/g) || []).length === 2 && /post\(ack \? \{ status: 'active', ack_no_invite: true \} : \{ status: 'active' \}\)/.test(js) && !/fields: \[[^\]]*'status'/.test(js));
  check('　 「沒有邀請函」的確認不記住', !/inviteAcked/.test(js));
  check('　 完整表單的存檔流程還在', /async function save\(ack = false\)/.test(html) && /ack_no_invite: ack \|\| inviteAcked/.test(html));
  const full = read('public/edit.html').match(/id="input-[a-z-]+"/g) || [];
  check('　 完整表單欄位 id 都還在', full.length >= 16, full.length);
}

console.log(`\n${fail ? '❌' : '✅'} 批次 216 測試：${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
