// 企業洽案的「總覽」與「廠商名單」（批次 217）：只用收件匣那一支 b2b_list 回的摘要算，不逐筆讀詳情
// （讀詳情會寫稽核）。純函式掛在 globalThis，public/b2b.html 與 test/test-batch217.mjs 讀同一份。
(function () {
  'use strict';
  const OPEN = new Set(['new', 'contacted', 'proposing']);
  const ms = (iso) => Date.parse(String(iso || '')) || 0;

  /** 首頁四格。「目前成案」是現在狀態為成案的件數：成案後改成結案就不算在內。 */
  function counts(list) {
    const n = (f) => list.filter(f).length;
    return {
      waiting: n((q) => q.status === 'new'),
      overdue: n((q) => q.overdue),
      proposing: n((q) => q.status === 'proposing'),
      won: n((q) => q.status === 'won')
    };
  }

  /** 待聯繫的清單，期限近的在前面。 */
  function todo(list) {
    return list.filter((q) => q.status === 'new').sort((a, b) => ms(a.due_at) - ms(b.due_at));
  }

  // 跟 lib/b2b.js businessDaysBetween() 同一條：週一到週五，不扣國定假日（test-batch217 會比對兩邊）
  function businessDays(from, to) {
    let n = 0;
    for (let t = from + 86400e3; t <= to; t += 86400e3) {
      const wd = new Date(t + 8 * 3600e3).getUTCDay();
      if (wd !== 0 && wd !== 6) n++;
    }
    return n;
  }

  /**
   * 首次聯繫花了幾個工作天。只算確定聯繫過的（已聯繫、提案中、成案）：直接結案或標無效的不一定有聯繫過；
   * 同仁補登「已經聯繫過」的洽案（建立時間＝聯繫時間）也不算，算進來會把時效灌好看。
   */
  function responseBuckets(list) {
    const out = { total: 0, fast: 0, mid: 0, slow: 0 };
    for (const q of list) {
      if (!['contacted', 'proposing', 'won'].includes(q.status)) continue;
      const a = ms(q.created_at), b = ms(q.first_contact_at);
      if (!a || !b || q.first_contact_at === q.created_at) continue;
      const d = businessDays(a, b);
      out.total++;
      if (d <= 2) out.fast++; else if (d <= 5) out.mid++; else out.slow++;
    }
    return out;
  }

  // ── 公司名稱分組：寧可分成兩列，也不要把兩家併成一家 ──────────────────
  const PLACEHOLDER = new Set(['', '個人', '无', '無', '無公司', '沒有', '暫無', '其他', '自由業', '自由工作者', '學生', '個人工作室', '不方便透露', '-', '—', 'na', 'n/a', 'none', 'x']); // zhtw-ok（無的簡體是偵測樣式）
  const GENERIC = new Set(['台灣', '中華', '中國', '國際', '科技', '企業']);
  // 英文字尾前面一定要有空白或逗號，免得把名字剛好以 inc 結尾的公司（Zinc）切掉
  const LATIN_SUFFIX = /[\s,]+(co\.?\s*,?\s*ltd\.?|company limited|corporation|corp\.?|incorporated|inc\.?|ltd\.?|limited)\s*$/;
  const ZH_SUFFIX = /(股份有限公司|有限公司|\(股\)公司|\(股\)|股份公司|公司)$/;
  const flat = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '').replace(/臺/g, '台');

  /** 分組用的鍵；佔位詞（個人、無…）回空字串＝各自一列。 */
  function companyKey(name) {
    const base = flat(name);
    if (PLACEHOLDER.has(base)) return '';
    let latin = String(name || '').normalize('NFKC').toLowerCase().trim();
    while (LATIN_SUFFIX.test(latin)) latin = latin.replace(LATIN_SUFFIX, '');
    let s = flat(latin);
    while (ZH_SUFFIX.test(s)) s = s.replace(ZH_SUFFIX, '');
    // 去完字尾只剩「台灣」「科技」這種泛稱：保留原名，不然會跟別家併在一起
    return !s || GENERIC.has(s) ? base : s;
  }

  /** 廠商名單：一家一列。無效的洽詢不算。「最新」一律看建立時間；「最近更新」看更新時間。 */
  function vendors(list) {
    const map = new Map();
    for (const q of list) {
      if (q.status === 'spam') continue;
      const key = companyKey(q.company) || `#${q.id}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(q);
    }
    const uniq = (a) => [...new Set(a.filter(Boolean))];
    return [...map.entries()].map(([key, items]) => {
      items.sort((a, b) => ms(b.created_at) - ms(a.created_at));
      const names = uniq(items.map((q) => q.company));
      return {
        key, name: names[0] || '（未填公司名稱）', aliases: names.slice(1), items,
        total: items.length, open: items.filter((q) => OPEN.has(q.status)).length, latest: items[0].status,
        updated: items.map((q) => q.updated_at || q.created_at).sort((a, b) => ms(b) - ms(a))[0] || '',
        owners: uniq(items.map((q) => q.owner_name))
      };
    }).sort((a, b) => ms(b.updated) - ms(a.updated));
  }

  function searchVendors(rows, query) {
    const raw = flat(query);
    if (!raw) return rows;
    return rows.filter((v) => [v.name, ...v.aliases].some((n) => flat(n).includes(raw)));
  }

  // ── 洽案管理看得懂（批次 225）：只改「顯示的字」，試算表裡存的狀態代號與來源原文一個字都不動 ──
  const STATUS_TEXT = { new: '等你聯繫', contacted: '已聯繫，談需求中', proposing: '提案中', won: '成案', closed: '已結案（沒成）', spam: '不是真的洽詢' };
  const statusText = (s) => STATUS_TEXT[s] || String(s || '');

  /** 來源欄是程式寫的標籤（web、企業場 xxx、業務新增、報名 xxx），換成同仁看得懂的話。 */
  function sourceText(src) {
    const s = String(src || '').trim();
    if (!s || s === 'web') return '客戶自己填洽詢單';
    // 「企業場 xxx」只是洽詢單網址上帶的活動代碼（沒有驗證、任何企業場都會帶），不能說成「客戶專屬頁」
    if (/^企業場\s/.test(s)) return '從企業活動頁來';
    if (s === '業務新增') return '同仁新增';
    if (/^報名\s/.test(s)) return '活動報名時勾選';
    return s;
  }

  /**
   * 期限提示：只有「等你聯繫」才有意義（due_at 是「第一次聯繫」的期限，聯繫過就不再提示）。
   * 寫日期、不寫「剩幾天」：倒數用整天算，跟伺服器用時刻判斷的「逾期」會對不上（期限明天早上、今天下午會變成「剩 0 天」卻沒逾期）。
   * 逾期與否只看伺服器給的 overdue。回 { late, text } 或 null。
   */
  const WEEK = '日一二三四五六';
  function dueHint(q) {
    if (!q || q.status !== 'new') return null;
    const due = ms(q.due_at);
    if (!due) return null;
    const d = new Date(due + 8 * 3600e3); // 台灣時間
    const date = `${d.getUTCMonth() + 1}/${d.getUTCDate()}（${WEEK[d.getUTCDay()]}）`;
    return q.overdue ? { late: true, text: `期限 ${date} 已過，請盡快聯繫` } : { late: false, text: `請在 ${date} 前聯繫` };
  }

  /** 每一筆的下一步（按鈕字＋打開後主要動作要改成的狀態）。結案、無效沒有下一步。 */
  const NEXT = {
    new: { label: '聯繫客戶', to: 'contacted', action: '已聯繫，記下結果' },
    contacted: { label: '記下一步', to: 'proposing', action: '開始提案' },
    proposing: { label: '更新進度', to: 'won', action: '成案了' },
    won: { label: '看客戶資料', to: '', action: '' }
  };
  const nextStep = (q) => NEXT[q && q.status] || null;

  globalThis.B2BOverview = { counts, todo, responseBuckets, businessDays, companyKey, vendors, searchVendors, statusText, sourceText, dueHint, nextStep, STATUS_TEXT };
})();
