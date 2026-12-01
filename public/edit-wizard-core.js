// 「一步步帶我」的純邏輯（批次 216）：知識庫拆成小節、組回去、哪些欄位真的改了。
// 靜態頁沒辦法 import lib/，這支掛在 globalThis 上，瀏覽器與 test/test-batch216.mjs 讀同一份。
(function () {
  'use strict';

  const headerLines = (template) => String(template).split('\n').filter((l) => l.startsWith('【'));

  // 照範本寫的判準：範本的每個標題各出現一次、順序相同、第一個標題前沒有字；
  // 其他【…】開頭的行只准出現在 freeHeading 那一節（新聞稿全文裡常有【工研院訊】這類行）。
  function parse(text, template, freeHeading) {
    const heads = headerLines(template);
    const sections = [];
    let next = 0;
    for (const line of text.split('\n')) {
      if (next < heads.length && line === heads[next]) { sections.push({ head: line, lines: [] }); next++; continue; }
      const cur = sections[sections.length - 1];
      if (!cur) return null;
      if (heads.includes(line)) return null;
      if (line.trim().startsWith('【') && !(freeHeading && cur.head.startsWith(`【${freeHeading}】`))) return null;
      cur.lines.push(line);
    }
    if (next !== heads.length) return null;
    return sections.map(({ head, lines }) => {
      let end = lines.length;
      while (end > 0 && lines[end - 1] === '') end--;
      return { head, title: head.slice(1, head.indexOf('】')), body: lines.slice(0, end).join('\n'), tail: '\n'.repeat(lines.length - end) };
    });
  }

  function composeKb(sections) {
    return sections.map((s) => s.head + (s.body ? '\n' + s.body : '') + s.tail).join('\n').trim();
  }

  /**
   * 知識庫能不能分小節填。回 { sections }；不能（不是照範本寫的）回 null，呼叫端就不准寫知識庫欄。
   * 「空的」只認兩種：整格空白，或跟系統範本一字不差——只有自訂標題、禁發提醒的知識庫不算空。
   */
  function splitKb(kb, template, { freeHeading = '', otherBlanks = [] } = {}) {
    const text = String(kb ?? '').trim();
    const blank = !text || [template, ...otherBlanks].some((t) => text === String(t).trim());
    const source = blank ? String(template).trim() : text;
    const sections = parse(source, template, freeHeading);
    if (!sections || composeKb(sections) !== source) return null;
    return { blank, sections };
  }

  const norm = (v) => String(v ?? '').replace(/\r\n?/g, '\n').trim();

  /** 只挑真的改過的欄位（跟這一題顯示出來時的值比）。 */
  function changedFields(shown, next) {
    const out = {};
    for (const k of Object.keys(next)) if (norm(next[k]) !== norm(shown[k])) out[k] = norm(next[k]);
    return out;
  }

  /** 送出前再讀一次伺服器：要寫的欄位有沒有在這段時間被別人改過。回被改過的欄位名。 */
  function conflicts(shown, fresh, changed) {
    return Object.keys(changed).filter((k) => norm(fresh[k]) !== norm(shown[k]) && norm(fresh[k]) !== norm(changed[k]));
  }

  globalThis.EditWizardCore = { splitKb, composeKb, changedFields, conflicts, norm };
})();
