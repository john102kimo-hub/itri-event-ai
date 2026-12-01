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

  globalThis.B2BOverview = { counts, todo, responseBuckets, businessDays, companyKey, vendors, searchVendors };
})();
