// 批次 232：直接開 /admin#analytics 卡在「載入中…」、換頁主區全白、媒體排行混進日期與單字。
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
let fail = 0;
const check = (name, ok) => { console.log(`${ok ? '✓' : '✗'} ${name}`); if (!ok) fail++; };

console.log('── 一、自動登入要排在所有宣告之後 ──');
const html = read('public/index.html');
const boot = html.indexOf("const savedPwd = sessionStorage.getItem('itri_pwd');");
const script = html.slice(boot, html.indexOf('</script>', boot));
check('找得到自動登入', boot > 0);
check('★ 後面沒有任何頂層宣告（不然開 #analytics 會踩到還不存在的變數）', !/^(let|const|var|class|state\.\w+ =)/m.test(script.slice(script.indexOf('\n') + 1)));

const fn = html.slice(html.indexOf('async function loadAnalytics'), html.indexOf('function loadMoreQa'));
check('★ loadAnalytics 的 try 開在取用 state.qa 之前（出錯要看得到，不是一直轉）', fn.indexOf('try {') > 0 && fn.indexOf('try {') < fn.indexOf('state.qa'));

console.log('── 二、換頁時主區有「讀取中…」 ──');
for (const p of ['training', 'b2b', 'registrations', 'geo', 'media', 'report']) {
  check(`${p}`, /html\.mia-nav-pending body::after\{content:'讀取中…'/.test(read(`public/${p}.html`)));
}

console.log('── 三、日期與單字不是媒體 ──');
const { splitMedia, groupOutlets, isTestMedia } = await import('../lib/media-name.js');
check('★ 日期、單字不進排行', groupOutlets(['11/2（一）', '11/2 (一)', '11月2日', '測', '中央社']).map((o) => o.name).join() === '中央社');
check('「測」算測試資料', isTestMedia('測'));
check('★ 真的名稱照舊', ['中時', '華視', '104人力銀行'].every((n) => splitMedia(n).outlet === n));
process.exit(fail ? 1 : 0);
