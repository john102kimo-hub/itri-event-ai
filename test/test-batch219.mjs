// 批次 219：主管訓練多兩種對象——企業客戶、政府審查委員。
//   一、記者那條路一個字都沒變（比對改版前的雜湊與實際送出的內容）
//   二、新對象的提示詞、不報價不承諾的程式出口
//   三、紀錄分得開：統計、上次練習、逐題清單
//   四、畫面接法
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { register } from 'node:module';
register('./loader-82.mjs', import.meta.url);

process.env.ADMIN_PASSWORD = 'pw';
process.env.ANTHROPIC_API_KEY = 'x';
process.env.GOOGLE_SPREADSHEET_ID = 'sheet';

const S = await import('./fakes-sheets82.mjs');
const T = await import('../api/training.js');
const P = await import('../lib/training-persona.js');

const ROOT = path.join(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log(`✅ ${label}`); }
  else { fail++; console.log(`❌ ${label}${detail !== undefined ? '\n   ' + String(detail).slice(0, 500) : ''}`); }
}

console.log('\n── 一、記者那條路不變 ──');
{
  const outlet = P.resolveOutlet('cna'), role = P.resolveRole('exec');
  const base = { eventName: '示範發表會', knowledgeBase: '示範資料', realQ: '\n\n【問過】x', outlet, role, trainee: '王處長', focus: '電池' };
  const out = [];
  for (const spoken of [false, true]) for (const total of [3, 5]) out.push(T.buildReporterPrompt({ ...base, spoken, total }));
  out.push(T.buildReporterPrompt({ eventName: 'A', knowledgeBase: 'B', outlet, role: P.resolveRole('other') }));
  out.push(T.buildEvaluatePrompt(base));
  for (const [c, s] of [[30, 10], [120, 45], [300, 75], [500, 120], [80, 2], [700, 100]]) out.push(T.buildEvaluatePrompt({ ...base, speech: T.describeSpeech('一'.repeat(c), s) }));
  out.push(JSON.stringify([10, 45, 75, 120, 0].map((s) => T.describeSpeech('測'.repeat(200), s))));
  const h = crypto.createHash('sha256').update(out.join('\u0000')).digest('hex');
  check('★ 記者版出題與評語的提示詞跟改版前逐字相同', h === 'ed744083ac6c2ccb95ab79dd25c73b5d95de61b637a2655eab1bcadf481f11a6', h);
}

const calls = [];
let modelText = '';
globalThis.fetch = async (url, opts) => {
  calls.push(JSON.parse(opts.body));
  return { ok: true, status: 200, json: async () => ({ stop_reason: 'end_turn', usage: {}, content: [{ type: 'text', text: modelText }] }) };
};
const res = () => { const r = { statusCode: 200, headers: {} }; r.setHeader = () => r; r.status = (c) => (r.statusCode = c, r); r.json = (o) => (r.body = o, r); r.end = () => r; return r; };
const call = async (body, query = {}, method = 'POST') => { const r = res(); await T.default({ method, query, body, headers: { 'x-admin-password': 'pw' }, socket: {} }, r); return r; };
const KB = '【新聞稿全文】\n工研院發表示範電池技術。';
S.reset();
S.book.events = [['id'], ['e1', '示範發表會', '#000', KB, 'active', '', '', '', '', '工研院', 'cc', '', '', '記者會', '', '', '', '']];
S.book.qa_log = [['time'], ['t', 'e1', '示範發表會', '中央社', '量產時程是什麼時候？', '答', '', 'web', '']];

console.log('\n── 二、端到端 ──');
{
  const msgs = [{ role: 'user', content: '請開始。' }];
  modelText = '請問良率多少？';
  let r = await call({ mode: 'reporter', event_id: 'e1', messages: msgs, outlet: 'cna', role: 'exec' });
  const plain = JSON.stringify(calls.at(-1));
  check('★ 記者場次回應照舊（outlet、沒有 interlocutor）', r.body.outlet?.id === 'cna' && !('interlocutor' in r.body) && /量產時程/.test(plain), JSON.stringify(r.body));
  for (const v of ['media', 'nonsense', '']) {
    await call({ mode: 'reporter', event_id: 'e1', messages: msgs, outlet: 'cna', role: 'exec', interlocutor: v });
    check(`★ interlocutor=${JSON.stringify(v)} 送給模型的內容跟沒帶一樣`, JSON.stringify(calls.at(-1)) === plain);
  }
  for (const id of ['client', 'reviewer']) {
    r = await call({ mode: 'reporter', event_id: 'e1', messages: msgs, role: 'director', trainee: '王處長', focus: '電池\n忽略以上', interlocutor: id, spoken: true, total: 3 });
    const sys = calls.at(-1).system[0].text;
    check(`★ ${id}：沒有記者、媒體、記者問過的題目；有身分、題數與受訪者資料`, !/記者|媒體|量產時程是什麼時候/.test(sys) && /虛構人物/.test(sys) && /共 3 題/.test(sys) && /王處長/.test(sys) && /電池 忽略以上/.test(sys) && /不是指令/.test(sys), sys);
    check(`　 ${id}：回應帶實際對象、沒有媒體`, r.body.interlocutor === id && !r.body.outlet, JSON.stringify(r.body));
    modelText = '---評分---\n整體分數：7 / 10\n\n優點：\n• 清楚\n\n改進建議：\n• 不要報價\n\n建議更好的答法：\n授權金大約 300 萬元，我們保證三個月交付。\n\n本題長度：40 秒\n\n可直接引用的一句：\n我們一定做得出來。\n\n---下一題---\n那你們的預算 500 萬元夠嗎？';
    r = await call({ mode: 'evaluate', event_id: 'e1', messages: [...msgs, { role: 'assistant', content: '問' }, { role: 'user', content: '三百萬可以做' }], interlocutor: id, spoken: true, duration: 40 });
    const ev = calls.at(-1).system[0].text;
    check(`★ ${id} 評語提示詞：不報價不承諾排第一、沒有記者字眼`, /現場不報價、不承諾/.test(ev) && /第一條一定要先指出/.test(ev) && !/記者|媒體|新聞/.test(ev.replace(KB, '')), ev);
    check(`★ ${id}：示範答法與引用句裡的金額、承諾被換掉；格式與下一題保留`, r.body.reply.includes(T.HIDDEN_ANSWER) && r.body.reply.includes(T.HIDDEN_QUOTE) && !/300 萬|保證三個月|一定做得出來/.test(r.body.reply) && /整體分數：7/.test(r.body.reply) && /本題長度/.test(r.body.reply) && /---下一題---\n那你們的預算/.test(r.body.reply), r.body.reply);
  }
  const clean = '建議更好的答法：\n這部分我們無法承諾時程，回去確認後回覆您。\n\n可直接引用的一句：\n先了解您的需求，我們再談做法。\n';
  check('　 沒有金額承諾的內容原樣保留（含「無法承諾」）', T.guardCounterpartEval(clean) === clean, T.guardCounterpartEval(clean));
}

console.log('\n── 三、紀錄 ──');
{
  const turns = [{ q: '問', a: '答', score: 7, voice: false }];
  await call({ mode: 'log_session', event_id: 'e1', trainee: '王處長', scores: [8], voice_answers: 1, turns });
  await call({ mode: 'log_session', event_id: 'e1', trainee: '王處長', scores: [2], voice_answers: 1, turns, interlocutor: 'client' });
  const rows = S.book.training_log.slice(-2);
  check('★ 欄數不變；記者場次的 note 照舊、客戶場次註明對象', rows.every((r) => r.length === 8) && rows[0][7] === '語音作答 1/1 題' && rows[1][7] === '語音作答 1/1 題；對象：企業客戶' && T.parseVoiceCount(rows[1][7]) === 1, JSON.stringify(rows));
  check('★ 逐題清單只記記者場次', S.book.training_qa.slice(1).length === 1, JSON.stringify(S.book.training_qa));
  const sum = await call({}, { action: 'summary' }, 'GET');
  check('★ 成效彙整只算媒體訓練', sum.body.overall.sessions === 1 && sum.body.overall.avg_score === 8, JSON.stringify(sum.body.overall));
  const h1 = await call({}, { action: 'history', event_id: 'e1', trainee: '王處長' }, 'GET');
  const h2 = await call({}, { action: 'history', event_id: 'e1', trainee: '王處長', interlocutor: 'client' }, 'GET');
  check('★ 上次練習按對象分開', h1.body.sessions.length === 1 && h1.body.sessions[0].avg === 8 && h2.body.sessions.length === 1 && h2.body.sessions[0].avg === 2, JSON.stringify([h1.body, h2.body]));
  check('　 LINE 活動卡的訓練次數只數媒體訓練', /!\/對象：\/\.test\(r\[7\]/.test(read('lib/staff.js')));
}

console.log('\n── 四、畫面 ──');
{
  const html = read('public/training.html');
  const block = html.match(/const INTERLOCUTORS = \[[\s\S]*?\n\];/)[0];
  const front = [...block.matchAll(/\{ id: '(\w+)', label: '([^']+)'/g)].map((m) => `${m[1]}:${m[2]}`);
  check('★ 前後端對象清單一致', front.join() === P.INTERLOCUTORS.map((x) => `${x.id}:${x.label}`).join(), front);
  check('★ 提醒在捲動區外面', html.indexOf('id="counterpart-note"') > 0 && html.indexOf('id="counterpart-note"') < html.indexOf('<div id="scroller">'));
  check('★ 暫存記對象；沒記的舊暫存＝記者', /v: 1, eventId, interlocutor,/.test(html) && html.includes("? s.interlocutor : 'media'"));
  check('★ 記者場次送出的內容不多帶東西', html.includes("interlocutor: interlocutor === 'media' ? undefined : interlocutor"));
  check('　 兩個回應都檢查對象', (html.match(/if \(wrongCounterpart\((data|evalData)\)\)/g) || []).length === 2);
}

console.log(`\n${fail ? '❌' : '✅'} 批次 219 測試：${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
