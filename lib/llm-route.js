// 模型呼叫的去處：雲端或地端（批次 228）。說明文件：docs/architecture/hybrid-cloud-onprem.md。
//
// ⚠️ 預設關閉：目前沒有任何功能用它選路。只給未來的新功能用。
// 唯一的例外是後台狀態卡（lib/hybrid-status.js，批次 234）：只借 parseLocalUrl() 判斷「有沒有設定」。
// 其他檔案 import 會被 test/test-data-class.mjs 擋下。
//
// 規則（寧可留在現況，也不要被一個寫錯的環境變數導到不明的地方）：
// - 沒設 LOCAL_LLM_URL、空字串、空白、不是合法的 https 網址、網址裡帶帳號密碼 → 一律回雲端（＝現況）。
// - 設了合法網址，而且資料等級是「機敏」（含認不得的等級）→ 回地端。
// - 其他等級 → 雲端。
// 環境變數在每次呼叫時才讀（不在載入時讀），換設定或測試切換都立即生效。
// 這支不連線、不記 log，也不把網址寫進任何訊息。
//
// 回傳的 reason 讓新功能分得出「機敏資料，但地端還沒設好」（local-not-configured）：
// 這種情況新功能應該拒絕執行，而不是默默送雲端——見文件「新功能的規矩」。

import { classOf } from './data-class.js';

/** 只接受 https、有主機名稱、沒有帳號密碼的網址；其他一律視為沒設定。 */
export function parseLocalUrl(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  if (!u.hostname) return null;
  if (u.username || u.password) return null;
  return u;
}

/**
 * @param {string} dataClass 等級（公開／內部／個資／機敏）或分頁名稱
 * @param {object} [env] 預設 process.env（測試可傳入）
 * @returns {{ target: 'cloud'|'local', reason: string, url?: string }}
 */
export function chooseEndpoint(dataClass, env = process.env) {
  const level = classOf(dataClass);
  const local = parseLocalUrl(env?.LOCAL_LLM_URL);
  if (level !== '機敏') return { target: 'cloud', reason: 'class-not-sensitive', level };
  if (!local) return { target: 'cloud', reason: 'local-not-configured', level };
  return { target: 'local', reason: 'sensitive-to-local', level, url: local.href };
}
