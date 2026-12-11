// 批次 228：資料分級表與「雲端／地端」選路（docs/architecture/hybrid-cloud-onprem.md）
//
// 一、分級表涵蓋程式裡用到的每一張分頁（新增分頁沒分級就紅——這樣以後不會漏）
// 二、分級表裡的分頁都真的存在於程式（planned 除外），不會留下過時的列
// 三、chooseEndpoint()：沒設、空字串、亂寫、非 https 一律雲端；只有合法網址＋機敏才地端
// 四、目前沒有任何既有程式 import 這兩支（預設關閉的證據）
import fs from 'node:fs';
import path from 'node:path';
import { SHEET_CLASS, LEVELS, ALLOWED_STORAGE, classOf, atLeast } from '../lib/data-class.js';
import { chooseEndpoint, parseLocalUrl } from '../lib/llm-route.js';

const ROOT = path.join(import.meta.dirname, '..');
let pass = 0, fail = 0;
const check = (l, c, d) => { c ? (pass++, console.log('✅ ' + l)) : (fail++, console.log('❌ ' + l + (d ? '\n   ' + d : ''))); };

const OWN = new Set(['lib/data-class.js', 'lib/llm-route.js']);
const files = [];
for (const d of ['lib', 'api']) {
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const p = `${dir}/${e.name}`;
      if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); }
      else if (/\.(js|mjs)$/.test(e.name) && !OWN.has(p)) files.push(p);
    }
  };
  walk(d);
}

/** 找出程式裡出現的所有分頁名稱：範圍字串、ensureSheets 字面、*_TAB 常數、*SHEET(S)／*HEADERS／*SPEC／*TABS 物件的鍵 */
function sheetNamesIn(src) {
  const out = new Set();
  for (const m of src.matchAll(/[`'"]([a-z][a-z0-9_]*)!\$?[A-Z]/g)) out.add(m[1]);
  for (const m of src.matchAll(/ensureSheets\(\{\s*([a-z][a-z0-9_]*)\s*:/g)) out.add(m[1]);
  for (const m of src.matchAll(/_TAB\s*=\s*['"]([a-z][a-z0-9_]*)['"]/g)) out.add(m[1]);
  for (const m of src.matchAll(/const\s+[A-Z0-9_]*(?:SHEETS?|HEADERS|SPEC|TABS)\s*=\s*\{/g)) {
    let i = m.index + m[0].length, depth = 1;
    const start = i;
    while (i < src.length && depth > 0) { if (src[i] === '{') depth++; else if (src[i] === '}') depth--; i++; }
    const body = src.slice(start, i - 1).replace(/\[[^\]]*\]/g, '[]').replace(/'[^']*'|"[^"]*"/g, '""');
    for (const k of body.matchAll(/(?:^|[,{\s])([a-z][a-z0-9_]*)\s*:/g)) out.add(k[1]);
  }
  return out;
}

const found = new Map(); // 分頁 → 第一個出現的檔案
for (const f of files) for (const n of sheetNamesIn(fs.readFileSync(path.join(ROOT, f), 'utf8'))) if (!found.has(n)) found.set(n, f);

console.log('\n── 一、分級表涵蓋所有分頁 ──');
check(`掃描器還認得出分頁（至少 35 張；現在 ${found.size} 張）——少於這個數字代表掃描規則壞了，不是分頁變少`, found.size >= 35, [...found.keys()].join(', '));
for (const must of ['events', 'qa_log', 'registrations', 'assistant_memory', 'b2b_intel', 'b2b_inquiries', 'media_roster']) {
  check(`　 掃得到 ${must}`, found.has(must));
}
const missing = [...found.keys()].filter((n) => !SHEET_CLASS[n]);
check('★ 程式裡每一張分頁都有分級', missing.length === 0,
  missing.map((n) => `「${n}」（${found.get(n)}）沒有分級：請在 lib/data-class.js 的 SHEET_CLASS 加一行，例如 ${n}: T('press', '個資', '理由'),`).join('\n   '));

console.log('\n── 二、分級表本身 ──');
const stale = Object.entries(SHEET_CLASS).filter(([n, c]) => !c.planned && !found.has(n)).map(([n]) => n);
check('分級表裡的分頁都還在程式裡（planned 除外）', stale.length === 0, stale.join(', '));
check('每一列的等級都是四級之一、書是 press 或 b2b、有寫理由',
  Object.values(SHEET_CLASS).every((c) => LEVELS.includes(c.level) && ['press', 'b2b'].includes(c.book) && c.why));
check('b2b_ 開頭的分頁都在企業洽案那本（憲法第 13 條）', Object.entries(SHEET_CLASS).every(([n, c]) => !n.startsWith('b2b_') || c.book === 'b2b'));
check('機敏只允許放地端；公開、內部、個資允許雲端', ALLOWED_STORAGE.機敏.join() === '地端' && ['公開', '內部', '個資'].every((l) => ALLOWED_STORAGE[l].includes('雲端')));
check('名片、洽詢單、筆記與會談紀錄的等級（個資／機敏／機敏）', classOf('b2b_contacts') === '個資' && classOf('b2b_inquiries') === '機敏' && classOf('b2b_notes') === '機敏');
check('classOf 吃範圍字串（qa_log!A2:J → 個資）', classOf('qa_log!A2:J') === '個資');
check('認不得的分頁或等級一律當機敏（打錯字不會被當成公開）', classOf('no_such_tab') === '機敏' && classOf('機密') === '機敏' && classOf('') === '機敏' && classOf(undefined) === '機敏');
check('atLeast：機敏 ≥ 個資、公開 < 內部、認不得的當最高', atLeast('機敏', '個資') && !atLeast('公開', '內部') && atLeast('亂寫', '機敏'));

console.log('\n── 三、chooseEndpoint ──');
const OK = 'https://llm.example.internal/v1';
check('沒設 LOCAL_LLM_URL：每一級都走雲端（＝現況）', [...LEVELS, 'b2b_inquiries', '亂寫'].every((c) => chooseEndpoint(c, {}).target === 'cloud'));
check('沒設時機敏資料的 reason 是 local-not-configured（新功能據此拒絕執行）', chooseEndpoint('機敏', {}).reason === 'local-not-configured');
const bad = ['', '   ', 'not a url', 'llm.example.internal', 'http://llm.example.internal/v1', 'ftp://llm.example.internal', 'javascript:alert(1)', 'https://', 'https://user:pw@llm.example.internal/v1', 'file:///etc/passwd', 'data:text/plain,x'];
for (const v of bad) check(`　 LOCAL_LLM_URL=${JSON.stringify(v)} → 機敏也走雲端`, chooseEndpoint('機敏', { LOCAL_LLM_URL: v }).target === 'cloud' && parseLocalUrl(v) === null);
check('設了合法 https 網址：機敏走地端', chooseEndpoint('機敏', { LOCAL_LLM_URL: OK }).target === 'local' && chooseEndpoint('b2b_notes', { LOCAL_LLM_URL: ` ${OK} ` }).target === 'local');
check('設了合法網址：公開、內部、個資仍走雲端', ['公開', '內部', '個資', 'qa_log', 'events'].every((c) => chooseEndpoint(c, { LOCAL_LLM_URL: OK }).target === 'cloud'));
check('認不得的等級在有地端時走地端（不會誤送雲端）', chooseEndpoint('機密', { LOCAL_LLM_URL: OK }).target === 'local');
{
  const saved = process.env.LOCAL_LLM_URL;
  delete process.env.LOCAL_LLM_URL;
  const a = chooseEndpoint('機敏').target;
  process.env.LOCAL_LLM_URL = OK;
  const b = chooseEndpoint('機敏').target;
  if (saved === undefined) delete process.env.LOCAL_LLM_URL; else process.env.LOCAL_LLM_URL = saved;
  check('預設讀 process.env，而且每次呼叫才讀（不是載入時讀死）', a === 'cloud' && b === 'local');
}

console.log('\n── 四、預設關閉：沒有既有程式用它 ──');
// 唯一例外（批次 234）：後台唯讀狀態卡讀分級表、借 parseLocalUrl() 判斷有沒有設定；不選路、不呼叫模型
const STATUS_CARD = 'lib/hybrid-status.js';
const users = [];
for (const d of ['api', 'lib', 'public']) {
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const p = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(p);
      else if (/\.(js|mjs|html)$/.test(e.name) && p !== 'lib/llm-route.js' && p !== STATUS_CARD && /data-class(\.js)?['"]|llm-route(\.js)?['"]/.test(fs.readFileSync(path.join(ROOT, p), 'utf8'))) users.push(p);
    }
  };
  walk(d);
}
check('api／lib／public 沒有任何檔案 import data-class 或 llm-route（只有 llm-route 自己用 data-class）', users.length === 0, users.join(', '));
check('狀態卡只讀不選路：不用 chooseEndpoint、不連線', !/chooseEndpoint|fetch\(/.test(fs.readFileSync(path.join(ROOT, STATUS_CARD), 'utf8')));

console.log(`\n${pass} 過、${fail} 失敗`);
if (fail) process.exit(1);
