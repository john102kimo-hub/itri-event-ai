// 後台「雲地混合狀態」卡的資料（批次 234）。唯讀：只回「地端有沒有設定」與資料分級表。
//
// ⚠️ **絕對不輸出地端網址或任何環境變數的值**：這裡只把 parseLocalUrl() 的結果轉成布林值，
// 回傳物件裡沒有任何來自 env 的字串（test-batch234 用哨兵網址擋）。
// 這支不選路、不連線、不呼叫模型；llm-route 的選路接口仍然沒有任何既有程式使用。

import { SHEET_CLASS, LEVELS, ALLOWED_STORAGE } from './data-class.js';
import { parseLocalUrl } from './llm-route.js';

export function hybridStatus(env = process.env) {
  const tables = Object.entries(SHEET_CLASS)
    .map(([sheet, t]) => ({ sheet, book: t.book, level: t.level, why: t.why, credentials: !!t.credentials }))
    .sort((a, b) => LEVELS.indexOf(b.level) - LEVELS.indexOf(a.level)); // 最敏感的排最上面
  return {
    local_configured: parseLocalUrl(env?.LOCAL_LLM_URL) !== null,
    levels: LEVELS.map((level) => ({ level, storage: [...ALLOWED_STORAGE[level]] })),
    tables,
  };
}
