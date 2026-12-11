// 後台共用導覽（批次 223，朱朱 12/08 選方向三：保留深綠側欄、三組可收合）。
//
// 接法（每一頁一行，放在 </body> 前）：
//   <script src="/admin-nav.js"></script>
// 然後在該頁**驗證成功之後**呼叫一次：
//   MiaNav.render({ role: 'admin', page: 'geo' });      // 管理員：全部
//   MiaNav.render({ role: 'sales', page: 'b2b-inbox' }); // 業務個人連結：只有業務區
// 不呼叫就不畫（主管用 ?code= 開媒體訓練、同仁用編輯碼開頁面，都不該看到後台導覽）。
// 不看 sessionStorage 猜身分：有的頁面在驗證前就先存了密碼，密碼錯時門還關著、導覽卻已經畫出來（設計審查抓到）。
//
// 頁面裡已經有 #mia-nav-groups（後台首頁的 #sidebar）就只填分組；沒有就整個側欄自己畫，
// 電腦版固定在左邊、手機版在頁面最上方放一個「選單」按鈕、點開才出現。
//
// 所有連結同分頁開：管理員密碼放在這個分頁的 sessionStorage，新分頁不保證帶得過去。
(function () {
  'use strict';

  // ── 資料：一份清單，管理員與業務各取所需 ──
  // roles：誰看得到。業務只列「用個人連結進得去」的項目；業務通則規範是不需要密碼的唯讀頁。
  // view：後台首頁裡的畫面（/admin#view）；primary：手機底部選單常駐的那幾個（其餘收進「更多」）。
  const GROUPS = [
    {
      id: 'media', label: '媒體',
      items: [
        { id: 'events', label: '活動管理', href: '/admin#events', view: 'events', primary: true, icon: 'calendar-event', roles: ['admin'] },
        { id: 'registrations', label: '活動報名', href: '/registrations', roles: ['admin'] },
        { id: 'analytics', label: '問答與成效', href: '/admin#analytics', view: 'analytics', primary: true, icon: 'chart-bar', roles: ['admin'] },
        { id: 'contacts', label: '記者與邀訪', href: '/admin#contacts', view: 'contacts', roles: ['admin'] },
        { id: 'training', label: '彙整媒體訓練', href: '/training', roles: ['admin'] },
        { id: 'geo', label: 'AI 能見度', href: '/geo', primary: true, icon: 'radar', roles: ['admin'] },
        { id: 'rules-media', label: '通則規範', href: '/admin#rules-media', view: 'rules-media', roles: ['admin'] },
      ],
    },
    {
      id: 'business', label: '業務',
      items: [
        { id: 'b2b-inbox', label: '企業洽案管理', href: '/b2b#t=inbox', roles: ['admin', 'sales'] },
        { id: 'b2b-clients', label: '客戶名單', href: '/b2b#t=clients', roles: ['admin', 'sales'] },
        { id: 'b2b-pages', label: '客戶專屬問答', href: '/b2b#t=pages', roles: ['admin'] },
        // 業務沒有編輯碼也沒有管理員密碼，進不了媒體訓練頁；業務從客戶頁的「帶這位客戶去練習」帶 code 進去
        { id: 'training-client', label: '客戶應對訓練', href: '/training?persona=client', roles: ['admin'] },
        { id: 'rules-business', label: '通則規範', href: '/admin#rules-business', view: 'rules-business', roles: ['admin'] },
        { id: 'rules-business-public', label: '通則規範', href: '/rules?ta=business', roles: ['sales'] },
      ],
    },
    {
      id: 'public', label: '廠商／一般民眾',
      items: [
        { id: 'rules-public', label: '通則規範', href: '/admin#rules-public', view: 'rules-public', roles: ['admin'] },
      ],
    },
  ];
  const FOOTER = [
    // 批次 234：機構資料是所有對象共用的事實，不放在任何一組的通則規範裡
    { id: 'org-kb', label: '機構資料（共用）', href: '/admin#org-kb', view: 'org-kb', roles: ['admin'] },
    { id: 'constitution', label: '米亞通用憲法與法律', href: '/admin#constitution', view: 'constitution', roles: ['admin'] },
    { id: 'hybrid', label: '雲地混合狀態', href: '/admin#hybrid', view: 'hybrid', roles: ['admin'] },
    { id: 'constitution-public', label: '米亞通用憲法與法律', href: '/rules', roles: ['sales'] },
  ];
  const ROLES = ['admin', 'sales'];
  /** 後台首頁認得的畫面（網址 #後面只接受這些，其他一律回活動管理） */
  const VIEWS = [...GROUPS.flatMap((g) => g.items), ...FOOTER].filter((it) => it.view).map((it) => it.view);
  const OPEN_KEY = 'mia_nav_open';
  const VER_KEY = 'mia_nav_ver';

  /** 這個角色看得到的分組（空的組拿掉）。不認得的角色回空陣列＝什麼都不畫。 */
  function groupsFor(role) {
    if (!ROLES.includes(role)) return [];
    return GROUPS
      .map((g) => ({ id: g.id, label: g.label, items: g.items.filter((it) => it.roles.includes(role)) }))
      .filter((g) => g.items.length);
  }
  function footerFor(role) {
    return ROLES.includes(role) ? FOOTER.filter((it) => it.roles.includes(role)) : [];
  }
  /** 某一頁屬於哪個分組的代號（沒有就空字串） */
  function groupIdOf(pageId) {
    const g = GROUPS.find((x) => x.items.some((it) => it.id === pageId));
    return g ? g.id : '';
  }
  /** 某一頁屬於哪個分組（給畫面標「目前在哪」與麵包屑）。 */
  function groupOf(pageId) {
    const g = GROUPS.find((x) => x.items.some((it) => it.id === pageId));
    return g ? g.label : '';
  }

  // ── 收合狀態：記在 localStorage；目前所在頁的那組一律展開 ──
  function readOpen() {
    try { const v = JSON.parse(localStorage.getItem(OPEN_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; }
  }
  function writeOpen(map) {
    try { localStorage.setItem(OPEN_KEY, JSON.stringify(map)); } catch (e) { /* 無痕視窗：這次有效、下次回預設 */ }
  }
  /** 要不要展開：目前那組一定展開；其他組照上次記的，沒記過就收著。 */
  function isOpen(groupId, currentGroup, saved) {
    if (groupId === currentGroup) return true;
    return saved[groupId] === true;
  }

  // ── 登出：只清後台自己的東西，然後整頁換回登入畫面（記憶體裡的密碼一起消失）──
  function logout() {
    if (typeof api.onLogout === 'function') { api.onLogout(); return; }
    try { sessionStorage.removeItem('itri_pwd'); } catch (e) { /* 無痕視窗 */ }
    location.replace('/admin');
  }

  // ── 畫面 ──
  function el(tag, attrs, text) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'className') n.className = v; else n.setAttribute(k, v === true ? '' : String(v));
    }
    if (text) n.textContent = text;
    return n;
  }
  function itemNode(it, page) {
    const a = el('a', {
      className: 'nav-item' + (it.primary ? '' : ' nav-secondary') + (it.id === page ? ' active' : ''),
      href: it.href, 'data-nav-id': it.id, 'data-view': it.view, 'aria-current': it.id === page ? 'page' : null,
    });
    // 圖示只給手機底部選單用（字很小，要靠圖示認）；電腦版不是每個字都配圖示
    if (it.icon) a.appendChild(el('i', { className: 'ti ti-' + it.icon + ' mn-ico', 'aria-hidden': 'true' }));
    a.appendChild(document.createTextNode(it.label));
    return a;
  }
  function fillGroups(host, st) {
    host.textContent = '';
    const saved = readOpen();
    const current = groupIdOf(st.page);
    for (const g of st.groups) {
      const open = isOpen(g.id, current, saved);
      const wrap = el('div', { className: 'mn-group' + (open ? '' : ' collapsed'), 'data-group': g.id });
      const listId = 'mn-list-' + g.id;
      const btn = el('button', { type: 'button', className: 'nav-label mn-group-btn', 'aria-expanded': open ? 'true' : 'false', 'aria-controls': listId }, g.label);
      btn.addEventListener('click', () => toggleGroup(g.id));
      const list = el('div', { className: 'mn-list', id: listId });
      g.items.forEach((it) => list.appendChild(itemNode(it, st.page)));
      wrap.appendChild(btn); wrap.appendChild(list);
      host.appendChild(wrap);
    }
  }
  function toggleGroup(id, force) {
    const wrap = document.querySelector('.mn-group[data-group="' + id + '"]');
    if (!wrap) return;
    const open = typeof force === 'boolean' ? force : wrap.classList.contains('collapsed');
    wrap.classList.toggle('collapsed', !open);
    const btn = wrap.querySelector('.mn-group-btn');
    if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    const saved = readOpen(); saved[id] = open; writeOpen(saved);
  }
  /** 換頁（後台首頁裡切畫面）時更新「目前在哪」，所在那組展開。 */
  function setActive(pageId) {
    if (rendered) rendered.page = pageId;
    document.querySelectorAll('[data-nav-id]').forEach((a) => {
      const on = a.getAttribute('data-nav-id') === pageId;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    const g = groupIdOf(pageId);
    const wrap = g && document.querySelector('.mn-group[data-group="' + g + '"]');
    if (wrap && wrap.classList.contains('collapsed')) {
      wrap.classList.remove('collapsed');
      const btn = wrap.querySelector('.mn-group-btn');
      if (btn) btn.setAttribute('aria-expanded', 'true');
    }
  }

  const SHELL_CSS = `
#mia-shell{position:fixed;left:0;top:0;bottom:0;width:220px;background:#0a2e22;color:#fff;display:flex;flex-direction:column;z-index:10;overflow-y:auto;font-family:'PingFang TC','Noto Sans TC','Microsoft JhengHei',sans-serif}
body.mia-has-nav{padding-left:220px}
html:has(body.mia-has-nav){scrollbar-gutter:stable}
#mia-shell .mn-head{box-sizing:border-box;min-height:90px;padding:22px 20px 18px;border-bottom:1px solid rgba(255,255,255,.08)}
#mia-shell .mn-brand{display:block;color:#fff;text-decoration:none;font-size:.95rem;font-weight:700;line-height:1.4}
#mia-shell .mn-ver{display:block;min-height:1.4em;margin-top:6px;font-size:.72rem;color:rgba(255,255,255,.6)}
#mia-shell .mn-foot{margin-top:auto;padding:16px 20px;border-top:1px solid rgba(255,255,255,.08)}
#mia-shell .mn-logout{display:block;width:100%;padding:0;border:0;background:none;color:rgba(255,255,255,.5);font:inherit;font-size:.82rem;text-align:left;cursor:pointer;line-height:1.5}
#mia-shell .mn-logout:hover{color:rgba(255,255,255,.8)}
#mia-shell .nav-item{display:block;padding:10px 20px 10px 32px;font-size:.88rem;color:rgba(255,255,255,.7);text-decoration:none}
#mia-shell .mn-foot .nav-item{padding:10px 0}
#mia-shell .nav-item:hover{background:rgba(255,255,255,.08);color:#fff}
#mia-shell .nav-item.active{background:#0F9E7A;color:#fff}
#mia-shell .mn-ico{display:none}
#mia-shell a:focus-visible,#mia-shell button:focus-visible,#mia-topbar button:focus-visible{outline:2px solid #fff;outline-offset:-2px}
#mia-topbar{display:none}
@media print{#mia-shell,#mia-topbar,#mia-backdrop{display:none!important}body.mia-has-nav{padding-left:0!important}}
#mia-backdrop{display:none}
@media (max-width:768px){
  body.mia-has-nav{padding-left:0}
  #mia-shell{display:none;width:min(280px,85vw);z-index:9050}
  #mia-shell.open{display:flex}
  #mia-backdrop.open{display:block;position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:9049}
  #mia-topbar{display:flex;align-items:center;gap:12px;padding:8px 12px;background:#0a2e22;color:#fff}
  #mia-topbar button{border:0;background:none;color:#fff;font:inherit;font-size:.9rem;padding:8px 4px;cursor:pointer}
  #mia-topbar .mn-where{font-size:.8rem;color:rgba(255,255,255,.7)}
}`;
  const GROUP_CSS = `
.mn-group-btn{display:flex;align-items:center;justify-content:space-between;width:100%;padding:16px 20px 8px;border:0;background:none;color:rgba(255,255,255,.55);font:inherit;font-size:.75rem;letter-spacing:1px;text-align:left;cursor:pointer;line-height:1.5}
.mn-group-btn::after{content:'';width:6px;height:6px;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:rotate(45deg);margin-right:4px}
.mn-group.collapsed .mn-group-btn::after{transform:rotate(-45deg)}
.mn-group-btn:hover{color:#fff}
.mn-group.collapsed .mn-list{display:none}
.mn-ico{display:none}
.mn-list .nav-item,#mia-nav-footer .nav-item,.mn-foot .nav-item,.logout-btn{line-height:1.5}`; // 批次 230：行高寫死，不跟著各頁 body 的行高走（各頁不同，換頁時連結會差一兩個像素）
  function injectCss(id, css) {
    if (document.getElementById(id)) return;
    const s = el('style', { id }); s.textContent = css; document.head.appendChild(s);
  }

  let sheetOpener = null;
  function openSheet() {
    const shell = document.getElementById('mia-shell');
    if (!shell) return;
    sheetOpener = document.activeElement;
    shell.classList.add('open');
    shell.setAttribute('role', 'dialog'); shell.setAttribute('aria-modal', 'true');
    document.getElementById('mia-backdrop').classList.add('open');
    const btn = document.getElementById('mia-menu-btn'); if (btn) btn.setAttribute('aria-expanded', 'true');
    const first = shell.querySelector('a,button'); if (first) first.focus();
  }
  function closeSheet() {
    const shell = document.getElementById('mia-shell');
    if (!shell || !shell.classList.contains('open')) return;
    shell.classList.remove('open');
    shell.removeAttribute('role'); shell.removeAttribute('aria-modal');
    document.getElementById('mia-backdrop').classList.remove('open');
    const btn = document.getElementById('mia-menu-btn'); if (btn) btn.setAttribute('aria-expanded', 'false');
    if (sheetOpener && sheetOpener.focus) sheetOpener.focus();
  }
  function onKey(e) {
    const shell = document.getElementById('mia-shell');
    if (!shell || !shell.classList.contains('open')) return;
    if (e.key === 'Escape') { e.stopImmediatePropagation(); closeSheet(); return; }
    if (e.key !== 'Tab') return;
    const f = [...shell.querySelectorAll('a,button')];
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  }

  function buildShell(st) {
    injectCss('mia-shell-css', SHELL_CSS);
    let shell = document.getElementById('mia-shell');
    if (shell) shell.remove();
    shell = el('nav', { id: 'mia-shell', 'aria-label': '後台導覽' });
    const head = el('div', { className: 'mn-head' });
    head.appendChild(el('a', { className: 'mn-brand', href: st.role === 'admin' ? '/admin#events' : '/b2b#t=inbox' }, '工研院活動 AI 溝通平台'));
    const ver = el('span', { className: 'mn-ver', id: 'mn-ver' });
    head.appendChild(ver);
    shell.appendChild(head);
    const groups = el('div', { id: 'mia-nav-groups' });
    shell.appendChild(groups);
    const foot = el('div', { className: 'mn-foot' });
    st.footer.forEach((it) => foot.appendChild(itemNode(it, st.page)));
    const out = el('button', { type: 'button', className: 'mn-logout' }, '登出');
    out.addEventListener('click', logout);
    foot.appendChild(out);
    shell.appendChild(foot);
    document.body.appendChild(shell);
    document.body.classList.add('mia-has-nav');
    // 手機：頁面最上方一條，不蓋住頁面原本的東西（不用浮動按鈕，跟右下角的米亞助理也不搶位置）
    if (!document.getElementById('mia-topbar')) {
      const bar = el('div', { id: 'mia-topbar' });
      const btn = el('button', { type: 'button', id: 'mia-menu-btn', 'aria-expanded': 'false', 'aria-controls': 'mia-shell' }, '選單');
      btn.addEventListener('click', openSheet);
      bar.appendChild(btn);
      bar.appendChild(el('span', { className: 'mn-where' }, groupOf(st.page)));
      document.body.insertBefore(bar, document.body.firstChild);
      const bd = el('div', { id: 'mia-backdrop' });
      bd.addEventListener('click', closeSheet);
      document.body.appendChild(bd);
      document.addEventListener('keydown', onKey, true);
    }
    // 左上角的版本小字：先顯示上次讀到的（不用等網路），讀到新的再換；讀不到就留空（高度固定，不會讓下面的連結跳）
    try { const last = localStorage.getItem(VER_KEY); if (last) ver.textContent = 'Mia ' + last; } catch (e) { /* 無痕視窗 */ }
    if (typeof fetch === 'function') {
      fetch('/changelog.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).then((list) => {
        if (Array.isArray(list) && list[0] && list[0].version) {
          ver.textContent = 'Mia ' + list[0].version;
          try { localStorage.setItem(VER_KEY, String(list[0].version)); } catch (e) { /* 無痕視窗 */ }
        }
      }).catch(() => {});
    }
    return groups;
  }

  /** 預設的畫法：頁面有 #mia-nav-groups 就填它，沒有就自己畫整個側欄 */
  function defaultDraw(st) {
    if (typeof document === 'undefined') return;
    injectCss('mia-nav-css', GROUP_CSS);
    let host = document.getElementById('mia-nav-groups');
    if (!host) host = buildShell(st);
    else {
      const foot = document.getElementById('mia-nav-footer');
      if (foot) { foot.textContent = ''; st.footer.forEach((it) => foot.appendChild(itemNode(it, st.page))); }
    }
    fillGroups(host, st);
  }

  let rendered = null;
  /** 畫導覽。role 不認得就什麼都不畫。 */
  function render(opts) {
    const o = opts || {};
    if (!ROLES.includes(o.role)) return null;
    rendered = { role: o.role, page: o.page || '', groups: groupsFor(o.role), footer: footerFor(o.role) };
    try { (typeof api.draw === 'function' ? api.draw : defaultDraw)(rendered); } finally { cancelPending(); }
    return rendered;
  }

  // ── 先佔位、不畫連結（批次 230，朱朱 12/09「媒體訓練、企業洽案會跳來跳去」）──
  // 側欄要等驗證過才畫（上面 render 的規矩），驗證要打一趟 API；在那之前頁面先用全寬排好，
  // 側欄一出現整頁往右跳 220px。各頁 <head> 裡有一小段：分頁裡存著登入資料就先加 mia-nav-pending，
  // 用 CSS 留一條空的深綠欄（沒有任何連結、不洩漏後台有什麼）。畫好或驗證失敗就拿掉。
  function cancelPending() {
    if (typeof document !== 'undefined' && document.documentElement) document.documentElement.classList.remove('mia-nav-pending');
  }

  const api = {
    GROUPS, FOOTER, ROLES, VIEWS, OPEN_KEY, groupsFor, footerFor, groupOf, groupIdOf, isOpen, render, setActive, toggleGroup,
    logout, closeSheet, cancelPending, onLogout: null, draw: null, get state() { return rendered; },
  };
  if (typeof window !== 'undefined') window.MiaNav = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
