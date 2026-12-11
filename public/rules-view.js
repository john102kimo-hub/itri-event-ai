// 米亞通用憲法與法律、各對象「通則規範」的畫面（批次 223 唯讀；批次 229 加上可編輯的通則）。
// 憲法與系統內建法規來自 /constitution.json（tools/build-constitution.mjs 從 docs/constitution.md 產生）。
// 可編輯的那幾份（共通／媒體／業務／廠商民眾）由呼叫端傳進來（後台用管理員身分讀寫 answer_rules），
// 這支只負責排版，自己不打 API、不存任何東西。
//
//   MiaRules.load()                                     → Promise<data>
//   MiaRules.renderConstitution(el, data, edit?, org?)  → 憲法／法律・共通通則／法律・機構資料／系統內建法規／法案
//   MiaRules.renderTa(el, data, 'business', prefs, edit?) → 這個對象的通則（可編輯）＋所有對象共用（收合）＋內建法規＋回答偏好
//   edit：{ text, updated, maxLen, onSave(text) → Promise<{updated}>, common?, org?, draft? }；沒傳就只能看
//   org（批次 235）：{ content, stats, limit, onSave(text) → Promise<{stats}> }；undefined＝沒有權限（不畫）、null＝讀失敗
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
  function editorBox(title, lead, edit, placeholder, extra) {
    const s = section(title, lead);
    if (extra) s.append(extra);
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
    // 已經照著存檔的就收起來：不然同一段文字上下出現兩次
    if (!applied) box.setAttribute('open', '');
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

  // 機構資料（批次 235 併進憲法頁）。它是事實，跟「回答方式」的共通通則分兩塊、各存各的。
  // 讀不到的時候**不給編輯框**：空框按下儲存會把整份清掉。
  function orgEditor(org) {
    const title = '法律・機構資料（可編輯）';
    const s = section(title, '機構資料是事實（組織、主管、地址），共通通則是回答方式；聲明稿類敏感場次只帶規則、不帶機構資料。');
    s.id = 'rv-org';
    if (!org) { s.append(h('p', 'rv-warn', '讀不到機構資料，請重新整理再試一次。')); return s; }
    s.append(
      h('p', 'rv-soft', '記者沒綁定任何一場活動、問「怎麼申請採訪」「工研院有幾個所」這類機構本身的事時，米亞只根據這份資料回答，並在內文說明這是工研院一般公開資料；綁定某一場時，這一場的資料沒寫到才會用。企業場（客戶專屬問答頁與企業場的 LINE 問答）也會用；聲明稿類敏感場次不用，記者場的網頁問答目前也不帶。'),
      h('p', 'rv-soft', `每一條一行，開頭寫更新日期，後面用「｜」接內容，例如「2026-05-01｜採訪申請：請洽傳播處新聞聯絡人，電話…」。同一條要換行，下一行直接接著寫（不用日期）。不要放會變的數字、規則、未公開的東西。上限 ${org.limit} 字。超過 180 天沒更新、或沒標日期的條目，下面會列出來；過期的機構資料等於替工研院講錯話，請定期複查。`));
    const ta = h('textarea', 'rv-textarea rv-mono');
    // 不設 maxLength：貼超過上限的內容會被瀏覽器默默截掉，改成儲存時擋下並講清楚
    ta.id = 'input-org-kb'; ta.value = org.content || ''; ta.rows = 12; ta.placeholder = '2026-05-01｜採訪申請：…';
    const label = h('label', 'rv-sr', title); label.htmlFor = ta.id;
    const status = h('span', 'rv-status');
    status.setAttribute('aria-live', 'polite');
    const save = h('button', 'rv-save', '儲存機構資料');
    save.type = 'button';
    const stats = h('div');
    const showStats = (st) => stats.replaceChildren(...orgStats(st));
    showStats(org.stats);
    ta.addEventListener('input', () => { status.textContent = '尚未儲存'; });
    save.addEventListener('click', () => {
      if (ta.value.length > org.limit) { status.textContent = `內容 ${ta.value.length} 字，超過上限 ${org.limit} 字，請刪減後再存`; return; }
      save.disabled = true; status.textContent = '儲存中…';
      Promise.resolve(org.onSave(ta.value)).then((r) => {
        if (r && r.stats) showStats(r.stats);
        status.textContent = '已儲存';
      }).catch((e) => { status.textContent = '沒存成功：' + ((e && e.message) || '請再試一次'); })
        .then(() => { save.disabled = false; });
    });
    const bar = h('div', 'rv-editbar');
    bar.append(save, status);
    s.append(label, ta, bar, stats);
    return s;
  }

  function orgStats(st) {
    if (!st) return [];
    const out = [h('p', 'rv-soft', `共 ${st.total} 條，${st.length} / ${st.limit} 字` + (st.newest ? `，最近更新 ${st.newest}` : ''))];
    const list = (items, title) => { if (items && items.length) out.push(h('p', 'rv-boundary', title), regulationList(items)); };
    list(st.pending, `📝 還沒填完／待核對（${(st.pending || []).length} 條，米亞不會使用；要生效須拿掉「【待填】／【待核對】」標記，而且不能留「＿＿」空格，日期改成當天）：`);
    list((st.stale || []).map((x) => `${x.date}（${x.days} 天前）${x.preview}`), `⚠️ 超過 180 天沒更新（${(st.stale || []).length} 條）：`);
    list(st.undated, `⚠️ 沒標更新日期（${(st.undated || []).length} 條）：`);
    return out;
  }

  function renderConstitution(el, data, edit, org) {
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
    }
    if (org !== undefined) el.append(orgEditor(org));
    const s2 = section('法規（系統內建）', '寫在程式的提示詞裡，規則本身要改程式（括號裡寫了資料內容在哪裡改）。重要，但不是保證。');
    s2.append(regulationList(data.regulations.map((r) => r.text)));
    const s3 = section('法案（單場）', '每一場活動自己的資料，由承辦同仁在活動編輯頁維護。');
    s3.append(regulationList(data.acts));
    el.append(s2, s3);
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

  function scopeList(ta) {
    const dl = h('dl', 'rv-meta');
    dl.append(h('dt', '', '適用'), h('dd', '', SCOPE[ta].who), h('dt', '', '管道'), h('dd', '', SCOPE[ta].via));
    return dl;
  }

  function preview(text) {
    const lines = text.split('\n').filter((l) => l.trim());
    const head = lines.slice(0, 3).join('\n');
    return lines.length > 3 || head.length > 150 ? head.slice(0, 150) + '…' : head;
  }

  function orgSummary(org) {
    const st = org && org.stats;
    if (!st) return '讀不到機構資料，請重新整理再試一次。';
    const waiting = (st.pending || []).length;
    if (!st.total && !waiting) return '目前沒有資料。';
    return `${st.total} 條，最後更新 ${st.newest || '（沒有標日期）'}` + (waiting ? `。另有 ${waiting} 條還沒填完，米亞不會使用` : '');
  }

  // 所有對象共用的東西收成一區（批次 235）：這裡只能看，要改到「米亞通用憲法與法律」那一頁（只有一個編輯處）。
  // admin＝後台（有權限讀）；/rules 不用密碼，看不到共通通則內容，也看不到機構資料。
  function sharedSection(data, ta, edit, admin) {
    const n = data.articles.filter((a) => a.ta.includes(ta)).length;
    const s = section('所有對象共用（唯讀）', `另有 ${n} 條 AI 憲法適用這個對象，由程式保證。這份規範跟憲法衝突時以憲法為準。`);
    const box = h('details', 'rv-shared');
    box.append(h('summary', '', edit ? '展開看共通通則與機構資料' : '展開看共通通則'), h('h3', 'rv-h3', '共通通則'));
    if (edit) {
      const text = (edit.common || '').trim();
      box.append(h('p', text ? 'rv-common-text' : 'rv-next', text ? preview(text) : '目前還沒有寫共通通則。'));
      box.append(h('h3', 'rv-h3', '機構資料'), h('p', 'rv-next', orgSummary(edit.org)));
    } else {
      box.append(h('p', 'rv-next', admin ? '讀不到通則，請重新整理再試一次。' : '共通通則由管理員在後台維護，登入後台才看得到內容。'));
    }
    const link = h('a', 'rv-link', admin ? '到「米亞通用憲法與法律」修改' : '看「米亞通用憲法與法律」（唯讀）');
    link.href = admin ? '#constitution' : '/rules';
    s.append(box, link);
    return s;
  }

  function renderTa(el, data, ta, prefs, edit) {
    if (!TA.includes(ta)) throw new Error('不認得的對象');
    const labels = data.ta_label || {};
    const admin = !!edit || prefs !== undefined;
    el.replaceChildren();
    const title = `${labels[ta]}通則`;
    const lead = '只套用在這個對象。';
    if (edit) {
      const box = editorBox(`${title}（可編輯）`, lead, { ...edit, notWired: !!NOT_WIRED[ta] }, TA_HINT[ta], scopeList(ta));
      if (NOT_WIRED[ta]) box.insertBefore(h('p', 'rv-warn', NOT_WIRED[ta]), box.querySelector('textarea'));
      el.append(box);
    } else {
      const box = section(title, lead);
      box.append(scopeList(ta), h('p', 'rv-next', admin ? '讀不到通則規範，請重新整理再試一次。' : `${title}由管理員在後台維護，登入後台才看得到內容。`));
      el.append(box);
    }
    el.append(sharedSection(data, ta, edit, admin));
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
  }

  const api = { load, renderConstitution, renderTa, TA, SOFT_NOTE };
  if (typeof window !== 'undefined') window.MiaRules = api;
})();
