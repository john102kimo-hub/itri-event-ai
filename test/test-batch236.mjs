// 批次 236：記者網頁問答（api/chat.js 一般場）也帶機構資料，比照 LINE
//   一、LINE（真的 api/line.js）：活動前（有邀請函）帶機構資料、不帶新聞稿——網頁要跟它一樣
//   二、出處行串流過濾器：不管片段怎麼切，接起來都等於整段版 stripOrgSourceNote()
//   三、網頁問答（真的 api/chat.js）：一般場／活動前帶、敏感場不帶、企業場講法不變；串流與非串流都拿掉出處行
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

const ORG = '2026-11-01｜想參訪工研院，請洽公共事務窗口。';
const ORG_HEAD = '【機構一般資料】';
const NOTE = '（以上是工研院一般公開資料，更新日期 2026-11-01）';
const NEWS = '【新聞稿全文】\n機密新聞稿內容甲。';
const INVITE = '邀請函內容乙：歡迎出席。';

if (process.argv[2] === '--chat') {
  await chatPart();
} else {
  await linePart(); // 要先跑：它註冊假 Sheets 的 loader，之後 import 的 lib 才接得到
  await stripperPart();
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--chat'], { encoding: 'utf8' });
  process.stdout.write(r.stdout || '');
  if (r.stderr) process.stdout.write(r.stderr);
  const m = /CHAT_RESULT (\d+) (\d+)/.exec(r.stdout || '');
  if (!m) { fail++; console.log('❌ 網頁問答子行程沒跑完'); }
  else { pass += +m[1]; fail += +m[2]; }
  console.log(`\n${fail ? '❌' : '✅'} 批次 236（網頁問答帶機構資料）測試：${pass} 通過，${fail} 失敗`);
  process.exit(fail ? 1 : 0);
}

async function stripperPart() {
  const { stripOrgSourceNote, createOrgNoteStripper } = await import('../lib/org-kb.js');
  console.log('\n── 二、出處行串流過濾器 ──');
  const run = (parts) => { const f = createOrgNoteStripper(); return parts.map((p) => f.push(p)).join('') + f.flush(); };
  const split = (s, next) => { const out = []; for (let i = 0; i < s.length;) { const n = next(); out.push(s.slice(i, i + n)); i += n; } return out; };
  const pieces = ['工研院一般公開資料', '（以上是', '更新日期 2026-11-01）', '出處：', '超過半年沒更新，請確認', '正文很長'.repeat(7), '好的。', 'abc ', ' ', '  ', '\n', '\n', '\n', '\n\n\n', '\r\n'];
  let seed = 236;
  const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  let bad = null, cases = 0;
  for (let c = 0; c < 4000 && !bad; c++) {
    const text = Array.from({ length: rnd(12) }, () => pieces[rnd(pieces.length)]).join('');
    for (const next of [() => 1, () => 3, () => text.length || 1, () => 1 + rnd(30)]) {
      cases++;
      const got = run(split(text, next));
      if (got !== stripOrgSourceNote(text)) { bad = JSON.stringify({ text, got, want: stripOrgSourceNote(text) }); break; }
    }
  }
  check(`★ 隨機 ${cases} 種內容與切法：串流結果都等於整段版`, !bad, bad);
  check('　 出處行拆在兩個片段、又是最後一行沒換行 → 整行拿掉',
    run(['請洽窗口。\n（以上是工研院一般', '公開資料，更新日期 2026-11-01）']) === '請洽窗口。');
  const f = createOrgNoteStripper();
  const long = '這是工研院一般公開資料裡寫的內容，' + '想參訪的話要先向公共事務窗口提出申請，'.repeat(3);
  check('★ 超過 60 字的行不用等換行就放行（串流不會整段卡住）', f.push(long) === long);
  const g = createOrgNoteStripper();
  check('　 短行先扣住，換行才放行', g.push('好的。') === '' && g.push('\n下一行') === '好的。');
}

async function linePart() {
  register('./loader.mjs', import.meta.url);
  const { sent, state, reset } = await import('./fakes.mjs');
  process.env.LINE_CHANNEL_SECRET = 'testsecret';
  process.env.LINE_CHANNEL_ACCESS_TOKEN = 'testtoken';
  process.env.ANTHROPIC_API_KEY = 'test';
  process.env.GOOGLE_SPREADSHEET_ID = 'sheet';
  process.env.LINE_ADMIN_USER_ID = 'Uadmin';
  process.env.LINE_BASIC_ID = '@123abcde';
  const handler = (await import('../api/line.js')).default;
  console.log('── 一、LINE 活動前 ──');
  const res = { status() { return this; }, json() { return this; }, end() { return this; }, setHeader() { return this; }, send() { return this; } };
  reset();
  state.orgKb = ORG;
  state.events.push(['pre', '四足機器人發表會', '#0F9E7A', NEWS, 'active', '2099-01-01', '', '', '', '工研院', 'c', '10:00', '南港展覽館', '記者會', '王小明 03-1111111', '', INVITE, '']);
  state.answerText = '好的。';
  state.bindings.set('U1', { event_id: 'pre', media_name: '中央社', note: '', bound_at: Date.now() });
  state.routeForce = () => ({ intent: 'qa', event_ids: ['pre'], confidence: 'high' });
  const body = JSON.stringify({ events: [{ type: 'message', replyToken: 'rt1', source: { type: 'user', userId: 'U1' }, message: { type: 'text', id: 'm1', text: '想參訪怎麼申請？' } }] });
  const req = new EventEmitter(); req.method = 'POST';
  req.headers = { 'x-line-signature': createHmac('sha256', 'testsecret').update(Buffer.from(body)).digest('base64') };
  setImmediate(() => { req.emit('data', Buffer.from(body)); req.emit('end'); });
  sent.length = 0;
  await handler(req, res);
  const a = sent.find((s) => s.kind === 'answer');
  const sys = a ? (a.sysAll || a.sys || '') : '';
  check('★ LINE 活動前：帶機構資料、用邀請函、不帶新聞稿（網頁以此為準）', sys.includes(ORG_HEAD) && sys.includes('邀請函內容乙') && !sys.includes('機密新聞稿內容甲'), sys);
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
  const { invalidateOrgKbCache } = await import('../lib/org-kb.js');
  const chat = (await import('../api/chat.js')).default;
  for (const k of ['log', 'warn', 'error']) console[k] = () => {};
  process.stdout.write('\n── 三、網頁問答 ──\n');

  let calls = [], model = null;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.startsWith('https://api.line.me/')) return new Response('{}', { status: 200 });
    if (!u.startsWith('https://api.anthropic.com/')) return realFetch(url, opts);
    const req = JSON.parse(opts.body);
    calls.push(req);
    if (req.stream) return sse(model);
    return new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: req.model,
      content: [{ type: 'text', text: model.text }], stop_reason: 'end_turn', stop_details: null, usage: { input_tokens: 1, output_tokens: 1 } }),
    { status: 200, headers: { 'content-type': 'application/json' } });
  };
  // end：'end_turn' 正常、'refusal' 最後被攔、'error' 模型回錯誤事件、'throw' 連線直接斷
  function sse({ chunks, end = 'end_turn' }) {
    const events = [{ type: 'message_start', message: { usage: { input_tokens: 1 } } },
      ...chunks.map((t) => ({ type: 'content_block_delta', delta: { type: 'text_delta', text: t } }))];
    if (end === 'error') events.push({ type: 'error', error: { type: 'overloaded_error', message: 'x' } });
    else if (end !== 'throw') events.push({ type: 'message_delta', delta: { stop_reason: end }, usage: { output_tokens: 1 } });
    let i = 0;
    const stream = new ReadableStream({
      pull(c) {
        if (i < events.length) c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(events[i++])}\n\n`));
        else if (end === 'throw') c.error(new Error('socket'));
        else c.close();
      }
    });
    return new Response(stream, { status: 200 });
  }

  const row = (id, extra = {}) => {
    const r = [id, '四足機器人發表會', '#0F9E7A', NEWS, 'active', '2020-01-01', '', '', '', '工研院', 'cc', '', '', '', '王小明 03-1111111', '', '', ''];
    for (const [i, v] of Object.entries(extra)) r[i] = v;
    return r;
  };
  book.events = [['id'], row('ev'), row('pre', { 5: '2099-01-01', 16: INVITE }), row('sens', { 13: '聲明稿' }), row('biz', { 13: '企業說明會' })];
  book.qa_log = [['timestamp']];
  book.answer_rules = [['對象', '內容', '最後修改']];
  const seed = (org) => { book.org_kb = [['content'], [org]]; invalidateOrgKbCache(); };

  let n = 0;
  async function ask(event, mock, stream = false) {
    model = mock; calls = []; n++;
    const res = { statusCode: 200, headersSent: false, chunks: [], setHeader() { return res; }, status(c) { res.statusCode = c; return res; },
      json(o) { res.body = o; return res; }, write(x) { res.headersSent = true; res.chunks.push(String(x)); return true; }, end() { return res; }, flushHeaders() {} };
    await chat({ method: 'POST', headers: { 'x-forwarded-for': `10.23.0.${n}` }, socket: {},
      body: { event_id: event, media_name: '測試', client_id: 'c' + n, stream, messages: [{ role: 'user', content: '想參訪怎麼申請？' }] } }, res);
    const events = res.chunks.filter((c) => c.startsWith('data:')).map((c) => JSON.parse(c.slice(5)));
    const sys = (calls[0]?.system || []).map((b) => b.text).join('\n');
    const reply = stream ? events.map((e) => e.t || '').join('') : (res.body?.reply ?? '');
    return { sys, reply, events, qa: (book.qa_log[book.qa_log.length - 1] || [])[5] || '' };
  }

  const answer = `請洽公共事務窗口，這是工研院一般公開資料。\n${NOTE}`;
  seed(ORG);
  const g = await ask('ev', { text: answer });
  check('★ 網頁一般場：帶機構資料，使用規則保留「提醒記者向新聞聯絡人確認」', g.sys.includes(ORG_HEAD) && g.sys.includes('公共事務窗口') && g.sys.includes('提醒記者向新聞聯絡人確認'), g.sys);
  check('★ 非串流：回覆與 qa_log 都沒有出處行', g.reply === '請洽公共事務窗口，這是工研院一般公開資料。' && g.qa === g.reply, JSON.stringify([g.reply, g.qa]));

  const pre = await ask('pre', { text: answer });
  check('★ 網頁活動前：跟 LINE 一樣帶機構資料、用邀請函、不帶新聞稿', pre.sys.includes(ORG_HEAD) && pre.sys.includes('邀請函內容乙') && !pre.sys.includes('機密新聞稿內容甲'), pre.sys);

  const sens = await ask('sens', { text: answer });
  check('★ 網頁敏感場次（聲明稿）：不帶機構資料', sens.sys.length > 0 && !sens.sys.includes(ORG_HEAD) && !sens.sys.includes('公共事務窗口'), sens.sys);

  const biz = await ask('biz', { text: answer });
  check('★ 網頁企業場：照舊帶，使用規則換成「向業務窗口確認」', biz.sys.includes(ORG_HEAD) && biz.sys.includes('提醒對方向業務窗口確認') && !biz.sys.includes('提醒記者向新聞聯絡人確認'), biz.sys);

  const parts = ['請洽公共事務窗口，這是工研院', '一般公開資料。\n（以上是工研院一般', '公開資料，更新日期 2026-11-01）'];
  const s = await ask('ev', { chunks: parts }, true);
  check('★ 串流一般場：帶機構資料', s.sys.includes(ORG_HEAD), s.sys);
  check('★ 串流：出處行拆在兩個片段也拿掉，送出去的字與 qa_log 一致', s.reply === '請洽公共事務窗口，這是工研院一般公開資料。' && s.qa === s.reply && s.events.at(-1).done, JSON.stringify([s.reply, s.qa]));

  const keep = '超過半年沒更新，工研院一般公開資料請向新聞聯絡人確認。';
  const k = await ask('ev', { chunks: ['好的。\n', keep] }, true);
  check('　 串流：「請向新聞聯絡人確認」的提醒留著', k.reply === `好的。\n${keep}`, JSON.stringify(k.reply));

  const err = await ask('ev', { chunks: ['說到一半'], end: 'error' }, true);
  check('★ 模型中途出錯：扣住的字先送出、再送中斷說明', err.reply === '說到一半' && err.events.findIndex((e) => e.t) < err.events.findIndex((e) => e.error), JSON.stringify(err.events));

  const cut = await ask('ev', { chunks: ['連線斷掉前'], end: 'throw' }, true);
  check('★ 連線直接斷掉：扣住的字不會不見', cut.reply === '連線斷掉前' && cut.events.some((e) => e.error) && cut.qa.startsWith('連線斷掉前'), JSON.stringify(cut.events));

  const ref = await ask('ev', { chunks: ['半截內容'], end: 'refusal', text: `重答的內容。\n${NOTE}` }, true);
  check('★ 還沒送出任何字就被攔：半截丟掉，Sonnet 重答照樣拿掉出處行', ref.reply === '重答的內容。' && calls.length === 2, JSON.stringify(ref.reply));

  const longLine = '這一行很長，已經先送出去了。'.repeat(6);
  const mid = await ask('ev', { chunks: [longLine + '\n', '還扣著的半截'], end: 'refusal' }, true);
  check('　 送到一半才被攔：扣住的半截丟掉，接上說明句', mid.reply.startsWith(longLine) && !mid.reply.includes('還扣著') && /沒辦法回答/.test(mid.reply), JSON.stringify(mid.reply));

  seed('');
  const none = await ask('ev', { chunks: ['好', '的。'] }, true);
  check('　 沒填機構資料：prompt 沒有那一塊，串流照舊不扣字', !none.sys.includes(ORG_HEAD) && none.reply === '好的。', none.sys);

  process.stdout.write(`CHAT_RESULT ${pass} ${fail}\n`);
  process.exit(0);
}
