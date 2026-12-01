// 送給模型之前把手機、市話、Email 換成代號（[電話1]、[信箱1]），模型回來的字再換回真值。
//
// 為什麼：後台助理要查記者名單，工具結果裡本來就有記者的 Email 與手機。模型回答「請打 [電話1]」跟回答真號碼
// 一樣有用——所以真值不必離開我們的伺服器。使用者看到的、確認卡寫的、真正寫進系統的，仍然是真值。
//
// ⚠️ 只換這兩種「格式固定、抓得準」的聯絡方式。姓名、媒體名稱抓不準（也不能換：助理要靠它找人），照送。
// ⚠️ 代號只在同一次請求裡有效（每次對話都開一本新的 vault），不寫進任何地方。

// 全形 @ 一起認（中文輸入法下常打出來）
const EMAIL_RE = /[A-Za-z0-9._%+-]+[@＠][A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
// 開頭一定是 0 開頭的台灣號碼（手機 09、0800、市話 0X）或 +886；前面不能緊貼數字（避免把長編號切一段出來），
// 後面也不能再接數字。分機一起算進同一個代號。日期（2026-12-01）、時間（14:00）、金額都不會符合。
const PHONE_RE = /(?<!\d)(?:\+?886[-\s]?(?:9\d{2}|\d{1,2})|09\d{2}|0800|\(0\d{1,2}\)|0\d{1,2})[-\s]?\d{3,4}[-\s]?\d{3,4}(?:\s*(?:#|＃|分機|轉|ext\.?)\s*\d{1,6})?(?!\d)/gi;
// 模型常把方括號寫成全形或【】、中間多空白
const TOKEN_RE = /[[［【]\s*(信箱|電話)\s*(\d+)\s*[\]］】]/g;

export function createPiiVault() {
  const byToken = new Map();
  const byValue = new Map();
  const count = { 信箱: 0, 電話: 0 };
  const tokenFor = (kind, value) => {
    const had = byValue.get(value);
    if (had) return had;
    const token = `[${kind}${++count[kind]}]`;
    byValue.set(value, token);
    byToken.set(token, value);
    return token;
  };

  const mask = (s) => String(s ?? '')
    .replace(EMAIL_RE, (m) => tokenFor('信箱', m))   // 先換 Email：Email 裡可能有一串像電話的數字
    .replace(PHONE_RE, (m) => tokenFor('電話', m));
  // 沒發過的代號原樣保留，不亂補
  const unmask = (s) => String(s ?? '').replace(TOKEN_RE, (m, kind, n) => byToken.get(`[${kind}${n}]`) ?? m);
  const unmaskDeep = (v) => {
    if (typeof v === 'string') return unmask(v);
    if (Array.isArray(v)) return v.map(unmaskDeep);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unmaskDeep(x)]));
    return v;
  };
  return { mask, unmask, unmaskDeep };
}
