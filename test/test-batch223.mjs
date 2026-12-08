// 批次 223：後台依對象（媒體／業務／廠商與一般民眾）重新組織＋AI 憲法頁。
//   一、AI 憲法資料：public/constitution.json 跟 docs/constitution.md 一致（改了 md 沒重產會紅）
//   二、每一條都標了適用對象，抽出的條文與程式出口對得上原文
//   三、媒體訓練頁 ?persona= 預選對象（白名單），選活動後網址留著 persona
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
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

console.log(`\n批次 223：通過 ${pass}，失敗 ${fail}`);
process.exit(fail ? 1 : 0);
