// 批次 229 接線：後台可編輯的回答通則，真的有進到米亞的 prompt
//   一、LINE（真的 api/line.js，只有 Sheets／LINE／模型是假的）：記者場帶「共通＋媒體」、企業場帶「共通＋業務」，互不混用
//   二、網頁問答（真的 api/chat.js）：同上；企業場也帶機構一般資料（使用規則換成對客戶的講法），
//       模型自己另起一行寫的「以上是工研院一般公開資料…」出處行會被拿掉；記者場網頁問答自批次 236 起也帶（細節在 test-batch236）
//   三、通則全空：prompt 裡沒有通則那一塊
import { register } from 'node:module';
import { createHmac } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; process.stdout.write(`✅ ${label}\n`); }
  else { fail++; process.stdout.write(`❌ ${label}${detail !== undefined ? '\n   ' + String(detail).slice(0, 800) : ''}\n`); }
}

const RULE_HEAD = '公關同仁訂定的回答通則';
const RULES = [['common', '共通甲：問地址一律附官網連結。'], ['media', '媒體乙：記者問時程只講新聞稿寫的。'], ['business', '業務丙：客戶問報價請洽業務窗口。']];

// 兩套假 Sheets 不能在同一個行程裡混用（loader 不同），網頁問答那一半用子行程跑
if (process.argv[2] === '--chat') {
  await chatPart();
} else {
  await linePart();
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--chat'], { encoding: 'utf8' });
  process.stdout.write(r.stdout || '');
  if (r.stderr) process.stdout.write(r.stderr);
  const m = /CHAT_RESULT (\d+) (\d+)/.exec(r.stdout || '');
  if (!m) { fail++; console.log('❌ 網頁問答子行程沒跑完'); }
  else { pass += +m[1]; fail += +m[2]; }
  console.log(`\n${fail ? '❌' : '✅'} 批次 229（通則接線）測試：${pass} 通過，${fail} 失敗`);
  process.exit(fail ? 1 : 0);
}

async function linePart() {
  register('./loader.mjs', import.meta.url);
  const { sent, state, reset, isoOffset } = await import('./fakes.mjs');
  process.env.LINE_CHANNEL_SECRET = 'testsecret';
  process.env.LINE_CHANNEL_ACCESS_TOKEN = 'testtoken';
  process.env.ANTHROPIC_API_KEY = 'test';
  process.env.GOOGLE_SPREADSHEET_ID = 'sheet';
  process.env.LINE_ADMIN_USER_ID = 'Uadmin';
  process.env.LINE_BASIC_ID = '@123abcde';
  const { invalidateRulesCache } = await import('../lib/answer-rules.js');
  const { invalidateOrgKbCache } = await import('../lib/org-kb.js');

  console.log('\n── 一、LINE ──');
  let handler, modSeq = 0, seq = 0;
  const fresh = async () => { invalidateRulesCache(); invalidateOrgKbCache(); handler = (await import(new URL(`../api/line.js?v=${++modSeq}`, import.meta.url).href)).default; };
  const res = { status() { return this; }, json() { return this; }, end() { return this; }, setHeader() { return this; }, send() { return this; } };
  function post(events) {
    const body = JSON.stringify({ events });
    const r = new EventEmitter(); r.method = 'POST';
    r.headers = { 'x-line-signature': createHmac('sha256', 'testsecret').update(Buffer.from(body)).digest('base64') };
    setImmediate(() => { r.emit('data', Buffer.from(body)); r.emit('end'); });
    return r;
  }
  async function dm(uid, text) {
    sent.length = 0;
    await handler(post([{ type: 'message', replyToken: 'rt' + (++seq), source: { type: 'user', userId: uid }, message: { type: 'text', id: 'm' + seq, text } }]), res);
    return sent.slice();
  }
  const ev = (id, name, kb, type, contact) =>
    [id, name, '#0F9E7A', kb, 'active', isoOffset(-1), '', '', '', '工研院', 'c-' + id, '10:00', '南港展覽館', type, contact, '', '', ''];
  const sysOf = (out) => { const a = out.find((s) => s.kind === 'answer'); return a ? (a.sysAll || a.sys || '') : null; };

  function seed(rules) {
    reset();
    state.answerRules = rules.map((r) => [...r]);
    state.events.push(ev('ev1', '四足機器人發表會', '【新聞稿全文】\n預計明年量產。', '記者會', '王小明 03-1111111'));
    state.events.push(ev('biz1', '客戶專屬技術說明會', '【技術介紹】\n低碳技術', '企業說明會', '業務窗口 02-1111111'));
    state.answerText = '好的。';
  }

  seed(RULES);
  await fresh();
  state.bindings.set('U1', { event_id: 'ev1', media_name: '中央社', note: '', bound_at: Date.now() });
  state.routeForce = () => ({ intent: 'qa', event_ids: ['ev1'], confidence: 'high' });
  const media = sysOf(await dm('U1', '四足機器人什麼時候量產？'));
  check('★ 記者場：prompt 帶「共通」＋「媒體」兩份通則', media !== null && media.includes(RULE_HEAD) && media.includes('共通甲') && media.includes('媒體乙'), media);
  check('　 記者場：不帶「業務」那份', media !== null && !media.includes('業務丙'));

  state.bindings.set('U2', { event_id: 'biz1', media_name: '客戶', note: '', bound_at: Date.now() });
  state.routeForce = () => ({ intent: 'other', event_ids: [], confidence: 'low' });
  const biz = sysOf(await dm('U2', '這套技術適合哪些產線？'));
  check('★ 企業場：prompt 帶「共通」＋「業務」兩份通則', biz !== null && biz.includes(RULE_HEAD) && biz.includes('共通甲') && biz.includes('業務丙'), biz);
  check('　 企業場：不帶「媒體」那份', biz !== null && !biz.includes('媒體乙'));

  // 企業場的機構資料：使用規則要換成對客戶的講法（不能叫客戶「向新聞聯絡人確認」）
  seed(RULES);
  state.orgKb = `${isoOffset(-400)}｜工研院總部在新竹縣竹東鎮。`;
  await fresh();
  state.bindings.set('U3', { event_id: 'biz1', media_name: '客戶', note: '', bound_at: Date.now() });
  state.routeForce = () => ({ intent: 'other', event_ids: [], confidence: 'low' });
  const bizOrg = sysOf(await dm('U3', '工研院在哪？'));
  check('★ 企業場的機構資料：過期條目要客戶「向業務窗口確認」，不是「向新聞聯絡人確認」',
    bizOrg !== null && bizOrg.includes('機構一般資料') && bizOrg.includes('提醒對方向業務窗口確認') && !bizOrg.includes('提醒記者向新聞聯絡人確認'), bizOrg);

  // 通則全空：prompt 裡沒有那一塊
  seed([]);
  await fresh();
  state.bindings.set('U4', { event_id: 'ev1', media_name: '中央社', note: '', bound_at: Date.now() });
  state.routeForce = () => ({ intent: 'qa', event_ids: ['ev1'], confidence: 'high' });
  const empty = sysOf(await dm('U4', '四足機器人什麼時候量產？'));
  check('★ 通則全空：prompt 裡沒有通則那一塊', empty !== null && !empty.includes(RULE_HEAD), empty);
}

async function chatPart() {
  register('./loader-82.mjs', import.meta.url);
  process.env.EVENTS_TABLE_TTL_MS = '0';
  process.env.ANTHROPIC_API_KEY = 'key-main';
  process.env.GOOGLE_SPREADSHEET_ID = 'sheet';
  process.env.LINE_ADMIN_USER_ID = 'Uadmin';
  process.env.LINE_CHANNEL_ACCESS_TOKEN = 'tok';
  delete process.env.ANTHROPIC_API_KEY_BUSINESS;
  delete process.env.ANSWER_GROUNDING;

  const { book } = await import('./fakes-sheets82.mjs');
  const { invalidateRulesCache } = await import('../lib/answer-rules.js');
  const { invalidateOrgKbCache } = await import('../lib/org-kb.js');
  const chat = (await import('../api/chat.js')).default;
  for (const k of ['log', 'warn', 'error']) console[k] = () => {};
  const say = (s) => process.stdout.write(s + '\n');
  say('\n── 二、網頁問答 ──');

  let plan = [], calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.startsWith('https://api.line.me/')) return new Response('{}', { status: 200 });
    if (!u.startsWith('https://api.anthropic.com/')) return realFetch(url, opts);
    calls.push(JSON.parse(opts.body));
    const text = plan.shift() ?? '好的。';
    return new Response(JSON.stringify({
      id: 'm', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'text', text }],
      stop_reason: 'end_turn', stop_details: null, usage: { input_tokens: 1, output_tokens: 1 }
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const row = (id, name, kb, extra = {}) => {
    const r = [id, name, '#0F9E7A', kb, 'active', '2026-09-24', '', '', '', '工研院', 'cc', '', '', '', '', '', '', ''];
    for (const [i, v] of Object.entries(extra)) r[i] = v;
    return r;
  };
  function seed(rules, org) {
    book.events = [['id'],
      row('ev', '四足機器人發表會', '【新聞稿】預計 2027 年量產。', { 14: '王小明 03-1111111' }),
      row('biz', '智慧製造技術說明會', '【技術說明】適用 CNC 產線。', { 13: '企業說明會', 14: '業務窗口 林小姐 03-5912345' })];
    book.qa_log = [['timestamp']];
    book.answer_rules = [['對象', '內容', '最後修改'], ...rules.map((r) => [...r])];
    book.org_kb = [['content'], [org || '']];
    invalidateRulesCache(); invalidateOrgKbCache();
  }
  let n = 0;
  async function ask(event, q, reply) {
    plan = reply ? [reply] : []; calls = []; n++;
    const res = { statusCode: 200, headers: {}, chunks: [], setHeader() { return res; }, status(c) { res.statusCode = c; return res; },
      json(o) { res.body = o; return res; }, write(x) { res.chunks.push(String(x)); return true; }, end() { return res; }, flushHeaders() {} };
    await chat({ method: 'POST', headers: { 'x-forwarded-for': `10.9.0.${n}` }, socket: {},
      body: { event_id: event, media_name: '測試', client_id: 'c' + n, stream: false, messages: [{ role: 'user', content: q }] } }, res);
    const sys = (calls[0]?.system || []).map((b) => b.text).join('\n');
    return { sys, reply: res.body?.reply ?? '', qa: (book.qa_log[book.qa_log.length - 1] || [])[5] || '' };
  }

  const ORG = '2026-11-01｜工研院總部在新竹縣竹東鎮。';
  seed(RULES, ORG);
  const m = await ask('ev', '什麼時候量產？');
  check('★ 網頁記者場：帶「共通」＋「媒體」，不帶「業務」', m.sys.includes(RULE_HEAD) && m.sys.includes('共通甲') && m.sys.includes('媒體乙') && !m.sys.includes('業務丙'), m.sys);
  check('　 網頁記者場：批次 236 起也帶機構資料，使用規則是對記者的講法', m.sys.includes('機構一般資料') && m.sys.includes('提醒記者向新聞聯絡人確認'), m.sys);

  const b = await ask('biz', '工研院在哪？', '工研院總部在新竹縣竹東鎮，這是工研院一般公開資料。\n（以上是工研院一般公開資料，更新日期 2026-11-01）');
  check('★ 網頁企業場：帶「共通」＋「業務」，不帶「媒體」', b.sys.includes('共通甲') && b.sys.includes('業務丙') && !b.sys.includes('媒體乙'), b.sys);
  check('★ 網頁企業場：帶機構一般資料，使用規則對客戶講「向業務窗口確認」',
    b.sys.includes('機構一般資料') && b.sys.includes('提醒對方向業務窗口確認') && !b.sys.includes('提醒記者向新聞聯絡人確認'), b.sys);
  const got = b.reply || b.qa;
  check('★ 網頁企業場：模型另起一行寫的出處／更新日期行被拿掉，正文那句保留',
    got.includes('總部在新竹縣竹東鎮') && !/以上是工研院一般公開資料，更新日期/.test(got), got);

  seed([], ORG);
  const e = await ask('ev', '什麼時候量產？');
  check('★ 網頁：通則全空 → prompt 裡沒有通則那一塊', e.sys.length > 0 && !e.sys.includes(RULE_HEAD), e.sys);

  say(`CHAT_RESULT ${pass} ${fail}`);
  process.exit(0);
}
