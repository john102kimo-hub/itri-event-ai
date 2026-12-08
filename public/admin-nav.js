// 後台共用導覽（批次 223）：依對象（媒體／業務／廠商與一般民眾）分組，底部固定「AI 憲法」。
//
// 接法（每一頁一行，放在 </body> 前）：
//   <script src="/admin-nav.js"></script>
// 然後在該頁**驗證成功之後**呼叫一次：
//   MiaNav.render({ role: 'admin', page: 'geo' });      // 管理員：全部
//   MiaNav.render({ role: 'sales', page: 'b2b-inbox' }); // 業務個人連結：只有業務區
// 不呼叫就不畫（主管用 ?code= 開媒體訓練、同仁用編輯碼開頁面，都不該看到後台導覽）。
// 不看 sessionStorage 猜身分：有的頁面在驗證前就先存了密碼，密碼錯時門還關著、導覽卻已經畫出來（設計審查抓到）。
//
// 所有連結同分頁開：管理員密碼放在這個分頁的 sessionStorage，新分頁不保證帶得過去。
(function () {
  'use strict';

  // ── 資料：一份清單，管理員與業務各取所需 ──
  // roles：誰看得到。業務只列「用個人連結進得去」的項目；業務通則規範是不需要密碼的唯讀頁。
  const GROUPS = [
    {
      id: 'media', label: '媒體',
      items: [
        { id: 'rules-media', label: '通則規範', href: '/admin#rules-media', roles: ['admin'] },
        { id: 'events', label: '活動問答', href: '/admin#events', roles: ['admin'] },
        { id: 'training', label: '媒體訓練', href: '/training', roles: ['admin'] },
        { id: 'geo', label: 'AI 能見度', href: '/geo', roles: ['admin'] },
        { id: 'contacts', label: '記者名單', href: '/admin#contacts', roles: ['admin'] },
      ],
    },
    {
      id: 'business', label: '業務',
      items: [
        { id: 'rules-business', label: '通則規範', href: '/admin#rules-business', roles: ['admin'] },
        { id: 'rules-business-public', label: '通則規範', href: '/rules?ta=business', roles: ['sales'] },
        { id: 'b2b-inbox', label: '洽案管理', href: '/b2b#t=inbox', roles: ['admin', 'sales'] },
        { id: 'b2b-clients', label: '客戶名單', href: '/b2b#t=clients', roles: ['admin', 'sales'] },
        { id: 'b2b-pages', label: '客戶專屬問答', href: '/b2b#t=pages', roles: ['admin'] },
        // 業務沒有編輯碼也沒有管理員密碼，進不了媒體訓練頁；業務從客戶頁的「帶這位客戶去練習」帶 code 進去
        { id: 'training-client', label: '客戶應對訓練', href: '/training?persona=client', roles: ['admin'] },
      ],
    },
    {
      id: 'public', label: '廠商／一般民眾',
      items: [
        { id: 'rules-public', label: '通則規範', href: '/admin#rules-public', roles: ['admin'] },
      ],
    },
  ];
  const FOOTER = [
    { id: 'constitution', label: 'AI 憲法', href: '/admin#constitution', roles: ['admin'] },
    { id: 'constitution-public', label: 'AI 憲法', href: '/rules', roles: ['sales'] },
  ];
  const ROLES = ['admin', 'sales'];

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
  /** 某一頁屬於哪個分組（給畫面標「目前在哪」與麵包屑）。 */
  function groupOf(pageId) {
    const g = GROUPS.find((x) => x.items.some((it) => it.id === pageId));
    return g ? g.label : '';
  }

  // ── 登出：只清後台自己的東西，然後整頁換回登入畫面（記憶體裡的密碼一起消失）──
  function logout() {
    if (typeof api.onLogout === 'function') { api.onLogout(); return; }
    try { sessionStorage.removeItem('itri_pwd'); } catch (e) { /* 無痕視窗 */ }
    location.replace('/admin');
  }

  let rendered = null;
  /** 畫導覽。版面（側欄長相）等朱朱挑方向後實作；這裡先把資料、角色與狀態定下來。 */
  function render(opts) {
    const o = opts || {};
    if (!ROLES.includes(o.role)) return null;
    rendered = { role: o.role, page: o.page || '', groups: groupsFor(o.role), footer: footerFor(o.role) };
    if (typeof api.draw === 'function') api.draw(rendered);
    return rendered;
  }

  const api = { GROUPS, FOOTER, ROLES, groupsFor, footerFor, groupOf, render, logout, onLogout: null, draw: null, get state() { return rendered; } };
  if (typeof window !== 'undefined') window.MiaNav = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
