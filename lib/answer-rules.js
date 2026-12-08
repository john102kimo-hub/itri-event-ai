// 可編輯的通則規範（批次 229，朱朱 12/08：「通則規範不是放 AI 憲法，而是可以修改調整的法規，針對不同 TA」）。
//
// 四份文字，管理員在後台直接改：
//   common    共通：對所有對象都適用（放在「米亞通用憲法與法律」那頁）
//   media     媒體：記者問答（LINE、網頁）
//   business  業務：企業場（客戶專屬問答頁、企業說明會）
//   public    廠商／一般民眾：目前沒有獨立的問答管道，先存著、還不會送給模型（後台畫面有寫）
//
// ⚠️ 這是「法規」不是「憲法」：寫在這裡的是請求，不是保證（repo CLAUDE.md 第 2 條）。
// 絕對不能發生的事（簡體字、亂報金額、洩漏個資）一律在程式出口擋，不靠這裡。後台畫面也這樣寫。
//
// 存放：Sheets 新分頁 `answer_rules`，一個對象一列（A 對象代號、B 內容、C 最後修改時間）。
// 跟 org_kb 一樣整份貼上存檔，比一條一條維護好編輯。
// ⚠️ 一定要有快取：這段會接進**每一次**模型呼叫，Sheets 讀取額度每分鐘 60 次、全站共用（同 lib/bot-memory.js）。

import { readRange, updateRange, ensureSheets } from './sheets.js';

export const RULE_TAS = Object.freeze(['common', 'media', 'business', 'public']);
export const RULE_TA_LABEL = Object.freeze({ common: '共通', media: '媒體', business: '業務', public: '廠商／一般民眾' });
/** 每一份的字數上限：會進每一次的 system prompt，太長會讓每一題都變慢變貴。長的資料請放機構一般資料或活動知識庫。 */
export const RULES_MAX_LEN = 1500;
export const RULES_RANGE = 'answer_rules!A2:C5';
const HEADER = ['對象', '內容', '最後修改'];
const ROW_OF = { common: 2, media: 3, business: 4, public: 5 };

/** 試算表列 → { common, media, business, public }（不認得的對象略過，沒有的給空字串） */
export function parseRuleRows(rows) {
  const out = { common: '', media: '', business: '', public: '' };
  const at = { common: '', media: '', business: '', public: '' };
  for (const r of rows || []) {
    const ta = String(r?.[0] || '').trim();
    if (!RULE_TAS.includes(ta)) continue;
    out[ta] = String(r[1] || '').replace(/\r\n/g, '\n').trim();
    at[ta] = String(r[2] || '').trim();
  }
  return { rules: out, updated: at };
}

/**
 * 接在 system prompt 後面的那一段。對象只認 media／business（public 還沒有問答管道）；共通那份每個對象都帶。
 * 兩份都空就回空字串＝prompt 逐 byte 跟以前一樣。
 */
export function formatRulesBlock(rules, ta) {
  const parts = [];
  const common = String(rules?.common || '').trim();
  const mine = (ta === 'media' || ta === 'business') ? String(rules?.[ta] || '').trim() : '';
  if (common) parts.push(common);
  if (mine) parts.push(mine);
  if (!parts.length) return '';
  return `公關同仁訂定的回答通則（請遵守；跟上面的規則衝突時以上面為準）：\n${parts.join('\n')}`;
}

let cache = { rules: null, expiry: 0 };
const CACHE_TTL_MS = 60 * 1000;
export function invalidateRulesCache() { cache = { rules: null, expiry: 0 }; }

/** 問答端讀：讀不到（分頁還沒建、試算表忙）就當沒有，絕不擋住答題。60 秒快取。 */
export async function getAnswerRules() {
  if (cache.rules && Date.now() < cache.expiry) return cache.rules;
  let rules = { common: '', media: '', business: '', public: '' };
  try { rules = parseRuleRows(await readRange(RULES_RANGE)).rules; } catch { /* 當沒有 */ }
  cache = { rules, expiry: Date.now() + CACHE_TTL_MS };
  return rules;
}

/** 問答端用：某個對象要接進 prompt 的那一段（可能是空字串） */
export async function getRulesBlock(ta) {
  return formatRulesBlock(await getAnswerRules(), ta);
}

/** 後台讀：分頁不存在就當全部空的（不在讀的時候建分頁，存的時候才建）。 */
export async function readRulesForAdmin() {
  let rows = [];
  try { rows = await readRange(RULES_RANGE); } catch (e) {
    if (!/Unable to parse range/i.test(e.message)) throw e;
  }
  return parseRuleRows(rows);
}

/** 後台存：整份覆蓋某一個對象。不認得的對象、超過上限回 { error }。 */
export async function saveRules(ta, content, now = new Date()) {
  if (!RULE_TAS.includes(ta)) return { error: '不認得的對象' };
  const text = String(content ?? '').replace(/\r\n/g, '\n').trim();
  if (text.length > RULES_MAX_LEN) return { error: `內容過長（上限 ${RULES_MAX_LEN} 字，目前 ${text.length} 字），請刪減後再存` };
  await ensureSheets({ answer_rules: HEADER });
  const at = now.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false });
  await updateRange(`answer_rules!A${ROW_OF[ta]}:C${ROW_OF[ta]}`, [[ta, text, at]]);
  invalidateRulesCache();
  return { success: true, updated: at };
}
