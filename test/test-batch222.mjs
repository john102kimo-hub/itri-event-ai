// 批次 222：後台左上角的版本歷程（public/changelog.json）。
//   一、資料格式：版本 1.0、1.1…1.9、2.0；新的在前、每筆剛好 +0.1；日期 YYYY-MM-DD 且不倒退；條目白話、沒有簡體字
//   二、跟 main 比：main 上已有的條目不能被改掉或蓋掉，這個分支最多多一筆、版本是 main 最新一筆 +0.1
//   三、後台真的有接上：index.html 會去讀 /changelog.json，項目用 textContent 寫入，Esc 關得掉
//   四、vercel.json：changelog.json 不給搜尋引擎收錄
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { findResidualSimplified, toTraditionalTW } from '../lib/zh-tw.js';

const ROOT = path.join(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
const check = (l, c, d) => { c ? (pass++, console.log('✅ ' + l)) : (fail++, console.log('❌ ' + l + (d !== undefined ? '\n   ' + String(d).slice(0, 400) : ''))); };

// 版本號一律換成「×10 的整數」比，避免 0.1 的浮點誤差
const tenths = (v) => { const m = /^(\d+)\.(\d)$/.exec(String(v)); return m ? Number(m[1]) * 10 + Number(m[2]) : NaN; };

/* ───────── 一、資料格式 ───────── */
console.log('\n── 一、changelog.json 格式 ──');
let list = [];
try { list = JSON.parse(read('public/changelog.json')); check('changelog.json 是合法 JSON', true); }
catch (e) { check('changelog.json 是合法 JSON', false, e.message); }
check('是非空陣列', Array.isArray(list) && list.length > 0);
check('最後一筆（最舊）是 Mia 1.0', list.length && list[list.length - 1].version === '1.0', list.length && list[list.length - 1].version);
check('每筆都只有 version、date、items 三個欄位', list.every((e) => e && Object.keys(e).sort().join() === 'date,items,version'));
check('版本號格式是「數字.一位數」（1.0、1.1…1.9、2.0），而且是字串', list.every((e) => typeof e.version === 'string' && /^[1-9]\d*\.\d$/.test(e.version)), list.map((e) => e.version).join(', '));
check('新的在前、每筆剛好比下一筆（較舊）多 0.1', list.every((e, i) => i === list.length - 1 || tenths(e.version) - tenths(list[i + 1].version) === 1), list.map((e) => e.version).join(' → '));
const validDate = (d) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false; const t = new Date(d + 'T00:00:00Z'); return !isNaN(t) && t.toISOString().slice(0, 10) === d; };
check('日期是 YYYY-MM-DD 而且是真的日期', list.every((e) => typeof e.date === 'string' && validDate(e.date)), list.map((e) => e.date).join(', '));
check('日期不倒退（新的那筆日期 ≥ 舊的）', list.every((e, i) => i === list.length - 1 || e.date >= list[i + 1].date));
check('每筆 1–5 行，每行是非空字串', list.every((e) => Array.isArray(e.items) && e.items.length >= 1 && e.items.length <= 5 && e.items.every((s) => typeof s === 'string' && s.trim().length > 0)));
check('每行不超過 60 字（白話、簡潔）', list.every((e) => e.items.every((s) => [...s].length <= 60)), list.flatMap((e) => e.items).filter((s) => [...s].length > 60).join(' / '));
const allText = list.flatMap((e) => e.items).join('\n');
check('沒有簡體字（殘留字表）', findResidualSimplified(allText).length === 0, findResidualSimplified(allText).join(''));
check('沒有簡體字（台灣繁體轉換後原文不變）', toTraditionalTW(allText) === allText);
// repo 是公開的，這個檔也不用登入就讀得到：不寫聯絡方式、網址、技術名詞
check('條目沒有網址、Email、電話', !/https?:|www\.|@|\d{2,4}-\d{3,4}-?\d{3,4}/.test(allText));
check('條目沒有 Markdown 或程式字眼（API、試算表欄位名、檔名）', !/[`*_#]|\bapi\b|\.js\b|\.html\b|sheet|PR\b/i.test(allText));

/* ───────── 二、跟 main 比 ───────── */
console.log('\n── 二、跟 origin/main 比 ──');
let mainList = null;
try {
  const raw = execFileSync('git', ['show', 'origin/main:public/changelog.json'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  mainList = JSON.parse(raw);
} catch { /* CI 的淺層 checkout 沒有 origin/main，或 main 上還沒有這個檔 */ }
if (!mainList) {
  console.log('（略過：讀不到 origin/main 上的 changelog.json——CI 淺層 checkout 或 main 還沒有這個檔）');
} else {
  const extra = list.length - mainList.length;
  check('main 上已有的條目原封不動留在最後面（沒有被改、被蓋掉）', extra >= 0 && JSON.stringify(list.slice(extra)) === JSON.stringify(mainList), `分支 ${list.length} 筆、main ${mainList.length} 筆`);
  check('這個分支最多只多一筆（多個分支合併時一次加一版）', extra <= 1, `多了 ${extra} 筆`);
  if (extra === 1) check('新加的那筆版本號 = main 最新一筆 +0.1', tenths(list[0].version) - tenths(mainList[0].version) === 1, `${mainList[0].version} → ${list[0].version}`);
}

/* ───────── 三、後台接上 ───────── */
console.log('\n── 三、後台 index.html ──');
const html = read('public/index.html');
const code = html.replace(/<!--[\s\S]*?-->/g, '').replace(/^\s*\/\/.*$/gm, '');
check('程式碼（不是註解）會 fetch /changelog.json', /fetch\('\/changelog\.json'/.test(code));
check('左上角 logo 區有版本按鈕', /class="sidebar-logo"[\s\S]{0,400}id="ver-btn"/.test(html));
check('右側抽屜存在、有標題與關閉鈕', /id="ver-drawer"[\s\S]{0,300}id="ver-title"[\s\S]{0,200}aria-label="關閉"/.test(html));
const fn = (name) => (code.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}`)) || [''])[0];
check('條目用 textContent／append 寫入，不用 innerHTML', /textContent = item/.test(fn('openChangelog')) && !/innerHTML/.test(fn('openChangelog')));
check('localStorage 讀寫有 try/catch（無痕視窗不會讓初始化中斷）', /function seenVersion\(\) \{ try \{/.test(code) && /function markSeen\(v\) \{ try \{/.test(code));
check('讀不到或格式不對就不顯示（按鈕預設 hidden）', /id="ver-btn"[^>]*hidden/.test(html) && /!Array\.isArray\(list\) \|\| !list\.length/.test(code));
check('Esc 關抽屜時擋住後面的 Esc 處理（不會連底下的視窗一起關）', /closeChangelog\(\)\) e\.stopImmediatePropagation\(\)/.test(code));
check('手機版「更多」選單有更新日誌入口', /label: `更新日誌（Mia \$\{changelog\.latest\}）/.test(code));

/* ───────── 四、vercel.json ───────── */
console.log('\n── 四、vercel.json ──');
const vercel = JSON.parse(read('vercel.json'));
const noindex = vercel.headers.filter((r) => r.headers.some((h) => h.key === 'X-Robots-Tag' && /noindex/.test(h.value)));
check('/changelog.json 有 noindex 標頭', noindex.some((r) => new RegExp('^' + r.source.replace(/\(\/\*\)$/, '/*') + '$').test('/changelog.json')));

console.log(`\n批次 222：通過 ${pass}，失敗 ${fail}`);
process.exit(fail ? 1 : 0);
