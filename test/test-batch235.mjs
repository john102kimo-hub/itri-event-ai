// 批次 235：機構資料併進「米亞通用憲法與法律」頁；各對象通則規範頁的共用內容收成一區。
//   一、憲法頁順序：憲法 → 法律・共通通則 → 法律・機構資料 → 系統內建法規 → 法案；兩塊各自的編輯框與儲存
//   二、各對象頁：自己的通則最上面 → 所有對象共用（預設收合、只有一個連結）→ 內建法規 → 回答偏好
//   三、左下角拿掉「機構資料」，舊網址 /admin#org-kb 跳到憲法頁的機構資料區塊
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0, fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (detail ? '\n     ' + detail : '')); }
};

// ── 最小假畫面：只做 rules-view.js 用到的東西 ──
class Node {
  constructor(tag) { this.tag = tag; this.children = []; this.listeners = {}; this.className = ''; this.value = ''; this._text = ''; this.attrs = {}; }
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  append(...n) { for (const c of n) this.children.push(typeof c === 'string' ? Object.assign(new Node('#text'), { _text: c }) : c); }
  insertBefore(n, ref) { const i = this.children.indexOf(ref); this.children.splice(i < 0 ? this.children.length : i, 0, n); }
  replaceChildren(...n) { this.children = []; this._text = ''; this.append(...n); }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  click() { for (const f of this.listeners.click || []) f({ preventDefault() {} }); }
  focus() {} scrollIntoView() {}
  *all() { yield this; for (const c of this.children) yield* c.all(); }
  querySelector(sel) {
    return [...this.all()].find((n) => (sel[0] === '#' ? n.id === sel.slice(1) : n.tag === sel || n.className === sel.replace(/^\./, ''))) || null;
  }
}
const fetched = [];
const win = {};
runInNewContext(read('public/rules-view.js'), {
  window: win, document: { createElement: (t) => new Node(t) },
  fetch: (u) => { fetched.push(u); return Promise.reject(new Error('不該打')); },
  confirm: () => true,
});
const data = JSON.parse(read('public/constitution.json'));
const find = (el, pred) => [...el.all()].filter(pred);
const tags = (el, tag) => find(el, (n) => n.tag === tag);
const heads = (el) => tags(el, 'h2').map((n) => n.textContent);
const tick = () => new Promise((r) => setImmediate(r));

const { orgKbStats, ORG_KB_MAX_LEN } = await import('../lib/org-kb.js');
const CONTENT = '沒標日期的條目\n2020-01-01｜很舊的那一條\n2026-12-01｜新的那一條\n2026-12-02｜電話【待填】';
const NOW = Date.parse('2026-12-11T00:00:00+08:00');
const orgWith = (content, over = {}) => {
  const saved = [];
  return { saved, org: { content, stats: orgKbStats(content, NOW), limit: ORG_KB_MAX_LEN,
    onSave: async (t) => { saved.push(t); return { stats: orgKbStats(t, NOW) }; }, ...over } };
};
const editWith = (over = {}) => {
  const saved = [];
  return { saved, edit: { text: '', updated: '', maxLen: 1500, common: '', draft: '', onSave: async (t) => { saved.push(t); return {}; }, ...over } };
};

// ═══ 一、憲法頁 ═══════════════════════════════════════════════════════
console.log('\n── 一、憲法與法律頁 ──');
{
  const el = new Node('div');
  const rules = editWith({ text: '共通那一份' });
  const o = orgWith(CONTENT);
  win.MiaRules.renderConstitution(el, data, rules.edit, o.org);
  const h = heads(el);
  const want = ['憲法', '法律・共通通則（可編輯）', '法律・機構資料（可編輯）', '法規（系統內建）', '法案（單場）'];
  check('★ 順序：憲法 → 共通通則 → 機構資料（緊接著）→ 系統內建法規 → 法案', JSON.stringify(h) === JSON.stringify(want), h.join('｜'));
  const areas = tags(el, 'textarea');
  check('★ 兩個各自的編輯框，不併成一個', areas.length === 2 && areas[0].value === '共通那一份' && areas[1].value === CONTENT);
  check('　 機構資料不設 maxLength（貼超過上限的內容不能被默默截掉）', areas[1].maxLength === undefined);
  const text = el.textContent;
  check('★ 說明行：事實 vs 回答方式、敏感場次只帶規則不帶機構資料',
    text.includes('機構資料是事實（組織、主管、地址），共通通則是回答方式；聲明稿類敏感場次只帶規則、不帶機構資料。'));
  check('★ 180 天過期提醒、沒標日期、還沒填完的清單都在',
    /超過 180 天沒更新（1 條）/.test(text) && text.includes('很舊的那一條') && /沒標更新日期（1 條）/.test(text) && /米亞不會使用/.test(text) && text.includes('電話【待填】'));
  const orgBox = find(el, (n) => n.id === 'rv-org')[0];
  check('　 區塊有錨點 rv-org', !!orgBox);

  const saveBtn = find(orgBox, (n) => n.tag === 'button' && n.textContent === '儲存機構資料')[0];
  areas[1].value = '2026-12-11｜改過的內容';
  saveBtn.click(); await tick();
  check('★ 存機構資料只叫機構資料的儲存，不碰通則', o.saved.length === 1 && o.saved[0] === '2026-12-11｜改過的內容' && rules.saved.length === 0 && fetched.length === 0);
  check('　 存完用回傳的統計重畫（過期提醒消失）', !/超過 180 天沒更新（/.test(orgBox.textContent) && orgBox.textContent.includes('已儲存'));

  areas[1].value = 'x'.repeat(ORG_KB_MAX_LEN + 1);
  saveBtn.click(); await tick();
  check('★ 超過上限不送出，講清楚', o.saved.length === 1 && orgBox.textContent.includes('超過上限'));
}
{
  const el = new Node('div');
  win.MiaRules.renderConstitution(el, data, editWith().edit, null);
  const orgBox = find(el, (n) => n.id === 'rv-org')[0];
  check('★ 機構資料讀不到：不給編輯框、不給儲存鈕（空框按儲存會清掉整份）',
    !!orgBox && !tags(orgBox, 'textarea').length && !tags(orgBox, 'button').length && orgBox.textContent.includes('讀不到機構資料'));
}
{
  const el = new Node('div');
  const o = orgWith(CONTENT);
  win.MiaRules.renderConstitution(el, data, null, o.org);
  check('　 通則讀不到時，機構資料照樣能改', find(el, (n) => n.id === 'rv-org').length === 1 && tags(el, 'textarea').length === 1);
  const pub = new Node('div');
  win.MiaRules.renderConstitution(pub, data);
  check('★ 不用密碼的 /rules：沒有機構資料、沒有編輯框', !tags(pub, 'textarea').length && !heads(pub).some((x) => x.includes('機構資料')));
}

// ═══ 一之二、共通建議稿 ════════════════════════════════════════════════
{
  const draft = JSON.parse(read('public/answer-rules-draft.json')).drafts.common;
  const el = new Node('div');
  const rules = editWith({ draft });
  win.MiaRules.renderConstitution(el, data, rules.edit, orgWith(CONTENT).org);
  const box = find(el, (n) => n.id === 'rv-common')[0];
  const details = tags(box, 'details')[0];
  find(box, (n) => n.tag === 'button' && n.textContent === '帶入編輯框')[0].click();
  await tick();
  check('★ 共通通則有「帶入編輯框」：帶入的是共通建議稿', !!draft && tags(box, 'textarea')[0].value === draft.trim());
  check('★ 帶入不會儲存、不連線', rules.saved.length === 0 && fetched.length === 0);
  check('　 還沒套用時建議稿展開', 'open' in details.attrs);
  const same = new Node('div');
  win.MiaRules.renderConstitution(same, data, editWith({ draft, text: draft }).edit, null);
  const d2 = tags(find(same, (n) => n.id === 'rv-common')[0], 'details')[0];
  check('　 已經照著存檔的：標「目前套用中」並收合', d2.textContent.includes('目前套用中') && !('open' in d2.attrs));
  check('★ 後台把共通建議稿帶給憲法頁', /draft: \(dr && dr\.drafts && dr\.drafts\[key\]\) \|\| ''/.test(read('public/index.html')));
}

// ═══ 二、各對象通則規範頁 ══════════════════════════════════════════════
console.log('\n── 二、各對象通則規範 ──');
const COMMON = '第一行共通\n第二行共通\n第三行共通\n第四行共通';
for (const [ta, label] of [['media', '媒體'], ['business', '業務'], ['public', '廠商／一般民眾']]) {
  const el = new Node('div');
  const o = orgWith(CONTENT);
  win.MiaRules.renderTa(el, data, ta, [], editWith({ common: COMMON, org: o.org }).edit);
  const h = heads(el);
  check(`★ ${ta}：自己的通則最上面 → 所有對象共用 → 內建法規 → 回答偏好`,
    h[0] === `${label}通則（可編輯）` && h[1].startsWith('所有對象共用') && h[2].startsWith('法規') && h[3].includes('回答偏好') && h.length === 4, h.join('｜'));
  const shared = el.children[1];
  const details = tags(shared, 'details')[0];
  const links = tags(shared, 'a');
  check(`★ ${ta}：共用區預設收合、只有一個連結到憲法頁`, !!details && !('open' in details.attrs) && !details.open && links.length === 1 && links[0].href === '#constitution' && links[0].textContent === '到「米亞通用憲法與法律」修改');
  check(`　 ${ta}：整頁也只有這一個連到憲法頁的連結`, tags(el, 'a').length === 1);
  const t = details ? details.textContent : '';
  check(`★ ${ta}：共通通則只預覽前幾行`, t.includes('第一行共通') && t.includes('第三行共通') && !t.includes('第四行共通') && t.includes('…'));
  check(`★ ${ta}：機構資料顯示條數與最後更新日，不放原文`, /3 條/.test(t) && t.includes('2026-12-01') && !t.includes('很舊的那一條'), t);
  check(`　 ${ta}：衝突以憲法為準寫在收合區外面`, shared.textContent.replace(t, '').includes('跟憲法衝突時以憲法為準'));
  check(`　 ${ta}：適用對象與管道還在自己的通則那一塊`, el.children[0].textContent.includes('適用') && el.children[0].textContent.includes('管道'));
  check(`　 ${ta}：共用區沒有任何編輯框或按鈕`, !tags(shared, 'textarea').length && !tags(shared, 'button').length);
}
{
  const el = new Node('div');
  win.MiaRules.renderTa(el, data, 'business');
  const t = el.textContent;
  check('★ 業務的 /rules?ta=business：同一套結構、只能看', heads(el)[0] === '業務通則' && heads(el)[1].startsWith('所有對象共用') && !tags(el, 'textarea').length && !tags(el, 'button').length);
  check('★ 業務看不到機構資料與共通通則內容', !el.children[1].textContent.includes('機構資料') && t.includes('登入後台才看得到'));
  check('　 連結只能看：到 /rules', tags(el, 'a').length === 1 && tags(el, 'a')[0].href === '/rules' && /唯讀/.test(tags(el, 'a')[0].textContent));
}
{
  const el = new Node('div');
  win.MiaRules.renderTa(el, data, 'media', [], null);
  check('　 後台讀不到通則時講「讀不到」，不是「登入後台才看得到」', el.textContent.includes('讀不到通則') && !el.textContent.includes('登入後台才看得到'));
}

// ═══ 三、導覽與舊網址 ════════════════════════════════════════════════
console.log('\n── 三、導覽與舊網址 ──');
const navWin = {};
runInNewContext(read('public/admin-nav.js'), { window: navWin, sessionStorage: { removeItem() {} }, location: { replace() {} } });
const Nav = navWin.MiaNav;
check('★ 左下角沒有「機構資料」了', !Nav.footerFor('admin').some((it) => /機構資料/.test(it.label)) && !Nav.VIEWS.includes('org-kb'));
const idx = read('public/index.html');
const fn = idx.match(/function viewFromHash\(\) \{[\s\S]*?\n\}/)[0];
const viewOf = (hash) => runInNewContext(`${fn}; viewFromHash()`, { location: { hash }, window: { MiaNav: Nav }, MiaNav: Nav });
check('★ 舊網址 #org-kb 開憲法頁（不是掉回活動管理）', viewOf('#org-kb') === 'constitution', viewOf('#org-kb'));
check('　 其他網址照舊', viewOf('#constitution') === 'constitution' && viewOf('#rules-media') === 'rules-media' && viewOf('#nope') === 'events');
check('★ 畫完捲到機構資料區塊', /location\.hash === '#org-kb'[\s\S]{0,200}rv-org[\s\S]{0,200}scrollIntoView/.test(idx));
check('★ 舊的獨立頁拿掉了，沒有指向 #org-kb 的連結', !idx.includes('view-org-kb') && !/href=["']#org-kb|orgHref/.test(idx));
check('　 讀寫還是 org_kb／org_kb_save', idx.includes('/api/events?action=org_kb') && idx.includes("action: 'org_kb_save'"));
check('　 憲法裡「資料內容在哪裡改」指向新位置', /「米亞通用憲法與法律」頁的「機構資料」區塊編輯/.test(read('docs/constitution.md')) && !read('public/constitution.json').includes('左下角的「機構資料」頁'));

console.log(`\n${fail ? '❌' : '✅'} 批次 235 測試：${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
