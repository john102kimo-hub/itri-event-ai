// 資料分級表（批次 228）：每一張試算表分頁屬於哪一級、未來允許放在哪裡。
//
// 說明文件：docs/architecture/hybrid-cloud-onprem.md。
// ⚠️ 目前沒有任何功能靠它決定資料放哪（只有後台狀態卡 lib/hybrid-status.js 讀它來顯示，批次 234；其他檔案 import
// 會被 test/test-data-class.mjs 擋下）。它是給未來「雲端／地端混用」的新功能用的：
// 新功能要決定資料放哪、要送哪一個模型時，先問 classOf()。
//
// 分級規則：一張分頁的等級＝它裡面「最敏感的那一欄」的等級（例如活動表裡有草稿，就不算公開）。
// 等級由低到高：公開 < 內部 < 個資 < 機敏。
// 存取憑證類欄位（編輯碼、連結金鑰之類）另外標 credentials:true——不論哪一級，都不送任何模型（雲端、地端都不送）。
//
// 新增分頁時一定要在這裡加一行，否則 test-data-class 會紅（這樣以後不會漏）。

export const LEVELS = Object.freeze(['公開', '內部', '個資', '機敏']);

// 每一級目標允許的存放位置。現況全部在雲端（Google 試算表）；「機敏」的目標是只放地端。
export const ALLOWED_STORAGE = Object.freeze({
  公開: Object.freeze(['雲端', '地端']),
  內部: Object.freeze(['雲端', '地端']),
  個資: Object.freeze(['雲端', '地端']), // 雲端需最小化、限定存取；地端優先
  機敏: Object.freeze(['地端']),
});

// book：press＝記者會那本（GOOGLE_SPREADSHEET_ID）；b2b＝企業洽案那本（B2B_SPREADSHEET_ID，憲法第 13 條）。
// planned：別的 session 這一輪會新增、程式裡還沒有的分頁（先分好級）。
const T = (book, level, why, extra = {}) => Object.freeze({ book, level, why, ...extra });

export const SHEET_CLASS = Object.freeze({
  // ── 記者會那本 ──
  events: T('press', '內部', '含草稿、企業場與未解禁的新聞稿', { credentials: true }),
  events_trash: T('press', '內部', '刪除的活動備份，內容同 events', { credentials: true }),
  qa_log: T('press', '個資', '提問與回答；網頁版含記者姓名、媒體名稱'),
  line_users: T('press', '個資', 'LINE 使用者代號、自報的媒體名稱、最近話題'),
  line_staff: T('press', '個資', '同仁的 LINE 代號與顯示名稱'),
  line_photo_inbox: T('press', '個資', 'LINE 代號與傳來的照片紀錄'),
  bot_memory: T('press', '個資', '同仁交代的回答偏好，含建立者姓名'),
  contacts_directory: T('press', '個資', '邀訪窗口的公務姓名與電話（會給記者看，但仍是個人資料）'),
  org_kb: T('press', '公開', '機構一般資料，本來就對外回答'),
  answer_rules: T('press', '內部', '公關同仁訂定的回答通則（共通／媒體／業務／廠商民眾）'),
  event_changes: T('press', '個資', '誰改了哪一場的哪一欄（含 LINE 代號與姓名）'),
  event_owners: T('press', '個資', '活動負責人的 LINE 代號與姓名'),
  event_reminders: T('press', '個資', '提醒推播的收件人 LINE 代號'),
  impact_links: T('press', '內部', '成效報告的分享連結', { credentials: true }),
  exposure: T('press', '公開', '已刊出的媒體露出清單'),
  route_log: T('press', '內部', '每一題的判斷紀錄（問題文字，不含使用者代號）'),
  teach_queue: T('press', '內部', '答不出來的題目與米亞的回答'),
  training_log: T('press', '個資', '受訓者稱謂與分數'),
  training_qa: T('press', '個資', '受訓者的逐題回答'),
  assistant_memory: T('press', '內部', '後台助理經確認後記住的事項'),
  media_roster: T('press', '個資', '記者姓名、媒體、Email、電話'),
  media_settings: T('press', '內部', '記者名單功能的設定', { credentials: true }),
  media_mail_requests: T('press', '個資', '記者 Email 修改申請'),
  media_sync_dismissed: T('press', '內部', '名單同步時略過的項目'),
  media_watch: T('press', '個資', '記者是否仍在原媒體的查核紀錄'),
  reg_campaigns: T('press', '內部', '報名活動的設定與說明'),
  registrations: T('press', '個資', '報名者姓名、媒體、Email、電話'),
  reg_attendance: T('press', '個資', '活動後實際出席者的姓名與媒體'),
  geo_prompts: T('press', '公開', 'AI 能見度掃描的公開主題問句'),
  geo_runs: T('press', '內部', 'AI 能見度掃描結果'),
  geo_events: T('press', '內部', 'AI 能見度的事件標記與備註'),
  geo_settings: T('press', '內部', 'AI 能見度功能的設定', { credentials: true }),

  // ── 企業洽案那本 ──
  b2b_members: T('b2b', '個資', '業務窗口姓名、Email、LINE 代號', { credentials: true }),
  b2b_inquiries: T('b2b', '機敏', '洽詢公司、聯絡人與尚未公開的合作需求'),
  b2b_audit: T('b2b', '機敏', '洽詢單的操作紀錄，會帶出洽詢內容'),
  b2b_settings: T('b2b', '內部', '洽案功能的設定'),
  b2b_intel: T('b2b', '機敏', '依公司整理的情報；「這家公司在洽詢」本身是未公開的業務資訊'),

  // ── 這一輪會新增（名稱以合併後的程式為準） ──
  b2b_contacts: T('b2b', '個資', '名片：姓名、職稱、電話、Email'),
  b2b_notes: T('b2b', '機敏', '業務對客戶的筆記與會談紀錄（kind=meeting；錄音不上傳，只記存放位置）'),
});

/**
 * 分頁名稱 → 等級。認不得的分頁（打錯字、新分頁還沒分級）一律當「機敏」：寧可多保護，也不要誤當成公開送出去。
 * 也接受直接傳等級字串（例如 classOf('個資') → '個資'），方便呼叫端只知道等級時使用。
 */
export function classOf(sheetOrLevel) {
  const key = String(sheetOrLevel ?? '').trim();
  if (LEVELS.includes(key)) return key;
  const name = key.split('!')[0].replace(/^'+|'+$/g, '');
  return Object.prototype.hasOwnProperty.call(SHEET_CLASS, name) ? SHEET_CLASS[name].level : '機敏';
}

/** a 是否至少跟 b 一樣敏感（認不得的等級當最高）。 */
export function atLeast(a, b) {
  const rank = (x) => { const i = LEVELS.indexOf(x); return i === -1 ? LEVELS.length - 1 : i; };
  return rank(a) >= rank(b);
}
