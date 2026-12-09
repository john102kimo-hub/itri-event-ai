// 批次 229：朱朱 12/08 的五點回饋。
//   一、可編輯的通則規範（lib/answer-rules.js、api/events.js 的 answer_rules／answer_rules_save）
//   二、接進米亞回答：LINE 與網頁的 prompt（媒體／業務各帶自己那份＋共通）；企業場也帶機構資料
//   三、後台畫面：通則頁可以編輯、憲法頁改名「米亞通用憲法與法律」、版本按鈕寫「更新日誌」
//   四、從後台帶著登入進來的頁面不先秀密碼頁；訓練頁依對象換字
import { register } from 'node:module';
register('./loader-82.mjs', import.meta.url);

import fs from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';

const ROOT = path.join(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
process.env.ADMIN_PASSWORD = 'pw';
process.env.GOOGLE_SPREADSHEET_ID = 'sheet';

const { book, calls, reset } = await import('./fakes-sheets82.mjs');
const events = (await import('../api/events.js')).default;
const R = await import('../lib/answer-rules.js');

let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log(`✅ ${label}`); }
  else { fail++; console.log(`❌ ${label}${detail !== undefined ? '\n   ' + String(detail).slice(0, 600) : ''}`); }
}
function fakeRes() {
  const r = { statusCode: 200, headers: {}, body: undefined };
  r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; return r; };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (o) => { r.body = o; return r; };
  r.send = (o) => { r.body = o; return r; };
  r.end = () => r;
  return r;
}
let seq = 0;
const call = async (method, query, body, admin = true) => {
  const r = fakeRes();
  await events({ method, query: query || {}, body: body || {}, headers: { ...(admin ? { 'x-admin-password': 'pw' } : {}), 'x-forwarded-for': `10.29.0.${++seq}` }, socket: {} }, r);
  return r;
};

/* ───────── 一、資料層與 API ───────── */
console.log('\n── 一、通則規範的資料層與 API ──');
check('formatRulesBlock：全空 → 空字串（prompt 逐 byte 不變）', R.formatRulesBlock({ common: '', media: '', business: '', public: '' }, 'media') === '');
const rules = { common: '問地址先給院本部', media: '未公開數據說以新聞稿為準', business: '不報價', public: '參觀請看官網' };
const mb = R.formatRulesBlock(rules, 'media'), bb = R.formatRulesBlock(rules, 'business'), pb = R.formatRulesBlock(rules, 'public');
check('★ 媒體：共通＋媒體那份，不含業務那份', mb.includes('問地址先給院本部') && mb.includes('未公開數據') && !mb.includes('不報價'), mb);
check('★ 業務：共通＋業務那份，不含媒體那份', bb.includes('問地址先給院本部') && bb.includes('不報價') && !bb.includes('未公開數據'), bb);
check('　 廠商／一般民眾還沒有問答管道：只帶共通，不帶 public 那份', pb.includes('問地址先給院本部') && !pb.includes('參觀請看官網'));
check('　 措辭寫明衝突時以既有規則為準（不能用通則推翻憲法與內建規則）', /衝突時以上面為準/.test(mb));
check('　 parseRuleRows 略過不認得的對象', R.parseRuleRows([['hack', 'x'], ['media', ' 甲 ', 't']]).rules.media === '甲' && !('hack' in R.parseRuleRows([['hack', 'x']]).rules));

reset();
book.events = [['id']];
let r = await call('GET', { action: 'answer_rules' }, null, false);
check('★ 沒有管理員密碼：讀不到（401）', r.statusCode === 401 && !(r.body && r.body.rules), r.statusCode);
r = await call('POST', {}, { action: 'answer_rules_save', ta: 'media', content: '甲' }, false);
check('★ 沒有管理員密碼：存不進去，分頁也沒被建', r.statusCode === 401 && !book.answer_rules, r.statusCode);
r = await call('GET', { action: 'answer_rules' });
check('　 分頁還不存在：回四份空的，不在讀的時候建分頁', r.statusCode === 200 && Object.values(r.body.rules).every((v) => v === '') && !book.answer_rules && r.body.max_len === R.RULES_MAX_LEN, JSON.stringify([r.statusCode, r.body]));
r = await call('POST', {}, { action: 'answer_rules_save', ta: 'business', content: '客戶問價格，請他留需求' });
check('★ 存業務那份：建分頁、寫進自己那一列', r.statusCode === 200 && Array.isArray(book.answer_rules) && book.answer_rules[0][0] === '對象' && book.answer_rules[3]?.[0] === 'business' && book.answer_rules[3][1] === '客戶問價格，請他留需求', JSON.stringify(book.answer_rules));
r = await call('POST', {}, { action: 'answer_rules_save', ta: 'common', content: '問地址先給院本部' });
r = await call('GET', { action: 'answer_rules' });
check('　 讀回來：共通與業務各自分開', r.body.rules.common === '問地址先給院本部' && r.body.rules.business === '客戶問價格，請他留需求' && r.body.rules.media === '' && !!r.body.updated.business, JSON.stringify(r.body));
r = await call('POST', {}, { action: 'answer_rules_save', ta: 'evil', content: 'x' });
check('　 不認得的對象 → 400', r.statusCode === 400, r.statusCode);
r = await call('POST', {}, { action: 'answer_rules_save', ta: 'media', content: '字'.repeat(R.RULES_MAX_LEN + 1) });
check('　 超過字數上限 → 400，不寫入', r.statusCode === 400 && /上限/.test(r.body.error) && !(book.answer_rules[2] && book.answer_rules[2][1]), r.body && r.body.error);
R.invalidateRulesCache();
const live = await R.getAnswerRules();
check('　 問答端讀得到剛存的（存檔會清快取）', live.business === '客戶問價格，請他留需求' && live.common === '問地址先給院本部');
const n = calls.filter((c) => c[0] === 'read').length;
await R.getAnswerRules(); await R.getRulesBlock('media');
check('★ 問答端有 60 秒快取：連續讀不多打 Sheets', calls.filter((c) => c[0] === 'read').length === n);
const dc = read('lib/data-class.js');
check('　 新分頁有資料分級', /answer_rules: T\('press', '內部'/.test(dc));

/* ───────── 二、接進米亞的回答 ───────── */
console.log('\n── 二、接進米亞的回答 ──');
const rt = read('lib/line-runtime.js'), rep = read('lib/line-reporter.js'), chat = read('api/chat.js');
check('★ LINE 唯一模型入口 askAnthropic()：語氣偏好後面接通則，企業場用業務那份', /const styleRules = \[formatStyleRules\(await getMemories\(\)\), await getRulesBlock\(business \? 'business' : 'media'\)\]\.filter\(Boolean\)\.join\('\\n'\);/.test(rt));
check('　 LINE 答案出口檢查算得到同一段（模型看到的字）', /const styleRules = \[formatStyleRules\(memories\), await getRulesBlock\(isBusinessEvent\(event\) \? 'business' : 'media'\)\]/.test(rep));
check('★ LINE：企業場也帶機構資料，敏感場次照舊不帶', /const orgBlock = sensitive \? '' : isBusinessEvent\(event\)/.test(rep) && /提醒對方向業務窗口確認/.test(rep)); // 行為面見 test-batch229-wiring.mjs
check('★ 網頁：通則接在 system prompt；企業場（非敏感）帶機構資料；記者場網頁維持不帶機構資料', /const rulesBlock = await getRulesBlock\(business \? 'business' : 'media'\);/.test(chat)
  && /const orgBlock = \(business && !isSensitiveEvent\(event\)\) \? \(await getOrgBlock\(\)\)\.replace\('提醒記者向新聞聯絡人確認', '提醒對方向業務窗口確認'\) : '';/.test(chat)
  && /const systemPrompt = systemPromptFor\(event\) \+ orgBlock \+ \(rulesBlock \? '\\n' \+ rulesBlock : ''\);/.test(chat));
check('　 企業場金額出口檢查照舊只認這一場的知識庫（憲法第 5 條）', /guardBusinessAnswer/.test(chat) && /guardBusinessAnswer/.test(rep));

/* ───────── 三、後台畫面 ───────── */
console.log('\n── 三、後台畫面 ──');
const rv = read('public/rules-view.js'), idx = read('public/index.html'), nav = read('public/admin-nav.js');
const win = {};
runInNewContext(rv, { window: win, fetch: () => Promise.reject(new Error('no')) });
check('★ 通則頁可編輯：renderTa／renderConstitution 收 edit 參數', /function renderTa\(el, data, ta, prefs, edit\)/.test(rv) && /function renderConstitution\(el, data, edit\)/.test(rv));
check('　 編輯區寫明「請求，不是保證」（CLAUDE.md 第 2 條）', /請求，不是保證/.test(win.MiaRules.SOFT_NOTE));
check('　 條文一律 textContent（沒有 innerHTML）', !/\.innerHTML\s*=/.test(rv));
check('　 廠商／一般民眾那份明講還沒接上問答管道', /目前米亞還沒有專門回答廠商／一般民眾的管道/.test(rv));
check('　 通則頁不再整段列憲法條文，改指向「米亞通用憲法與法律」', !/適用的憲法條文/.test(rv) && /米亞通用憲法與法律/.test(rv));
check('　 機構一般資料（工研院在哪、有幾個所）的入口', /機構一般資料/.test(rv) && idx.includes("orgHref: ta === 'media' ? '' : '#rules-media'") && /id="org-kb-block"/.test(idx.slice(idx.indexOf('<div id="view-rules"'), idx.indexOf('<div id="view-contacts"'))));
check('★ 後台讀寫 answer_rules；/rules（不需密碼）不讀', /action=answer_rules'/.test(idx) && /action: 'answer_rules_save'/.test(idx) && !/answer_rules/.test(read('public/rules.html')));
check('★ 底部按鈕改名「米亞通用憲法與法律」', (nav.match(/label: '米亞通用憲法與法律'/g) || []).length === 2 && !/label: 'AI 憲法'/.test(nav));
check('★ 版本按鈕寫「更新日誌」，抽屜標題同名', /`Mia \$\{changelog\.latest\}・更新日誌`/.test(idx) && /<h2 id="ver-title">更新日誌<\/h2>/.test(idx) && !/更新內容/.test(idx));
check('　 品牌名一行，不再分三行', /<h2>工研院活動 AI 溝通平台<\/h2>/.test(idx) && !/ITRI Event AI/.test(idx));

/* ───────── 四、密碼頁與訓練頁 ───────── */
console.log('\n── 四、密碼頁不閃、訓練頁換字 ──');
for (const p of ['geo', 'report', 'registrations', 'media']) {
  const html = read(`public/${p}.html`);
  const head = html.slice(0, html.indexOf('</head>'));
  // 包在函式裡：頁面自己的 script 有 const H 之類的全域名字，head 裡宣告全域變數會讓整頁的 script 載不起來（走查時抓到 geo 整頁空白）
  check(`　 ${p}：head 那段包在函式裡，不宣告任何全域變數`, /<script>\/\*[^*]*\*\/\n\(function\(\)\{try\{/.test(head) && !/<script>[^<]*\n(var|let|const) /.test(head));
  check(`★ ${p}：帶著登入進來先藏密碼頁（head 裡就判斷），驗證沒過再露出來`,/sessionStorage\.getItem\('itri_pwd'\)[\s\S]{0,80}classList\.add\('auto-login'\)/.test(head) && /html\.auto-login #gate\{display:none\}/.test(head) && /classList\.remove\('auto-login'\)/.test(html.slice(html.indexOf('</head>'))));
}
const tr = read('public/training.html');
const trWin = {};
const fnSrc = tr.slice(tr.indexOf('const TRAIN_NAMES'), tr.indexOf('/** 依這一場的對象換畫面文字'));
runInNewContext(fnSrc + '\nthis.go = (who, s) => { interlocutor = who; return relabelTraining(s); };', Object.assign(trWin, { interlocutor: 'media' }));
check('★ 客戶：頁首「媒體訓練模式」→「客戶應對訓練模式」', trWin.go('client', '媒體訓練模式') === '客戶應對訓練模式', trWin.go('client', '媒體訓練模式'));
check('　 客戶：「彙整媒體訓練 — 全部活動」→「彙整客戶應對訓練 — 全部活動」', trWin.go('client', '彙整媒體訓練 — 全部活動') === '彙整客戶應對訓練 — 全部活動');
check('　 客戶：「某場 — 媒體訓練」→「某場 — 客戶應對訓練」；換回記者也換得回來', trWin.go('client', '某場 — 媒體訓練') === '某場 — 客戶應對訓練' && trWin.go('media', '某場 — 客戶應對訓練') === '某場 — 媒體訓練');
check('　 活動名稱中間含「媒體訓練」不會被改', trWin.go('client', '媒體訓練成果發表會 — 媒體訓練') === '媒體訓練成果發表會 — 客戶應對訓練');
check('　 委員：審查答詢訓練', trWin.go('reviewer', '彙整媒體訓練') === '彙整審查答詢訓練');

console.log(`\n${fail ? '❌' : '✅'} 批次 229 測試：${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
