// 送給模型之前把手機、市話、Email 換成代號（[電話1]、[信箱1]），模型回來的字再換回真值。
//
// 為什麼：後台助理要查記者名單，工具結果裡本來就有記者的 Email 與手機。模型回答「請打 [電話1]」跟回答真號碼
// 一樣有用——所以真值不必離開我們的伺服器。使用者看到的、確認卡寫的、真正寫進系統的，仍然是真值。
//
// ⚠️ 只換這兩種「格式固定、抓得準」的聯絡方式（台灣常見寫法的手機與市話、+ 開頭的國際號碼、Email）。省略區碼、
//    用文字拼寫的抓不到。姓名、媒體名稱抓不準（也不能換：助理要靠它找人），照送。
// ⚠️ 代號只在同一次請求裡有效。歷史或記憶裡殘留的舊代號會改寫掉，不能讓它換到這一次的別支電話；
//    換不回來的代號一律不准寫進任何資料（hasPiiToken()）。

const EMAIL_RE = /[A-Za-z0-9._%+'’-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
// 前面緊貼數字、英文、底線、斜線、點、冒號、連字號的不算（日期 12/08、版本號、編號）；市話一定要有區碼，
// 區碼後面要有連字號或括號，沒有分隔就要整串 9 碼以上（8 碼的統一編號不算）。
const SEP = '(?: ?[-.] ?| )?';
const AREA = '(?:037|049|0826|0836|082|089|0[2-8])';
const PHONE_RE = new RegExp(
  '(?<![\\dA-Za-z_/.:-])(?:'
  + '\\+\\d{1,3}(?:[-. ]?\\(0\\))?(?:[-. ]?\\d{1,4}){2,4}'
  + `|09\\d{2}${SEP}\\d{3}${SEP}\\d{3}`
  + `|0800${SEP}\\d{3}${SEP}\\d{3}`
  + `|(?:\\(${AREA}\\) ?|${AREA}(?: ?- ?|\\) ?))\\d{3,4}${SEP}\\d{3,4}`
  + '|0[2-8]\\d{7,8}'
  + ')(?:\\s*(?:#|分機|轉|ext\\.?)\\s*\\d{1,6})?(?!\\d)', 'gi');
// 全形字換半形只拿來「找位置」：一個字換一個字，位置不會跑掉；換掉的仍是原文那一段
const toHalf = (s) => s.replace(/[０-９Ａ-Ｚａ-ｚ＠．＋＃（）－]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
  .replace(/[‐‑‒–—―−]/g, '-').replace(/　/g, ' ');
// 模型常把方括號寫成全形或【】、中間多空白
const TOKEN_RE = /[[［【]\s*(信箱|電話)\s*(\d+)\s*[\]］】]/g;
// 任何「長得像代號」的字（含沒發過的、全形數字、各種括號、簡體、模型自己改叫手機）
const ANY_TOKEN_SRC = '[[［【〔(（]\\s*(?:電話|电话|手機|手机|信箱)\\s*[0-9０-９]+(?:\\s*[、,，]\\s*[0-9０-９]+)*\\s*[\\]］】〕)）]'; // zhtw-ok
const ANY_TOKEN_RE = new RegExp(ANY_TOKEN_SRC, 'g');
export const hasPiiToken = (s) => new RegExp(ANY_TOKEN_SRC).test(String(s ?? ''));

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
  const swap = (text, re, kind) => {
    const half = toHalf(text);
    let out = '', last = 0;
    for (const m of half.matchAll(re)) {
      out += text.slice(last, m.index) + tokenFor(kind, text.slice(m.index, m.index + m[0].length));
      last = m.index + m[0].length;
    }
    return out + text.slice(last);
  };

  const mask = (s) => {
    const clean = String(s ?? '').replace(ANY_TOKEN_RE, '（舊代號）');
    return swap(swap(clean, EMAIL_RE, '信箱'), PHONE_RE, '電話');   // 先換 Email：Email 裡可能有一串像電話的數字
  };
  // 物件要「先對每個字串代號化、再組成 JSON」：對 JSON 字串做的話，換行的跳脫字母會被吃進信箱
  const maskDeep = (v) => walk(v, mask);
  // 沒發過的代號原樣保留，不亂補
  const unmask = (s) => String(s ?? '').replace(TOKEN_RE, (m, kind, n) => byToken.get(`[${kind}${n}]`) ?? m);
  const unmaskDeep = (v) => walk(v, unmask);
  // 對回答做出口清理（清 Markdown、轉繁體）時，先把代號藏起來，清完再放回真值：
  // 代號後面接括號會被當成 Markdown 連結拆掉；真值裡的底線也不能被清掉
  const unmaskAround = (s, clean) => {
    const held = [];
    const shielded = String(s ?? '').replace(TOKEN_RE, (m, kind, n) => {
      const value = byToken.get(`[${kind}${n}]`);
      return value === undefined ? m : `${held.push(value) - 1}`;   // 私用區字元：清理程式不會動它
    });
    return clean(shielded).replace(/(\d+)/g, (_m, i) => held[Number(i)]);
  };
  return { mask, maskDeep, unmask, unmaskDeep, unmaskAround };
}

function walk(v, fn) {
  if (typeof v === 'string') return fn(v);
  if (Array.isArray(v)) return v.map((x) => walk(x, fn));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, fn)]));
  return v;
}
