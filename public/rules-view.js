// AI 憲法與各對象「通則規範」的唯讀畫面（批次 223）。資料一律來自 /constitution.json
//（tools/build-constitution.mjs 從 docs/constitution.md 產生），這裡只負責排版，不存任何東西。
//
//   MiaRules.load()                          → Promise<data>
//   MiaRules.renderConstitution(el, data)    → 三層：憲法／法規／法案
//   MiaRules.renderTa(el, data, 'business')  → 適用這個對象的憲法條＋法規
//
// 全部用 textContent 寫入，不用 innerHTML（條文是資料）。
(function () {
  'use strict';
  const TA = ['media', 'business', 'public'];
  let cache = null;

  function load() {
    if (!cache) {
      cache = fetch('/constitution.json', { cache: 'no-cache' })
        .then((r) => { if (!r.ok) throw new Error('讀不到 AI 憲法資料'); return r.json(); })
        .catch((e) => { cache = null; throw e; });
    }
    return cache;
  }

  function h(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  const LEAD = '憲法寫在程式出口：模型就算照著相反的指示做，送出去之前也會被擋下。提示詞與設定只是請求，偶爾沒照做不至於出事的事才放在那裡。';

  function article(a, labels, showTa) {
    const box = h('article', 'rv-article');
    const head = h('div', 'rv-article-head');
    head.append(h('span', 'rv-no', `第 ${a.no} 條`), h('span', 'rv-lock', '程式保證'));
    box.append(head, h('p', 'rv-text', a.text));
    if (a.boundary) box.append(h('p', 'rv-boundary', '邊界：' + a.boundary));
    const meta = h('dl', 'rv-meta');
    if (showTa) meta.append(h('dt', '', '適用'), h('dd', '', a.ta.map((t) => labels[t] || t).join('、') + '。' + a.why));
    meta.append(h('dt', '', '程式出口'), h('dd', 'rv-code', a.exits.join('、')));
    meta.append(h('dt', '', '自動化測試'), h('dd', 'rv-code', a.tests.join('、')));
    box.append(meta);
    return box;
  }

  function section(title, lead) {
    const s = h('section', 'rv-section');
    s.append(h('h2', 'rv-h2', title));
    if (lead) s.append(h('p', 'rv-lead', lead));
    return s;
  }

  function regulationList(items) {
    const ul = h('ul', 'rv-list');
    for (const r of items) ul.append(h('li', '', r));
    return ul;
  }

  function renderConstitution(el, data) {
    const labels = data.ta_label || {};
    el.replaceChildren();
    el.append(h('p', 'rv-intro', LEAD));
    const s1 = section('憲法', '只有改程式才能改，要過測試與審查。這裡不能編輯。');
    for (const a of data.articles) s1.append(article(a, labels, true));
    const s2 = section('法規（全站）', '寫在提示詞、機構資料與同仁交代的回答偏好。重要，但不是保證。');
    s2.append(regulationList(data.regulations.map((r) => r.text)));
    const s3 = section('法案（單場）', '每一場活動自己的資料，由承辦同仁在活動編輯頁維護。');
    s3.append(regulationList(data.acts));
    el.append(s1, s2, s3);
  }

  // prefs：同仁在 LINE 交代的回答偏好（後台用管理員身分讀 answer_prefs 帶進來）。
  //   undefined＝這一頁沒有權限讀（/rules 不需要密碼）→ 整節不畫；null＝讀失敗；陣列＝讀到的生效中偏好。
  function renderTa(el, data, ta, prefs) {
    if (!TA.includes(ta)) throw new Error('不認得的對象');
    const labels = data.ta_label || {};
    el.replaceChildren();
    el.append(h('p', 'rv-intro', `跟${labels[ta]}有關的規則。上面兩節是程式保證，下面是寫在提示詞的法規。這一頁只能看、不能改。`));
    const mine = data.articles.filter((a) => a.ta.includes(ta));
    const s1 = section('適用的憲法條文', `${mine.length} 條。完整的 AI 憲法在左下角。`);
    for (const a of mine) {
      const box = article(a, labels, false);
      box.insertBefore(h('p', 'rv-why', a.why), box.querySelector('.rv-meta'));
      s1.append(box);
    }
    const s2 = section('法規', '寫在提示詞或設定裡，偶爾沒照做不至於出事。');
    s2.append(regulationList(data.regulations.filter((r) => r.ta.includes(ta)).map((r) => r.text)));
    el.append(s1, s2);
    if (prefs === undefined) return;
    const s3 = section('同仁交代的回答偏好', '同仁在 LINE 職員模式交代米亞的語氣偏好，全站通用、每一次回答都會帶上。這裡只能看；要改請在 LINE 對米亞說「忘記…」。');
    if (prefs === null) s3.append(h('p', 'rv-next', '讀不到回答偏好，請重新整理再試一次。'));
    else if (!prefs.length) s3.append(h('p', 'rv-next', '目前沒有生效中的偏好。在 LINE 進入職員模式、對米亞說「記住：回答再短一點」這類話，確認後就會出現在這裡。'));
    else s3.append(regulationList(prefs.map((p) => p.text)));
    el.append(s3);
  }

  const api = { load, renderConstitution, renderTa, TA };
  if (typeof window !== 'undefined') window.MiaRules = api;
})();
