// 批次 223：後台依對象（媒體／業務／廠商與一般民眾）重新組織＋AI 憲法頁。
//   一、AI 憲法資料：public/constitution.json 跟 docs/constitution.md 一致（改了 md 沒重產會紅）
//   二、每一條都標了適用對象，抽出的條文與程式出口對得上原文
//   三、媒體訓練頁 ?persona= 預選對象（白名單），選活動後網址留著 persona
//   四、共用導覽依角色過濾：業務看不到管理員項目，不認得的角色什麼都不畫
//   五、/rules 唯讀頁：不要密碼、不打 API、不給搜尋引擎收錄
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import { build, serialize, parseConstitution, TA_MAP } from '../tools/build-constitution.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
const check = (l, c, d) => { c ? (pass++, console.log('✅ ' + l)) : (fail++, console.log('❌ ' + l + (d !== undefined ? '\n   ' + String(d).slice(0, 400) : ''))); };

/* ───────── 一、constitution.json 跟 md 一致 ───────── */
console.log('\n── 一、AI 憲法資料 ──');
const md = read('docs/constitution.md');
const json = read('public/constitution.json');
check('★ public/constitution.json 跟 docs/constitution.md 一致（不一致請跑 node tools/build-constitution.mjs）', serialize(build(md)) === json);
let checkExit = 0;
try { execFileSync(process.execPath, ['tools/build-constitution.mjs', '--check'], { cwd: ROOT, stdio: 'ignore' }); } catch (e) { checkExit = e.status || 1; }
check('　 --check 指令本身也回報一致', checkExit === 0);
// 改了 md 沒重產：模擬改一個字，產出必須不同（證明這道檢查擋得住）
const tampered = md.replace('經過台灣繁體轉換', '經過繁體轉換');
check('　 md 改一個字，產出就不同（這道檢查擋得住過期）', tampered !== md && serialize(build(tampered)) !== json);

/* ───────── 二、條文與對象 ───────── */
console.log('\n── 二、條文與適用對象 ──');
const data = JSON.parse(json);
const mdRows = md.split('\n').filter((l) => /^\| \d+ \| /.test(l));
check('條數跟 md 表格列數一樣', data.articles.length === mdRows.length && data.articles.length >= 13, `${data.articles.length} vs ${mdRows.length}`);
check('條號從 1 連號', data.articles.every((a, i) => a.no === i + 1));
const plainMd = md.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1');
check('每一條條文都出現在 md 原文裡（沒有改寫）', data.articles.every((a) => plainMd.includes(a.text)), data.articles.filter((a) => !plainMd.includes(a.text)).map((a) => a.no).join());
check('每一條都有程式出口與測試', data.articles.every((a) => a.exits.length > 0 && a.tests.length > 0), data.articles.filter((a) => !a.exits.length || !a.tests.length).map((a) => a.no).join());
const TAS = ['media', 'business', 'public', 'internal'];
check('每一條都標了適用對象（白名單代號）、附理由', data.articles.every((a) => a.ta.length && a.ta.every((t) => TAS.includes(t)) && a.why));
check('業務適用第 4、5、13 條', [4, 5, 13].every((n) => TA_MAP[n].ta.includes('business')));
check('媒體適用第 2、3、6、7、8 條', [2, 3, 6, 7, 8].every((n) => TA_MAP[n].ta.includes('media')));
check('第 5 條（金額）只適用業務', TA_MAP[5].ta.join() === 'business');
check('三種對象都至少有一條', ['media', 'business', 'public'].every((t) => data.articles.some((a) => a.ta.includes(t))));
check('法規每一項都標了對象', data.regulations.length >= 5 && data.regulations.every((r) => r.text && r.ta.length));
check('法案有列出來', data.acts.length >= 3 && data.acts.includes('媒體邀請函'));
// 新增一條沒標對象要紅
const extraRow = mdRows[mdRows.length - 1].replace(/^\| \d+ \|/, `| ${mdRows.length + 1} |`);
let threw = '';
try { build(md.replace(mdRows[mdRows.length - 1], mdRows[mdRows.length - 1] + '\n' + extraRow)); } catch (e) { threw = e.message; }
check('憲法多一條、沒標對象 → 產生時就報錯', /還沒標適用對象/.test(threw), threw);
check('parseConstitution 認得邊界句', parseConstitution(md).articles.find((a) => a.no === 1).boundary.startsWith('詞表轉換'));

/* ───────── 三、媒體訓練 ?persona= ───────── */
console.log('\n── 三、媒體訓練 persona 參數 ──');
const tr = read('public/training.html');
check('★ 讀 ?persona=、白名單比對 INTERLOCUTORS、不認得就維持記者', /const personaParam = params\.get\('persona'\);\n  if \(personaParam && personaParam !== 'media' && INTERLOCUTORS\.some\(\(x\) => x\.id === personaParam\)\) interlocutor = personaParam;/.test(tr));
check('　 預選在畫對象按鈕之前（按鈕顯示選中的是預選那個）', tr.indexOf("const personaParam = params.get('persona')") < tr.indexOf('renderInterlocutorPicker(); // 沒帶 persona'));
check('　 選活動後網址保留 code 與 persona', /'\/training\?id=' \+ encodeURIComponent\(id\) \+ \(TRAINING_CODE \? '&code=' \+ encodeURIComponent\(TRAINING_CODE\) : ''\) \+ \(interlocutor !== 'media' \? '&persona=' \+ encodeURIComponent\(interlocutor\) : ''\)/.test(tr));
check('　 活動標題載入後依預選對象換成「主管訓練」', (tr.match(/if \(interlocutor !== 'media'\) applyInterlocutor\(\);/g) || []).length >= 3);
check('　 接著練（暫存還原）仍以暫存記的對象為準（批次 219 那行沒動）', /interlocutor = INTERLOCUTORS\.some\(\(x\) => x\.id === s\.interlocutor\) \? s\.interlocutor : 'media';/.test(tr));

/* ───────── 四、共用導覽的角色 ───────── */
console.log('\n── 四、共用導覽的角色 ──');
const navSrc = read('public/admin-nav.js');
const navWin = {};
runInNewContext(navSrc, { window: navWin, sessionStorage: { removeItem() {} }, location: { replace() {} } });
const Nav = navWin.MiaNav;
const allItems = (role) => [...Nav.groupsFor(role).flatMap((g) => g.items), ...Nav.footerFor(role)];
check('★ 不認得的角色什麼都不畫', Nav.render({ role: 'guest' }) === null && Nav.groupsFor('guest').length === 0 && Nav.footerFor(undefined).length === 0);
check('★ 業務看不到任何只給管理員的項目', allItems('sales').length > 0 && allItems('sales').every((it) => it.roles.includes('sales')));
check('　 業務只看到業務區（沒有媒體、廠商組）', Nav.groupsFor('sales').map((g) => g.id).join() === 'business');
check('　 業務的連結都進得去：不需密碼的 /rules 或 b2b 個人連結頁', allItems('sales').every((it) => /^\/(rules(\?ta=business)?|b2b#t=\w+)$/.test(it.href)), allItems('sales').map((it) => it.href).join());
check('　 管理員看得到三組＋AI 憲法', Nav.groupsFor('admin').map((g) => g.id).join() === 'media,business,public' && Nav.footerFor('admin').some((it) => it.id === 'constitution'));
const allIds = [...Nav.GROUPS.flatMap((g) => g.items), ...Nav.FOOTER].map((it) => it.id);
check('　 每個 id 不重複', new Set(allIds).size === allIds.length);
let drew = null; Nav.draw = (st) => { drew = st; };
check('　 render 交給畫面的資料就是該角色可見的那份', Nav.render({ role: 'sales', page: 'b2b-inbox' }) === drew && drew.groups.length === 1);
check('　 不看 sessionStorage 猜身分（只靠呼叫端給的 role）', !/sessionStorage\.getItem/.test(navSrc));

/* ───────── 五、/rules 唯讀頁 ───────── */
console.log('\n── 五、/rules 唯讀頁 ──');
const rulesHtml = read('public/rules.html');
const rv = read('public/rules-view.js');
const vj = JSON.parse(read('vercel.json'));
check('★ /rules 有 rewrite 到 rules.html', vj.rewrites.some((r) => r.source === '/rules' && r.destination === '/rules.html'));
const noindex = vj.headers.find((h) => /changelog/.test(h.source));
check('　 /rules 與 constitution.json 不給搜尋引擎收錄', !!noindex && ['/rules', '/rules.html', '/constitution.json'].every((u) => new RegExp('^' + noindex.source + '$').test(u)));
check('　 頁面本身也標 noindex', /<meta name="robots" content="noindex,nofollow">/.test(rulesHtml));
check('★ 不要密碼、不打 API（只讀靜態 constitution.json）', !/itri_pwd|\/api\//.test(rulesHtml + rv) && /fetch\('\/constitution\.json'/.test(rv));
check('　 ?ta= 只認白名單，其他一律回整部憲法', /MiaRules\.TA\.includes\(ta\)/.test(rulesHtml));
check('　 畫面只用 textContent（不插 HTML）', !/\.innerHTML\s*=|insertAdjacentHTML\(|document\.write\(/.test(rulesHtml + rv));
check('　 回答偏好那一節只在有傳資料時畫（細節在 test-batch223-prefs.mjs）', /if \(prefs === undefined\) return;/.test(rv));

/* ───────── 六、各頁接上導覽（方向三）───────── */
console.log('\n── 六、各頁接上導覽 ──');
const idxHtml = read('public/index.html');
check('★ 後台首頁：登入成功、自動登入兩條路都在顯示畫面後才畫導覽（enterNav）', (idxHtml.match(/getElementById\('app'\)\.style\.display = 'block';\n\s*enterNav\(\);/g) || []).length === 2);
check('　 網址 # 只認導覽清單裡的畫面，其他回活動管理', /if \(!views\.includes\(name\)\) name = 'events';/.test(idxHtml) && /MiaNav\.VIEWS\.includes\(h\)\) \? h : 'events'/.test(idxHtml));
check('　 沒登入不理會 # 的變化', /addEventListener\('hashchange', \(\) => \{ if \(state\.password\) showView/.test(idxHtml));
check('　 導覽清單的畫面都對得到後台首頁的區塊', Nav.VIEWS.every((v) => (v === 'constitution' || v.startsWith('rules-')) ? /id="view-rules"/.test(idxHtml) : idxHtml.includes(`id="view-${v}"`)), Nav.VIEWS.join());
check('　 版本小點與 Mia 版本小字留在原處（導覽只填 #mia-nav-groups，不重畫整個側欄）', /<nav id="mia-nav-groups"/.test(idxHtml) && /id="ver-btn"/.test(idxHtml) && /id="nav-more-btn"/.test(idxHtml));
const tr2 = read('public/training.html');
check('★ 媒體訓練：主管用 ?code= 進來永遠不畫導覽；後台密碼驗過才畫', /if \(!TRAINING_CODE && typeof MiaNav !== 'undefined'\) MiaNav\.render\(/.test(tr2) && (tr2.match(/MiaNav\.render\(/g) || []).length === 1);
const geo = read('public/geo.html');
const geoUnlock = (geo.match(/async function unlock\(\)\{[\s\S]*?\n\}/) || [''])[0];
check('　 AI 能見度：只在管理員密碼驗過的 unlock 裡畫（同仁 ?code= 那條不畫）', /MiaNav\.render\(\{ role: 'admin', page: 'geo' \}\)/.test(geoUnlock) && (geo.match(/MiaNav\.render\(/g) || []).length === 1);
check('　 記者名單健檢：管理員才畫', /if \(admin && typeof MiaNav !== 'undefined'\) MiaNav\.render\(/.test(read('public/media.html')));
check('　 成效報告：分析資料讀到（密碼對）才畫', /getElementById\('report'\)\.style\.display='block';\n\s*if \(typeof MiaNav !== 'undefined'\) MiaNav\.render\(/.test(read('public/report.html')));
check('　 列印（成效報告印 PDF）不印出側欄', /@media print\{#mia-shell,#mia-topbar,#mia-backdrop\{display:none!important\}/.test(navSrc));
check('　 收合狀態記在自己的 localStorage 鍵，不跟版本歷程共用', Nav.OPEN_KEY === 'mia_nav_open' && !/mia_seen_version/.test(navSrc));
check('　 目前所在那組一律展開；其他組照上次記的、沒記過就收著', Nav.isOpen('media', 'media', { media: false }) && !Nav.isOpen('business', 'media', {}) && Nav.isOpen('business', 'media', { business: true }));
check('　 手機選單是對話框：Esc 關、Tab 不跑出去、關掉焦點回原處', /e\.key === 'Escape'/.test(navSrc) && /e\.key !== 'Tab'/.test(navSrc) && /sheetOpener\.focus\(\)/.test(navSrc) && /'aria-modal', 'true'/.test(navSrc));
check('　 導覽不插 HTML（全部 createElement＋textContent）', !/innerHTML|insertAdjacentHTML/.test(navSrc));

console.log(`\n批次 223：通過 ${pass}，失敗 ${fail}`);
process.exit(fail ? 1 : 0);
