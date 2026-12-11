// 活動管理 API
// ── 公開 ──────────────────────────────────────────────────────────────
// GET  ?action=list                    → 所有活動（不含知識庫、不含編輯碼、不含 draft）
// GET  ?action=get_public&id=xxx       → 單一活動前台所需欄位（記者用，draft 一律 404）
// ── 同仁自助編輯（用每場專屬 edit_code，不需管理員密碼）────────────────
// GET  ?action=get_edit&id=xxx&code=yyy → 讀取單一活動可編輯內容（同仁用）
// POST {action:'update_edit',id,code,...} → 同仁更新自己那場的內容
// ── 管理員（需 ADMIN_PASSWORD）────────────────────────────────────────
// （管理員密碼一律放 header X-Admin-Password，POST 也可放內文；批次 110 起不再讀網址的 ?password=）
// GET  ?action=get&id=xxx              → 單一活動含知識庫與編輯碼
// GET  ?action=list_admin              → 後台列表用（含 draft／archived，附 has_kb，不含知識庫全文）
// POST {action:'create',...}           → 新增活動（自動產生 edit_code，預設 status=draft）
// POST {action:'update',...}           → 更新活動（後台的「發布／收回」按鈕也是打這個，帶 status）
// POST {action:'archive',...}          → 封存活動
// POST {action:'ensure_edit_code',id}  → 確保該活動有 edit_code（沒有就補上），回傳
// GET  ?action=contacts_directory                 → 全域技術窗口分工原始文字（後台編輯用）
// POST {action:'contacts_directory_save',content} → 整份覆蓋儲存
// GET  ?action=org_kb                             → 機構資料原文＋字數／過期條目統計（後台編輯用，批次 198）
// POST {action:'org_kb_save',content}             → 整份覆蓋儲存（上限 6,000 字）
// GET  ?action=answer_prefs                       → 同仁在 LINE 交代的回答偏好（只讀、只回生效中的語氣偏好，批次 223）
// GET  ?action=hybrid_status                      → 地端模型有沒有設定＋資料分級表（唯讀，不含網址，批次 234）
// GET  ?action=answer_rules                       → 可編輯的通則規範（共通／媒體／業務／廠商民眾，批次 229）
// POST {action:'answer_rules_save',ta,content}    → 整份覆蓋某一個對象（上限 1,500 字）
// ── 同仁專屬連結（批次 209，不需管理員密碼，改驗環境變數 STAFF_LINK_KEY；見 lib/staff-link.js）──
// GET  ?action=staff_list              → 活動清單＋各場編輯連結（header X-Staff-Key）
// POST {action:'staff_create',name,event_date?,venue?} → 新增一場未發布草稿
// ── 媒體報名（批次 88）：action 一律以 reg_ 開頭，整段交給 lib/registration-api.js ──
//   （Vercel Hobby 的 Function 上限 12 支已用 11 支，所以搭在這支上，不另開新檔）
// ── 業發處合作洽詢（批次 119）：action 一律以 b2b_ 開頭，整段交給 lib/b2b-api.js（資料在另一本試算表）──

import { readRange, appendRows, updateRange, ensureSheets, listSheets, batchUpdate } from '../lib/sheets.js';
import { generateId, generateEditCode } from '../lib/ids.js';
import { del } from '@vercel/blob';
import { CONTACTS_DIR_RANGE, ensureContactsDirectorySheet } from '../lib/contacts-directory.js';
import { readOrgKbForAdmin, saveOrgKb, orgKbStats } from '../lib/org-kb.js';
import { readRulesForAdmin, saveRules, RULES_MAX_LEN } from '../lib/answer-rules.js';
import { resolveEventContent, isPreEventMode, simulateEventDay } from '../lib/prompt.js';
import { lineBindUrl, lineAddFriendUrl, lineBasicId } from '../lib/line-link.js';
import { handleRegistrationRequest } from '../lib/registration-api.js';
import { stripRegisterLineTokens } from '../lib/registration.js';
import { handleB2BRequest } from '../lib/b2b-api.js';
import { handleImpactRequest } from '../lib/impact-api.js';
import { publishBlockers, isPublishing, taipeiToday, PUBLIC_STATUSES, inviteLetterCheck, inviteLetterWarning } from '../lib/event-status.js';
import { effectiveChips } from '../lib/default-chips.js';
import { kbHasContent } from '../lib/kb-template.js';
import { isBusinessEvent } from '../lib/audience.js';
import { readEventRows, invalidateEventsTable, EVENTS_RANGE } from '../lib/events-table.js';
import { hybridStatus } from '../lib/hybrid-status.js';
import { requireAdmin, passwordFrom, codeMatches, authBlocked, authFailed, tooManyAttempts } from '../lib/auth.js';
import { runAssistant } from '../lib/assistant.js';
import { addMemory, forgetMemory } from '../lib/assistant-memory.js';
import { createLimiter, clientIp } from '../lib/rate-limit.js';
import { webGuide } from '../lib/event-guide.js';
import { handleStaffList, handleStaffCreate } from '../lib/staff-link.js';
import { MEMORY_RANGE, parseMemoryRows, ON as MEMORY_ON } from '../lib/bot-memory.js';

// 跟 events 的 knowledge_base 同一個上限理由：Google Sheets 單一儲存格上限約 5 萬字元，
// 這份清單目前十幾行遠遠用不到，留餘裕只是避免同仁哪天貼了整份含備註的原始文件進來。
// ⚠️ public/index.html 鏡射一份（CONTACTS_DIR_LIMIT），同上。
const CONTACTS_DIR_MAX_LEN = 20000;

// events 表欄位：A id, B name, C color, D knowledge_base, E status,
//               F created_at（實際存的是活動日期，欄名是舊的，見下方 event_date 別名）,
//               G chips, H images, I greeting, J organizer, K edit_code,
//               L event_time, M venue, N event_type, O press_contact,
//               P contacts（邀訪聯絡窗口分工；每行「關鍵字｜姓名｜電話｜LINE ID(選填)」，
//                 這支只負責存取原始字串，解析邏輯在 api/line.js 的 parseEventContacts()）
//               Q invite_letter（媒體邀請函；活動日期還沒到時，問答只用這份內容回答，
//                 不給正式新聞稿與照片——解析邏輯在 lib/prompt.js 的 resolveEventContent()）
//               R invite_letter_chips（活動前快速提問；沒填就退回 G 欄原本的 chips）
const RANGE = EVENTS_RANGE; // 跟 lib/events-table.js 同一份，公開讀取走它的快取（批次 109）

// Google Sheets 單一儲存格上限約 5 萬字元；留一點餘裕避免踩線寫入失敗。
// ⚠️ public/index.html 與 public/edit.html 各鏡射一份（KB_HARD_LIMIT）——靜態頁沒辦法
// import 這裡。改這個數字要三個檔案一起改，test/kb-limit.test.mjs 會擋住漂開。
const KB_MAX_LEN = 45000;

// 活動狀態合法值：
//   draft    未發布——只有後台看得到，記者前台(get_public)、公開列表、event-page SSR
//            一律當不存在。給「活動框架先開好，內容還在填」用，見後台的「發布」按鈕。
//   active   進行中，對外公開。
//   ended    已結束（會觸發新聞稿全文開放搜尋引擎與 AI 收錄，見 event-page.js 的 isConcluded）。
//   archived 已封存（記者前台下架）。
// 同仁自助編輯與管理員共用同一份檢查，避免寫入允許值以外的字串。
const EVENT_STATUSES = ['draft', 'active', 'ended', 'archived'];

// 發布閘門（批次 103）：活動從「未發布／封存／新建」變成公開（進行中、已結束）之前，必填要齊——
// 日期、地點、新聞聯絡人、新聞稿（範本沒動過不算）。朱朱批次 76 的決定，當時只擋了 LINE 職員模式；
// 後台的「發布」鈕、後台編輯視窗的狀態下拉、同仁編輯頁的狀態下拉，走的都是這支，現在一律擋在這裡
// （CLAUDE.md 第 2 條：絕對不能發生的事，擋在程式出口，不是寫在畫面上提醒）。
// 回應帶 `code: 'publish_blocked'` 與 `missing`，前端據此列出缺哪幾項、帶人去補。
function publishBlocked(res, missing) {
  return res.status(400).json({
    error: `還不能發布，必填還缺：${missing.join('、')}。請先補齊，或讓活動維持在「未發布」。`,
    code: 'publish_blocked',
    missing
  });
}

// 知識庫與邀請函裡的報名連結不能帶著某位同仁的 LINE 簽章（批次 174，見 lib/registration.js stripRegisterLineTokens）。
// 存檔時就清掉：三個寫入入口（create／update／update_edit）都在組好整列之後呼叫這一支。
function cleanContentLinks(row) {
  row[3] = stripRegisterLineTokens(row[3]);
  row[16] = stripRegisterLineTokens(row[16]);
  return row;
}

// 活動前沒有邀請函（批次 171）：不擋，但一定要先看過後果——沒帶 ack_no_invite 就退回 409，
// 後台與同仁編輯頁據此跳出確認視窗，按「照樣發布／照樣儲存」才帶著 ack 再送一次。規則與文字在 lib/event-status.js。
function inviteNotAcked(res, body, before, after) {
  if (body.ack_no_invite === true) return false;
  const check = inviteLetterCheck(before, after);
  if (!check) return false;
  res.status(409).json({
    error: inviteLetterWarning(check, after[1] || ''),
    code: 'pre_event_no_invite', kind: check.kind, date: check.date, days_left: check.daysLeft
  });
  return true;
}

// 同仁可編輯的內容欄位 → 組出完整 16 欄，編輯碼(K)一律沿用既有值。
// 狀態(E) 開放同仁自行切換（未發布/進行中/已結束/已封存）；呼叫端須先用 EVENT_STATUSES
// 驗證過 b.status 是合法值（見 update_edit），這裡才會直接信任並寫入。
function buildContentRow(existing, b) {
  const pick = (v, i, def) => (v !== undefined ? v : (existing[i] !== undefined ? existing[i] : def));
  return [
    existing[0],                                   // A id（不可改）
    pick(b.name, 1, ''),                            // B name
    pick(b.color, 2, '#0F9E7A'),                    // C color
    pick(b.knowledge_base, 3, ''),                  // D knowledge_base
    pick(b.status, 4, 'active'),                    // E status（同仁可改）
    pick(b.event_date, 5, ''),                      // F created_at / 活動日期
    pick(b.chips, 6, ''),                           // G chips
    pick(b.images, 7, ''),                          // H images
    pick(b.greeting, 8, ''),                        // I greeting
    pick(b.organizer, 9, '工研院'),                 // J organizer
    existing[10] || '',                             // K edit_code（不可改）
    pick(b.event_time, 11, ''),                     // L event_time
    pick(b.venue, 12, ''),                          // M venue
    pick(b.event_type, 13, ''),                     // N event_type
    pick(b.press_contact, 14, ''),                  // O press_contact
    pick(b.contacts, 15, ''),                       // P contacts（邀訪窗口分工）
    pick(b.invite_letter, 16, ''),                  // Q invite_letter（媒體邀請函）
    pick(b.invite_letter_chips, 17, '')             // R invite_letter_chips（活動前快速提問）
  ];
}

// events 分頁 A～R 的欄名（跟試算表第 1 列同一套），events_trash 備份沿用。
const EVENT_SHEET_HEADERS = ['id', 'name', 'color', 'knowledge_base', 'status', 'created_at', 'chips', 'images',
  'greeting', 'organizer', 'edit_code', 'event_time', 'venue', 'event_type', 'press_contact', 'contacts',
  'invite_letter', 'invite_letter_chips'];

// 公開讀取的 CDN 快取（批次 109）：記者會現場同一分鐘幾十個人開同一頁，由 Vercel 邊緣直接回，
// 不必每個都叫醒 function。15 秒新鮮＋30 秒容許舊的，加上 lib/events-table.js 的 30 秒，
// 後台改了內容、封存活動，記者端大約一分鐘內看到（跟網頁問答原本的 60 秒是同一個尺度）。
// 只用在成功（200）的回應；404（含未發布）一律 no-store。
const PUBLIC_CACHE = 'public, max-age=0, s-maxage=15, stale-while-revalidate=30';

// 後台助理限流：每個來源 10 分鐘 60 則（best-effort，單一 instance 記憶體；真正的上限是 Anthropic Console 的月花費上限）
const assistantLimiter = createLimiter({ windowMs: 10 * 60_000, max: 60 });

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,X-Admin-Password,X-B2B-Key');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const adminPassword = process.env.ADMIN_PASSWORD;

  // ── GET ──────────────────────────────────────────────────────────────
  if (req.method === 'GET') {
    const { action, id, code } = req.query;
    // 管理員密碼只收 header（批次 110 起不再讀網址，避免留在網址列／瀏覽器歷史／伺服器存取紀錄裡）
    const password = passwordFrom(req);

    // 媒體報名（批次 88）：在讀活動表之前就交出去，報名頁的尖峰流量不要多打一次 events 讀取。
    if (typeof action === 'string' && action.startsWith('reg_')) {
      return handleRegistrationRequest(req, res, { adminPassword });
    }
    // 業發處的合作洽詢（批次 119）：資料在另一本試算表，跟活動表無關，一樣在讀活動表之前交出去。
    if (typeof action === 'string' && action.startsWith('b2b_')) return handleB2BRequest(req, res);
    // 計畫成效唯讀連結（批次 151）：一樣在讀活動表之前交出去，自己驗連結碼或管理員密碼。
    if (typeof action === 'string' && action.startsWith('impact_')) return handleImpactRequest(req, res);
    // 同仁專屬連結（批次 209）：自己驗 STAFF_LINK_KEY，不需要管理員密碼；只有清單與新增草稿兩支
    if (action === 'staff_list') return handleStaffList(req, res);

    // 全域技術窗口分工：跟活動表無關，不需要先讀 events，獨立處理完就回傳。
    if (action === 'contacts_directory') {
      if (!requireAdmin(req, res, password)) return;
      try {
        await ensureContactsDirectorySheet(ensureSheets, updateRange);
        const dirRows = await readRange(CONTACTS_DIR_RANGE);
        return res.status(200).json({ content: dirRows[0]?.[0] || '' });
      } catch (err) {
        return res.status(500).json({ error: err.message });
      }
    }

    // 機構資料（母資料庫 v1，批次 198）：一樣跟活動表無關，獨立處理完就回傳。
    if (action === 'org_kb') {
      if (!requireAdmin(req, res, password)) return;
      try {
        const content = await readOrgKbForAdmin();
        return res.status(200).json({ content, stats: orgKbStats(content) });
      } catch (err) {
        return res.status(500).json({ error: err.message });
      }
    }

    // 同仁交代的回答偏好（批次 223）：通則規範頁唯讀顯示。只讀不寫——直接讀表、不走 getMemories()，
    // 因為那支在分頁不存在時會順手建分頁；這裡分頁不在就當作還沒有人交代過。
    // 篩法跟 formatStyleRules() 一樣（生效中＋語氣），畫面上看到的就是每次模型呼叫實際收到的那幾條；
    // 等確認（pending）、已忘記（off）的不回。也不回「誰交代的」：那欄是 LINE 名稱，後台這頁用不到。
    // 雲地混合狀態（批次 234）：管理員限定、唯讀。回應裡沒有任何環境變數的值，只有「有沒有設定」。
    if (action === 'hybrid_status') {
      if (!requireAdmin(req, res, password)) return;
      return res.status(200).json(hybridStatus());
    }

    // 可編輯的通則規範（批次 229）：管理員限定。分頁不在就回四份空的，不在讀的時候建分頁。
    if (action === 'answer_rules') {
      if (!requireAdmin(req, res, password)) return;
      try {
        const r = await readRulesForAdmin();
        return res.status(200).json({ ...r, max_len: RULES_MAX_LEN });
      } catch (err) {
        return res.status(500).json({ error: err.message });
      }
    }

    if (action === 'answer_prefs') {
      if (!requireAdmin(req, res, password)) return;
      let rows = [];
      try { rows = await readRange(MEMORY_RANGE); } catch (err) {
        if (!/Unable to parse range/i.test(err.message)) return res.status(500).json({ error: err.message });
      }
      const prefs = parseMemoryRows(rows).filter((m) => m.status === MEMORY_ON && m.type === 'style').map((m) => ({ text: m.text, at: m.at }));
      return res.status(200).json({ prefs });
    }

    // 批次 110：猜編輯碼的人（錯得太多次的來源）在讀 Sheets 之前就擋下來，也順便擋掉亂填 id 的讀取
    if ((action === 'get_edit' || (action === 'get_public' && req.query.sim_day)) && authBlocked(req)) return tooManyAttempts(res);

    try {
      // 批次 109：公開端點（get_public、公開列表）走 lib/events-table.js 的 30 秒快取——
      // 以前活動頁每開一次、或亂填 id，都是一次 Sheets 讀取，記者會現場很容易把全站共用的
      // 每分鐘 60 次讀取額度用光。後台與同仁編輯要看到最新內容，而且有密碼或編輯碼才進得來，維持直接讀。
      const direct = action === 'get_edit' || action === 'get' || action === 'list_admin';
      const rows = direct ? await readRange(RANGE) : await readEventRows();

      // 公開端點：只回傳單一活動前台所需欄位（不含知識庫、不需密碼）
      if (action === 'get_public' && id) {
        const row = rows.find(r => r[0] === id);
        // draft 尚未對外公開，跟 archived 一樣視為不存在——不能讓記者用網址直接看到還沒發布的場次
        if (!row || row[4] === 'archived' || row[4] === 'draft') {
          res.setHeader('Cache-Control', 'no-store');   // 還沒發布的場次不能被 CDN 記住：發布後要馬上看得到
          return res.status(404).json({ error: '活動不存在' });
        }
        // 模擬記者會當天（批次 175）：帶 sim_day=1 而且編輯碼對得上這一場，才用「活動當天」的 chips／images 算。
        // 編輯碼不對一律 403，不會退回一般回應——這個請求本來就只有同仁的編輯頁會送。
        // 這種回應含當天才公開的照片，一定不能被 CDN 記住（no-store）。
        const simulating = !!req.query.sim_day;
        if (simulating && !codeMatches(code, row[10])) {
          authFailed(req);
          res.setHeader('Cache-Control', 'no-store');
          return res.status(403).json({ error: '編輯碼不正確，無法模擬記者會當天。' });
        }
        const dayOf = ev => (simulating ? simulateEventDay(ev) : ev);
        // 活動前只給邀請函對應的 chips／images（見 lib/prompt.js resolveEventContent()
        // 的說明）——public/event.html 直接顯示 event.chips／event.images，AI 問答那邊
        // 擋了但這個公開頁面沒擋的話，官方照片一樣會在活動前被看到，等於防了一半。
        // invite_letter／invite_letter_chips 原始文字不外送：這個端點只需要「已經算好」
        // 的 chips／images，公開頁面不會直接顯示邀請函全文本身。
        const { invite_letter, invite_letter_chips, sim_day: _sim, ...publicFields } = resolveEventContent(dayOf({
          status: row[4] || 'active', event_date: row[5] || '',
          chips: row[6] || '', images: row[7] || '',
          invite_letter: row[16] || '', invite_letter_chips: row[17] || ''
        }));
        // ⚠️ P 欄（邀訪窗口分工：關鍵字｜姓名｜電話｜LINE ID）不外送（批次 82）。
        // 這是公開、免登入的端點，前台根本沒用到這一欄；以前照樣回傳，等於任何人打一次
        // 網址就拿得到每場技術窗口同仁的姓名、分機與私人 LINE ID。記者要找人走 LINE 的
        // 邀訪流程（一次只給對應的那一位），不是整份名單。
        res.setHeader('Cache-Control', simulating ? 'no-store' : PUBLIC_CACHE);
        return res.status(200).json({
          event: {
            ...(simulating ? { sim_day: true } : {}),
            id: row[0], name: row[1], color: row[2] || '#0F9E7A',
            status: publicFields.status, created_at: row[5] || '', event_date: publicFields.event_date,
            // 快速提問（批次 104）：同仁自訂的優先；沒自訂就依知識庫實際有寫的小節算，不再是一組寫死的
            // 「技術商業化」五題（院士授證典禮點下去只會得到「沒有資料」）。算法與 LINE 共用 lib/default-chips.js。
            chips: effectiveChips(dayOf({
              status: publicFields.status, event_date: row[5] || '',
              chips: row[6] || '', images: row[7] || '',
              invite_letter: row[16] || '', invite_letter_chips: row[17] || '',
              knowledge_base: row[3] || '', press_contact: row[14] || '', venue: row[12] || '', event_time: row[11] || '', event_type: row[13] || ''
            })).join('\n'),
            images: publicFields.images, greeting: row[8] || '',
            event_time: row[11] || '', venue: row[12] || '', event_type: row[13] || '', press_contact: row[14] || '',
            // 企業場（批次 118）：活動頁問「公司／單位」不問媒體，字樣不寫記者會，見 lib/audience.js
            audience: isBusinessEvent(row[13]) ? 'business' : 'media',
            // 「用 LINE 問」的入口（沒設定 LINE_BASIC_ID 時是空字串，前台就不顯示）
            line_url: lineBindUrl(row[0])
          }
        });
      }

      // 同仁自助編輯：用 edit_code 讀取自己那一場（只回單一活動，不含編輯碼、不含分析）
      if (action === 'get_edit' && id) {
        const row = rows.find(r => r[0] === id);
        if (!row) { authFailed(req); return res.status(404).json({ error: '找不到這場活動，請確認連結是否正確' }); }
        if (!codeMatches(code, row[10])) {
          authFailed(req);
          return res.status(401).json({ error: '編輯碼錯誤，請向承辦人索取正確的編輯連結' });
        }
        if (row[4] === 'archived') return res.status(403).json({ error: '這場活動已封存，如需修改請聯絡承辦人' });
        const payload = {
          id: row[0], name: row[1], color: row[2] || '#0F9E7A',
          knowledge_base: row[3] || '', status: row[4] || 'active', created_at: row[5] || '', event_date: row[5] || '',
          chips: row[6] || '', images: row[7] || '', greeting: row[8] || '', organizer: row[9] || '工研院',
          event_time: row[11] || '', venue: row[12] || '', event_type: row[13] || '', press_contact: row[14] || '',
          contacts: row[15] || '', invite_letter: row[16] || '', invite_letter_chips: row[17] || ''
        };
        // 「一步步帶我」（批次 216）：只多回這一欄，原有欄位不變
        payload.guide = webGuide(row, taipeiToday());
        // 「以既有活動為範本」：用自己這一場的 edit_code 換另一場的知識庫當範本。
        // ⚠️ 批次 116：只給「記者本來就看得到」的版本。以前任何 id 都給原始知識庫——草稿、封存的照給，
        // 活動前（邀請函模式）還在禁發期的正式新聞稿也照給；編輯頁的下拉選單只列公開活動，是畫面上的
        // 限制，打 API 帶別的 id 就繞過去了，而且公開活動本身就含「活動前」的場次。編輯連結常常轉給
        // 合辦單位，不能變成一把看所有場次的鑰匙（SETUP.md：同仁看不到其他活動）。
        if (req.query.copy_from) {
          const srcRow = rows.find(r => r[0] === req.query.copy_from);
          // 企業場（批次 118）也不給：給客戶看的內容不能被另一場的編輯連結拿走（見 lib/audience.js）
          if (srcRow && PUBLIC_STATUSES.includes(srcRow[4] || 'active') && !isBusinessEvent(srcRow[13])) {
            const pub = resolveEventContent({
              status: srcRow[4] || 'active', event_date: srcRow[5] || '',
              knowledge_base: srcRow[3] || '', chips: srcRow[6] || '', images: '',
              invite_letter: srcRow[16] || '', invite_letter_chips: srcRow[17] || ''
            });
            payload.copy_source = {
              id: srcRow[0], name: srcRow[1] || '',
              knowledge_base: pub.knowledge_base || '', chips: pub.chips || '', organizer: srcRow[9] || '工研院'
            };
          }
        }
        return res.status(200).json(payload);
      }

      // 管理員：單一活動含知識庫與編輯碼
      if (action === 'get' && id) {
        if (!requireAdmin(req, res, password)) return;
        const row = rows.find(r => r[0] === id);
        if (!row) return res.status(404).json({ error: '活動不存在' });
        return res.status(200).json({
          id: row[0], name: row[1], color: row[2] || '#0F9E7A',
          knowledge_base: row[3] || '', status: row[4] || 'active', created_at: row[5], event_date: row[5] || '',
          chips: row[6] || '', images: row[7] || '', greeting: row[8] || '', organizer: row[9] || '工研院',
          edit_code: row[10] || '',
          event_time: row[11] || '', venue: row[12] || '', event_type: row[13] || '', press_contact: row[14] || '',
          contacts: row[15] || '', invite_letter: row[16] || '', invite_letter_chips: row[17] || ''
        });
      }

      // 後台專用列表：給行事曆／活動卡片管理用，含 draft 與 archived，並附 has_kb
      // （只回布林值，不吐知識庫全文——列表一次抓幾十場，塞全文既浪費頻寬又沒必要）。
      // 跟 action=get 共用同一把密碼驗證。
      if (action === 'list_admin') {
        if (!requireAdmin(req, res, password)) return;
        const today = taipeiToday();
        const events = rows
          .filter(r => r[0])
          .map(r => ({
            id: r[0], name: r[1], color: r[2] || '#0F9E7A',
            status: r[4] || 'active', created_at: r[5] || '', event_date: r[5] || '',
            chips: r[6] || '', images: r[7] || '', greeting: r[8] || '', organizer: r[9] || '工研院',
            has_kb: kbHasContent(r[3]),   // 批次 117：範本沒動過不算有資料（同發布閘門）
            has_invite: !!String(r[16] || '').trim(),   // 批次 176：有沒有媒體邀請函（只給旗標、不給全文），後台「試問當天答案」用
            event_time: r[11] || '', venue: r[12] || '', event_type: r[13] || '', press_contact: r[14] || '',
            contacts: r[15] || '',
            // 必填還缺哪幾項（批次 103）：卡片上直接寫出來，發布前就知道缺什麼，不用按了才被擋
            missing: publishBlockers(r, today)
          }));
        // LINE 官方帳號資訊（批次 82）：給活動卡片的「LINE QR」與「同仁加入 LINE」用，
        // 沒設定 LINE_BASIC_ID 時都是空字串，後台就不顯示那兩個入口。
        return res.status(200).json({
          events,
          line: { basic_id: lineBasicId(), add_friend_url: lineAddFriendUrl() }
        });
      }

      // 預設：公開列表（不含知識庫、不含編輯碼、不含 draft——記者與之後的 LINE 都走這支，
      // draft 混進來就等於預告工研院還沒發布的場次）。
      // ⚠️ 不含 P 欄邀訪窗口分工（同仁姓名／電話／LINE ID），理由見 get_public 那段。
      // ⚠️ chips／images 跟 get_public 一樣先過 resolveEventContent()：活動前（邀請函模式）
      // 不給正式照片。以前只有 get_public 擋了，這支沒擋——活動前的正式照片網址打一次
      // /api/events 就全部拿得到，批次 10.1「公開頁面也要擋」等於只擋了一半。
      // 企業場（批次 118）不列：這是公開、免登入的端點，客戶參訪的活動名稱常常就是客戶的名字（見 lib/audience.js）
      const events = rows
        .filter(r => r[0] && r[4] !== 'archived' && r[4] !== 'draft' && !isBusinessEvent(r[13]))
        .map(r => {
          const pub = resolveEventContent({
            status: r[4] || 'active', event_date: r[5] || '',
            chips: r[6] || '', images: r[7] || '',
            invite_letter: r[16] || '', invite_letter_chips: r[17] || ''
          });
          return {
            id: r[0], name: r[1], color: r[2] || '#0F9E7A',
            status: r[4] || 'active', created_at: r[5] || '', event_date: r[5] || '',
            chips: pub.chips, images: pub.images, greeting: r[8] || '', organizer: r[9] || '工研院',
            has_kb: kbHasContent(r[3]),   // 批次 117：範本沒動過不算有資料（同發布閘門）
            event_time: r[11] || '', venue: r[12] || '', event_type: r[13] || '', press_contact: r[14] || ''
          };
        });
      res.setHeader('Cache-Control', PUBLIC_CACHE);
      return res.status(200).json({ events });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  // ── POST ─────────────────────────────────────────────────────────────
  if (req.method === 'POST') {
    const body = req.body || {};
    const { action } = body;
    if (!action) return res.status(400).json({ error: '缺少 action 參數' });

    // 媒體報名（批次 88）：公開送出與管理員操作都在 lib/registration-api.js 自己驗身分。
    if (typeof action === 'string' && action.startsWith('reg_')) {
      return handleRegistrationRequest(req, res, { adminPassword });
    }
    if (typeof action === 'string' && action.startsWith('b2b_')) return handleB2BRequest(req, res);
    if (typeof action === 'string' && action.startsWith('impact_')) return handleImpactRequest(req, res);
    if (action === 'staff_create') return handleStaffCreate(req, res);

    // 快速提問預覽（批次 147）：編輯畫面上即時顯示「記者現在會看到哪幾顆快速提問」，跟網頁、LINE 用同一支 effectiveChips()。
    // 不需要密碼：只拿送進來的欄位算一次（純函式，不讀試算表、不呼叫 AI），沒有任何資料可以外洩；
    // 後台編輯視窗（管理員）與同仁的編輯頁（編輯碼）都要用。輸入照存檔的上限截斷。
    if (action === 'chips_preview') {
      const str = (k, n) => String(body[k] ?? '').slice(0, n);
      const ev = {
        status: str('status', 20), event_date: str('event_date', 40), chips: str('chips', 4000),
        invite_letter: str('invite_letter', KB_MAX_LEN), invite_letter_chips: str('invite_letter_chips', 4000),
        knowledge_base: str('knowledge_base', KB_MAX_LEN), press_contact: str('press_contact', 300),
        venue: str('venue', 200), event_time: str('event_time', 100), event_type: str('event_type', 40),
      };
      const pre = isPreEventMode(ev);
      const custom = !!ev.chips.trim() || (pre && !!ev.invite_letter_chips.trim());
      // 批次 174：活動前、沒填「活動前快速提問」、有填一般的快速問題 → 記者看到的是一般那組，但活動前米亞只用邀請函回答，
      // 邀請函沒寫到的題目會答不出來。以前預覽把這種情況寫成「用你填的『活動前快速提問』」，等於說錯了是哪一組。
      const source = pre
        ? (ev.invite_letter_chips.trim() ? 'pre_custom' : ev.chips.trim() ? 'custom_in_pre' : 'pre_default')
        : (ev.chips.trim() ? 'custom' : 'auto');
      return res.status(200).json({ chips: effectiveChips(ev), custom, pre_event: pre, source });
    }

    // 後台助理（批次 141）：右下角的胖胖米亞。只有管理員密碼進得來；每次都是一次付費的 AI 呼叫，所以另外限流。
    // 搭在這支上而不是新開 api/*.js：Vercel Hobby 的 Function 數量有上限，且這支本來就是 60 秒（見 vercel.json）。
    if (action === 'assistant_chat') {
      if (!requireAdmin(req, res)) return;
      if (assistantLimiter.hit(clientIp(req))) return res.status(429).json({ error: '問得太快了，請 10 分鐘後再試' });
      const r = await runAssistant(body.messages);
      if (r.error) return res.status(r.status || 500).json({ error: r.error });
      return res.status(200).json({ reply: r.reply, proposals: r.proposals });
    }

    // 後台助理的記憶（批次 142）：只有使用者在確認卡上按了「確認執行」才會打到這裡。
    if (action === 'assistant_remember' || action === 'assistant_forget') {
      if (!requireAdmin(req, res)) return;
      try {
        const r = action === 'assistant_remember' ? await addMemory(body.content) : await forgetMemory(body.id);
        return res.status(r.status).json(r.error ? { error: r.error } : { success: true, id: r.id });
      } catch (err) { return res.status(500).json({ error: err.message }); }
    }

    try {
      // 全域技術窗口分工：整份文字直接覆蓋儲存，跟 events!P 那組窗口分工同一套
      // 「textarea 整段貼上存檔」邏輯，不做逐行 CRUD——同仁常常是整批調整（換人、
      // 加新單位），一次貼過去比一格一格改方便，也不用另外做欄位對應的表單 UI。
      if (action === 'answer_rules_save') {
        if (!requireAdmin(req, res)) return;
        const r = await saveRules(String(body.ta || ''), body.content);
        return r.error ? res.status(400).json({ error: r.error }) : res.status(200).json(r);
      }
      if (action === 'org_kb_save') {
        if (!requireAdmin(req, res)) return;
        const r = await saveOrgKb(body.content);
        return r.error ? res.status(400).json({ error: r.error }) : res.status(200).json(r);
      }
      if (action === 'contacts_directory_save') {
        const { content } = body;
        if (!requireAdmin(req, res)) return;
        if (String(content || '').length > CONTACTS_DIR_MAX_LEN) {
          return res.status(400).json({ error: `內容過長（上限 ${CONTACTS_DIR_MAX_LEN} 字），請刪減後再存` });
        }
        await ensureContactsDirectorySheet(ensureSheets, updateRange);
        await updateRange('contacts_directory!A2', [[content || '']]);
        return res.status(200).json({ success: true });
      }

      // ── 同仁自助編輯：用 edit_code 驗證，不需管理員密碼 ──────────────
      if (action === 'update_edit') {
        const { id, code } = body;
        if (!id) return res.status(400).json({ error: '缺少活動 ID' });
        if (!code) return res.status(400).json({ error: '缺少編輯碼' });
        if (authBlocked(req)) return tooManyAttempts(res);
        const rows = await readRange(RANGE);
        const rowIndex = rows.findIndex(r => r[0] === id);
        if (rowIndex === -1) { authFailed(req); return res.status(404).json({ error: '找不到這場活動' }); }
        const existing = rows[rowIndex];
        if (!codeMatches(code, existing[10])) {
          authFailed(req);
          return res.status(401).json({ error: '編輯碼錯誤，無法儲存' });
        }
        if (existing[4] === 'archived') {
          return res.status(403).json({ error: '這場活動已封存，無法修改' });
        }
        if (body.knowledge_base !== undefined && String(body.knowledge_base).length > KB_MAX_LEN) {
          return res.status(400).json({ error: `內容過長（上限 ${KB_MAX_LEN} 字），請刪減後再存` });
        }
        if (body.status !== undefined && !EVENT_STATUSES.includes(body.status)) {
          return res.status(400).json({ error: '狀態值不正確' });
        }
        const updated = cleanContentLinks(buildContentRow(existing, body));
        if (isPublishing(existing[4] || 'active', updated[4])) {
          const missing = publishBlockers(updated);
          if (missing.length) return publishBlocked(res, missing);
        }
        if (inviteNotAcked(res, body, existing, updated)) return;
        await updateRange(`events!A${rowIndex + 2}:R${rowIndex + 2}`, [updated]);
        invalidateEventsTable();
        return res.status(200).json({ success: true });
      }

      // ── 以下皆需管理員密碼 ────────────────────────────────────────────
      const {
        id, name, color, knowledge_base, chips, status, images, event_date, greeting, organizer,
        event_time, venue, event_type, press_contact, contacts, invite_letter, invite_letter_chips
      } = body;
      if (!requireAdmin(req, res)) return;
      if (knowledge_base !== undefined && String(knowledge_base).length > KB_MAX_LEN) {
        return res.status(400).json({ error: `內容過長（上限 ${KB_MAX_LEN} 字），請刪減後再存` });
      }
      if (status !== undefined && !EVENT_STATUSES.includes(status)) {
        return res.status(400).json({ error: '狀態值不正確' });
      }

      if (action === 'create') {
        if (!name) return res.status(400).json({ error: '活動名稱必填' });
        const newId = generateId(name);
        const created_at = event_date || new Date().toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' });
        const editCode = generateEditCode();
        // 預設 draft（未發布）：新活動先只在後台看得到，記者前台、公開列表都查不到，
        // 按活動卡片上的「發布」（其實是 action=update 帶 status=active）之後才對外開放。
        const initialStatus = status || 'draft';
        const newRow = [
          newId, name, color || '#0F9E7A', knowledge_base || '', initialStatus, created_at,
          chips || '', images || '', greeting || '', organizer || '工研院', editCode,
          event_time || '', venue || '', event_type || '', press_contact || '', contacts || '',
          invite_letter || '', invite_letter_chips || ''
        ];
        cleanContentLinks(newRow);
        // 直接以「進行中」建立也要過閘門，不能繞過去（後台畫面不會這樣送，但 API 是公開的入口）
        if (isPublishing('', initialStatus)) {
          const missing = publishBlockers(newRow);
          if (missing.length) return publishBlocked(res, missing);
        }
        if (inviteNotAcked(res, body, null, newRow)) return;
        await appendRows('events!A:R', [newRow]);
        invalidateEventsTable();
        return res.status(200).json({ success: true, id: newId, edit_code: editCode, status: initialStatus });
      }

      if (action === 'update') {
        if (!id) return res.status(400).json({ error: '缺少活動 ID' });
        const rows = await readRange(RANGE);
        const rowIndex = rows.findIndex(r => r[0] === id);
        if (rowIndex === -1) return res.status(404).json({ error: '活動不存在' });
        const existing = rows[rowIndex];
        const updated = [
          id,
          name !== undefined ? name : (existing[1] || ''),
          color !== undefined ? color : (existing[2] || '#0F9E7A'),
          knowledge_base !== undefined ? knowledge_base : (existing[3] || ''),
          status !== undefined ? status : (existing[4] || 'active'),
          event_date !== undefined ? event_date : (existing[5] || ''),
          chips !== undefined ? chips : (existing[6] || ''),
          images !== undefined ? images : (existing[7] || ''),
          greeting !== undefined ? greeting : (existing[8] || ''),
          organizer !== undefined ? organizer : (existing[9] || '工研院'),
          existing[10] || generateEditCode(),   // 舊活動若無編輯碼，順手補上
          event_time !== undefined ? event_time : (existing[11] || ''),
          venue !== undefined ? venue : (existing[12] || ''),
          event_type !== undefined ? event_type : (existing[13] || ''),
          press_contact !== undefined ? press_contact : (existing[14] || ''),
          contacts !== undefined ? contacts : (existing[15] || ''),
          invite_letter !== undefined ? invite_letter : (existing[16] || ''),
          invite_letter_chips !== undefined ? invite_letter_chips : (existing[17] || '')
        ];
        cleanContentLinks(updated);
        if (isPublishing(existing[4] || 'active', updated[4])) {
          const missing = publishBlockers(updated);
          if (missing.length) return publishBlocked(res, missing);
        }
        if (inviteNotAcked(res, body, existing, updated)) return;
        await updateRange(`events!A${rowIndex + 2}:R${rowIndex + 2}`, [updated]);
        invalidateEventsTable();
        return res.status(200).json({ success: true, edit_code: updated[10] });
      }

      if (action === 'archive') {
        if (!id) return res.status(400).json({ error: '缺少活動 ID' });
        const rows = await readRange(RANGE);
        const rowIndex = rows.findIndex(r => r[0] === id);
        if (rowIndex === -1) return res.status(404).json({ error: '活動不存在' });
        const e = rows[rowIndex];

        // 封存時順便刪掉存在 Vercel Blob 的圖片，釋放空間；只刪自己 store 上傳的檔案，
        // 手動貼的外部連結（example.com 之類）留著不動，del() 對它們也不會有作用。
        const imageLines = (e[7] || '').split('\n').map(s => s.trim()).filter(Boolean);
        const blobUrls = imageLines
          .map(line => { const i = line.search(/[|｜]/); return i === -1 ? line : line.slice(0, i).trim(); })
          .filter(url => url.includes('.public.blob.vercel-storage.com'));
        if (blobUrls.length) {
          try { await del(blobUrls); } catch (err) { console.error('封存時刪除 Blob 圖片失敗:', err.message); }
        }

        const updated = [
          e[0], e[1], e[2], e[3], 'archived', e[5], e[6] || '', '', e[8] || '', e[9] || '工研院', e[10] || '',
          e[11] || '', e[12] || '', e[13] || '', e[14] || '', e[15] || '', e[16] || '', e[17] || ''
        ];
        await updateRange(`events!A${rowIndex + 2}:R${rowIndex + 2}`, [updated]);
        invalidateEventsTable();
        return res.status(200).json({ success: true });
      }

      // ── 永久刪除（批次 84）─────────────────────────────────────────────
      // 回報：「後台可以多一個刪除鍵嗎？不然像這種測試活動，就算封存還是會在，甚至 LINE
      // 也抓得到」。封存只是狀態，資料列還在：後台勾「顯示封存」看得到，LINE 職員模式
      // 也刻意查得到 draft／archived（見 lib/staff.js 開頭）。測試用的場次要真的消失，
      // 只能把那一列刪掉。
      //
      // 三道保險，因為這是整個系統唯一不能復原的按鈕：
      //   ① 只刪「未發布」或「已封存」的場次。進行中／已結束的要先封存——記者可能正在用、
      //      後台數據（問答紀錄）也掛在它身上，一次誤按不能直接讓它消失。
      //   ② 刪之前先把整列原封不動抄到 events_trash 分頁（加上刪除時間）。真的刪錯了，
      //      把那一列貼回 events 就回來了。
      //   ③ 刪那一列之前再讀一次確認「那一列還是這場」——兩個人同時刪不同場時，列號會
      //      位移，不能刪到別場。
      // 問答紀錄（qa_log）不動：那是歷史，後台的分析與匯出照樣查得到當時的紀錄。
      if (action === 'delete') {
        if (!id) return res.status(400).json({ error: '缺少活動 ID' });
        const rows = await readRange(RANGE);
        const rowIndex = rows.findIndex(r => r[0] === id);
        if (rowIndex === -1) return res.status(404).json({ error: '活動不存在' });
        const e = rows[rowIndex];
        const st = e[4] || 'active';
        if (st !== 'draft' && st !== 'archived') {
          return res.status(409).json({ error: '進行中或已結束的活動不能直接刪除，請先封存再刪除' });
        }

        await ensureSheets({ events_trash: ['deleted_at', ...EVENT_SHEET_HEADERS] });
        const deletedAt = new Date().toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' });
        const full = Array.from({ length: 18 }, (_, i) => e[i] ?? '');
        await appendRows('events_trash!A:S', [[deletedAt, ...full]]);

        const sheetRow = rowIndex + 2; // RANGE 從第 2 列開始
        const recheck = await readRange(`events!A${sheetRow}:A${sheetRow}`);
        if ((recheck[0]?.[0] || '') !== id) {
          return res.status(409).json({ error: '活動清單剛好有變動，請重新整理後再刪一次' });
        }
        const sheet = (await listSheets()).find(p => p.title === 'events');
        if (!sheet) return res.status(500).json({ error: '找不到 events 分頁' });
        await batchUpdate([{
          deleteDimension: { range: { sheetId: sheet.sheetId, dimension: 'ROWS', startIndex: sheetRow - 1, endIndex: sheetRow } }
        }]);
        invalidateEventsTable();

        // 跟封存一樣，順手清掉自家 Blob 上的照片（備份裡留著網址，但檔案不留）。
        const blobUrls = String(e[7] || '').split('\n').map(x => x.trim()).filter(Boolean)
          .map(line => { const i = line.search(/[|｜]/); return i === -1 ? line : line.slice(0, i).trim(); })
          .filter(url => url.includes('.public.blob.vercel-storage.com'));
        if (blobUrls.length) {
          try { await del(blobUrls); } catch (err) { console.error('刪除活動時刪除 Blob 圖片失敗:', err.message); }
        }
        return res.status(200).json({ success: true });
      }

      // 確保該活動有編輯碼（提供給後台「複製同仁編輯連結」按鈕，含相容舊活動）
      if (action === 'ensure_edit_code') {
        if (!id) return res.status(400).json({ error: '缺少活動 ID' });
        const rows = await readRange(RANGE);
        const rowIndex = rows.findIndex(r => r[0] === id);
        if (rowIndex === -1) return res.status(404).json({ error: '活動不存在' });
        const existing = rows[rowIndex];
        let editCode = existing[10];
        if (!editCode) {
          editCode = generateEditCode();
          await updateRange(`events!K${rowIndex + 2}`, [[editCode]]);
          invalidateEventsTable();
        }
        return res.status(200).json({ success: true, edit_code: editCode });
      }

      return res.status(400).json({ error: `不支援的操作: ${action}` });
    } catch (err) {
      invalidateEventsTable();   // 寫到一半出錯，不確定表有沒有被改到——下一次讀取重新來
      return res.status(500).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
