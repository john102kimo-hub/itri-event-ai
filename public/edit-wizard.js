// 編輯頁「一步步帶我」（批次 216）。只給草稿場次；一題只存那一題的欄位，沿用 update_edit。
// 完整表單的欄位與存檔流程不動。兩邊切換一律重新載入頁面，永遠只從伺服器上的值填。
// 用到 public/edit.html 的 EVENT_ID、EDIT_CODE、KB_TEMPLATE、toast、esc、loadMammoth、tidyWordText、dirty。
(function () {
  'use strict';
  const C = window.EditWizardCore;
  const BIZ_TEMPLATE = '【技術介紹】\n\n【技轉與合作規範】\n\n【目前技術進度】\n';
  const TYPES = ['記者會', '發表會', '論壇', '參訪', '企業說明會', '技術媒合會', '客戶參訪', '技術交流會', '聲明稿', '敏感新聞回應說明'];
  const INVITE_LONG = 800;
  const KB_HARD = 45000, KB_SOFT = 8000;
  // 順序照這裡，知識庫小節把最重要的排前面（存回去仍照原本順序）
  const KB_FIRST = ['新聞稿全文', '活動議程', '受訪者 / 發言人', '貴賓致詞'];
  const LABEL = { type: '活動類型', date: '日期與時間', invite: '媒體邀請函', kb: '活動資料', venue: '地點', contact: '聯絡窗口' };

  let ev = null;      // 伺服器上的最新值
  let idx = 0;        // 目前第幾題（== steps.length 是收尾檢查）
  let shown = {};     // 這一題顯示出來時的欄位值
  let busy = false;

  const $ = (id) => document.getElementById(id);
  const box = () => $('wizard');
  const html = (s) => esc(String(s ?? ''));
  const dateIso = (e) => eventDateIso(e);
  const biz = () => ev.guide.business;
  const kbLabel = () => (biz() ? '頁面內容' : '新聞稿與活動資料');

  function pageUrl(mode, step) {
    const p = new URLSearchParams(location.search);
    p.set('guide', mode);
    if (step) p.set('step', step); else p.delete('step');
    return `${location.pathname}?${p}`;
  }
  function goFull() { location.href = pageUrl('0'); }

  async function fetchEvent() {
    const res = await fetch(`/api/events?action=get_edit&id=${encodeURIComponent(EVENT_ID)}&code=${encodeURIComponent(EDIT_CODE)}`);
    const data = await res.json();
    if (!res.ok || data.error) throw new Error(data.error || '讀取失敗');
    return data;
  }
  async function post(fields) {
    const res = await fetch('/api/events', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_edit', id: EVENT_ID, code: EDIT_CODE, ...fields })
    });
    return { res, data: await res.json() };
  }

  /** 伺服器值換成這一題用的欄位形狀（日期欄可能是建立時間戳，不能當日期帶出來） */
  const values = (e, keys) => Object.fromEntries(keys.map((k) => [k, k === 'event_date' ? dateIso(e) : C.norm(e[k])]));

  const area = (id, label, value, rows, hint) =>
    // 開頭多放一個換行：瀏覽器會吃掉 textarea 內容的第一個換行，不放的話原本就空一行開頭的小節會被改掉
    `<div class="form-group"><label for="${id}">${html(label)}</label><textarea class="form-control" id="${id}" rows="${rows}" style="min-height:auto">\n${html(value)}</textarea>${hint ? `<div class="form-hint">${hint}</div>` : ''}</div>`;
  const input = (id, label, value, attrs, hint) =>
    `<div class="form-group"><label for="${id}">${html(label)}</label><input class="form-control" id="${id}" value="${html(value)}" ${attrs || ''}>${hint ? `<div class="form-hint">${hint}</div>` : ''}</div>`;

  let kbParts = null;
  const STEPS = {
    type: {
      fields: ['event_type'], q: () => '這是哪一種活動？',
      body: (v) => input('wz-type', '活動類型（選填）', v.event_type, 'list="wz-types"',
        '企業說明會、技術媒合會、客戶參訪、技術交流會＝給客戶看的企業場；聲明稿、敏感新聞回應說明＝敏感場次。其他類型直接打字就好。') +
        `<datalist id="wz-types">${TYPES.map((t) => `<option value="${t}"></option>`).join('')}</datalist>`,
      read: () => ({ event_type: $('wz-type').value })
    },
    date: {
      fields: ['event_date', 'event_time'], q: () => '哪一天辦？幾點？',
      body: (v) => input('wz-date', '活動日期', v.event_date, 'type="date"', '日期決定記者什麼時候看得到新聞稿，也是活動前提醒的依據。') +
        input('wz-time', '活動時間（選填）', v.event_time, 'placeholder="例：10:00"'),
      read: () => ({ event_date: $('wz-date').value, event_time: $('wz-time').value })
    },
    invite: {
      fields: ['invite_letter'], q: () => '活動前要給媒體什麼？',
      body: (v) => area('wz-invite', '媒體邀請函（整段貼上）', v.invite_letter, 10,
        '活動日之前，記者問米亞只會拿到這份邀請函；活動當天起自動改用新聞稿。還沒寫好可以先跳過。'),
      read: () => ({ invite_letter: $('wz-invite').value }),
      // 看過預覽之後又改了字：預覽作廢，要重新確認
      after: () => { $('wz-invite').oninput = () => { $('wz-extra').innerHTML = ''; }; }
    },
    kb: {
      fields: ['knowledge_base'], q: () => (biz() ? '客戶會問到什麼？' : '新聞稿和活動資料'),
      body: (v) => {
        kbParts = C.splitKb(v.knowledge_base, biz() ? BIZ_TEMPLATE : KB_TEMPLATE,
          biz() ? { otherBlanks: [KB_TEMPLATE] } : { freeHeading: '新聞稿全文' });
        if (!kbParts) {
          return '<div class="pre-now warn">這一場的資料不是照範本分段寫的，為了不弄亂原本的內容，請在<b>完整表單</b>裡修改。</div>' +
            '<button type="button" class="btn btn-outline" id="wz-kb-full">打開完整表單</button>';
        }
        const order = kbParts.sections.map((s, i) => ({ s, i }));
        const rank = (s) => { const r = KB_FIRST.indexOf(s.title); return r < 0 ? KB_FIRST.length : r; };
        order.sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i);
        const hint = biz() ? 'AI 助理只會根據這裡寫的回答客戶。不要寫價格。' : '米亞只會根據這裡寫的回答記者，沒寫的就說沒有資料。不用每格都填。';
        return `<div class="form-hint" style="margin-bottom:12px">${hint}</div>` + order.map(({ s, i }) =>
          (s.title === '新聞稿全文' ? '<div class="form-group"><input type="file" id="wz-word" accept=".docx" style="display:none"><button type="button" class="btn btn-outline" id="wz-word-btn"><i class="ti ti-file-type-docx"></i> 新聞稿從 Word 檔匯入</button></div>' : '') +
          area(`wz-kb-${i}`, s.title, s.body, s.title === '新聞稿全文' ? 10 : 4)).join('');
      },
      read: () => {
        if (!kbParts) return {};
        const sections = kbParts.sections.map((s, i) => ({ ...s, body: $(`wz-kb-${i}`).value.replace(/\r\n?/g, '\n').replace(/\n+$/, '') }));
        // 空的知識庫一個字都沒填：不要把空範本寫進去
        const untouched = kbParts.sections.every((s, i) => s.body === sections[i].body);
        return untouched ? {} : { knowledge_base: C.composeKb(sections) };
      },
      after: () => {
        if (!kbParts) { $('wz-kb-full').onclick = goFull; return; }
        if (!$('wz-word')) return;
        $('wz-word-btn').onclick = () => $('wz-word').click();
        $('wz-word').onchange = async (e) => {
          const file = e.target.files[0]; e.target.value = '';
          if (!file) return;
          if (!/\.docx$/i.test(file.name)) return toast('只能匯入 .docx 檔；舊版 .doc 請先在 Word 另存成 .docx');
          try {
            const mammoth = await loadMammoth();
            const text = tidyWordText((await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value);
            if (!text) return toast('這個 Word 檔裡沒有讀到文字');
            const i = kbParts.sections.findIndex((s) => s.title === '新聞稿全文');
            const el = $(`wz-kb-${i}`);
            const replace = !el.value.trim() || confirm('新聞稿這一格已經有內容了。\n\n按「確定」＝用 Word 的內容取代\n按「取消」＝接在現有內容後面');
            el.value = replace ? text : el.value.trim() + '\n\n' + text;
            dirty = true;
            toast(`已匯入「${file.name}」（${text.length} 字），記得按「儲存並下一題」`);
          } catch (err) { toast('匯入失敗：' + err.message); }
        };
      }
    },
    venue: {
      fields: ['venue'], q: () => '在哪裡辦？',
      body: (v) => input('wz-venue', '活動地點', v.venue, 'placeholder="例：工研院中興院區 中興文薈廳"'),
      read: () => ({ venue: $('wz-venue').value })
    },
    contact: {
      fields: ['press_contact'], q: () => (biz() ? '客戶要找誰？' : '記者要找誰？'),
      body: (v) => input('wz-contact', biz() ? '聯絡窗口' : '新聞聯絡人（姓名和電話）', v.press_contact, 'placeholder="例：王小明 03-1234567 分機 8888"', '米亞答不出來時，會請對方找這裡填的人。'),
      read: () => ({ press_contact: $('wz-contact').value })
    }
  };

  function frame(inner, actions) {
    box().innerHTML = `<div class="wz-top"><span id="wz-progress">${idx < ev.guide.steps.length ? `第 ${idx + 1} 題，共 ${ev.guide.steps.length} 題` : '收尾檢查'}</span>
      <button type="button" class="wz-link" id="wz-full">改用完整表單（照片、其他欄位）</button></div>
      <div class="card">${inner}<div class="wz-actions">${actions}</div></div>`;
    $('wz-full').onclick = goFull;
    window.scrollTo?.(0, 0);
  }

  async function refresh() {
    ev = await fetchEvent();
    if (!ev.guide || !ev.guide.available) { dirty = false; goFull(); return false; } // 別人把它發布了：精靈到此為止
    return true;
  }

  async function show(i, typed) {
    try {
      if (!(await refresh())) return;
    } catch (e) { return fail(e, () => show(i, typed)); }
    idx = Math.max(0, Math.min(i, ev.guide.steps.length));
    dirty = !!typed;
    if (idx >= ev.guide.steps.length) return review();
    const key = ev.guide.steps[idx];
    const step = STEPS[key];
    shown = values(ev, step.fields);
    frame(`<h2 tabindex="-1" id="wz-q">${html(step.q())}</h2>${step.body({ ...shown, ...(typed || {}) })}<div id="wz-extra"></div>`,
      `${idx ? '<button type="button" class="btn btn-outline" id="wz-prev">上一題</button>' : ''}
       <button type="button" class="btn btn-outline" id="wz-skip">先跳過</button>
       <button type="button" class="btn btn-primary" id="wz-next">儲存並下一題</button>`);
    step.after?.();
    if ($('wz-prev')) $('wz-prev').onclick = () => leave(idx - 1);
    $('wz-skip').onclick = () => leave(idx + 1);
    $('wz-next').onclick = () => saveStep(false);
    $('wz-q').focus({ preventScroll: true });
  }

  function leave(to) {
    if (dirty && !confirm('這一題打的內容還沒儲存，確定離開？')) return;
    show(to);
  }

  function fail(e, retry) {
    toast('連線失敗：' + e.message, 7000);
    if ($('wz-next')) return;
    box().innerHTML = '<div class="card">讀不到資料。<div class="wz-actions"><button type="button" class="btn btn-primary" id="wz-retry">再試一次</button></div></div>';
    $('wz-retry').onclick = retry;
  }

  async function saveStep(confirmed) {
    if (busy) return;
    const key = ev.guide.steps[idx];
    const step = STEPS[key];
    const typed = step.read();
    const changed = C.changedFields(shown, typed);
    if (!Object.keys(changed).length) return show(idx + 1);

    if (changed.knowledge_base && changed.knowledge_base.length > KB_HARD) return toast(`內容 ${changed.knowledge_base.length} 字，超過上限 ${KB_HARD} 字`);
    if (changed.knowledge_base && changed.knowledge_base.length > KB_SOFT && !confirm(`已超過建議的 ${KB_SOFT} 字，內容太長會讓 AI 回答變慢變貴，確定要存？`)) return;
    if (changed.invite_letter !== undefined && changed.invite_letter.length > KB_HARD) return toast('邀請函太長，存不進去');
    const cleared = Object.keys(changed).filter((k) => !changed[k]);
    if (cleared.length && !confirm('原本填好的內容會被清空，確定嗎？')) return;
    if (changed.invite_letter && !confirmed) return previewInvite(changed.invite_letter);

    busy = true; $('wz-next').disabled = true;
    try {
      const fresh = await fetchEvent();
      if (!fresh.guide?.available) { dirty = false; return goFull(); }
      const clash = C.conflicts(shown, values(fresh, step.fields), changed);
      if (clash.length) {
        const now = values(fresh, step.fields);
        ev = fresh; shown = now;
        $('wz-extra').innerHTML = '<div class="pre-now warn" role="alert">這一題剛剛被別人改過。目前存著的是：' +
          clash.map((k) => `<pre class="wz-pre">${html(now[k].slice(0, 600) || '（空白）')}</pre>`).join('') +
          '你打的內容還在上面；確定要用你的版本蓋過去，再按一次「儲存並下一題」。</div>';
        return;
      }
      const { res, data } = await post(changed);
      if (!res.ok || data.error) return toast(data.error || '儲存失敗', 8000);
      dirty = false;
      toast('✓ 已儲存');
      // 類型一改，問的題目與頁面版型都不同：整頁重新載入
      if (key === 'type') { location.href = pageUrl('1', ev.guide.steps[idx + 1]); return; }
      busy = false;
      await show(idx + 1);
    } catch (e) { toast('儲存失敗：' + e.message, 7000); }
    finally { busy = false; if ($('wz-next')) $('wz-next').disabled = false; }
  }

  function previewInvite(text) {
    $('wz-extra').innerHTML = `<div class="pre-now" role="alert"><b>確認一下這份邀請函（共 ${text.length} 字）</b>
      <pre class="wz-pre">${html(text.slice(0, 300))}${text.length > 300 ? '…' : ''}</pre>
      ${text.length > INVITE_LONG ? '<div class="pre-now warn">邀請函通常很短。如果這是新聞稿全文，請按「回去改」，貼到下一題的新聞稿欄位。</div>' : ''}
      ${shown.invite_letter ? `<div>會整份換掉目前的邀請函（${shown.invite_letter.length} 字）。</div>` : ''}
      <div class="wz-actions"><button type="button" class="btn btn-outline" id="wz-inv-back">回去改</button><button type="button" class="btn btn-primary" id="wz-inv-ok">確認寫入</button></div></div>`;
    $('wz-inv-back').onclick = () => { $('wz-extra').innerHTML = ''; $('wz-invite').focus(); };
    $('wz-inv-ok').onclick = () => saveStep(true);
    $('wz-inv-ok').focus();
  }

  function review() {
    const g = ev.guide;
    const summary = (key) => {
      const v = values(ev, STEPS[key].fields);
      if (key === 'kb') return g.missing.includes('kb') ? '' : `${v.knowledge_base.length} 字`;
      if (key === 'invite') return v.invite_letter ? `${v.invite_letter.length} 字` : '';
      return Object.values(v).filter(Boolean).join(' ');
    };
    const rows = g.steps.map((k, i) => {
      const s = summary(k);
      const label = k === 'kb' ? kbLabel() : LABEL[k];
      return `<li><span>${html(label)}</span><span class="${s ? '' : 'wz-none'}">${html(s || '還沒填')}</span><button type="button" class="wz-link" data-go="${i}">修改</button></li>`;
    }).join('');
    const asked = g.kb_missing.length ? `<div class="pre-now">記者常問但資料裡還沒寫：<b>${html(g.kb_missing.join('、'))}</b>。可以現在補，也可以之後再補。</div>` : '';
    const blocked = g.blockers.length;
    frame(`<h2 tabindex="-1" id="wz-q">收尾檢查</h2><ul class="wz-list">${rows}</ul>${asked}
      ${blocked ? `<div class="pre-now warn">發布前還缺：<b>${html(g.blockers.join('、'))}</b></div>` : '<div class="pre-now ok">必填都齊了。按下發布才會對外，不按就維持未發布。</div>'}<div id="wz-extra"></div>`,
      `<button type="button" class="btn btn-outline" id="wz-later">先不發布</button>
       <button type="button" class="btn btn-primary" id="wz-publish" ${blocked ? 'disabled' : ''}>${biz() ? '發布給客戶' : '發布'}</button>`);
    box().querySelectorAll('[data-go]').forEach((b) => { b.onclick = () => show(+b.dataset.go); });
    $('wz-later').onclick = goFull;
    $('wz-publish').onclick = () => publish(false);
    $('wz-q').focus({ preventScroll: true });
  }

  // 發布只送狀態，其他欄位用伺服器上已經存好的值。「沒有邀請函」的確認每次都重新問，不記住。
  async function publish(ack) {
    if (busy) return;
    if (!ack && !(ev.invite_letter === '' && !biz() && dateIso(ev) > todayTaipeiIso()) &&
        !confirm(biz() ? '確定要發布嗎？客戶拿到連結就能打開並提問。' : '確定要發布這場活動嗎？發布後記者就能透過連結問到這裡的內容。')) return;
    busy = true;
    try {
      const { res, data } = await post(ack ? { status: 'active', ack_no_invite: true } : { status: 'active' });
      if (data.code === 'pre_event_no_invite') {
        $('wz-extra').innerHTML = `<div class="pre-now warn" role="alert">${html(data.error)}
          <div class="wz-actions"><button type="button" class="btn btn-outline" id="wz-pub-anyway">內容可以公開，照樣發布</button><button type="button" class="btn btn-primary" id="wz-pub-invite">先去填邀請函</button></div></div>`;
        $('wz-pub-anyway').onclick = () => publish(true);
        $('wz-pub-invite').onclick = () => show(ev.guide.steps.indexOf('invite'));
        $('wz-pub-invite').focus();
        return;
      }
      if (!res.ok || data.error) return toast(data.error || '發布失敗', 8000);
      dirty = false;
      toast('✓ 已發布');
      setTimeout(goFull, 900);
    } catch (e) { toast('發布失敗：' + e.message, 7000); }
    finally { busy = false; }
  }

  /** edit.html 載入完成後呼叫。回 true＝精靈接手畫面。 */
  window.startEditWizard = function (loaded) {
    if (!loaded.guide || !loaded.guide.available) return false;
    const p = new URLSearchParams(location.search);
    const mode = p.get('guide');
    const want = mode === '1' || (mode !== '0' && loaded.guide.missing.length > 0);
    $('wz-enter').hidden = false;
    $('wz-enter-btn').onclick = () => { location.href = pageUrl('1'); };
    if (!want) return false;
    ev = loaded;
    document.getElementById('editor').style.display = 'none';
    box().style.display = 'block';
    box().addEventListener('input', () => { dirty = true; });
    const at = loaded.guide.steps.indexOf(p.get('step'));
    const first = loaded.guide.steps.findIndex((k) => loaded.guide.missing.includes(k));
    show(at >= 0 ? at : first >= 0 && mode !== '1' ? first : 0);
    return true;
  };
})();
