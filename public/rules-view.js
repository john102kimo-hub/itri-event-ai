// 米亞通用憲法與法律、各對象「通則規範」的畫面（批次 223 唯讀；批次 229 加上可編輯的通則）。
// 憲法與系統內建法規來自 /constitution.json（tools/build-constitution.mjs 從 docs/constitution.md 產生）。
// 可編輯的那幾份（共通／媒體／業務／廠商民眾）由呼叫端傳進來（後台用管理員身分讀寫 answer_rules），
// 這支只負責排版，自己不打 API、不存任何東西。
//
//   MiaRules.load()                                     → Promise<data>
//   MiaRules.renderConstitution(el, data, edit?)        → 憲法／法律・共通（可編輯）／系統內建法規／法案
//   MiaRules.renderTa(el, data, 'business', prefs, edit?) → 這個對象的通則（可編輯）＋機構資料入口＋內建法規＋回答偏好
//   edit：{ text, updated, maxLen, onSave(text) → Promise<{updated}> , orgHref?, common?, draft? }；沒傳就只能看
//   draft（批次 234）：建議稿。「帶入編輯框」只改編輯框，要再按儲存才會生效。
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

  // 可編輯的通則（批次 229）。字數、存檔狀態都在這一塊；存檔失敗把錯誤寫出來、內容留著不清掉。
  const SOFT_NOTE = '這裡寫的是請求，不是保證：米亞照做九成九。絕對不能發生的事（簡體字、亂報金額、洩漏個資）寫在憲法、由程式擋。存檔後約一分鐘生效。';
  function editorBox(title, lead, edit, placeholder) {
    const s = section(title, lead);
    if (!edit) return s;
    const id = 'rv-edit-' + Math.random().toString(36).slice(2, 8);
    const ta = h('textarea', 'rv-textarea');
    ta.id = id; ta.value = edit.text || ''; ta.rows = 8; ta.maxLength = edit.maxLen || 1500;
    ta.placeholder = placeholder || '';
    const label = h('label', 'rv-sr', title); label.htmlFor = id;
    const count = h('span', 'rv-count');
    const status = h('span', 'rv-status');
    status.setAttribute('aria-live', 'polite');
    const save = h('button', 'rv-save', '儲存');
    save.type = 'button';
    const meta = () => { count.textContent = `${ta.value.length}／${edit.maxLen || 1500} 字`; };
    meta();
    ta.addEventListener('input', () => { meta(); status.textContent = '尚未儲存'; });
    save.addEventListener('click', () => {
      save.disabled = true; status.textContent = '儲存中…';
      Promise.resolve(edit.onSave(ta.value)).then((r) => {
        status.textContent = '已儲存' + (r && r.updated ? `（${r.updated}）` : '') + '，約一分鐘內米亞會照著做';
      }).catch((e) => { status.textContent = '沒存成功：' + ((e && e.message) || '請再試一次'); })
        .then(() => { save.disabled = false; });
    });
    const bar = h('div', 'rv-editbar');
    bar.append(save, count, status);
    s.append(label, ta, bar, h('p', 'rv-soft', SOFT_NOTE + (edit.updated ? `　上次修改：${edit.updated}` : '')));
    if (edit.draft) s.insertBefore(draftBox(edit, ta, () => { meta(); status.textContent = '已帶入建議稿，尚未儲存'; }), label);
    return s;
  }

  // 建議稿（批次 234）。這顆按鈕**只改編輯框**，不呼叫 onSave、不打任何 API——評審實測前正式回答不能悄悄改掉。
  function draftBox(edit, ta, onFill) {
    const draft = edit.draft.trim();
    // 還沒接上管道的對象，存了也沒有套用
    const applied = !edit.notWired && (edit.text || '').trim() === draft;
    const box = h('details', 'rv-draft');
    box.setAttribute('open', '');
    const fill = h('button', 'rv-fill', '帶入編輯框');
    fill.type = 'button';
    fill.addEventListener('click', () => {
      const cur = ta.value.trim();
      if (cur && cur !== draft && !confirm('編輯框裡已經有內容，要用建議稿取代嗎？（按「儲存」之前不會生效）')) return;
      ta.value = draft;
      onFill();
      ta.focus();
    });
    box.append(h('summary', '', applied ? '建議稿（目前套用中）' : '建議稿（尚未套用）'), h('pre', 'rv-draft-text', draft), fill);
    return box;
  }

  function renderConstitution(el, data, edit) {
    const labels = data.ta_label || {};
    el.replaceChildren();
    el.append(h('p', 'rv-intro', LEAD));
    if (edit) {
      // 可以改的那一段在 13 條憲法後面，捲很久才到：最上面給一個直接跳過去的連結
      const jump = h('a', 'rv-link rv-jump', '跳到可以編輯的「共通通則」↓');
      jump.href = '#';
      jump.addEventListener('click', (e) => {
        e.preventDefault();
        const t = el.querySelector('#rv-common');
        if (!t) return;
        t.scrollIntoView({ block: 'start' });
        const ta = t.querySelector('textarea'); if (ta) ta.focus({ preventScroll: true });
      });
      el.append(jump);
    }
    const s1 = section('憲法', '只有改程式才能改，要過測試與審查。這裡不能編輯。');
    for (const a of data.articles) s1.append(article(a, labels, true));
    el.append(s1);
    if (edit) {
      const common = editorBox('法律・共通通則（可編輯）', '對媒體、業務、廠商／一般民眾都適用的回答方式。各對象自己的那份在左邊各組的「通則規範」。',
        edit, '例：被問到地址，先給院本部地址，再問對方要找哪個單位。\n例：被問到徵才、實習，請對方看工研院官網的人才招募頁。');
      common.id = 'rv-common';
      el.append(common);
      if (edit.orgHref) el.append(orgSection(edit.orgHref));
    }
    const s2 = section('法規（系統內建）', '寫在程式的提示詞裡，規則本身要改程式（括號裡寫了資料內容在哪裡改）。重要，但不是保證。');
    s2.append(regulationList(data.regulations.map((r) => r.text)));
    const s3 = section('法案（單場）', '每一場活動自己的資料，由承辦同仁在活動編輯頁維護。');
    s3.append(regulationList(data.acts));
    el.append(s2, s3);
  }

  // 共通「事實」（工研院在哪、有幾個所中心）不寫在規範裡，放機構一般資料（朱朱 12/08 問到）
  function orgSection(href) {
    const s = section('共通資料：機構資料', '「工研院在哪」「有幾個所、中心」「總機幾號」這類事實，不寫在規範裡，放在機構資料：LINE 問答與企業場都會參考。');
    const a = h('a', 'rv-link', '去編輯機構資料');
    a.href = href;
    s.append(a);
    return s;
  }

  // prefs：同仁在 LINE 交代的回答偏好（後台用管理員身分讀 answer_prefs 帶進來）。
  //   undefined＝這一頁沒有權限讀（/rules 不需要密碼）→ 整節不畫；null＝讀失敗；陣列＝讀到的生效中偏好。
  const TA_HINT = {
    media: '例：被問到還沒公開的技術數據，說「以正式新聞稿為準」，不要推測。',
    business: '例：客戶問價格或授權條件，請他留下需求，由業務窗口回覆。',
    public: '例：民眾問參觀導覽，請他看官網的參觀申請頁。',
  };
  // 還沒有獨立問答管道的對象：存得起來，但還不會送給模型（畫面要講清楚，不能讓人以為已經生效）
  const NOT_WIRED = { public: '目前米亞還沒有專門回答廠商／一般民眾的管道（他們從記者網頁或企業頁問，套用的是媒體或業務那份）。這份先存著，接上管道後就會生效。' };

  // 每一份規範適用誰、從哪個管道來（批次 234）。對照 api/chat.js、lib/line-reporter.js 選哪一份的規則：企業場用 business，其餘一律 media。
  const SCOPE = {
    media: { who: '記者。其他人在一般（非企業）場次提問，也套用這一份。', via: 'LINE 官方帳號「米亞」、網頁活動問答頁。' },
    business: { who: '企業客戶。', via: '客戶專屬問答頁（網頁）、企業說明會場次的問答、企業場的 LINE 問答。' },
    public: { who: '廠商與一般民眾。', via: '目前沒有專屬管道：他們從 LINE 或網頁問，套用的是「媒體」那一份（企業場套用「業務」）。這一份先存著，不會送給模型。' },
  };

  function scopeSection(ta) {
    const s = section('適用對象與管道');
    const dl = h('dl', 'rv-meta');
    dl.append(h('dt', '', '適用'), h('dd', '', SCOPE[ta].who), h('dt', '', '管道'), h('dd', '', SCOPE[ta].via));
    s.append(dl);
    return s;
  }

  // 共通規範在各對象頁唯讀顯示；要改到「米亞通用憲法與法律」那一頁改（只有一個編輯處，不會兩邊不一致）
  function commonSection(edit) {
    const s = section('共通規範（所有對象都適用）');
    if (!edit) { s.append(h('p', 'rv-next', '共通規範由同仁在後台維護，登入後台才看得到內容。')); return s; }
    const text = (edit.common || '').trim();
    s.append(h('p', text ? 'rv-common-text' : 'rv-next', text || '目前還沒有寫共通規範。'));
    const a = h('a', 'rv-link', '到「米亞通用憲法與法律」修改共通規範');
    a.href = '#constitution';
    s.append(a);
    return s;
  }

  function constitutionSection(n, href) {
    const s = section('AI 憲法', `另有 ${n} 條憲法適用這個對象，由程式保證。這份規範跟憲法衝突時以憲法為準。`);
    const a = h('a', 'rv-link', '看米亞通用憲法與法律');
    a.href = href;
    s.append(a);
    return s;
  }

  function renderTa(el, data, ta, prefs, edit) {
    if (!TA.includes(ta)) throw new Error('不認得的對象');
    const labels = data.ta_label || {};
    el.replaceChildren();
    el.append(scopeSection(ta), commonSection(edit));
    if (edit && edit.orgHref) el.append(orgSection(edit.orgHref));
    if (edit) {
      const box = editorBox(`${labels[ta]}通則（可編輯）`, '只套用在這個對象；對所有對象都適用的寫在共通規範。',
        { ...edit, notWired: !!NOT_WIRED[ta] }, TA_HINT[ta]);
      if (NOT_WIRED[ta]) box.insertBefore(h('p', 'rv-warn', NOT_WIRED[ta]), box.querySelector('textarea'));
      el.append(box);
    }
    const s2 = section('法規（系統內建）', '寫在程式的提示詞或設定裡，規則本身要改程式（括號裡寫了資料內容在哪裡改）。偶爾沒照做不至於出事。');
    s2.append(regulationList(data.regulations.filter((r) => r.ta.includes(ta)).map((r) => r.text)));
    el.append(s2);
    // /rules 沒有權限讀回答偏好（prefs === undefined）→ 那一節整個不畫
    if (prefs !== undefined) {
      const s3 = section('同仁交代的回答偏好', '同仁在 LINE 職員模式交代米亞的語氣偏好，全站通用、每一次回答都會帶上。這裡只能看；要改請在 LINE 對米亞說「忘記…」。');
      if (prefs === null) s3.append(h('p', 'rv-next', '讀不到回答偏好，請重新整理再試一次。'));
      else if (!prefs.length) s3.append(h('p', 'rv-next', '目前沒有生效中的偏好。在 LINE 進入職員模式、對米亞說「記住：回答再短一點」這類話，確認後就會出現在這裡。'));
      else s3.append(regulationList(prefs.map((p) => p.text)));
      el.append(s3);
    }
    el.append(constitutionSection(data.articles.filter((a) => a.ta.includes(ta)).length, edit ? '#constitution' : '/rules'));
  }

  const api = { load, renderConstitution, renderTa, TA, SOFT_NOTE };
  if (typeof window !== 'undefined') window.MiaRules = api;
})();
