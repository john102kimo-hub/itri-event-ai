// 批次 221：企業場隔離與登入比對（三個小修，先寫會紅的測試）。
//   一、LINE 群組：沒綁定場次時，認「快速提問按鈕／邀訪關鍵字」不能回推到企業場
//   二、企業場答不出來時，不補查官網（對照：記者場照補）
//   三、LINE 密語比對：固定時間比對、失敗限流
import { register } from 'node:module';
import { createHmac } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';

register('./loader.mjs', import.meta.url);
process.env.LINE_CHANNEL_SECRET = 'testsecret';
process.env.LINE_CHANNEL_ACCESS_TOKEN = 'testtoken';
process.env.ANTHROPIC_API_KEY = 'x';
process.env.GOOGLE_SPREADSHEET_ID = 'sheet';
process.env.ADMIN_PASSWORD = 'pw';
process.env.LINE_STAFF_PASSCODE = 'Staff-Pass-77';
process.env.LINE_COLLEAGUE_PASSCODE = 'Colleague-Pass-88';
process.env.EVENTS_TABLE_TTL_MS = '0';
delete process.env.B2B_SPREADSHEET_ID;
delete process.env.ANTHROPIC_API_KEY_BUSINESS;

const F = await import('./fakes.mjs');
const { sent, state, reset, isoOffset } = F;
const ROOT = path.join(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
const out = (s) => process.stdout.write(s + '\n');
function check(label, cond, detail) {
  if (cond) { pass++; out(`✅ ${label}`); } else { fail++; out(`❌ ${label}${detail !== undefined ? '\n   ' + String(detail).slice(0, 500) : ''}`); }
}
for (const k of ['log', 'warn', 'error']) console[k] = () => {};

// 企業場（客戶參訪）：有自己的快速提問與邀訪窗口關鍵字；記者場對照組一場
const CUSTOM_CHIP = '示範客戶專屬的導入問題';
const CUSTOM_KEYWORD = '示範導入窗口';
const BIZ = ['bz9', '示範客戶參訪', '#0F9E7A', '【技術介紹】示範內容', 'active', isoOffset(3), CUSTOM_CHIP, '', '', '工研院', 'cc-bz9', '', '', '客戶參訪', '業務 示範', `${CUSTOM_KEYWORD}｜示範窗口｜03-0000000`, '', ''];
const MEDIA = ['md9', '示範記者會', '#0F9E7A', '【新聞稿全文】示範內容', 'active', isoOffset(3), '示範記者場專屬問題', '', '', '工研院', 'cc-md9', '', '', '記者會', '示範聯絡人 03-1', '示範記者窗口｜示範窗口二｜03-1111111', '', ''];
reset();
state.events.push([...BIZ], [...MEDIA]);

out('\n── 一、群組認得的按鈕不能指到企業場 ──');
{
  const G = await import('../lib/line-group.js');
  check('先決條件：ownChipEventId 有匯出可測', typeof G.ownChipEventId === 'function');
  if (typeof G.ownChipEventId === 'function') {
    const bz = await G.ownChipEventId('Gfresh', CUSTOM_CHIP);
    check('★ 企業場自己的快速提問 → 不回推到企業場', !bz || bz.eventId !== 'bz9', JSON.stringify(bz));
    const kw = await G.ownChipEventId('Gfresh', CUSTOM_KEYWORD);
    check('★ 企業場的邀訪窗口關鍵字 → 不回推到企業場', !kw || kw.eventId !== 'bz9', JSON.stringify(kw));
    const md = await G.ownChipEventId('Gfresh', '示範記者場專屬問題');
    check('　 對照：記者場自己的快速提問照樣認得', md && md.eventId === 'md9', JSON.stringify(md));
    const mk = await G.ownChipEventId('Gfresh', '示範記者窗口');
    check('　 對照：記者場的邀訪關鍵字照樣認得', mk && mk.eventId === 'md9', JSON.stringify(mk));
  }
}

out('\n── 二、企業場答不出來不補查官網 ──');
{
  const realFetch = globalThis.fetch;
  const newsroom = [];
  const enc = new TextEncoder();
  const sse = (text) => new Response(new ReadableStream({ start(c) { for (const e of [{ type: 'message_start', message: { usage: {} } }, { type: 'content_block_delta', delta: { type: 'text_delta', text } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: {} }]) c.enqueue(enc.encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)); c.close(); } }), { status: 200 });
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (/itri\.org\.tw/.test(u)) { newsroom.push(u); return realFetch(url, opts); }
    if (u.includes('api.anthropic.com')) {
      const body = JSON.parse(opts.body);
      const sys = body.system?.[0]?.text || '';
      if (/意圖判斷器|內部職員助理/.test(sys)) return realFetch(url, opts);
      const text = '這部分資料裡沒有。[[NO_DATA:導入時程]]';
      return body.stream ? sse(text) : new Response(JSON.stringify({ content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: {} }), { status: 200 });
    }
    return realFetch(url, opts);
  };
  let n = 0;
  const handler = (await import(new URL(`../api/line.js?v=${++n}`, import.meta.url).href)).default;
  const res = { status() { return this; }, json() { return this; }, end() { return this; }, setHeader() { return this; }, send() { return this; } };
  const req = (text, userId) => {
    const body = JSON.stringify({ events: [{ type: 'message', replyToken: 'rt_' + Math.random(), source: { type: 'user', userId }, message: { type: 'text', text } }] });
    const r = new EventEmitter(); r.method = 'POST';
    r.headers = { 'x-line-signature': createHmac('sha256', 'testsecret').update(Buffer.from(body)).digest('base64') };
    setImmediate(() => { r.emit('data', Buffer.from(body)); r.emit('end'); });
    return r;
  };
  const say = async (text, userId) => { sent.length = 0; await handler(req(text, userId), res); return sent.map((s) => s.text || '').join('\n'); };
  const bind = async (code, userId) => { await say(`#${code}`, userId); await say('略過', userId); };

  await bind('md9', 'U_media');
  newsroom.length = 0;
  await say('這項技術的導入時程是什麼時候？', 'U_media');
  check('先決條件（對照組）：記者場答不出來會去補查官網', newsroom.length > 0, newsroom.length);

  await bind('bz9', 'U_biz');
  newsroom.length = 0;
  const shown = await say('這項技術的導入時程是什麼時候？', 'U_biz');
  check('★ 企業場答不出來：不去查工研院官網新聞', newsroom.length === 0, newsroom.join(', '));
  check('　 也不附「官網新聞中心找到了」', !/新聞中心/.test(shown), shown.slice(0, 200));
  globalThis.fetch = realFetch;
}

out('\n── 三、密語比對 ──');
{
  const S = await import('../lib/staff.js');
  check('★ 大小寫與頭尾空白照舊算對', S.isPasscodeMatch('  staff-pass-77 ') && S.isColleaguePasscodeMatch('COLLEAGUE-PASS-88'));
  check('　 錯的、空的、非字串都不對', !S.isPasscodeMatch('staff-pass-78') && !S.isPasscodeMatch('') && !S.isPasscodeMatch(null) && !S.isPasscodeMatch(undefined));
  check('　 兩組不互通', !S.isPasscodeMatch('Colleague-Pass-88') && !S.isColleaguePasscodeMatch('Staff-Pass-77'));
  const src = read('lib/staff.js');
  const body = src.slice(src.indexOf('const passcodeFailures'), src.indexOf('// ── line_staff 表'));
  check('★ 比對走 lib/auth.js 的固定時間比對，不是 ===', /safeEqual\(/.test(body) && !/===\s*(norm\()?passcode/.test(body) && /import \{ safeEqual \} from '.\/auth.js'/.test(src), body);
  S.resetPasscodeLimiter?.();
  let blocked = false;
  for (let i = 0; i < 80; i++) S.isPasscodeMatch(`猜${i}`, 'U_guess');
  blocked = !S.isPasscodeMatch('Staff-Pass-77', 'U_guess');
  check('★ 同一個 LINE 帳號一直猜：超過上限之後連對的也先不認', blocked);
  check('　 別的帳號不受影響', S.isPasscodeMatch('Staff-Pass-77', 'U_other'));
  check('　 沒帶帳號（舊的呼叫）照舊可用', S.isPasscodeMatch('Staff-Pass-77'));
  check('　 同仁密語的猜錯記錄跟職員密語分開算', S.isColleaguePasscodeMatch('Colleague-Pass-88', 'U_guess'));
  S.resetPasscodeLimiter?.();
  check('　 重置之後恢復', S.isPasscodeMatch('Staff-Pass-77', 'U_guess'));
  check('★ api/line.js 與群組都把使用者帶進去算', /isPasscodeMatch\(text, userId\)/.test(read('api/line.js')) && /isColleaguePasscodeMatch\(text, userId\)/.test(read('api/line.js')) && /isPasscodeMatch\(spoken, speakerId\)/.test(read('lib/line-group.js')));
}

out(`\n${fail ? '❌' : '✅'} 批次 221 測試：${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
