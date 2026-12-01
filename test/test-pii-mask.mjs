// 後台助理送模型前把手機、市話、Email 換成代號，模型回來再換回真值（資料流盤點的去識別化）。
//   一、代號本身：各種寫法抓得到、日期時間金額抓不到、換回來一字不差
//   二、整個對話流程（假的 Anthropic、假的試算表）：模型看到的每一個請求裡都沒有真實聯絡方式，
//       使用者看到的回答與確認卡仍然是真值
import { register } from 'node:module';
register('./loader-82.mjs', import.meta.url);

process.env.ADMIN_PASSWORD = 'pw';
process.env.GOOGLE_SPREADSHEET_ID = 'sheet';
process.env.ANTHROPIC_API_KEY = 'sk-test';
process.env.EVENTS_TABLE_TTL_MS = '0';
process.env.AI_REFUSAL_FALLBACKS = 'off';

let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log(`✅ ${label}`); }
  else { fail++; console.log(`❌ ${label}${detail !== undefined ? '\n   ' + String(detail).slice(0, 900) : ''}`); }
}

const { createPiiVault } = await import('../lib/pii-mask.js');

console.log('\n── 一、代號 ──');
{
  const v = createPiiVault();
  const phones = ['0912-345-678', '0912345678', '0912 345 678', '02-2737-7000', '(03)591-8000', '03-5918000', '0800-123-456',
    '+886-912-345-678', '+886 3 591 8000', '02-2737-7000#123', '02-2737-7000 分機 45'];
  for (const p of phones) {
    const m = v.mask(`請打 ${p} 找他`);
    check(`電話寫法抓得到：${p}`, !m.includes(p) && /\[電話\d+\]/.test(m) && v.unmask(m) === `請打 ${p} 找他`, m);
  }
  const mails = ['wu@setn.com', 'a.b+c_d@mail.example.co', 'Ｘ＠ctee.com.tw'.replace('Ｘ', 'x')];
  for (const e of mails) {
    const m = v.mask(`寄到 ${e}。`);
    check(`Email 抓得到：${e}`, !m.includes(e) && /\[信箱\d+\]/.test(m) && v.unmask(m) === `寄到 ${e}。`, m);
  }
  const keep = '2026-12-01 14:00，10/28 到 11/6，第 3 場，經費 3,000 萬元，晶片 2 奈米，活動 e1764500000，版本 1.8.0，ID 0123，0.5 小時，100.0 分';
  check('★ 日期、時間、金額、版本號、一般數字不會被當成電話', v.mask(keep) === keep, v.mask(keep));
  const twice = v.mask('0912-345-678 與 0912-345-678');
  check('同一個值用同一個代號', new Set(twice.match(/\[電話\d+\]/g)).size === 1, twice);
  const a = createPiiVault(); const m = a.mask('x@y.com 0912-345-678');
  check('模型把括號寫成全形或【】、中間多空白，仍然換得回來', a.unmask(m.replace('[信箱1]', '【信箱 1】').replace('[電話1]', '［電話1］')) === 'x@y.com 0912-345-678', a.unmask(m));
  check('不存在的代號原樣保留（不亂補）', a.unmask('[電話9] [信箱7]') === '[電話9] [信箱7]');
  check('深層換回：物件、陣列、非字串都不壞', JSON.stringify(a.unmaskDeep({ q: '[信箱1]', n: 3, arr: ['[電話1]', null, true] })) === JSON.stringify({ q: 'x@y.com', n: 3, arr: ['0912-345-678', null, true] }));
  check('空值不丟例外', a.mask(null) === '' && a.mask(undefined) === '' && a.unmask(null) === '' && a.unmaskDeep(undefined) === undefined);
}

console.log('\n── 二、後台助理整個流程 ──');
const { book, reset } = await import('./fakes-sheets82.mjs');
const A = await import('../lib/assistant.js');
reset();
book.events = [['id'], ['e1', '四足機器人記者會', '#000', '知識庫', 'active', '2026-10-20', '', '', '', '工研院', 'code', '14:00', '台北', '記者會', '王小明 0912-000-111', '', '', '']];
book.media_roster = [['id'], ['R1', '吳雅婷', '三立新聞', '半導體', 'wu@setn.com', '0922-333-444', 86, 3, 4, '2026-09-01', 'active', '', '', '']];
book.qa_log = [['time'], [new Date().toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }), 'e1', '四足機器人記者會', '聯合報', '請回電 0933-555-666 或寫 reporter@udn.com', '好', '', 'web', '']];

const REAL = ['0912-000-111', 'wu@setn.com', '0922-333-444', '0933-555-666', 'reporter@udn.com', 'boss@example.org', '0977-888-999'];
const realFetch = globalThis.fetch;
let script = [];
const seen = [];
globalThis.fetch = async (url, opts) => {
  if (!String(url).includes('api.anthropic.com')) return realFetch(url, opts);
  seen.push(opts.body);
  const r = script.shift();
  return { ok: true, status: 200, headers: new Map(), json: async () => (typeof r === 'function' ? r(JSON.parse(opts.body)) : r) };
};
const text = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }], usage: {} });
const use = (calls) => ({ stop_reason: 'tool_use', content: calls.map((c, i) => ({ type: 'tool_use', id: 'tu' + i, name: c[0], input: c[1] })), usage: {} });
const leaked = () => REAL.filter((s) => seen.some((b) => b.includes(s)));
// 假模型像真模型一樣：只會用它看到的代號。從請求裡抓第一個出現的代號回覆。
const echoTokens = (body) => {
  const all = JSON.stringify(body).match(/\[(?:電話|信箱)\d+\]/g) || [];
  return text(`查到了：${[...new Set(all)].join('、')}`);
};

{
  script = [use([['reporters', { q: '吳' }], ['questions', { days: 7 }], ['get_event', { id: 'e1' }]]), echoTokens];
  seen.length = 0;
  const r = await A.runAssistant([{ role: 'user', content: '幫我查吳雅婷，順便把我的 boss@example.org 記一下，我的手機 0977-888-999' }]);
  check('★ 送給模型的每一個請求裡都沒有任何真實手機或 Email（使用者打的、記者名單、記者提問、活動聯絡人）', leaked().length === 0, leaked().join(', ') + '\n' + seen.join('\n').slice(0, 600));
  check('　 模型看到的是代號', seen.length === 2 && /\[信箱\d+\]/.test(seen[1]) && /\[電話\d+\]/.test(seen[1]));
  check('★ 使用者看到的回答是真值（代號已換回），沒有任何代號殘留', REAL.every((s) => r.reply.includes(s)) && !/\[(?:電話|信箱)\d+\]/.test(r.reply), r.reply);
  check('　 系統提示有交代代號怎麼用', /代號/.test(JSON.parse(seen[0]).system));
}
{
  // 提議新增記者：模型用代號呼叫 propose_action，確認卡與送出內容必須是真值
  script = [(body) => {
    const tok = JSON.stringify(body.messages).match(/\[信箱\d+\]/)[0];
    const ph = JSON.stringify(body.messages).match(/\[電話\d+\]/)[0];
    return use([['propose_action', { kind: 'add_reporter', name: '新記者', outlet: '工商時報', email: tok, phone: ph }]]);
  }, text('我準備好了，請看下面的卡片。')];
  seen.length = 0;
  const r = await A.runAssistant([{ role: 'user', content: '新增記者新記者，工商時報，boss@example.org，0977-888-999' }]);
  const p = r.proposals?.[0];
  check('★ 確認卡與要送出的內容是真值，不是代號', p && p.request.body.email === 'boss@example.org' && p.request.body.phone === '0977-888-999' && p.fields.some((f) => f.value === 'boss@example.org'), JSON.stringify(r));
  check('　 這一段送給模型的請求一樣沒有真值', leaked().length === 0, leaked().join(', '));
}
{
  // 上一輪助理回答（真值）下一輪當歷史送回來，一樣要先換代號
  script = [text('ok')];
  seen.length = 0;
  await A.runAssistant([{ role: 'user', content: 'a' }, { role: 'assistant', content: '她的信箱是 wu@setn.com，電話 0922-333-444' }, { role: 'user', content: '謝謝' }]);
  check('★ 歷史裡上一輪的真值也會換代號再送', leaked().length === 0, leaked().join(', '));
}
console.log('\n── 三、審查抓到的情況 ──');
{
  const v = createPiiVault();
  const m = v.maskDeep({ kb: '聯絡人：王小明\nwang@itri.org.tw\t0912-345-678' });
  check('★ 換行、跳格後面的信箱不會多吃一個字母（先對字串代號化再組 JSON）', v.unmask(m.kb) === '聯絡人：王小明\nwang@itri.org.tw\t0912-345-678' && !JSON.stringify(m).includes('itri.org'), JSON.stringify(m));
  const times = ['11/05 0900-1200', '2026-12-01 0930-1200', '12/08 1330 1700', '10/01 100-200', '統編 02750963', 'ev_k3a09123456', '預算 05 000 000'];
  for (const t of times) check(`　 不是電話：${t}`, createPiiVault().mask(t) === t, createPiiVault().mask(t));
  for (const p of ['（03）591-8006', '０９１２－３４５－６７８', '0912.345.678', '0912–345–678', '03 - 5918006', '+886 (0)3 591 8006', '+81 3 1234 5678', '035918006', "o'brien@x.com"]) {
    const a = createPiiVault(); const r = a.mask(`找 ${p} 喔`);
    check(`　 抓得到：${p}`, !r.includes(p) && /\[(?:電話|信箱)1\]/.test(r) && a.unmask(r) === `找 ${p} 喔`, r);
  }
  const b = createPiiVault();
  const old = b.mask('上次說 [電話1] 與【信箱 1】');
  b.mask('0912-345-678 x@y.com');
  check('★ 歷史或記憶裡殘留的舊代號，不會被換成這一次的別支電話', !b.unmask(old).includes('0912') && !b.unmask(old).includes('x@y.com'), b.unmask(old));
}
{
  for (const bad of ['[電話9]', '[電話１]', '〔電話1〕', '(電話1)', '[手機1]', '[电话1]', '[信箱2]']) {
    const r = await A.buildProposal({ kind: 'create_event_draft', name: '測試活動', venue: `地點 ${bad}` });
    const r2 = await A.buildProposal({ kind: 'remember', content: `王記者 ${bad}` });
    check(`★ 代號寫不進任何資料：${bad}`, !r.ok && !r2.ok, JSON.stringify([r, r2]));
  }
  const ok = await A.buildProposal({ kind: 'create_event_draft', name: '上午10点开始的说明会', event_time: '上午10点开始' });
  check('　 時間欄一樣轉繁體', ok.ok && ok.proposal.request.body.event_time === '上午10點開始', JSON.stringify(ok));
  script = [text('王記者電話 [電話1](手機)，信箱 [信箱1](mailto:[信箱1])')];
  seen.length = 0;
  const r = await A.runAssistant([{ role: 'user', content: '0912-345-678 a_b_c@x.com' }]);
  check('★ 代號後面接括號時號碼不會消失', r.reply.includes('0912-345-678') && r.reply.includes('a_b_c@x.com') && !/電話1|信箱1/.test(r.reply), r.reply);
}
globalThis.fetch = realFetch;

console.log(`\n${fail ? '❌' : '✅'} 個資代號化測試：${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
