// 米亞（LINE）的記者端：活動問答（answerQuestion）、邀訪窗口、產業趨勢、工研院技術、最新新聞、
// 找真人、「跳出本場」意圖（handleMetaIntent）、近期活動、沒綁定時的路由（handleUnbound）、兜底。
//
// 批次 117 從 api/line.js 搬出來，程式與註解原封不動（只在別的檔案要用的宣告前面加了 export）。
// 職員模式與群組會借用這裡的流程（lib/line-staff-mode.js、lib/line-group.js），反過來不會——
// 這支不 import 那兩支，免得繞成循環。

import { readRange, appendRows, updateRange, ensureSheets } from './sheets.js';
import { systemPromptFor, resolveEventContent, isPreEventMode, formatEventBasics } from './prompt.js';
import { isBusinessEvent, guardBusinessAnswer, blockedReplyWithInquiry } from './audience.js';
import { openInquiryLink } from './b2b.js';
import { replyOrPushMessages, replyTextWithImages, pushMessage } from './line.js';
import {
  buildCalendarCards, buildCalendarFlex, routeIntent, formatCalendarReply, calendarQuickReplyItems, matchShownEvents, matchEventsByDate, parseAskedDates
} from './router.js';
import { detectCourtesy, isOrgWideNewsAsk, HELP_TEXT, ORG_INTRO_TEXT } from './menu.js';
import { lineBindUrl } from './line-link.js';
import { getMemories, formatFactBlock, formatStyleRules } from './bot-memory.js';
import { getRulesBlock } from './answer-rules.js';
import {
  CONTACTS_DIR_RANGE, GLOBAL_CONTACT_TOPICS, ensureContactsDirectorySheet, parseContactsDirectory,
  formatGlobalContact, publicIntro, matchGlobalContactByText, isInternalContact
} from './contacts-directory.js';
import {
  fetchIndustryTrendDigest, fetchIndustryTrendPool, filterTrendItems, formatDigestForPrompt, extractSourceIndices,
  formatTrendReply, buildTrendFlex, iekSelfServeBlock, parseTrendPick, resolveSourceUrls, trendPickText, trendTopicFor
} from './industry-trends.js';
import { fetchNewsPage, formatNewsReply, buildNewsFlex, newsPickText, parseNewsPick, stripLeadingFunctionWords, stripTechQueryFiller } from './itri-news.js';
import { shortenIekUrl } from './short-link.js';
import {
  notifyUnanswered, noDataTail, isPureNoDataBody, classifyHandoffReply, handoffConfirmText, HANDOFF_DECLINED_TEXT, HANDOFF_YES_BUTTON, REPEAT_NO_DATA_HINT
} from './no-data-handoff.js';
import { isSensitiveEvent, outOfScopeStatement, OUT_OF_SCOPE_KEYWORD } from './sensitive-event.js';
import { getOrgKbRaw, getOrgBlock, formatOrgBlockStandalone, stripOrgSourceNote, ORG_SOURCE_PHRASE } from './org-kb.js';
import { setTrace, getTrace, qaExtraCells, answerStatusOf, groundingFlagsText, markQaLogged, ensureQaLogHeader } from './route-trace.js';
import { domainFromText, fetchTechPage, formatTechReply, buildTechFlex, parseTechPick, techPickText } from './itri-tech.js';
import { buildContactFlex, buildButtonCard, buildQuestionsCard, PLAIN_CHIP_LABEL } from './reporter-cards.js';
import { selectRelatedEvents, formatRelatedEventsBlock } from './related-events.js';
import { TONE_RULE, lineExtraRules, sanitize, LINE_NO_DATA_RULE } from './line-format.js';
import {
  CHITCHAT_FIXED_REPLIES, COURTESY_REPLIES, COURTESY_REPLIES_GROUP, detectChitchat, isKeywordLike, looksLikeBareTopic,
  looksLikePhotoRequest, mediaFromGreeting
} from './line-chitchat.js';
import {
  CACHE_TTL_MS, buildGroupTurnHistory, buildTurnHistory, clearBinding, getAllEventRows, getEventById,
  getStoredMediaName, getStoredNote, isUsable, recentTopicContext, rememberMediaName, rowToEvent, setBindingNote, setContactPending,
  getPendingHandoff, getPrevTurnStatus, setGroupTurn, setRecentTopic, setRecentTurn, upsertBinding
} from './line-store.js';
import {
  BTN, CONTACT_MENU_LABEL, CONTACT_MENU_TEXT_HINT, HOME_MENU, REPLY_RESERVE_MS, SITE, staffChips,
  NEWS_EXAMPLE_BUTTONS, TECH_DOMAIN_BUTTONS, TECH_EXAMPLE_BUTTONS, TREND_TOPIC_BUTTONS, askAnthropic, askMediaNameLater, budgetFor, buildHelpQuickReply,
  CALENDAR_NAV_CHIPS, NAV_HEAD, NAV_TAIL, slim, eventContentChips, calendarQuickRepliesForReporter, eventQuickChips, isGroupTarget, msLeft, quickReplyOf, replyOrPush, takeQuoteToken, twFlex
} from './line-runtime.js';
import {
  LOOKUP_BUDGET_MS, LOOKUP_MIN_MS, NO_DATA_PHRASE_RE, extractNoDataKeyword, guessNoDataKeyword, hasChinese,
  isGenericLookupKeyword, itriNewsHintBlock
} from './line-nodata.js';
import { handleRegisterIntent, handleSessionCodeIntent } from './line-register.js';
import { isRefusalReply, looksEnglish } from './ai-refusal.js';
import { checkAnswerGrounding, repairUrlCase, stripDisclaimer } from './answer-grounding.js';
import { toTraditionalTW } from './zh-tw.js';

// ── 邀訪聯絡窗口分工（events!P，同仁在後台設定）───────────────────────
// 回報的意見：不同議題該找誰，記者常常猜不到，只能一律洽詢單一的「新聞聯絡人」。
// 同仁在後台可以設定多組「關鍵字｜姓名｜電話｜LINE ID」，記者點對應關鍵字就能拿到
// 精準的窗口，而不是每次都轉一手。
//
// 每行一組，用跟 images／chips 同一套「半形｜全形都收」的分隔規則：
//   關鍵字｜姓名｜電話｜LINE ID(選填)
export function parseEventContacts(event) {
  return String(event?.contacts || '')
    .split('\n').map(s => s.trim()).filter(Boolean)
    .map(line => {
      const [keyword, name, phone, lineId] = line.split(/[|｜]/).map(s => (s || '').trim());
      return { keyword, name, phone, lineId };
    })
    .filter(c => c.keyword && c.name); // 缺關鍵字或姓名的行直接略過，不要讓半填的資料跑出去
}

// 訊息文字精準命中某個窗口的關鍵字才回覆聯絡資訊——只認完全比對（去空白、忽略大小寫），
// 不做模糊比對：這類回覆是「精準的聯絡方式」，寧可命中不了、讓記者換句話問一次，也不要
// 把「技術規格」跟「技術突破」這種相近但不同的關鍵字搞混、給錯聯絡人。
function matchContact(text, contactsField) {
  const norm = s => String(s || '').replace(/\s+/g, '').toLowerCase();
  const t = norm(text);
  if (!t) return null;
  return parseEventContacts({ contacts: contactsField }).find(c => norm(c.keyword) === t) || null;
}

// formatGlobalContact()（lib/contacts-directory.js）的欄位對應：同一份資料，圖像卡版
function globalContactCard(c) {
  const fallback = c.topic === '其他';
  return { title: fallback ? '綜合窗口' : `${c.unit || c.topic}｜邀訪窗口`, name: c.name, phone: c.phone, lineId: c.lineId, intro: publicIntro(c) };
}

function formatContactReply(contact) {
  const lines = [`【${contact.keyword}】邀訪聯絡窗口`, contact.name];
  if (contact.phone) lines.push(`📞 ${contact.phone}`);
  if (contact.lineId) lines.push(`LINE：${contact.lineId}`);
  return lines.join('\n');
}

// 圖像卡的共同出口（批次 181）：技術與洽案、近期新聞、產業趨勢、邀訪窗口都走這支。
// messages：依序送出的訊息（text 或 flex，最多 5 則，同一個 reply）。chips：快速回覆；plainText：「📋 純文字（可複製）」那顆
// 送出的句型——圖像卡裡的字沒辦法選取複製，所以卡片那則一定帶這顆（見 lib/reporter-cards.js 開頭）。
// 一律退回純文字（fallbackText＋chips，也就是批次 181 之前的樣子）：群組（回覆要引用原問題，批次 83）、Flex 送不出去。
// 原始訊息不會自動過繁體防線（CLAUDE.md 第 1 條）：文字訊息這裡轉；卡片用 twFlex()。兩邊都只轉字、不轉用語
// ——內容是官網原文、窗口資料，不是模型寫的，用語層會改掉名稱（批次 133 的教訓）。
async function replyCards(replyToken, targetId, { messages, chips, plainText = '', fallbackText, fallbackChips = null, allowGroup = false }) {
  // allowGroup（批次 182）：不經過模型、也不是在回某個人的問題的畫面（選單、領域、這場能問什麼）群組也送卡——
  // 群組一樣有「按鈕要左右滑」的問題，而且這種畫面不需要引用原問題
  if (allowGroup || !isGroupTarget(targetId)) {
    const out = messages.map(m => (m.type === 'flex' ? twFlex(m) : { ...m, text: toTraditionalTW(m.text, { terms: false }) }));
    const items = plainText ? [{ label: PLAIN_CHIP_LABEL, text: plainText }, ...chips] : chips;
    out[out.length - 1].quickReply = quickReplyOf(items);
    if (await replyOrPushMessages(replyToken, targetId, out)) return;
  }
  await replyOrPush(replyToken, targetId, fallbackText, fallbackChips || chips);
}

// 邀訪窗口的出口：一張窗口卡（電話是純數字格式才有「撥打」按鈕）；退回純文字的條件同 replyCards()。
async function replyContactCard(replyToken, targetId, { title, name, phone, lineId, intro }, fallbackText, chips) {
  await replyCards(replyToken, targetId, {
    messages: [buildContactFlex({ title, name, phone, lineId, intro })], chips: chips?.length ? chips : [...NAV_HEAD, ...NAV_TAIL], plainText: '', fallbackText
  });
}

// ── 全域技術窗口分工（跨活動，同仁在後台維護，不綁定特定場次）───────────
// 資料格式、預設種子、比對邏輯都在 lib/contacts-directory.js——api/events.js 的
// 後台編輯 API 也要讀寫同一份資料，兩邊共用一份定義才不會格式或種子內容兜不起來。
const CONTACT_TOPIC_RE = /^邀訪[:：](.+)$/; // 主題按鈕送出的固定格式，見 sendGlobalContactMenu()
export const CONTACT_PENDING_NOTE = 'await_contact_topic'; // 按了「其他」，等記者自己打主題的一次性旗標
// 按了「想問什麼技術」，等記者自己打技術名稱的一次性旗標——跟 CONTACT_PENDING_NOTE
// 同一欄（line_users F 欄）、同一支 setContactPending() 讀寫，只是存的字串不同。
// 沒有另外寫一支 setTechQueryPending()：setContactPending() 內部本來就是「不管值是
// 什麼，寫進 F 欄」的通用寫法，名字雖然掛著 contact，邏輯跟這裡要的完全一樣，見
// handleTechQueryMessage() 的說明。
export const TECH_QUERY_PENDING_NOTE = 'await_tech_query';
// 按了「產業趨勢分析」，等記者自己打領域關鍵字的一次性旗標（批次 130，機制同上）
export const TREND_QUERY_PENDING_NOTE = 'await_trend_query';

// ── 一次性旗標的「這是誰按的」後綴（批次 28）─────────────────────────────
// 回報的意見：群組裡「答非所問、亂回」。其中最尖銳的一種是這兩個一次性旗標——
// 它們存在 line_users 的 F 欄，而群組是用 groupId 當 key，也就是整個群組共用一格：
// A 按了「想問什麼技術」之後，群組裡「任何人」講的「任何一句話」都會被當成技術
// 名稱直接送去查工研院官網，那個人根本沒在跟機器人講話，卻收到一段莫名其妙的
// 技術報導摘要。「邀訪：其他」的自由輸入視窗有一模一樣的問題。
//
// 修法是把「是誰按的」一起寫進旗標（`await_tech_query#U123...`），只有同一個人的
// 下一則才算數。別人插話不會被吃掉，按按鈕的人自己回來打字仍然接得住。
//
// 1 對 1 刻意不加後綴：targetId 本來就是發話者本人，多存一份只是雜訊，而且舊資料
// （沒有後綴的旗標）在 1 對 1 要照舊生效，不能因為這次改動就失效。
// ⚠️ 分隔符用 '#'——LINE 的 userId 是 `U` 開頭的 32 位十六進位字串，不會含 '#'，
// 旗標本身的值（await_xxx）也不會，切一刀就能還原，不需要 JSON。
const PENDING_SPEAKER_SEP = '#';

// speakerId 沒帶（1 對 1）或跟 targetId 相同時不加後綴，維持舊格式。
function pendingNoteFor(note, targetId, speakerId) {
  if (!note || !speakerId || speakerId === targetId) return note;
  return `${note}${PENDING_SPEAKER_SEP}${speakerId}`;
}

// 回傳 { note, speakerId }；沒有後綴時 speakerId 是空字串（＝「誰都算數」，舊行為）。
export function parsePendingNote(raw) {
  const s = String(raw || '');
  const i = s.indexOf(PENDING_SPEAKER_SEP);
  return i === -1 ? { note: s, speakerId: '' } : { note: s.slice(0, i), speakerId: s.slice(i + 1) };
}

// 這則訊息的發話者，有沒有資格用掉這個等待中的旗標。
// 旗標沒記發話者（1 對 1、或舊資料）→ 誰都算數；記了就只認同一個人。
// ⚠️ speakerId 讀不到時（LINE 群組事件在使用者沒同意提供 userId 時可能缺這個欄位）
// 一律當作「不是同一個人」→ 旗標不生效，退回一般路由。安全方向是「不要亂接」，
// 不是「寧可錯接也要接住」——這正是這次要修的問題本身。
export function pendingBelongsTo(rawNote, speakerId) {
  const { speakerId: owner } = parsePendingNote(rawNote);
  return !owner || owner === speakerId;
}

let contactsDirCache = { list: null, expiry: 0 };
async function getContactsDirectory() {
  if (contactsDirCache.list && Date.now() < contactsDirCache.expiry) return contactsDirCache.list;
  await ensureContactsDirectorySheet(ensureSheets, updateRange);
  let raw = '';
  try {
    const rows = await readRange(CONTACTS_DIR_RANGE);
    raw = rows[0]?.[0] || '';
  } catch { raw = ''; }
  const list = parseContactsDirectory(raw);
  contactsDirCache = { list, expiry: Date.now() + CACHE_TTL_MS };
  return list;
}

// 產業趨勢清單（lib/industry-trends.js）快取——跟 contactsDirCache 同一個模式，
// 差別只在 TTL 拉長到 6 小時：這不是 Google Sheets 配額考量（IEKnet 是外部網站，
// 沒有配額問題），是「沒必要每次提問都重抓一次外部網站」——IEK 免費焦點實測更新
// 頻率約每週幾篇，6 小時內反覆問同一個話題不需要每次都真的打一次 fetch。
let industryTrendCache = { items: null, expiry: 0 };
const INDUSTRY_TREND_CACHE_MS = 6 * 60 * 60 * 1000;
async function getIndustryTrendDigest() {
  if (industryTrendCache.items && Date.now() < industryTrendCache.expiry) return industryTrendCache.items;
  const items = await fetchIndustryTrendDigest();
  // 抓失敗／解析出 0 筆時 fetchIndustryTrendDigest() 回空陣列——刻意不快取這個
  // 空結果（TTL 設 0），下一次請求會立刻再試一次，不會被 6 小時的快取卡住連續
  // 失敗；抓成功才真的快取 6 小時。
  // 批次 129：抓失敗但手上有「過期的舊清單」就沿用它，不要覆蓋成空的。IEK 每週才更新幾篇，
  // 六小時前的清單遠比「暫時抓不到」有用；expiry 維持已過期，下一次請求還是會再試著更新。
  if (!items.length && industryTrendCache.items?.length) return industryTrendCache.items;
  industryTrendCache = { items, expiry: items.length ? Date.now() + INDUSTRY_TREND_CACHE_MS : 0 };
  return items;
}

// 按關鍵字查用的「前 6 頁」清單（批次 130）。快取與沿用舊資料的做法同上；差別是抓失敗（全部頁都空）時
// 才算失敗。這支一次發 6 個請求，所以快取更重要：6 小時內同一個 instance 上的所有關鍵字共用一份。
let industryTrendPoolCache = { items: null, expiry: 0 };
async function getIndustryTrendPool() {
  if (industryTrendPoolCache.items && Date.now() < industryTrendPoolCache.expiry) return industryTrendPoolCache.items;
  const items = await fetchIndustryTrendPool();
  if (!items.length && industryTrendPoolCache.items?.length) return industryTrendPoolCache.items;
  industryTrendPoolCache = { items, expiry: items.length ? Date.now() + INDUSTRY_TREND_CACHE_MS : 0 };
  return items;
}

// metaIntent==='contacts' 且沒有活動專屬窗口可用時的入口（見 handleMetaIntent()）。
// 主題按鈕文字刻意用「邀訪：主題」而不是主題本身：LINE quick reply 現在支援
// {label,text} 分開（見 lib/line.js buildQuickReply()），按鈕上看到的字很短
// （例如「生醫」），但送出的文字帶固定前綴，才不會跟記者自己打的真正問題撞在一起
// （萬一剛好在問某場跟「生醫」有關的活動內容，不會被誤判成在找邀訪窗口）。
async function sendGlobalContactMenu(replyToken, userId, { view = 'top' } = {}) {
  // 批次 97：兩層選單（朱朱 9/30：比較清晰）。
  //   第一層：某一場活動窗口／各技術單位窗口／其他／找真人
  //   第二層（各技術單位窗口）：一頁列出全部單位（不分頁、不放找真人）
  // 標籤顯示名單裡的單位（生醫所、資通所…），送出的字仍是固定的「邀訪：主題」（批次 94）。
  if (view === 'top') {
    const topButtons = [
      { label: '📅 某一場活動的窗口', text: '最近有哪些活動' }, // 批次 84：原本標成「活動名稱」，看不出按了會怎樣
      { label: '🏢 各技術單位的窗口', text: '邀訪：各單位' },
      { label: '✏️ 其他：打主題幫我找', text: '邀訪：其他' }
    ];
    // 批次 182：三個選項做成卡片上的按鈕；退回純文字時才用舊的那排（批次 84：主題選單裡也找得到真人）
    await replyCards(replyToken, userId, {
      allowGroup: true,
      messages: [buildButtonCard({ title: '📞 請問想找哪一種邀訪窗口？', hint: '點一個，或直接找真人', buttons: topButtons, columns: 1, altText: '邀訪窗口：想找哪一種？' })],
      chips: [BTN.human],
      fallbackText: '請問想找哪一種邀訪窗口？\n・某一場活動的窗口\n・各技術單位的窗口\n・其他（輸入想了解的主題，我幫您媒合）\n・或直接找真人',
      fallbackChips: [...topButtons.map(b => ({ ...b, label: b.label.replace('的窗口', '窗口').replace('：打主題幫我找', '') })), BTN.human]
    });
    return;
  }
  let directory = [];
  try { directory = await getContactsDirectory(); } catch { directory = []; }
  // 名單裡有的單位（扣掉「其他」與公關內部組別）都要找得到：朱朱排的順序在前，其餘照名單順序
  const usable = directory.filter(c => c.topic !== '其他' && !isInternalContact(c));
  const ordered = [
    ...GLOBAL_CONTACT_TOPICS.map(t => usable.find(c => c.topic === t)).filter(Boolean),
    ...usable.filter(c => !GLOBAL_CONTACT_TOPICS.includes(c.topic))
  ];
  const unitBtn = c => ({ label: (c.unit || c.topic).slice(0, 20), text: `邀訪：${c.topic}` });
  // 批次 100：單位選單不分頁、不放「找真人」「更多單位」（朱朱 9/30）——13 顆上限 = 回上一層 + 12 個單位，
  // 目前名單剛好 12 個（含電光所、產業學院、中分院）。找真人在第一層。單位超過 12 個時多出來的放不下：
  // 記一筆 log 提醒，那些單位仍可用「其他」打字比對到（matchGlobalContactByText）。
  if (ordered.length > 12) console.warn(`[line] 邀訪單位選單放不下：${ordered.length} 個單位，只顯示前 12 個`);
  const items = [
    { label: '↩ 回上一層', text: CONTACT_MENU_LABEL },
    ...ordered.slice(0, 12).map(unitBtn)
  ];
  // 批次 182：單位做成卡片上的按鈕（兩顆一列），不再是 13 顆快速回覆；退回純文字時才用舊的那排
  const unitText = ordered.length ? '請問想找哪個技術單位的邀訪窗口？請點下面按鈕。' : '目前還沒有設定各技術單位的窗口，請點「回上一層」選其他方式，或找真人。';
  await replyCards(replyToken, userId, {
    allowGroup: true,
    messages: ordered.length
      ? [buildButtonCard({ title: '🏢 請問想找哪個技術單位的邀訪窗口？', hint: '點一個單位', buttons: ordered.slice(0, 12).map(unitBtn), columns: 2, altText: '邀訪窗口：想找哪個技術單位？' })]
      : [{ type: 'text', text: unitText }],
    chips: [{ label: '↩ 回上一層', text: CONTACT_MENU_LABEL }], // 批次 100（朱朱 9/30）：單位選單不放「找真人」，在第一層
    fallbackText: unitText, fallbackChips: items
  });
}

// 攔截「邀訪：主題」按鈕點擊，以及按過「其他」之後的下一則自由輸入——不管目前有沒有
// 活動綁定、綁定的是哪一場，這兩種情況都要優先攔下來，不能被送進當前那場活動的問答
// （記者按「邀訪：生醫」不是在問「生醫」這兩個字，是要查聯絡窗口）。命中就處理完並
// 回傳 true，呼叫端據此判斷要不要繼續往下走原本的流程；沒命中回傳 false。
//
// speakerId（批次 28）：群組裡是「誰」在講這句話。等待中的旗標會記下按按鈕的人，
// 只有同一個人的下一則才用得掉——見 pendingNoteFor() 的完整說明。
// 「其他」輸入的主題對不到任何窗口時，通知公關同仁（批次 94）。跟找真人同一個管道
// （LINE_ADMIN_USER_ID push）、同一個「30 分鐘只通知一次」的防洗版。回傳有沒有真的通知到。
async function notifyStaffNoContactMatch(targetId, text, speakerId = '') {
  const ownerId = process.env.LINE_ADMIN_USER_ID;
  if (!ownerId || ownerId === (speakerId || targetId)) return false;
  const key = `nomatch:${targetId}`;
  if (Date.now() - (humanNotified.get(key) || 0) <= HUMAN_NOTIFY_GAP_MS) return true;
  try {
    const res = await pushMessage(ownerId,
      `📨 邀訪窗口對不到主題\n${isGroupTarget(targetId) ? '（在群組裡）' : ''}記者輸入：「${sanitize(text, 100)}」\n\n` +
      '請找相關技術同仁回復；到 LINE 官方帳號管理後台的「聊天」可以直接回他。');
    const ok = !res || res.ok !== false;
    if (ok) humanNotified.set(key, Date.now());
    return ok;
  } catch (e) { console.error('邀訪對不到主題通知失敗:', e.message); return false; }
}

export async function handleContactTopicMessage(replyToken, targetId, text, { speakerId = '' } = {}) {
  const m = String(text || '').match(CONTACT_TOPIC_RE);
  if (m) {
    const topic = m[1].trim();
    if (topic === '各單位' || topic === '更多單位') { // 「更多單位」是分頁時期的舊按鈕，還留在舊訊息上的照樣接得住
      await setContactPending(targetId, '');
      await sendGlobalContactMenu(replyToken, targetId, { view: 'units' });
      return true;
    }
    if (topic === '其他') {
      await setContactPending(targetId, pendingNoteFor(CONTACT_PENDING_NOTE, targetId, speakerId));
      await replyOrPush(replyToken, targetId, '請直接輸入想了解的技術主題，或想邀訪的議題，我幫您媒合對應窗口。');
      return true;
    }
    // 按了別的主題按鈕，代表放棄了「其他」那個等待輸入的視窗（如果有的話）——不清掉
    // 的話，記者接下來打的第一句真正的問題會被誤當成在找邀訪窗口的自由輸入。
    await setContactPending(targetId, '');
    const directory = await getContactsDirectory();
    const contact = directory.find(c => c.topic === topic && !isInternalContact(c));
    if (contact) await replyContactCard(replyToken, targetId, globalContactCard(contact), formatGlobalContact(contact));
    else await replyOrPush(replyToken, targetId, '這個主題目前還沒有設定聯絡窗口，請洽現場工作人員。');
    return true;
  }

  const rawPending = await getStoredNote(targetId);
  if (parsePendingNote(rawPending).note === CONTACT_PENDING_NOTE && pendingBelongsTo(rawPending, speakerId)) {
    await setContactPending(targetId, ''); // 一次性：不管這則有沒有比對到，用掉就清掉
    const directory = await getContactsDirectory();
    const hit = matchGlobalContactByText(text, directory);
    const fallback = directory.find(c => c.topic === '其他');
    if (hit) {
      await replyContactCard(replyToken, targetId, globalContactCard(hit), formatGlobalContact(hit));
    } else if (fallback) {
      // 批次 94：對不到窗口不再把記者丟回「問趨勢／問技術」（鬼打牆）——給綜合窗口、通知公關同仁請
      // 相關技術同仁回復，並請記者直接留下資訊。不承諾回覆時間（LINE-PLAN.md 第 9 節）。
      const notified = await notifyStaffNoContactMatch(targetId, text, speakerId);
      await replyOrPush(replyToken, targetId,
        `目前對不到明確的窗口，您可以先聯繫綜合窗口：\n${formatGlobalContact(fallback)}\n\n` +
        (notified ? '我已經把您問的主題轉告公關同仁，會請相關技術同仁回復您。' : '想請相關技術同仁回復的話，可以打「找真人」。') +
        '\n也請直接在這裡留下貴媒體名稱、姓名與聯絡方式，同仁看得到。',
        slim());
    } else {
      await replyOrPush(replyToken, targetId, '目前還沒有設定綜合聯絡窗口，請洽現場工作人員。');
    }
    return true;
  }

  return false;
}

// ── 產業趨勢問答（批次 20，資料來源見 lib/industry-trends.js）─────────────────
// 記者問的不是某一場記者會的內容，是整體產業趨勢／市場現況（例如「半導體最近有
// 什麼趨勢」）——routeIntent() 判成 industry_trend 時走這支，跟現有的 qa／calendar
// 走同一套自然語言路由，1 對 1、群組都適用，不管有沒有綁定活動都答得到（見三個
// 呼叫端：handleUnbound()、handleEvent() 綁定中的判斷、handleGroupMessage() 綁定
// 中的判斷）。
//
// 只用 IEK 免費焦點清單本身就有的標題＋日期＋摘要回答，不呼叫網頁版那套帶知識庫
// 全文的 buildSystemPrompt()——這裡的資料來源、規則完全不同，硬塞進同一支反而
// 要多加一堆「這不是活動內容」的例外判斷。回答結尾一律附上警語＋公關窗口聯絡
// 資訊（使用者原話：「僅供參考，正式媒體報導引用請聯繫 公關窗口 朱則瑋」）——
// 這是 IEK 的免費摘要，不是正式新聞稿，記者可能直接截圖引用，跟
// lib/prompt.js buildSystemPrompt() 既有的「內容僅供參考，以工研院官網新聞稿
// 或發言為準」警語同一種目的。
//
// 優先讀 events!contacts_directory 裡「產業趨勢分析」這個既有主題的窗口
// （批次 9 就有，同仁可在後台「邀訪窗口分工」改名字或補電話，這裡自動跟著
// 更新，不需要改程式碼）；那個主題目前還沒填電話，name／phone 個別退回使用者
// 確認過的號碼當預設值，讓這個功能一上線就能用，不用等同仁先去後台補資料——
// 之後同仁在後台把任一欄填了，這裡就自動改用後台那組，不是永遠鎖死這組預設值。
const FALLBACK_INDUSTRY_TREND_CONTACT = { name: '朱則瑋', phone: '0934-267-766' };

async function industryTrendContactLine() {
  const directory = await getContactsDirectory();
  const configured = directory.find(c => c.topic === '產業趨勢分析');
  const name = configured?.name || FALLBACK_INDUSTRY_TREND_CONTACT.name;
  const phone = configured?.phone || FALLBACK_INDUSTRY_TREND_CONTACT.phone;
  return `\n\n僅供參考，正式媒體報導引用請聯繫 公關窗口 ${name}　📞 ${phone}`;
}

// 「這題問的是產業趨勢，那同一個題目問工研院自己的技術呢」——兩條路互相導流時要
// 用的簡短關鍵字。抽不乾淨（抽完太長、太短、或整句都是泛稱被抽成空的）就回空字串，
// 呼叫端拿到空字串就不放那顆按鈕：這是錦上添花的入口，寧可沒有也不要放一顆
// 「工研院的哪些產業趨勢重點技術」這種讀起來像亂碼的按鈕。
//
// 語助詞的部分直接沿用 lib/itri-news.js 已經在用的那份（stripTechQueryFiller），
// 不另外維護第二份清單；這裡只多去掉「產業／趨勢／市場／現況…」這類**產業趨勢題
// 專屬**的泛稱——那些字在 stripTechQueryFiller() 裡不能去掉（那支是給工研院官網
// 搜尋用的，「產業」本身可能就是要查的詞的一部分），只有在這個「把趨勢題轉成技術
// 題」的場景才該拿掉。
function crossTopicKeyword(text) {
  const kw = stripTechQueryFiller(text)
    // 批次 84：補上疑問詞。按「產業趨勢分析」送進來的固定句「最近有哪些產業趨勢重點」
    // 原本被抽成「有哪些」，按鈕變成「工研院的有哪些技術」。
    .replace(/產業|趨勢|市場|現況|分析|重點|方面|領域|相關|如何|怎樣|怎麼樣|現在|目前|未來|今年|有哪些|哪些|有什麼|什麼|有沒有|嗎|呢/g, '')
    .trim();
  // 批次 204：抽完還像一句話的（「幹嘛都沒活動」）不做成按鈕，見 lib/line-chitchat.js isKeywordLike()
  const out = stripLeadingFunctionWords(kw);
  return /^[^\s]{2,8}$/.test(out) && isKeywordLike(out) ? out : '';
}

export async function answerIndustryTrend(replyToken, targetId, text) {
  // 批次 130：問的是已知領域（AI、半導體、材料、能源…）就走「程式篩選」那條路，不經過模型，見 answerTrendKeyword()。
  // 未知領域與籠統問法仍走下面原本的摘要，不在這裡猜。
  const topicKw = crossTopicKeyword(text);
  if (topicKw && trendTopicFor(topicKw)) { await answerTrendKeyword(replyToken, targetId, topicKw, { question: text }); return; }
  const items = await getIndustryTrendDigest();
  const contactLine = await industryTrendContactLine();
  // 導到另一條路（工研院自己的技術）的按鈕——實際回報的截圖裡，AI 老實說了「清單
  // 裡沒有航太專項的分析」之後就沒有下文了，記者只能自己猜下一步該打什麼，猜出來
  // 的「太空」又剛好掉進兜底文案。IEK 免費焦點只有十來則、覆蓋不到的領域是常態，
  // 「這裡沒有，可以改從工研院自己的技術報導找」本來就該是預設出口。
  const kw = crossTopicKeyword(text);
  // 批次 121：這顆按鈕的「技術」現在指官網「產業服務」的技術清單（問技術與洽案），不再是新聞搜尋
  const crossItem = kw ? [{ label: `工研院的${kw}技術`, text: techPickText({ keyword: kw }) }] : [];

  if (!items.length) {
    // 抓取失敗（網路問題、IEK 網站改版）——誠實說抓不到，不要硬答或裝死。
    await replyOrPush(replyToken, targetId,
      `這部分我暫時抓不到最新的產業趨勢資料，真不好意思 🙏${iekSelfServeBlock(kw)}${contactLine}`,
      slim(crossItem));
    return;
  }

  const systemPrompt = [
    '你是工研院 LINE 官方帳號的 AI 新聞助理，名字叫「米亞」，正在回答記者的產業趨勢問題。下面是「IEK 產業情報網」免費焦點清單（標題／日期／摘要），這是 IEK 自己公開的免費導讀摘要，不是完整報告。',
    '只能根據下面清單裡的標題與摘要回答，不要延伸、不要用你自己既有的知識補充清單以外的內容、不要臆測完整報告裡才有但摘要沒寫的細節。',
    '如果清單裡沒有明顯對應記者問題的項目，就誠實說「目前免費焦點清單裡沒有直接對應的資料」，不要硬答或東拼西湊。',
    // 實際回報的截圖：AI 老實說了「但沒有航太專項的分析」，然後就沒有下文——記者
    // 只能自己猜下一步該打什麼。誠實不夠，還要給得出出口，不然記者就卡在那裡。
    // ⚠️ 只能建議「換個領域問趨勢」或「改問工研院的技術」這兩條真的存在的路，不要
    // 自己發明「我幫您轉給某某」「請稍等我查一下」這種這個帳號做不到的事。
    '清單裡沒有直接對應的資料時，除了老實講，還要順帶給記者一條明確的下一步：可以換個領域再問我產業趨勢，或是直接問我工研院自己在這個領域的技術（打「工研院＋技術名稱」就可以）。不要只丟一句「沒有資料」就結束，也不要承諾任何你做不到的事（例如幫忙轉接、稍後回覆、代為查詢）。',
    '記者的問題如果很籠統、沒有指定特定技術或產業領域（例如只是問「產業趨勢」「最近有什麼趨勢」這種泛稱，不是問特定的半導體、AI 之類），不要反問記者想了解哪個領域——直接摘要清單裡最新的 1-2 則重點回答即可，這正是這份清單存在的目的（讓記者一次掃到最新的幾則重點）；只有記者的問題明確指定了某個領域、清單裡卻完全沒有相關項目時，才適用上一條「沒有直接對應資料」的規則。',
    '回答控制在 4 行以內，先講最相關的 1-2 則的重點，並標明是哪一篇、什麼時候發布的。不要用 Markdown 語法（LINE 不會渲染）。',
    '明確讓記者知道這是 IEK 的免費摘要，不是完整報告——不要講得像這就是 IEK 的完整分析或工研院的正式研究結論。',
    // 人設：使用者要求「對答更有人味、符合米亞的人設」。米亞原本只活在歡迎圖卡與
    // 使用說明裡（見 lib/menu.js buildWelcomeFlex／HELP_TEXT），真正在對話的這幾支
    // 反而是公文語氣。這條只調語氣、不放寬任何一條「只能照資料回答」的規則——記者
    // 會直接截圖引用，親切不能換成含糊，講不知道的時候要更清楚，不是更委婉。
    TONE_RULE,
    '回答最後另起一行，只用這個格式標出這次引用了清單中第幾則（從 1 開始的編號，可能不只一則，用逗號分隔），例如「來源編號：2,5」；這行只給程式判讀連結用，不算進上面「4 行以內」的限制。如果清單裡沒有直接對應的資料，就不要加這一行。',
    '',
    '【IEK 產業情報網 免費焦點清單，由新到舊】',
    formatDigestForPrompt(items)
  ].join('\n');

  const rawReply = await askAnthropic(systemPrompt, text);
  // 「來源編號」那行是給程式看的，不能讓記者在 LINE 上看到——extractSourceIndices()
  // 負責切掉它，回報的意見裡記者要的是接下來附的連結，不是這行原始標記。
  const { text: aiReply, indices } = extractSourceIndices(rawReply);
  const urls = resolveSourceUrls(indices, items).map(shortenIekUrl); // 批次 122：產業趨勢的連結也用短網址
  // 沒解析到可信編號（AI 沒加這行、格式不符、或判成「沒有直接對應的資料」）就不附
  // 連結——見 lib/industry-trends.js resolveSourceUrls() 的說明，寧可沒有也不要附錯。
  const linksBlock = urls.length ? `\n\n🔗 原文連結：\n${urls.join('\n')}` : '';
  // 批次 131：模型沒引用任何一則（＝清單裡沒有直接對應的資料）時，直接給 IEK 網頁讓記者自己查。
  // 判準看「有沒有解析到可信的來源編號」，這是程式的判斷，不靠模型有沒有記得寫那句話。
  const selfServe = urls.length ? '' : iekSelfServeBlock(kw);
  const reply = `${aiReply}${linksBlock}${selfServe}${contactLine}`;
  console.log(`[line] industry_trend q="${text.slice(0, 60)}" reply="${reply.slice(0, 200)}"`);
  await replyOrPush(replyToken, targetId, reply, slim(crossItem));
  // 記住這一輪聊的是產業趨勢——下一則如果只是個裸名詞（截圖裡的「太空」），
  // routeIntent() 才接得回這個話題，不會掉進「我沒抓到您想問哪一場活動」。
  // 放在送出回覆之後：這是加分功能，寫失敗（setRecentTopic 自己吞例外）也絕對不能
  // 讓記者收不到剛剛那則答案。
  // ⚠️ 一併記下問句與答案節錄（批次 58）：追問常常不是裸名詞，而是一句指著這段
  // 答案的完整問句（「有談機器人發展的嗎」），路由要看得到這段才判得出來。
  // 存的是 aiReply 不是 reply——連結區塊與窗口警語是我們自己加的裝飾，不是內容，
  // 留在脈絡裡只會讓模型把那幾行也當成「剛剛講過的東西」。
  // 批次 134：模型拒答時 aiReply 是固定句（lib/ai-refusal.js），不是「我上一則實際回答的內容」——不要寫進節錄，
  // 否則下一則追問會拿一句「這一題我這邊沒辦法回答」去跟路由比對。話題標籤照記（追問還是接得回產業趨勢）。
  // 這條路的回覆組法本來就不會在拒答後面掛上「🔗 原文連結」：連結是看 aiReply 裡有沒有「來源編號」那行，
  // 固定句沒有，所以 urls 一定是空的，接上去的是「想自己查的話…IEK」與窗口警語（跟模型老實說「沒有直接對應的資料」同一個結尾）。
  await setRecentTopic(targetId, 'industry_trend', { question: text, answer: isRefusalReply(aiReply) ? '' : aiReply });
}

// ── 機構資料問答（批次 198，工單 C）────────────────────────────────────────
// routeIntent() 判成 org_faq（問「怎麼申請採訪」「工研院有幾個所」這種機構本身的一般事項，不是某一場活動）時走這支。
// 以前這種題目四條路都對不上，掉到兜底，而兜底被明令「不要提供任何事實內容」，只能回功能選單。
// 只根據 org_kb（後台「機構資料」）回答，出口一樣走 askAnthropic()（繁體、Markdown 清理都在那裡）。
// 回 true＝已經回答；回 false＝機構資料是空的、或沒有可以回答這題的內容（呼叫端照原本的兜底走，不浪費記者一次互動）。
// 「出處：工研院機構一般公開資料（更新日期…）」是程式接的，不靠模型記得寫（CLAUDE.md 第 2 條）。
export async function answerOrgFaq(replyToken, targetId, text) {
  const raw = await getOrgKbRaw();
  const block = formatOrgBlockStandalone(raw);
  if (!block) return false;
  const systemPrompt = [
    '你是工研院 LINE 官方帳號的 AI 新聞助理，名字叫「米亞」。記者現在沒有指定任何一場活動，問的是工研院這個機構本身的一般事項。',
    `只能根據下面【機構一般資料】回答，資料沒寫到的不要推測或補完。每一條前面標的是它的更新日期；標了「超過半年沒更新」的條目，用了要提醒記者向新聞聯絡人確認是否仍適用。`,
    '資料裡完全沒有可以回答這題的內容時，只回一行 [[NO_DATA:關鍵詞]]（關鍵詞是記者想問的主題，2-6 個字的名詞），不要寫別的——程式會改用別的方式引導。',
    '不要寫出處或更新日期（不要寫「以上是工研院一般公開資料，更新日期…」這種句子），只回答問題。',
    ...lineExtraRules({}),
    '',
    block
  ].join('\n');
  const rawReply = await askAnthropic(systemPrompt, text, [], { keepMarkers: true });
  const { text: aiReplyRaw, keyword } = extractNoDataKeyword(rawReply);
  const refused = isRefusalReply(aiReplyRaw);
  const aiReply = refused ? aiReplyRaw : stripOrgSourceNote(aiReplyRaw);
  if (!refused && (keyword || !aiReply.trim() || NO_DATA_PHRASE_RE.test(aiReply))) {
    console.log(`[line] org_faq 機構資料沒有可回答的內容，退回兜底 q="${text.slice(0, 40)}" 關鍵詞=${keyword || '-'}`);
    return false;
  }
  // 答案出口檢查（批次 132）：數字、網址、英文名詞要查得到來源（來源＝上面那份機構資料）；預設影子模式只記 log
  const grounding = refused ? null : checkAnswerGrounding(aiReply, [systemPrompt, text], { where: 'line-org', eventId: '-', english: looksEnglish(stripDisclaimer(aiReply)) });
  const groundingNote = grounding?.note ? `\n\n${toTraditionalTW(grounding.note, { terms: false })}` : '';
  // 批次 208：不再接「📌 出處：…（機構資料最近更新：…）」那一行——朱朱說對話裡跑出出處很怪。用了機構資料仍記在 route_log。
  const reply = refused ? aiReply : `${aiReply}${groundingNote}`;
  console.log(`[line] org_faq q="${text.slice(0, 60)}" reply="${reply.slice(0, 200)}"`);
  await replyOrPush(replyToken, targetId, reply, slim());
  return true;
}

// ── 產業趨勢：先問領域、再按關鍵字查（批次 130）──────────────────────────────────
// 朱朱的要求：按「產業趨勢分析」不要直接丟一份最新摘要，改問「想了解哪個領域？」，記者打關鍵字，
// 打 AI、半導體、材料、能源這些字一定要拿到正確答案。
// 為什麼不讓模型答：見 lib/industry-trends.js 「按關鍵字查」那段——這個專案的老教訓，保證要放在程式裡。
async function sendTrendPicker(replyToken, targetId, speakerId) {
  await setContactPending(targetId, pendingNoteFor(TREND_QUERY_PENDING_NOTE, targetId, speakerId));
  // 批次 182：領域做成卡片上的按鈕（8 顆一次全部看得到），不再是要左右滑的快速回覆；退回純文字時才用舊的那排
  await replyCards(replyToken, targetId, {
    allowGroup: true,
    messages: [buildButtonCard({
      title: '📊 想了解哪個領域的產業趨勢呢？', hint: '點一個領域，或直接打關鍵字（例如：AI、半導體）',
      buttons: TREND_TOPIC_BUTTONS, columns: 2, altText: '產業趨勢：點一個領域',
      footerNote: '我會從 IEK 產業情報網的免費焦點，列出最新相關的重點和原文連結。'
    })],
    chips: slim(),
    fallbackText: '想了解哪個領域的產業趨勢呢？\n\n' +
      '👇 點下面的領域\n' +
      '⌨️ 或直接輸入關鍵字（例如：AI、半導體、材料、能源）\n\n' +
      '我會從 IEK 產業情報網的免費焦點，列出最新相關的重點和原文連結。',
    fallbackChips: [...TREND_TOPIC_BUTTONS, BTN.home, BTN.human]
  });
}

// 關鍵字（或按鈕）→ 程式篩選 → 照原文排出來。keyword 為空＝「最新重點」，走原本的摘要。
async function answerTrendKeyword(replyToken, targetId, keyword, { question = '', plain = false } = {}) {
  const kw = sanitize(keyword, 40);
  if (!kw) { await answerIndustryTrend(replyToken, targetId, '最近有哪些產業趨勢重點'); return; }
  const pool = await getIndustryTrendPool();
  const contactLine = await industryTrendContactLine();
  const crossKw = crossTopicKeyword(kw) || kw;
  const crossItem = /^[^\s]{2,8}$/.test(crossKw) ? [{ label: `工研院的${crossKw}技術`.slice(0, 20), text: techPickText({ keyword: crossKw }) }] : [];
  // 批次 182：下一步只留「換個領域」（點了回到領域卡）；原本的 4 個其他領域＋「工研院的X技術」收進那張卡與回首頁
  const switchTopic = { label: '📊 換個領域', text: BTN.trend.text };
  // 查不到的時候（抓不到、或清單裡沒有談到這個詞）多給「工研院的X技術」：IEK 免費焦點覆蓋不到是常態，改從工研院自己的技術找（批次 24）
  const noHitChips = slim(crossItem.slice(0, 1), switchTopic);
  const chips = slim(switchTopic);
  if (!pool.length) {
    await replyOrPush(replyToken, targetId, `這部分我暫時抓不到最新的產業趨勢資料，真不好意思 🙏${iekSelfServeBlock(kw)}${contactLine}`, noHitChips);
    return;
  }
  const matched = filterTrendItems(pool, kw);
  // 批次 204：查不到、而且記者打的是一句話（不是題目）時，不把整句放進「」裡複誦（formatTrendReply 的 keyword 留空）
  const reply = formatTrendReply({
    keyword: matched.length || isKeywordLike(kw) ? kw : '', matched, poolSize: pool.length, since: pool[pool.length - 1].date, contactLine
  });
  console.log(`[line] industry_trend keyword="${kw}" matched=${matched.length}/${pool.length}`);
  // 批次 181：有符合的文章 → 圖像卡（一篇一張）；沒有符合的、或記者按了「純文字」→ 原本的文字。同一份內容、同一套篩選。
  const card = plain ? null : buildTrendFlex({ keyword: kw, matched });
  if (!matched.length) { await replyOrPush(replyToken, targetId, reply, noHitChips); return; }
  if (card) {
    await replyCards(replyToken, targetId, {
      messages: [{ type: 'text', text: card.head }, card.flex, { type: 'text', text: card.tail + contactLine }],
      chips, plainText: trendPickText(kw, { plain: true }), fallbackText: reply
    });
  } else {
    await replyOrPush(replyToken, targetId, reply, chips);
  }
  // 話題記憶：接下來只打一個詞的追問才接得回產業趨勢（理由同 answerIndustryTrend() 末尾）
  await setRecentTopic(targetId, 'industry_trend', { question: question || kw, answer: matched.slice(0, 3).map(it => it.title).join('；') });
}

// 「產業趨勢分析」按鈕之後記者自己打的領域關鍵字。其餘同 handleNewsQueryMessage()。
export async function handleTrendQueryMessage(replyToken, targetId, text, { speakerId = '' } = {}) {
  const rawPending = await getStoredNote(targetId);
  if (parsePendingNote(rawPending).note !== TREND_QUERY_PENDING_NOTE) return false;
  if (!pendingBelongsTo(rawPending, speakerId)) return false; // 群組裡別人插的話，不是他要查的領域
  await setContactPending(targetId, ''); // 一次性：不管查不查得到，用掉這一次就清掉
  if (looksLikeOtherQuestion(text)) return false; // 其實是在問別的事：讓它照一般路由走
  await answerTrendKeyword(replyToken, targetId, text);
  return true;
}

// ── 「近期工研院新聞」與「問技術與洽案」（批次 121，取代批次 93 之前的「想問什麼技術」）─────────────
// 朱朱的要求：選單兩格改成
//   ・「問技術與洽案」：資料來自官網「產業服務」的技術清單（六大領域），每項放技術名稱、簡介、聯絡人（名字＋信箱）、短網址
//   ・「近期工研院新聞」：資料來自官網新聞中心，每則放標題＋導言＋短網址；原本「想問什麼技術」那套（按了之後打關鍵字去查
//     新聞中心）整套搬到這一格
// 兩邊的回覆文字都是**程式照官網的字排出來的，不經過模型**（lib/itri-tech.js formatTechReply()、
// lib/itri-news.js formatNewsReply()）：網址與信箱一個字都不能錯（CLAUDE.md 第 2 條），而且以前請模型摘要時，
// 記者引用還得回頭核對原文。代價是少了「幫你挑最相關那幾則」——改由關鍵字搜尋與六大領域按鈕讓記者自己縮小範圍。
//
// 自然語言路徑（routeIntent() 判成 tech_query，例如「工研院在機器人技術上有什麼進展」）問的是「研發進展」，
// 官網上對得到的是新聞，所以照舊走新聞搜尋（answerNewsQuery）；結果底下多一顆「找這個題目的技術與聯絡人」按鈕，
// 想洽案的人一步就接得到「問技術與洽案」那邊。

// 按了「近期工研院新聞」，等記者自己打關鍵字的一次性旗標（機制同 TECH_QUERY_PENDING_NOTE）
export const NEWS_QUERY_PENDING_NOTE = 'await_news_query';

// 旗標還在等「關鍵字」時，記者打的其實是別的問題（問問號、問幾點、問報名…）：不要當關鍵字拿去查，
// 旗標用掉、讓這句話照一般路由走。判準寧可窄——漏判只會多查一次沒結果，判太寬會吃掉真的關鍵字。
const NOT_A_KEYWORD_RE = /[?？]|幾點|幾號|何時|什麼時候|在哪|哪裡|地點|時間|報名|議程|講者|怎麼|如何/;
// 圖文選單舊的「新聞稿全文」那格送出的「給我完整新聞稿」也算：它不是 meta 意圖、不會清旗標，不擋的話會被當成關鍵字搜尋
const looksLikeOtherQuestion = (text) => NOT_A_KEYWORD_RE.test(String(text || '')) || isFullTextAsk(text) || looksLikePhotoRequest(text);

// 查不到、或查到的不相關的時候，一定要留一個「人」給記者（批次 93）。
// 回報（同仁，附截圖）：問「瀝青」「拉麵機器人」，米亞說官網沒有相關報導，然後只有一句「請洽媒體邀訪
// 窗口」——沒有名字、沒有電話。而「機器人」明明有專屬窗口，那句話卻沒有帶出來。這是批次 81（世新事件）
// 講過的形狀：AI 答不出來、又沒有人可以找。
// 優先給比對得到的技術領域窗口（見 matchGlobalContactByText()），比對不到就給綜合窗口（主題「其他」），
// 兩個都沒有才退回那句不含人名的話——後台一個人都沒設定的時候，不能編一個出來。
async function contactTailFor(keyword, lead) {
  const directory = await getContactsDirectory();
  const contact = matchGlobalContactByText(keyword, directory) || directory.find(c => c.topic === '其他');
  return contact
    ? `\n\n${lead}\n${formatGlobalContact(contact)}`
    : '\n\n想安排採訪或進一步了解，請洽媒體邀訪窗口。';
}

// 句子裡提到「活動」這一類的字（批次 204）：整句不是關鍵字時，用來分「給近期活動」還是「給最近的新聞」
const EVENT_ASK_WORD_RE = /活動|記者會|場次|發表會|論壇|研討會/;

const TECH_LIST_URL ='https://www.itri.org.tw/ListStyle.aspx?DisplayStyle=13&SiteID=1&MmmID=1036233405427625204';
const NEWS_LIST_URL = 'https://www.itri.org.tw/ListStyle.aspx?DisplayStyle=06&SiteID=1&MmmID=1036276263153520257';

// ── 近期工研院新聞 ──────────────────────────────────────────────────────────
// keywordText 兩種來源：①按鈕之後記者自己打的關鍵字／「新聞關鍵字：ＸＸ」按鈕；②自然語言路徑 routeIntent()
// 判成 tech_query 時抽出的關鍵字（見 lib/router.js），沒抽到才退回整句原話。
// ⚠️ 兩種來源都可能是一整句話：官網的關鍵字搜尋接近精準比對，整句（含語助詞）常常查不到，去語助詞再試一次的保底
// 放在 lib/itri-news.js fetchNewsPage() 裡，這支不用假設拿到的是乾淨關鍵字。
export async function answerNewsQuery(replyToken, targetId, keywordText, { page = 1, rawText = '', explicit = false, plain = false } = {}) {
  // 關鍵字會被印回回覆裡，也要拿去查繁體的官網：記者打簡體、或路由模型抽成簡體，一律先轉
  // 只轉字、不轉用語：這可能是記者自己打的專名，用語替換會改掉它
  const keyword = toTraditionalTW(sanitize(keywordText, 60), { terms: false });
  // 剛列過「技術與洽案」清單（10 分鐘內）、記者接著只打一個題目（「那太空呢」）：他還在找技術，不是改找新聞。
  // 句子裡明講新聞／進展／報導的不算，那就是真的在問新聞；按「新聞關鍵字：ＸＸ」「📰 ＸＸ的新聞」按鈕（explicit）更不能被改走。
  // 路由已經判成 tech_query，但句子其實是在「找技術、談合作」（「工研院有沒有電池的技術可以合作」）——這是「問技術與洽案」
  // 的事，不是新聞。規則接，不靠模型分（CLAUDE.md 第 2 條）；明講新聞／進展／報導的照舊查新聞。
  if (!explicit && page === 1 && keyword && TECH_CASES_ASK_RE.test(rawText || '') && !NEWS_WORD_RE.test(rawText)) {
    await answerTechCases(replyToken, targetId, { keyword });
    return;
  }
  if (!explicit && page === 1 && keyword && !NEWS_WORD_RE.test(rawText || keyword) && await lastWasTechCases(targetId)) {
    await answerTechCases(replyToken, targetId, { keyword });
    return;
  }
  // ⚠️ 沒有關鍵字、或關鍵字只是「新聞」「新聞稿」這種泛稱時，改列最新新聞：拿泛稱去查官網只會撈到雜訊
  // （見 NO_DATA_GENERIC 的說明）。這是 lib/menu.js isLatestNewsQuestion() 那條死板規則之外的第二層：
  // 記者的講法千變萬化，規則接不住的會掉到 routeIntent()，AI 判成 tech_query 但抽不出技術關鍵字。
  // 兩層都要有，理由見 CLAUDE.md 第 2 條：規則是保證，AI 是涵蓋率。
  if (!keyword || isGenericLookupKeyword(keyword)) {
    await answerLatestNews(replyToken, targetId, keywordText || '', { page, plain });
    return;
  }
  // 批次 204（朱朱截圖：「目前工研院在幹嘛 都沒活動」→「沒有找到跟『目前在幹嘛都沒活動』直接相關的報導」）：
  // 路由判成 tech_query 卻抽不出關鍵字時，呼叫端傳進來的是整句原話。去掉語助詞之後還是一句話（不是題目）的，
  // 拿去查官網只會是 0 則，再把它印回去就是截圖那樣。這種句子問的是「工研院最近在做什麼」：
  // 提到活動的給近期活動，其餘給最近的新聞——兩個都是手上真的有的資料，不是死路。
  // 只管路由那條路（rawText 有值）；按鈕（explicit）與「按了近期新聞之後自己打字」照舊去查，查不到時不複誦（見下面）。
  if (!explicit && rawText && page === 1 && !isKeywordLike(stripTechQueryFiller(keyword))) {
    if (EVENT_ASK_WORD_RE.test(rawText)) {
      console.log(`[line] news_query 整句不是關鍵字、提到活動 → 改列近期活動 q="${rawText.slice(0, 40)}"`);
      setTrace({ path: 'tech_query:calendar' });
      await replyCalendarList(replyToken, targetId, buildCalendarCards(await getAllEventRows()),
        { intro: `這是工研院近期的活動 🙂 想看最近發布的新聞，點卡片下面的「${BTN.news.label}」。` });
      await noteCalendarShown(targetId);
      return;
    }
    console.log(`[line] news_query 整句不是關鍵字 → 改列最新新聞 q="${rawText.slice(0, 40)}"`);
    setTrace({ path: 'tech_query:latest' });
    await answerLatestNews(replyToken, targetId, rawText, { plain, lead: '我先列工研院最近發布的新聞給您參考 🙂' });
    return;
  }
  const r = await fetchNewsPage({ keyword, page });
  // 批次 148：回覆裡講的、按鈕帶的，都用「實際拿去查」的關鍵字（去掉「相關的」這類口氣），不照抄記者的整句
  const shown = (r.ok && r.items.length ? r.usedKeyword : stripTechQueryFiller(keyword)) || keyword;
  const kw = crossTopicKeyword(shown);
  // 兩條導流：同一個題目的產業趨勢（IEK）、同一個題目的技術與聯絡人（官網產業服務）
  const crossItem = kw ? [
    { label: `${kw}的技術與洽案`.slice(0, 20), text: techPickText({ keyword: kw }) },
    { label: `${kw}的產業趨勢`, text: `${kw}產業趨勢` }
  ] : [];

  if (!r.ok) {
    // 抓取失敗（網路問題、官網改版）——誠實說抓不到，不要硬答或裝死
    await replyOrPush(replyToken, targetId,
      `這部分我暫時抓不到工研院官網的最新資料，真不好意思 🙏 可以直接看官網新聞中心：\n${NEWS_LIST_URL}\n或建議洽媒體邀訪窗口。`,
      slim(crossItem));
    return;
  }
  if (!r.items.length) {
    // 查無資料是很正常的結果（官網不是每個題目都報導過，或記者打的詞比較冷門）——不是網站掛了。
    // 翻到沒有下一頁了就說「沒有更多」，不要說成沒有這個題目。
    // 批次 204：記者打的是一句話（按了「近期工研院新聞」之後沒照範例打關鍵字）時，不把整句放進「」裡複誦
    const echoable = isKeywordLike(shown);
    await replyOrPush(replyToken, targetId,
      page > 1
        ? `${echoable ? `「${shown}」的` : ''}新聞就這些，沒有更多了。`
        : `工研院官網新聞中心目前沒有找到跟${echoable ? `「${shown}」` : '這個題目'}直接相關的報導。` +
          (echoable ? '' : '\n可以換個關鍵字再試試（例如：半導體、機器人）。') +
          await contactTailFor(shown, '要找人談的話，可以直接聯繫：') +
          '\n\n想請相關技術同仁回復，也可以打「找真人」。',
      slim(crossItem.slice(0, 1))); // 批次 94：查不到不導去「產業趨勢」，那是鬼打牆
    return;
  }

  const more = r.hasMore ? [{ label: '➡️ 更多新聞', text: newsPickText({ keyword: shown, page: page + 1, plain }) }] : [];
  const tail = page === 1 ? await contactTailFor(shown, '想安排採訪或進一步了解，可直接聯繫：') : '';
  const reply = `${formatNewsReply({ ...r, keyword: shown })}${tail}`;
  console.log(`[line] news_query kw="${keyword}" used="${shown}" page=${page} total=${r.total} reply="${reply.slice(0, 200)}"`);
  const chips = slim(more.length ? more : crossItem.slice(0, 1)); // 批次 182：有下一頁給「更多」，沒有就給「找相關技術」
  if (plain) {
    await replyOrPush(replyToken, targetId, reply, chips);
  } else {
    // 批次 181：圖像卡（一則一張）；後面的窗口那段（tail）是一般文字，照原本接在卡片後面
    const card = buildNewsFlex({ ...r, keyword: shown });
    await replyCards(replyToken, targetId, {
      messages: [{ type: 'text', text: card.head }, card.flex, ...(tail.trim() ? [{ type: 'text', text: tail.trim() }] : [])],
      chips, plainText: newsPickText({ keyword: shown, page, plain: true }), fallbackText: reply
    });
  }
  // 記住這一輪聊的是工研院的新聞：下一則只打一個名詞（「那半導體呢」的省略講法）才接得回 tech_query，
  // 見 getRecentTopic() 的說明。放在送出之後：這是加分功能，寫失敗也不能讓記者收不到答案。
  await setRecentTopic(targetId, 'tech_query', { question: keyword, answer: r.items.map(it => `${it.title}：${String(it.abstract || '').slice(0, 60)}`).join('；') });
}

// 「近期工研院新聞」：不帶關鍵字，直接列官網新聞中心最新的（lib/itri-news.js 當年就備好這條路）。
// armKeyword：選單那一格按下去時為 true——列完之後等記者打關鍵字（旗標一次性，見 handleNewsQueryMessage()）。
// lead（批次 204）：接在清單前面的一句話——記者問的不是「最新新聞」、是我們改列給他的時候，要說一聲。
async function answerLatestNews(replyToken, targetId, question, { page = 1, armKeyword = false, speakerId = '', plain = false, lead = '' } = {}) {
  const r = await fetchNewsPage({ page });
  if (!r.ok) {
    await replyOrPush(replyToken, targetId,
      `這部分我暫時抓不到工研院官網的最新資料，真不好意思 🙏 可以直接看官網新聞中心：\n${NEWS_LIST_URL}`,
      slim());
    return;
  }
  if (!r.items.length) {
    // 官網連得上、清單卻是空的（page 1）——多半是官網改版讓 parseNewsListHtml() 解析不到（見 lib/itri-news.js）。
    await replyOrPush(replyToken, targetId,
      page > 1 ? '新聞就這些，沒有更多了。'
        : `我這邊暫時讀不到工研院官網新聞中心的清單，真不好意思 🙏 可以直接看官網：\n${NEWS_LIST_URL}`,
      slim());
    return;
  }
  const more = r.hasMore ? [{ label: '➡️ 更多新聞', text: newsPickText({ page: page + 1, plain }) }] : [];
  const hint = '\n\n💬 想找特定主題的新聞？直接輸入關鍵字（例如：半導體、機器人）\n\n📞 要安排採訪，請洽媒體邀訪窗口';
  const leadIn = lead ? `${lead}\n\n` : '';
  const reply = `${leadIn}${formatNewsReply(r)}${page === 1 ? hint : ''}`;
  console.log(`[line] latest_news page=${page} total=${r.total} reply="${reply.slice(0, 200)}"`);
  const chips = slim(more);
  if (plain) {
    await replyOrPush(replyToken, targetId, reply, chips);
  } else {
    // 批次 181：圖像卡（一則一張）；提示那段（hint）照原本接在後面
    const card = buildNewsFlex(r);
    await replyCards(replyToken, targetId, {
      messages: [{ type: 'text', text: leadIn + card.head }, card.flex, ...(page === 1 ? [{ type: 'text', text: hint.trim() }] : [])],
      chips, plainText: newsPickText({ page, plain: true }), fallbackText: reply
    });
  }
  if (armKeyword) await setContactPending(targetId, pendingNoteFor(NEWS_QUERY_PENDING_NOTE, targetId, speakerId));
  // 記住這一輪聊的是工研院自己的新聞，理由與節錄同 answerNewsQuery()
  await setRecentTopic(targetId, 'tech_query', { question: question || '近期工研院新聞', answer: r.items.map(it => `${it.title}：${String(it.abstract || '').slice(0, 60)}`).join('；') });
}

// 「近期工研院新聞」按鈕之後記者自己打的關鍵字——跟 handleContactTopicMessage()「其他」自由輸入同一個模式：
// 先記一個一次性旗標，下一則當成關鍵字直接去查，不逼記者用特定句型。
// speakerId（批次 28）：理由同 handleContactTopicMessage()，見 pendingNoteFor()。
export async function handleNewsQueryMessage(replyToken, targetId, text, { speakerId = '' } = {}) {
  const rawPending = await getStoredNote(targetId);
  if (parsePendingNote(rawPending).note !== NEWS_QUERY_PENDING_NOTE) return false;
  if (!pendingBelongsTo(rawPending, speakerId)) return false; // 群組裡別人插的話，不是他要查的關鍵字
  await setContactPending(targetId, ''); // 一次性：不管查不查得到，用掉這一次就清掉
  if (looksLikeOtherQuestion(text)) return false; // 其實是在問別的事：讓它照一般路由走
  await answerNewsQuery(replyToken, targetId, text);
  return true;
}

// ── 問技術與洽案 ────────────────────────────────────────────────────────────
// 資料來自官網「產業服務 > 技術合作」，見 lib/itri-tech.js。記者可以點六大領域，或直接輸入關鍵字。
async function sendTechPicker(replyToken, targetId, speakerId) {
  // 跟「產業趨勢分析」不同，這裡不能直接答——「問技術與洽案」本身不是一個技術名稱。先問一次、記一個一次性旗標，
  // 下一則（不是問別的事的話）當成關鍵字去查，見 handleTechQueryMessage()。
  await setContactPending(targetId, pendingNoteFor(TECH_QUERY_PENDING_NOTE, targetId, speakerId));
  // 範例與領域都做成按鈕，送出的是固定句型——群組裡別人按也認得（lib/line-group.js isOwnButtonText()），
  // 不會因為旗標綁在發問者身上就按了沒反應（批次 84）。
  // 批次 182：六個領域做成卡片上的按鈕，不再是 11 顆要左右滑的快速回覆；退回純文字時才用舊的那排
  await replyCards(replyToken, targetId, {
    allowGroup: true,
    messages: [buildButtonCard({
      title: '🔬 想找工研院哪方面的技術呢？', hint: '點一個領域，或直接打關鍵字（例如：電池、機器人、AI 晶片）',
      buttons: TECH_DOMAIN_BUTTONS, columns: 2, altText: '技術與洽案：點一個領域',
      footerNote: '會列出技術名稱、簡介、聯絡人（姓名與信箱）和連結，想洽談合作可以直接聯絡對方。'
    })],
    chips: slim(),
    fallbackText: '想找工研院哪方面的技術呢？\n\n' +
      '👇 點下面的技術領域\n' +
      '⌨️ 或直接輸入關鍵字（例如：電池、機器人、AI 晶片）\n\n' +
      '我會列出技術名稱、簡介、聯絡人（姓名與信箱）和連結，想洽談合作可以直接聯絡對方。',
    fallbackChips: [...TECH_DOMAIN_BUTTONS, ...TECH_EXAMPLE_BUTTONS, BTN.home, BTN.human]
  });
}

// 技術與洽案清單答完留下的話題記憶，答案節錄以這個前綴開頭——lastWasTechCases() 靠它分辨「上一輪是技術清單」
const TECH_CASES_MARK = '技術洽案清單：';
const NEWS_WORD_RE = /新聞|進展|報導|發表|消息|最新|最近|動態/;
// 「找技術、談合作」的講法：動詞＋技術（找／有沒有／想洽談…），或技術＋合作／授權／移轉／洽案／聯絡人
const TECH_CASES_ASK_RE = /(找|有沒有|有無|想要|需要|想洽|洽談|買|採購|引進|想了解).{0,12}技術|技術.{0,6}(合作|授權|移轉|洽談|洽案|窗口|聯絡人)|(合作|授權|移轉|洽談|洽案).{0,6}技術/;
async function lastWasTechCases(targetId) {
  try {
    const { currentTopic, recentTopicAnswer } = await recentTopicContext(targetId);
    return currentTopic === 'tech_query' && String(recentTopicAnswer || '').startsWith(TECH_CASES_MARK);
  } catch { return false; }
}

// 去掉「技術／相關／合作／授權」這類泛稱再試一次：官網標題幾乎都以「技術」結尾，「電池技術」查得到的字面其實是「電池」
const TECH_GENERIC_RE = /相關|技術|合作|洽案|授權|移轉|有沒有|可以|我想找|我要找|幫我找|想找|找一下|查詢|查找|關於|哪些|什麼|一些|我要|我想|請問|找|的/g;

async function answerTechCases(replyToken, targetId, { domain = null, keyword = '', page = 1, plain = false } = {}) {
  let kw = sanitize(keyword, 40);
  // 記者打的字剛好就是某個領域（「生醫與醫材」）→ 當領域查，不當關鍵字
  const typed = !domain && kw ? domainFromText(kw) : null;
  if (typed) { domain = typed; kw = ''; }
  if (!domain && !kw) { await sendTechPicker(replyToken, targetId, ''); return; }

  // 關鍵字查無結果時，依序換成去語助詞、去泛稱的版本再試（只有第一頁；後面的頁沿用成功的那個，由按鈕帶回）
  const candidates = kw && page === 1
    ? [...new Set([kw, stripTechQueryFiller(kw), stripLeadingFunctionWords(kw.replace(TECH_GENERIC_RE, '').trim())].filter(s => s && s.length >= 1))]
    : [kw];
  let r = null, used = kw;
  for (const c of candidates) {
    r = await fetchTechPage({ domain, keyword: c, page });
    used = c;
    if (!r.ok || r.items.length) break;
  }
  const label = domain ? domain.name : `「${used}」`;
  // 批次 204：記者打的是一句話（不是題目）時，不複誦、也不做成「📰 ＸＸ的新聞」按鈕
  const echoable = isKeywordLike(used);
  const newsChip = used && echoable ? [{ label: `📰 ${used}的新聞`.slice(0, 20), text: newsPickText({ keyword: used }) }] : [];

  if (!r.ok) {
    await replyOrPush(replyToken, targetId,
      `這部分我暫時抓不到工研院官網的技術清單，真不好意思 🙏 可以直接看官網「產業服務」：\n${TECH_LIST_URL}\n也可以打「找真人」。`,
      slim());
    return;
  }
  if (!r.items.length) {
    await replyOrPush(replyToken, targetId,
      page > 1 ? `${label}的技術就這些，沒有更多了。`
        : `工研院官網「產業服務」目前沒有找到跟${domain ? domain.name : echoable ? `「${used}」` : '這個題目'}相關的技術。\n可以換個關鍵字，或點「🔬 換個領域」看看。` +
          await contactTailFor(used, '想直接找人談的話，可以聯繫：') + '\n\n也可以打「找真人」。',
      slim({ label: '🔬 換個領域', text: BTN.tech.text }, newsChip));
    return;
  }
  const next = { domain, keyword: domain ? '' : used, page: page + 1, plain };
  const more = r.hasMore ? [{ label: '➡️ 更多技術', text: techPickText(next) }] : [];
  const reply = formatTechReply({ ...r, label: domain ? domain.name : `「${used}」` });
  console.log(`[line] tech_cases domain=${domain?.code || '-'} kw="${used}" page=${page} total=${r.total}`);
  // 批次 182：有下一頁給「更多技術」，沒有就給「換個領域」（點了回到領域卡）
  const techChips = slim(more.length ? more : [{ label: '🔬 換個領域', text: BTN.tech.text }]);
  if (plain) {
    await replyOrPush(replyToken, targetId, reply, techChips);
  } else {
    // 批次 181：圖像卡（一項一張）；信箱在卡上沒辦法複製，所以第一顆快速回覆是「📋 純文字（可複製）」
    const card = buildTechFlex({ ...r, label: domain ? domain.name : `「${used}」` });
    await replyCards(replyToken, targetId, {
      messages: [{ type: 'text', text: card.head }, card.flex, { type: 'text', text: card.tail }],
      chips: techChips, plainText: techPickText({ domain, keyword: domain ? '' : used, page, plain: true }), fallbackText: reply
    });
  }
  // 話題記憶：接下來只打一個題目的追問（「太空」）才接得回來，見 answerNewsQuery() 開頭。放在送出之後，寫失敗不連累答案。
  await setRecentTopic(targetId, 'tech_query', {
    question: domain ? domain.name : used, answer: TECH_CASES_MARK + r.items.map(it => it.title).join('；')
  });
}

// 「問技術與洽案」按鈕之後記者自己打的關鍵字。其餘同 handleNewsQueryMessage()。
export async function handleTechQueryMessage(replyToken, targetId, text, { speakerId = '' } = {}) {
  const rawPending = await getStoredNote(targetId);
  if (parsePendingNote(rawPending).note !== TECH_QUERY_PENDING_NOTE) return false;
  if (!pendingBelongsTo(rawPending, speakerId)) return false; // 群組裡別人插的話，不是他要查的技術名稱
  await setContactPending(targetId, ''); // 一次性：不管查不查得到，用掉這一次就清掉
  if (looksLikeOtherQuestion(text)) return false;
  await answerTechCases(replyToken, targetId, { keyword: text });
  return true;
}

// 按鈕送出的固定句型（領域、關鍵字、翻頁）——不需要旗標，任何時候、任何人按都算數。
// 先把等待中的旗標清掉（按了這些按鈕就代表他不是在打字回答上一個問題了，理由同 handleMetaIntent() 開頭）。
export async function handleTechNewsPick(replyToken, targetId, text) {
  const tp = parseTechPick(text);
  const np = tp ? null : parseNewsPick(text);
  const rp = (tp || np) ? null : parseTrendPick(text); // 批次 130：「趨勢關鍵字：ＸＸ」也在這裡處理，兩個呼叫端不用另外接
  if (!tp && !np && !rp) return false;
  const { note } = parsePendingNote(await getStoredNote(targetId));
  if (note === TECH_QUERY_PENDING_NOTE || note === NEWS_QUERY_PENDING_NOTE || note === TREND_QUERY_PENDING_NOTE) await setContactPending(targetId, '');
  if (rp) { await answerTrendKeyword(replyToken, targetId, rp.keyword, { plain: rp.plain }); return true; }
  if (tp) await answerTechCases(replyToken, targetId, tp);
  else await answerNewsQuery(replyToken, targetId, np.keyword, { page: np.page, explicit: true, plain: np.plain });
  return true;
}

// 正式問答：開輸入中動畫 → 呼叫 Anthropic → reply（失敗 fallback push）→ 寫 qa_log。
// 綁定路徑（#代碼）跟路由命中路徑（自然語言直接命中某一場）最後都走這支，避免兩邊各自
// 維護一份幾乎一樣的邏輯、之後改一邊忘了改另一邊。
//
// memory（批次 28）：要不要帶上「上一輪對話」給模型，並在答完之後記下這一輪。
// 只有 1 對 1 的記者問答會傳 true——群組多人交錯提問、職員模式問的是後台資料，
// 兩者回放上一輪只會製造答非所問，見 getRecentTurn() 的說明。
export async function answerQuestion(replyToken, userId, rawEvent, mediaName, text, { allowPreEventSubstitution = true, switchNotice = '', memory = false, group = false, speakerId = '' } = {}) {
  // 是不是群組，直接看對象的 id（C／R 開頭），不靠呼叫端記得傳 group:true（批次 83）。
  // 實測抓到的：群組裡點活動清單的按鈕 → handleUnbound() 軟綁定後答第一題，那條路沒傳
  // group，第一則答案掛的是 1 對 1 那排按鈕（少了產業趨勢、問技術），也沒套群組規則。
  group = group || isGroupTarget(userId);
  // 活動前只給媒體邀請函、不給正式新聞稿與照片（見 lib/prompt.js resolveEventContent()
  // 的說明）。放在這裡而不是呼叫端各自判斷，理由跟下面的邀訪窗口比對一樣：1 對 1、
  // 群組最後都走這支，寫一次兩邊都受惠。
  //
  // ⚠️ 職員模式呼叫這支時會傳 allowPreEventSubstitution:false——同仁需要看到真正的
  // 新聞稿內容準備活動，不能被自己設的「活動前」邏輯反過來卡住自己。
  const event = allowPreEventSubstitution ? resolveEventContent(rawEvent) : rawEvent;
  // 批次 195：這一題的底稿是不是「媒體邀請函」（活動前、或新聞稿還沒貼）——寫進 qa_log 的 kb_source，以後看得出答案是依哪份資料
  const usedInvite = allowPreEventSubstitution && (isPreEventMode(rawEvent) || !!event.invite_fallback);

  // ⚠️ 「輸入中」動畫以前在這裡（只有這條路有），批次 60 移到 handleEvent() 的 1 對 1
  // 咽喉點——回報是「動畫只有時候才出現」，而原因就是它只掛在這一支上，產業趨勢、
  // 工研院技術、智慧兜底那幾條（剛好是比較慢的）完全沒有。理由與取捨見那邊的說明。
  // 群組走到這支時本來就不該有動畫（LINE 只支援一對一），移上去之後自然成立，不必再
  // 靠呼叫端記得傳 loading:false。

  // 命中同仁設定的邀訪窗口關鍵字就直接回聯絡資訊，不呼叫 AI——這類回覆要求精準，
  // 電話號碼、LINE ID 這種資訊不該讓 AI 用自然語言重新生成一次（打錯一碼就是
  // 記者聯絡不到人）。放在 answerQuestion() 裡而不是呼叫端各自檢查，是因為
  // 1 對 1、群組、職員模式最後都走這支，寫一次三邊都受惠。
  // switchNotice：批次 13「綁定改成預設值」加的提示字首（見 handleEvent／
  // handleGroupMessage 裡呼叫端判斷這題其實在問別場時傳進來的「🔄 已切換到《X》：」）。
  // 兩個分支（命中邀訪關鍵字／走 AI 問答）都要接上，記者才看得出這題是被自動切去
  // 別場回答的——悄悄換掉答案卻不說一聲，比根本不能換更危險（LINE-PLAN.md 坑 6）。
  const contact = matchContact(text, event.contacts);
  if (contact) {
    const reply = switchNotice + formatContactReply(contact);
    console.log(`[line] contact match event=${event.id} keyword="${contact.keyword}"`);
    // 批次 181：窗口卡（一鍵撥打）。「已切換到《X》」的提示是一般文字，照原本放在卡片前面；logQa 記的仍是純文字版
    await replyCards(replyToken, userId, {
      messages: [...(switchNotice.trim() ? [{ type: 'text', text: switchNotice.trim() }] : []),
        buildContactFlex({ title: `${contact.keyword}｜邀訪聯絡窗口`, name: contact.name, phone: contact.phone, lineId: contact.lineId })],
      chips: eventQuickChips(event, { group }), plainText: '', fallbackText: reply
    });
    await logQa(event, mediaName, text, reply, { status: answerStatusOf({ contact: true }), kb: '' });
    return;
  }

  // 同仁後續補充／更正（批次 46）。接在新聞稿之後、標明「以這裡為準」——同仁最常用
  // 它更正已經過時的內容（改地點、改時間），只寫「補充資料」的話，模型看到兩個互相
  // 矛盾的說法時不知道該信哪一個。
  // 同一份記憶（60 秒快取，見 lib/bot-memory.js）同時取同仁補充的事實與語氣偏好：askAnthropic() 會把語氣偏好
  // 接進 system prompt，答案出口檢查也要把它算進「模型看到的字」（批次 132，見下面 shownText 的說明），不另外多打 Sheets。
  const memories = await getMemories();
  const factBlock = formatFactBlock(memories, event.id);
  // 批次 229：跟 askAnthropic() 接進 prompt 的那段一致（通則規範），答案出口檢查才算得到「模型看到的字」
  const styleRules = [formatStyleRules(memories), await getRulesBlock(isBusinessEvent(event) ? 'business' : 'media')].filter(Boolean).join('\n');
  // 企業場（批次 118）用企業版的規則，見 lib/prompt.js systemPromptFor()
  // 批次 196：答不出來的講法（LINE_NO_DATA_RULE）取代 prompt 的第 2 條規則；網頁版不傳，逐 byte 不變。企業場照舊用企業版規則。
  // 批次 198（工單 C）：機構資料接在 factBlock 後面（同一塊吃快取）。優先順序：這一場的知識庫 ＞ 同仁補充 ＞ 機構資料。
  // 敏感場次（聲明稿、回應說明）不帶：口徑只能是院方寫好的那一段。企業場自批次 229 起帶（朱朱 12/08：客戶也會問工研院在哪），使用規則改成對客戶的講法。
  // 機構資料是空的（預設）時這一塊是空字串，prompt 逐 byte 跟以前一樣。
  const sensitive = isSensitiveEvent(event);
  // 批次 229（朱朱 12/08）：企業場也帶機構資料——客戶問「工研院在哪」也答得出來。企業場的金額出口檢查只認這一場的知識庫，
  // 機構資料裡的數字不會因此被放行（憲法第 5 條不變）。敏感場次照舊不帶。
  const orgBlock = sensitive ? '' : isBusinessEvent(event)
    ? (await getOrgBlock()).replace('提醒記者向新聞聯絡人確認', '提醒對方向業務窗口確認') // 使用規則是寫給記者場的
    : await getOrgBlock();
  const systemPrompt = systemPromptFor(event, [...lineExtraRules(event), ...(group ? [GROUP_ANSWER_RULE] : [])], { noDataRule: LINE_NO_DATA_RULE }) + factBlock + orgBlock;
  // 上一輪對話——「那成本呢」這種省略式續問要接得住，靠的就是這兩則；見
  // buildTurnHistory() 的說明。群組照「發問的那個人」各記各的（批次 83，見 setGroupTurn()）。
  const history = memory ? await buildTurnHistory(userId, event.id)
    : group ? await buildGroupTurnHistory(userId, speakerId, event.id) : [];

  // 批次 196：敏感場次（聲明稿、回應說明）在程式裡固定不補查官網、不帶別場資料（見 lib/no-data-handoff.js）；
  // 上一題也是答不出來（同一場、10 分鐘內）→ 這一題換講法，尾巴換成升級版（工單 B3）。
  const prevStatus = (memory || group) ? await getPrevTurnStatus({ targetId: userId, eventId: event.id, group: !memory && group, speakerId }) : '';
  const prevNoData = prevStatus === 'no_data' || prevStatus === 'no_data_news';

  // ── 跨場次（批次 36）──────────────────────────────────────────────────
  // 回報的意見：「這一定要切來切去特定活動專屬回答系統嗎？不能一體適用？」
  // 記者問「今年院士有誰」，答案就寫在《工研院院士授證典禮》那場的新聞稿裡——但問答
  // 只讀「目前綁定的這一場」，於是不是答不出來、就是要先切過去。記者根本不該需要知道
  // 「這個問題屬於哪一場」。
  //
  // 主場次照舊完整帶進第一個（吃快取的）system 區塊，另外自動挑幾場真的跟這題有關的
  // 接在第二個區塊——挑選是純字面比對、不呼叫 AI（見 lib/related-events.js 的說明）。
  // 挑不到就是空字串，行為跟改動前完全一樣。
  //
  // ⚠️ 用 allEvents 而不是 buildCalendarCards()：卡片只有 id／名稱／日期，沒有知識庫
  // 全文，比不出「哪一場的內容跟這題有關」。這裡要的就是全文。
  // ⚠️ 一樣過 resolveEventContent()：活動前的場次只能拿邀請函出來，不能因為它是「別
  // 場」就繞過那道限制（見 lib/prompt.js 的說明）。
  let relatedBlock = '';
  let relatedIds = []; // 批次 195：寫進 qa_log 的 kb_source
  try {
    // 企業場（批次 118）的知識庫不帶進任何一題：給客戶看的內容不能被記者的問題拉出來（見 lib/audience.js）
    const others = sensitive ? [] : (await getAllEventRows()).map(rowToEvent)
      .filter(e => isUsable(e) && !isBusinessEvent(e))
      .map(e => resolveEventContent(e));
    const related = selectRelatedEvents(text, others, { exclude: event.id });
    relatedBlock = formatRelatedEventsBlock(related, event.name);
    relatedIds = related.map(e => e.id);
    if (related.length) {
      console.log(`[line] 跨場次帶入 ${related.map(e => e.id).join(',')} q="${text.slice(0, 40)}"`);
    }
  } catch (e) {
    // 跨場次是加分功能，挑選出錯絕對不能讓記者連本場的答案都拿不到。
    console.error('selectRelatedEvents 失敗:', e.message);
  }

  // 活動基本資料（日期／時間／地點／聯絡人＋現在時間）放在第二個、不吃快取的 system
  // 區塊：現在時間每分鐘在變，放進第一塊會讓每一題都重建快取（見 formatEventBasics()）。
  const basicsBlock = formatEventBasics(event);
  const extraSystem = [basicsBlock, relatedBlock, prevNoData ? REPEAT_NO_DATA_HINT : ''].filter(Boolean).join('\n\n');
  // 批次 134：新聞聯絡人傳進去，模型拒答時固定句才講得出「請洽誰」；eventId 只寫進 [ai-refusal] 的 log
  const rawReply = await askAnthropic(systemPrompt, text, history, {
    extraSystem, business: isBusinessEvent(event), contact: event.press_contact, eventId: event.id,
    keepMarkers: true // 下面要讀 NO_DATA 標記
  });
  // 標記一定要切掉（不管後面用不用得到那個關鍵詞），見 extractNoDataKeyword() 的 ⚠️。
  const { text: cutReply, keyword: noDataKeyword } = extractNoDataKeyword(rawReply);
  // 批次 134：模型拒答（askAnthropic 回 refusalReply() 那句固定句）。這一題「答不了」是最終結果，不是「資料裡沒有」：
  //   · 不補查官網（拒答句不是「這場沒有資料」，接「我在工研院官網新聞中心找到了：」會前後文自相矛盾）
  //   · 不接群組的全文連結、不做答案出口檢查（固定句裡沒有模型編的東西）
  //   · 不補企業免責句：固定句不是答案，已經講完「請洽新聞聯絡人」，後面再接一段報價免責聲明讀起來像答了一半；
  //     聯絡人字串若剛好帶金額樣式（「業發處 NT$5000 起」）還會被整句換成封鎖句。網頁版（api/chat.js）本來就不補，兩邊一致
  //   · 不寫進對話歷史（見最後）：被攔下的那一題再放進下一題的 messages，分類器多半又攔一次，
  //     記者接下來問什麼都被拒，等於一次誤判毀掉整段對話
  // 必須在企業場出口之前算：免責句接上去之後，固定句就不是「整句」了，isRefusalReply() 認不得。
  const refused = isRefusalReply(cutReply);
  // 企業場（批次 118）：背景資料沒有的金額＝模型自己估的價，整則換成固定回覆；沒問題的補上免責句。
  // 放在切標記之後、補查官網之前：補查接上去的是官網連結，不是模型寫的字。
  let aiReply = cutReply;
  if (isBusinessEvent(event) && !refused) {
    const guarded = guardBusinessAnswer(cutReply, event);
    aiReply = guarded.text;
    // 擋下報價時，洽詢單有開就附連結（批次 149）；沒開、查失敗都維持原本的固定回覆
    if (guarded.blocked.length) {
      const inquiry = await openInquiryLink(event.id);
      if (inquiry) aiReply = blockedReplyWithInquiry(cutReply, event, inquiry);
    }
  }
  // ── 答案出口檢查（批次 132）：數字、網址、英文名詞「答案裡有、模型這次看到的文字裡沒有」──────────────
  // 預設影子模式（ANSWER_GROUNDING 未設）：只記 [grounding] log、逐字不改回覆，先量誤報率（見 lib/answer-grounding.js）。
  // =on 才會回傳 note，接在模型答案後面、補查結果之前。企業場不檢查：它有自己的 guardBusinessAnswer()。
  // shownText 傳的是「這一次真的送給模型的字」：system prompt（含知識庫、同仁補充）、公關同仁交代的語氣偏好
  // （askAnthropic() 接在 system prompt 後面送給模型；同仁教的署名或英文名詞，模型照做之後不該被當成「新聞稿查不到」）、
  // 活動基本資料與跨場次那一塊、記者這一句，以及上一輪的**使用者**那一則——不放上一輪的 assistant 那則：
  // 那是模型自己先前寫的，它編過的數字放進來就等於替它洗白。
  const shownToModel = [
    systemPrompt, styleRules, extraSystem, text,
    ...history.filter(m => m?.role === 'user').map(m => m.content)
  ];
  // 批次 202：網址只差大小寫（Google 文件 ID 的 r 被寫成 R，記者點開是「找不到檔案」）直接換回來源的寫法。
  // 不看 ANSWER_GROUNDING——這不是提醒，是把抄錯的字改回來；上面那道檢查不分大小寫，抓不到這種。企業場也修。
  if (!refused) {
    const repaired = repairUrlCase(aiReply, shownToModel);
    if (repaired.fixed.length) {
      console.warn(`[grounding] 網址大小寫已修正 event=${event.id} ${repaired.fixed.map(f => `${f.from} → ${f.to}`).join('；').slice(0, 400)}`);
      aiReply = repaired.text;
    }
  }
  // 批次 208：出處／更新日期那種單獨成行的註記拿掉；kb 欄位的「org」記號先在拿掉之前判斷
  const usedOrgPhrase = !!orgBlock && aiReply.includes(ORG_SOURCE_PHRASE);
  if (!refused) aiReply = stripOrgSourceNote(aiReply);
  const grounding = (!refused && !isBusinessEvent(event))
    ? checkAnswerGrounding(aiReply, shownToModel, { where: group ? 'line-group' : 'line', eventId: event.id, english: looksEnglish(stripDisclaimer(aiReply)) })
    : null;
  // note 是講給人看的提醒，不是對話內容：跟 switchNotice 一樣，不進下面的對話歷史。
  // 固定句本來就是繁體，仍然過一次出口（跟網頁版 api/chat.js groundingNoteFor() 同一個承諾：每一段送出去的字都經過繁體轉換）；
  // 只轉字、不轉用語：提醒裡引用的是答案的片段，答案在 askAnthropic() 出口已經轉過用語了。
  const groundingNote = grounding?.note ? `\n\n${toTraditionalTW(grounding.note, { terms: false })}` : '';
  // 這場答不出來時，補查一次工研院官網新聞中心——回報的截圖就是這個洞（見
  // lineExtraRules() 那條規則的說明）。查不到就是空字串，原本的答案照舊。
  // 標記優先（模型抓的關鍵詞語意最準），沒有標記就看回覆內容像不像「我沒有這項資料」，
  // 像的話從問句猜一個關鍵詞——見 NO_DATA_PHRASE_RE 的說明（批次 37）。
  // 兩個來源都算數，依序試（見 itriNewsHintBlock() 的 ⚠️）：標記的語意最準，但模型
  // 常常把整句話塞進去、官網那種接近精準比對的搜尋查不到；猜的比較乾淨、命中率高。
  // 只要其中一個查得到就算數。
  const phraseHit = !refused && NO_DATA_PHRASE_RE.test(aiReply);
  // 批次 196：關鍵詞「口徑外」是給程式分辨的記號（院方說明範圍外的追問），拿去搜官網沒有意義；敏感場次一律不補查（爭議事件裡接官網新聞是火上加油）
  const outOfScope = !refused && noDataKeyword === OUT_OF_SCOPE_KEYWORD;
  const noData = !refused && (!!noDataKeyword || phraseHit);
  const guessed = (!refused && !outOfScope && (noDataKeyword || phraseHit)) ? guessNoDataKeyword(text) : '';
  // 批次 221：企業場也不補查（客戶在問的是這一場的技術與合作；官網新聞的摘要沒經過金額檢查，也不是客戶專屬頁該帶出去的東西）
  const lookupKeywords = (refused || sensitive || isBusinessEvent(event)) ? [] : [...new Set([outOfScope ? '' : noDataKeyword, guessed].filter(Boolean))];
  if (lookupKeywords.length) {
    console.log(`[line] 補查官網 候選=${JSON.stringify(lookupKeywords)} 標記=${noDataKeyword || '-'} 句型=${phraseHit}`);
  }
  // ⚠️ 補查是**加分**，不能拿已經算出來的答案去賭它（批次 57）。
  // 這條路最壞情況是：官網 HTTP 最多 4 次（2 個候選詞 × 每個查無資料會去語助詞再試
  // 一次，見 lib/itri-news.js）＋ 再一次 Sonnet 把結果讀成答案。答題那段已經花掉的
  // 時間再加上這一串，整支很容易撞到 Vercel 的 60 秒被砍——而被砍掉的那一刻，
  // 上面那句誠實的「這部分我沒有資料」也跟著消失，記者連本來拿得到的答案都沒了。
  // 用剩餘時間當預算：不夠就直接跳過補查，把答案先送出去。
  const lookupBudget = budgetFor(LOOKUP_BUDGET_MS, REPLY_RESERVE_MS);
  const newsHint = (lookupKeywords.length && lookupBudget >= LOOKUP_MIN_MS)
    ? await itriNewsHintBlock(lookupKeywords, { chinese: hasChinese(aiReply), question: text, budgetMs: lookupBudget })
    : '';
  if (lookupKeywords.length && lookupBudget < LOOKUP_MIN_MS) {
    console.log(`[line] 補查官網跳過：這次請求只剩 ${msLeft()}ms，先把答案送出去`);
  }
  // 群組裡要全文：模型只給重點（GROUP_ANSWER_RULE），一對一拿全文的連結由程式接上——
  // 網址一個字都不能錯，不交給模型寫。
  const fullTextTail = !refused && group && GROUP_FULL_TEXT_RE.test(text) ? groupFullTextTail(event) : '';
  const status = answerStatusOf({ refused, noData, newsHint: !!newsHint });
  // ── 答不出來：程式接上去的那一半（批次 196、197，見 lib/no-data-handoff.js）──
  // 朱朱 11/10 定的流程：**先問記者要不要轉介真人**，他回「是」才通知（handleHandoffReply()）；不再一答不出來就推播。
  //   · 資料沒寫：「目前尚未有這部分資料，是否幫您轉介公關同仁?」
  //   · 口徑以外：聲明稿／敏感新聞回應說明 → 「這部分我們暫無回應，主要仍以聲明稿內容為主」（知識庫有【口徑外的問題】就用那一段原文），
  //     不問要不要轉介，但公關同仁會被默默通知（敏感場次每一題，上限見 notifyUnanswered()）；一般活動 → 「目前尚無這部分資料，需要我幫您轉介真人嗎」
  // 這幾句是程式接的、不交給模型（模型只寫接住與能說的，見 LINE_NO_DATA_RULE）。企業場（對象不是記者）與職員／同仁試問（內部）不接。
  // 這段不進對話歷史（比照 switchNotice、groundingNote）。
  let handoffBlock = '';
  let offered = false;
  if (noData && !isBusinessEvent(event) && !getTrace()?.internal) {
    const tail = noDataTail({ sensitive, outOfScope, statement: outOfScope ? outOfScopeStatement(rawEvent.knowledge_base) : '', escalate: prevNoData, contact: event.press_contact, group });
    handoffBlock = '\n\n' + tail.text;
    offered = tail.offered;
    let note = { reason: '-' };
    if (sensitive) {
      try { note = await notifyUnanswered({ event, text, targetId: userId, speakerId, group, sensitive: true, outOfScope }); }
      catch (e) { console.error('答不出來的通知失敗:', e.message); }
    }
    console.log(`[line] 答不出來 event=${event.id} 口徑外=${outOfScope} 敏感=${sensitive} 詢問轉介=${offered} 默默通知=${note.reason} 連續=${prevNoData}`);
  }
  // 接在模型那段話的後面。純粹答不出來（模型那段沒有數字與網址、140 字以內，見 isPureNoDataBody()）的回覆不寫警語（朱朱 11/10 決定：警語在這種回覆是雜訊）；
  // 有實質內容的部分回答仍保留警語，並維持它是全篇最後一行（lib/prompt.js）：接住 → 院方說法／詢問轉介 → 警語。
  let modelPart = aiReply;
  if (handoffBlock) {
    const body = stripDisclaimer(aiReply);
    const hasDisclaimer = body.length < aiReply.length && aiReply.startsWith(body);
    const pure = isPureNoDataBody(body);
    modelPart = hasDisclaimer && !pure
      ? body.replace(/\s+$/, '') + handoffBlock + '\n\n' + aiReply.slice(body.length).trim()
      : (hasDisclaimer ? body.replace(/\s+$/, '') : aiReply) + handoffBlock;
  }
  const reply = switchNotice + modelPart + groundingNote + newsHint + fullTextTail;
  // 診斷用途，不是必要邏輯：路由判斷得準不準、AI 答得順不順，靠這行在 Vercel Logs
  // 裡直接看得到，不用另外接工具。刻意截斷長度，避免整份新聞稿灌爆單行 log。
  console.log(`[line] answer event=${event.id} status=${event.status} q="${text.slice(0, 60)}" reply="${reply.slice(0, 200)}"`);
  // 每則答案都附上這場的快速提問按鈕（同仁自訂的 chips，或沒設定時的預設問題）——
  // 跟網頁版一樣，chips 不是「選過一次就收起來」的一次性選單，而是隨時都在，記者
  // 問完一題還想繼續問別的方向，點一下就好，不用自己想下一句要打什麼。
  // 問了「要不要轉介」的那一則，1 對 1 多一顆「要，請轉介」按鈕（點下去等於回「是」）；群組要打字回「是」
  const chips = offered && !group ? [HANDOFF_YES_BUTTON, ...eventQuickChips(event, { group })] : eventQuickChips(event, { group });
  if (event.images && looksLikePhotoRequest(text)) {
    // 照片跟文字答案同一則 reply 送出（批次 83）——以前照片另外 push，而群組的 push 是照
    // 成員人數計費的，大群組問幾次照片就能用光整個帳號一個月的額度。照片網址被 LINE
    // 拒絕時會自動退回只送文字，不會連累答案，見 lib/line.js replyTextWithImages()。
    await replyTextWithImages(replyToken, userId, reply, chips, event.images,
      { quoteToken: takeQuoteToken(userId), isGroup: group });
  } else {
    await replyOrPush(replyToken, userId, reply, chips);
  }
  // 批次 195：這一題是怎麼答的，寫進 qa_log J～Q 欄（路由那幾格從 trace 讀）。狀態在這裡算、不靠措辭——
  // 後台「疑似答不出來」、待教清單以後看 J 欄，措辭換了也不會瞎掉（見 lib/route-trace.js）。
  await logQa(event, mediaName, text, reply, {
    status,
    // org＝答案裡明講用了機構資料（prompt 要求用了要說「這是工研院一般公開資料」；模型有沒有用，只能從這句話看出來）
    kb: [usedInvite ? 'invite' : 'kb', usedOrgPhrase ? 'org' : '', relatedIds.length ? `related:${relatedIds.join(',')}` : '', newsHint ? 'news' : ''].filter(Boolean).join('+'),
    keyword: (!refused && (noDataKeyword || guessed)) || '',
    flags: groundingFlagsText(grounding),
    prev: history.length > 0
  });
  // 記下這一輪，讓下一則的省略式續問接得回來。放在最後（答案早就送出去了）而且
  // setRecentTurn() 自己吞例外——這是體驗加分，寫失敗絕對不能連累剛剛那則答案。
  // 記的是 aiReply 而不是 reply：switchNotice（「已切換到《X》：」）是講給人看的
  // 系統提示，不是對話內容，回放給模型只會變成雜訊。
  // 存 aiReply（已切掉標記、不含補查來的連結區塊）——那些連結是給人點的線索，
  // 回放給模型當對話脈絡只會變成雜訊。
  // 批次 134：拒答的這一輪不記（理由見上面 refused 的說明）。上一輪成功的問答還留著，下一題照樣接得上。
  if (refused) return;
  if (memory) await setRecentTurn(userId, event.id, text, aiReply, status, offered);
  else if (group) await setGroupTurn(userId, speakerId, event.id, text, aiReply, status, offered);
}

/**
 * 記者回覆「要不要轉介真人」（批次 197）：整句是「是」→ 通知公關同仁（管理員＋活動負責人，上限見 notifyUnanswered()），
 * 再回一句真實的結果；整句是「不用」→ 一句收尾。沒有待回覆的詢問、或不是整句「是／不用」→ 回 false，照一般提問處理。
 * 1 對 1 的呼叫端是 api/line.js（要排在 resolveMetaIntent() 之前，不然「好」會被當成收尾語），群組是 lib/line-group.js。
 */
export async function handleHandoffReply(replyToken, targetId, text, { group = false, speakerId = '' } = {}) {
  const kind = classifyHandoffReply(text);
  if (!kind) return false;
  const pending = await getPendingHandoff({ targetId, group, speakerId });
  if (!pending) return false;
  const event = await getEventById(pending.event_id);
  if (!isUsable(event)) return false;
  setTrace({ intent: 'rule', event_ids: [event.id], path: kind === 'yes' ? 'handoff_yes' : 'handoff_no' });
  // 問過的詢問只算一次：不管回「是」還是「不用」，這一輪改記成 handed／declined，之後再回「好」不會重複通知
  const done = kind === 'yes' ? 'handed' : 'declined';
  if (group) await setGroupTurn(targetId, speakerId, event.id, pending.question, pending.answer, done);
  else await setRecentTurn(targetId, event.id, pending.question, pending.answer, done);
  const chips = eventQuickChips(event, { group });
  if (kind === 'no') {
    await replyOrPush(replyToken, targetId, HANDOFF_DECLINED_TEXT, chips);
    return true;
  }
  let note = { forwarded: false };
  try {
    note = await notifyUnanswered({ event, text: pending.question, targetId, speakerId, group, sensitive: isSensitiveEvent(event), requested: true });
  } catch (e) { console.error('轉介真人的通知失敗:', e.message); }
  console.log(`[line] 轉介真人 event=${event.id} group=${group} 結果=${note.reason || (note.forwarded ? 'sent' : '-')}`);
  await replyOrPush(replyToken, targetId, handoffConfirmText({ forwarded: note.forwarded, group, contact: event.press_contact }), chips);
  return true;
}

// 群組問答多一條規則（批次 83）。群組裡還有其他人：一整篇新聞稿貼進去，所有人的畫面
// 都被洗掉一大段，而且 LINE 單則 5000 字，長稿本來就會被截斷。
const GROUP_ANSWER_RULE = '這一題是在多人 LINE 群組裡問的，群組裡還有其他人在聊天：只回答這一題的重點，比平常更精簡。記者要完整新聞稿、全文或完整內容時，不要把全文貼進群組，只給 5 行以內的重點摘要——程式會在後面自動附上一對一取得全文的方式，你不用自己寫連結或教他怎麼拿。';
// 只認「要整份稿子」的講法。刻意不收「完整版」「逐字稿」：「有完整版影片嗎？」「有沒有
// 逐字稿？」問的不是新聞稿，後面接一段「完整新聞稿比較長…」就是答非所問。
const GROUP_FULL_TEXT_RE = /(完整|整篇|整份)的?(新聞)?稿|新聞稿的?(全文|全部|完整)|全文|完整的?內容|整篇(貼|給|傳|發)/;
// 「整句就只是在要完整新聞稿、沒帶任何主題」：圖文選單「新聞稿全文」那一格送出的固定句型（「給我完整新聞稿」）
// 與記者手打的常見講法。批次 115：這種句子**不能交給模型判**。回報（截圖）：按那一格，回來的是「工研院官網
// 新聞中心目前沒有找到跟『給我完整新聞稿』直接相關的報導」——正式環境的模型把它判成 tech_query、又抽不出關鍵字，
// 整句被丟去官網搜尋。上面反問「要哪一場」的規則（批次 85）排在路由「之後」，路由判成別的就永遠輪不到。
// 刻意收得緊：有主題的（「半導體的完整新聞稿」）、點名活動的（《ＸＸ》的完整新聞稿）都不吃，那些照舊交給路由。
const FULL_TEXT_ASK_EXACT_RE = /^(請|麻煩)?(給我|我要|我想要|想要|可以給我|能給我)?((完整|整篇|整份)的?新聞稿|新聞稿(全文|全部|完整版?))(嗎|呢)?[?？!！。]*$/;
export const isFullTextAsk = (text) => FULL_TEXT_ASK_EXACT_RE.test(String(text || '').trim());
// 「要哪一場的完整新聞稿」那排按鈕送出的字（批次 85）。固定格式，才能不靠模型、直接認出是哪一場，
// 群組裡別人按也認得（見 isOwnButtonText()）。有人照這個格式自己打字，意思也一樣。
export const FULL_TEXT_PICK_RE = /^給我《(.+)》的完整新聞稿$/;
function fullTextPickButton(name) {
  return { label: name, text: `給我《${name}》的完整新聞稿` };
}
// 「要哪一場的完整新聞稿」那一則。eventIds：路由已經認出的場次（有知識庫的才算）；沒有就列全部。
// 回 false＝一場都列不出來（呼叫端照原流程往下走）。
async function sendFullTextPicker(replyToken, userId, cards, eventIds = []) {
  const named = eventIds.map(id => cards.find(c => c.id === id)).filter(c => c?.has_kb);
  const picks = named.length ? named.map(c => c.name) : calendarQuickReplyItems(cards);
  if (!picks.length) return false;
  // 批次 182：活動做成卡片上的按鈕（一列一場），不再是要左右滑的快速回覆
  await replyCards(replyToken, userId, {
    allowGroup: true,
    messages: [buildButtonCard({ title: '📄 想要哪一場的完整新聞稿呢？', hint: '點一場就給您', buttons: picks.map(fullTextPickButton), columns: 1, altText: '完整新聞稿：要哪一場？' })],
    chips: slim(),
    fallbackText: `想要哪一場的完整新聞稿呢？點下面的活動就給您：\n${picks.map(n => '・' + n).join('\n')}`,
    fallbackChips: [...picks.slice(0, 3).map(fullTextPickButton), BTN.events, BTN.human]
  });
  return true;
}
export async function fullTextPickEvent(text) {
  const m = String(text || '').trim().match(FULL_TEXT_PICK_RE);
  if (!m) return null;
  const name = m[1].trim();
  const row = (await getAllEventRows()).find(r => String(r[1] || '').trim() === name);
  const event = row ? rowToEvent(row) : null;
  // 企業場（批次 118）不能靠打出活動名稱就拿到全文：按鈕本來就只列記者的清單，自己照格式打的也一樣不給
  return isUsable(event) && !isBusinessEvent(event) ? event : null;
}

function groupFullTextTail(event) {
  const url = lineBindUrl(event.id);
  return url
    ? `\n\n📄 完整新聞稿比較長，就不在群組裡整篇貼出來了。想要全文，點這個連結跟我一對一（會自動帶入這一場），傳送之後再打「給我完整新聞稿」：\n${url}`
    : '\n\n📄 完整新聞稿比較長，就不在群組裡整篇貼出來了。想要全文，加我好友之後私訊我「給我完整新聞稿」。';
}
// ── 「跳出本場」意圖（活動列表／換一場／使用說明）─────────────────────
// ⚠️ 這是實際回報的問題：原本只要 line_users 有有效綁定，handleEvent 就把每一則
// 訊息無條件送進 answerQuestion()，記者打「最近活動」會被當成「請那一場的 AI 回答
// 『最近活動』」——AI 手上只有那一場的知識庫，只能再自我介紹一次，記者等於被鎖死在
// 掃到的那場，沒有任何出口。
//
// 解法是在進問答之前先攔三種「這句話不是在問某一場內容」的意圖。判斷放在
// lib/menu.js、純關鍵字不呼叫 AI（理由見該檔開頭），所以綁定中的正常提問一個字節
// 都沒變慢，也不會多一分錢。
//
// 放在綁定判斷「之前」是刻意的：沒綁定的記者問「使用說明」一樣要拿到說明，而不是
// 掉進 routeIntent() 被判成 other、只拿到「不確定您想問哪一場」。
// ── 找真人（批次 81）──────────────────────────────────────────────────────
// 世新大學事件的教訓：AI 最傷人的不是答錯，是「答不出來、又找不到人」。所以這一則：
//   ① 一定給得出真人：目前這場的新聞聯絡人 → 全站綜合窗口（contacts_directory 的「其他」）
//      → 都沒有時，退到程式裡寫死的綜合聯絡人（跟產業趨勢那條同一位）
//   ② 通知公關同仁（LINE_ADMIN_USER_ID）：記者可以在 LINE 官方帳號後台的聊天室被真人直接回覆
//   ③ 不承諾回覆時間（LINE-PLAN.md 第 9 節：收了單沒回，比沒有這個功能更傷）
// 全部寫死、不經過模型：聯絡方式不能是模型生出來的。
const HUMAN_NOTIFY_GAP_MS = 30 * 60 * 1000; // 同一個對話 30 分鐘內只通知一次，避免記者連打幾次就洗管理員的版
const humanNotified = new Map();

async function sendHumanContact(replyToken, targetId, text, binding, { speakerId = '', group = false } = {}) {
  const lines = ['我是米亞，工研院的 AI 小幫手 🙂 想直接找人的話：'];
  const event = binding?.event_id ? await getEventById(binding.event_id) : null;
  if (isUsable(event) && event.press_contact) {
    lines.push(`・《${event.name}》新聞聯絡人：${event.press_contact}`);
  }
  let dir = [];
  try { dir = await getContactsDirectory(); } catch { dir = []; }
  const general = dir.find(c => c.topic === '其他');
  const g = general?.name ? { ...general } : { ...FALLBACK_INDUSTRY_TREND_CONTACT };
  // 預設名單的「其他」那行沒填電話（同一個人在「產業趨勢分析」那行有）。只給名字等於沒給，
  // 從名單裡找同一個人的電話補上；再沒有就用程式裡寫死的那支。
  if (!g.phone) {
    g.phone = dir.find(c => c.name === g.name && c.phone)?.phone
      || (g.name === FALLBACK_INDUSTRY_TREND_CONTACT.name ? FALLBACK_INDUSTRY_TREND_CONTACT.phone : '');
  }
  lines.push(`・工研院新聞綜合窗口：${g.name}${g.phone ? ` ${g.phone}` : ''}${g.lineId ? `（LINE：${g.lineId}）` : ''}`);
  lines.push('・各技術領域的窗口：打「媒體邀訪需求」');

  const ownerId = process.env.LINE_ADMIN_USER_ID;
  const key = group ? `${targetId}` : targetId;
  const last = humanNotified.get(key) || 0;
  let notified = false;
  if (ownerId && ownerId !== (speakerId || targetId) && Date.now() - last > HUMAN_NOTIFY_GAP_MS) {
    try {
      const res = await pushMessage(ownerId,
        `🙋 有人在 LINE 要找真人\n${group ? '（在群組裡）' : ''}${isUsable(event) ? `目前在問：《${event.name}》\n` : ''}原話：「${sanitize(text, 100)}」\n\n` +
        '可以到 LINE 官方帳號管理後台的「聊天」直接回覆他。');
      notified = !res || res.ok !== false;
      if (notified) humanNotified.set(key, Date.now());
    } catch (e) { console.error('找真人通知失敗:', e.message); }
  } else if (ownerId && Date.now() - last <= HUMAN_NOTIFY_GAP_MS) {
    notified = true; // 剛剛已經通知過了
  }
  if (notified) lines.push('\n我也轉告公關同仁了，他們看到會在這個對話直接回你；急的話直接打電話比較快。');
  console.log(`[line] 找真人 target=${targetId} group=${group} notified=${notified}`);
  await replyOrPush(replyToken, targetId, lines.join('\n'),
    [BTN.events, BTN.contact, BTN.home]); // 批次 84：不放「找真人」自己；批次 182：只留最可能的下一步
}

export async function handleMetaIntent(replyToken, userId, text, metaIntent, binding, { speakerId = '', group = false, staff = false } = {}) {
  // ask_name 是「#代碼綁定後問了媒體名稱，下一則要試著擷取」的一次性旗標。
  // 記者在那個視窗裡改按了選單按鈕，代表他跳過了報名字這件事，旗標要當場作廢——
  // 不清掉的話，等他選完活動再回來打的第一句真正的問題，會被 looksLikeNameOrSkip()
  // 誤判成媒體名稱吃掉（就是上面 handleEvent 註解裡已經修過一次的那個坑）。
  if (binding?.note === 'ask_name') await setBindingNote(userId, '');
  // await_contact_topic（按了「其他」，等記者自己打技術主題）與 await_tech_query
  // （按了「想問什麼技術」，等記者自己打技術名稱）這兩個一次性旗標，記者這時候改按
  // 了別的選單按鈕就代表他放棄了那次自由輸入，旗標要當場作廢——不清掉的話，他接下來
  // 打的第一句真正的問題會被誤判成在找邀訪窗口／在報技術名稱。
  // （這裡沒辦法只看 binding?.note，因為這兩個旗標常常是在完全沒有活動綁定時設的。）
  // ⚠️ 兩個旗標存在同一欄、用同一支讀寫，所以只讀一次就夠：原本寫成連續兩個
  // `await getStoredNote()`，第一個若命中會 setContactPending() → 快取失效 →
  // 第二個必定真的再打一次 Sheets 讀取，白花一次全站共用的配額。
  // ⚠️ 旗標可能帶著「這是誰按的」後綴（群組，見 pendingNoteFor()），比對前要先切掉；
  // 這裡刻意「不」檢查是不是同一個人——按了別的選單按鈕就是放棄那次自由輸入，不管
  // 是誰按的，那個等待中的視窗都該當場作廢，留著只會讓下一句真正的問題被誤判。
  const { note: pendingNote } = parsePendingNote(await getStoredNote(userId));
  if (pendingNote === CONTACT_PENDING_NOTE || pendingNote === TECH_QUERY_PENDING_NOTE || pendingNote === NEWS_QUERY_PENDING_NOTE || pendingNote === TREND_QUERY_PENDING_NOTE) {
    await setContactPending(userId, '');
  }

  if (metaIntent === 'thanks' || metaIntent === 'ack') {
    // 收尾語（批次 72，見 lib/menu.js detectCourtesy()）。寫死一句、不呼叫模型：
    // 以前綁定中說「謝謝」會送進 answerQuestion()，花一次 Sonnet、回一句「不客氣」再加
    // 一行「內容僅供參考，以工研院官網新聞稿為準」，還被記進 qa_log 算成一題提問；
    // 沒綁定時更糟，會被當成主題詞複誦（「『謝謝米亞』我可以從兩個方向幫您找」）。
    // 按鈕照樣給：綁定中是這場的快速提問（他可能還想問），沒綁定是四條路。
    const current = binding?.event_id ? await getEventById(binding.event_id) : null;
    const chips = isUsable(current) ? eventQuickChips(current, { group })
      : HOME_MENU; // 批次 84：群組與 1 對 1 同一排（原本群組拿到的是預設導覽、1 對 1 少了找真人）
    await replyOrPush(replyToken, userId, (group ? COURTESY_REPLIES_GROUP : COURTESY_REPLIES)[metaIntent], chips);
    return;
  }

  // 「💡 還能問什麼」（批次 182）：這一場可以問的題目，一題一顆、列在卡片上。每一則答案底下只剩這一顆代替原本的 7 顆題目按鈕。
  // 沒綁定任何一場（或那場不能用）就當成「最近有哪些活動」——先選場次才有題目可問。
  if (metaIntent === 'questions') {
    const current = binding?.event_id ? await getEventById(binding.event_id) : null;
    if (isUsable(current)) {
      const questions = eventContentChips(current);
      await replyCards(replyToken, userId, {
        allowGroup: true,
        messages: [buildQuestionsCard(current.name, questions)],
        chips: slim(),
        fallbackText: `《${current.name}》可以這樣問：\n${questions.map(q => '・' + q).join('\n')}\n\n點下面的按鈕，或直接打字問我。`,
        fallbackChips: [...questions.slice(0, 2), BTN.home, BTN.human]
      });
      return;
    }
    metaIntent = 'calendar';
  }

  if (metaIntent === 'menu') {
    // 叫出按鈕（批次 84，見 lib/menu.js MENU_EXACT_RE）。正在問某一場就給那場的整排，
    // 否則給起點那排。純按鈕、不呼叫模型、不寫 qa_log。
    const current = binding?.event_id ? await getEventById(binding.event_id) : null;
    await replyOrPush(replyToken, userId,
      isUsable(current)
        ? `按鈕在下面 👇 目前在問的是《${current.name}》，也可以直接打字問。`
        : '按鈕在下面 👇 想問什麼也可以直接打字。',
      isUsable(current) ? eventQuickChips(current) : HOME_MENU);
    return;
  }

  if (metaIntent === 'help') {
    // ⚠️ 直接把影片送進對話裡播，不是丟一條連結（批次 46）。
    // 回報的原話：「影片現在是跳連結，有可能直接在對話傳或播影片嗎？不會有人特別
    // 還會去點連結的」——完全正確。使用說明的目的是「讓人真的看」，一條連結把
    // 「看」變成一個要主動決定的動作，多數人就滑過去了；LINE 的 video 訊息會直接
    // 在對話裡顯示成可播放的畫面，門檻是零。
    //
    // 影片是 public/mia-guide-v2.mp4（30 秒、9:16、約 11 MB，遠低於 LINE 的
    // ⚠️ 換影片時檔名要換（v3…）：LINE 依網址快取媒體，同網址換檔它不會重抓，
    // 使用者會一直看到舊片（批次 87 實測抓到）。
    // 200 MB 上限），封面是第一格的截圖。兩個都必須是 https 直連網址，所以放在自家
    // 站台的 public/ 底下跟著部署走——不依賴任何外部服務，也不會有連結過期的問題。
    //
    // 影片送失敗（網路、LINE 端拒絕）時不能連文字說明都沒了：兩則是同一次
    // replyOrPushMessages，LINE 會整批處理；真的整批失敗，下面那行還會用 push 補一次
    // 純文字，記者至少拿得到說明。
    // ⚠️ 順序是「文字在前、影片在後」（批次 49）。回報：「先放文字再放影片，不然文字
    // 這麼多，影片早就被淹沒看不到」——完全正確。聊天室是由上往下長的，最後一則才停
    // 在畫面最下方、緊貼輸入框；影片放前面，後面那串文字會把它整個推出畫面。
    // HELP_TEXT 也同時精簡到 18 行（原本 33 行）——影片負責講完整流程，文字只留速查。
    //
    // ⚠️ quickReply 掛在**最後一則**：LINE 只顯示最後一則訊息的快速回覆，掛在文字那則
    // 會整排消失。
    const ok = await replyOrPushMessages(replyToken, userId, [
      { type: 'text', text: HELP_TEXT },
      {
        type: 'video',
        originalContentUrl: `${SITE}/mia-guide-v2.mp4`,
        previewImageUrl: `${SITE}/mia-guide-v2-cover.jpg`,
        quickReply: buildHelpQuickReply()
      }
    ]);
    if (!ok) await replyOrPush(replyToken, userId, HELP_TEXT, HOME_MENU.filter(b => b !== BTN.help));
    return;
  }

  if (metaIntent === 'industry_trend') {
    // 直接答，不用像 tech_query 那樣先問一次——這四個固定觸發詞（見 lib/menu.js
    // INDUSTRY_TREND_EXACT_RE）本身就夠明確，answerIndustryTrend() 固定抓最新
    // 清單，不需要記者再給關鍵字。
    //
    // ⚠️ 實際回報的問題：點「產業趨勢分析」這顆按鈕，AI 沒有直接摘要最新幾則，
    // 反而列了一串範例主題反問「請問您想了解哪個產業或技術領域」——跟打「最近
    // 趨勢」拿到的乾淨摘要體驗不一致。根因是原本這裡把按鈕送出的原始文字（例如
    // 「產業趨勢分析」這種比較像分類標籤、不像一句請求的名詞短語）直接當「記者的
    // 問題」丟給 AI，AI 有時會把它讀成「範圍不夠明確」而反問，不是每次都直接摘要。
    // 這四個觸發詞代表的都是同一個意圖「給我最新的產業趨勢摘要」，不像自然語言
    // 路由（routeIntent 判成 industry_trend）那條路需要保留記者原話（那邊記者可能
    // 真的在問某個特定領域）——這裡固定換成一句明確的請求句，不看按的是哪一個
    // 觸發詞，確保每次都拿到一樣乾淨的摘要，不受 AI 對「名詞短語 vs. 請求句」
    // 解讀不穩定的影響。
    // 批次 130：「產業趨勢分析」「產業趨勢」（選單那顆按鈕與它的簡稱）先問領域；「最近趨勢」「最新趨勢」「趨勢呢」
    // 問的就是最新，維持直接給摘要。
    if (/^(產業趨勢分析|產業趨勢)[?？!！。]?$/.test(String(text || '').trim())) { await sendTrendPicker(replyToken, userId, speakerId); return; }
    await answerIndustryTrend(replyToken, userId, '最近有哪些產業趨勢重點');
    return;
  }

  if (metaIntent === 'news') {
    // ⚠️ 綁定中、而且句子沒有指向全院（「有新聞稿嗎」「給我新聞稿」「新聞稿呢」）——
    // 問的是**這一場**的新聞稿，交給這一場回答（批次 72，見 lib/menu.js
    // isOrgWideNewsAsk()）。這場答不出來時 answerQuestion() 自己會老實說還沒有、給
    // 新聞聯絡人；活動前會說正式新聞稿當天發布（邀請函模式）——都比丟一份工研院
    // 最新五則正確。批次 61 在 routeIntent() 那條路修過同一個症狀，這裡是規則層那條。
    if (binding?.event_id && !isOrgWideNewsAsk(text)) {
      const current = await getEventById(binding.event_id);
      if (isUsable(current)) {
        console.log(`[line] 綁定中問新聞稿 → 答這一場 event=${current.id} q="${text.slice(0, 40)}"`);
        await answerQuestion(replyToken, userId, current, group ? '（群組提問）' : (binding.media_name || ''), text,
          { group, memory: !group, speakerId });
        return;
      }
    }
    // 直接答，不用像 tech_query 那樣先問一次要哪個技術——記者問的就是「最近有哪些
    // 新聞」，答案是官網新聞中心的最新清單，本來就不需要關鍵字（見 answerLatestNews）。
    // 原話刻意照傳給模型（不像 industry_trend 那樣固定換成一句請求句）：這條規則接得
    // 住的句子本來就是自然語言（「最近發的新聞稿麼」），原話比替換過的句子更貼近
    // 記者實際想問的。
    await answerLatestNews(replyToken, userId, text, { armKeyword: true, speakerId });
    return;
  }

  if (metaIntent === 'tech_query') {
    // 「問技術與洽案」：先給六大技術領域與範例關鍵字，見 sendTechPicker()。
    await sendTechPicker(replyToken, userId, speakerId);
    return;
  }

  if (metaIntent === 'org_intro') {
    // 直接答，不呼叫模型——院長／董事長姓名寫錯是「絕對不能發生」等級的事（跟批次 3
    // 的一整套坑同一個形狀），見 lib/menu.js ORG_INTRO_TEXT 的說明。附上整套入口
    // 按鈕，記者問完機構簡介不會卡在死巷子裡，跟 sendFallbackGuide() 同一個道理。
    await replyOrPush(replyToken, userId, ORG_INTRO_TEXT,
      HOME_MENU);
    return;
  }

  // ── 批次 81：「我要找真人」——米亞是幫手，不是取代真人（見 lib/menu.js isHumanRequest()）──
  if (metaIntent === 'human') {
    await sendHumanContact(replyToken, userId, text, binding, { speakerId, group });
    return;
  }

  if (metaIntent === 'contacts') {
    // 邀訪窗口分兩層：先看這場活動自己有沒有設定專屬窗口（events!P，同仁在後台
    // 針對這一場填的），有就照舊給精準的那組；這場沒設定（或根本還沒綁定任何
    // 活動）就退到跨活動的全域技術窗口清單（見 sendGlobalContactMenu()）——
    // 不管有沒有綁定活動都拿得到，不會再卡在「請先告訴我您想問哪一場」。
    const current = binding ? await getEventById(binding.event_id) : null;
    if (isUsable(current)) {
      const contacts = parseEventContacts(current);
      if (contacts.length) {
        await replyOrPush(replyToken, userId,
          `《${current.name}》的邀訪聯絡窗口：\n請選擇想聯絡的主題，或直接打關鍵字。`,
          contacts.map(c => c.keyword));
        return;
      }
      if (current.press_contact) {
        await replyOrPush(replyToken, userId,
          `《${current.name}》的新聞聯絡人：\n${current.press_contact}`, eventQuickChips(current, { group }));
        return;
      }
      // 這場活動兩個都沒設定 → 往下退到全域技術窗口清單，比什麼都拿不到好。
    }
    await sendGlobalContactMenu(replyToken, userId);
    return;
  }

  // 媒體報名（批次 88，見 lib/registration.js）。固定程式回覆、不呼叫模型：報名入口答偏一次，
  // 就是少一位記者。
  if (metaIntent === 'session_code') {
    if (await handleSessionCodeIntent(replyToken, userId, text)) return;
    metaIntent = 'calendar'; // 剛才比中、現在讀不到（報名關了）：退回活動清單，不沉默
  }
  if (metaIntent === 'register') {
    await handleRegisterIntent(replyToken, userId, { group, staff });
    return;
  }

  const cards = buildCalendarCards(await getAllEventRows());

  if (metaIntent === 'switch') {
    // 真的解除綁定，不只是回一句提示：記者說「回首頁」之後打的下一句多半是新場次
    // 的名稱，留著舊綁定的話那句會先被當成對舊場次的提問。
    if (binding) await clearBinding(userId);
    // 回報的意見：這顆按鈕原本叫「換一場活動」，回覆也只提活動——但這個帳號能問的
    // 不只活動，也能問產業趨勢、工研院技術。回覆順手點出這兩個入口，不是只列活動
    // 清單，記者才看得出來「回首頁」是回到全部功能，不是單純換一場活動。
    await replyCalendarList(replyToken, userId, cards,
      { intro: '好的，已經回到首頁。\n\n請直接輸入想問的活動名稱，或從下面挑一場；也可以打「產業趨勢分析」「問技術與洽案」「近期工研院新聞」問其他問題。' });
    return;
  }

  // calendar：只列清單，不解除綁定——記者多半只是想看看有什麼，看完還會繼續問
  // 原本那場。真的要換，按下清單的按鈕（送出的就是完整活動名稱）會走
  // matchEventByName() 自動切過去，不需要他先「離開」再「進入」。
  await sendCalendarReply(replyToken, userId, cards, binding ? await getEventById(binding.event_id) : null);
}

// 「近期活動」那則回覆的唯一出口（批次 57）。原本只有 handleMetaIntent() 的 calendar
// 分支長這樣；抽出來是因為現在有三個呼叫端（固定規則命中、1 對 1 綁定中被 AI 判成
// calendar、群組綁定中被 AI 判成 calendar），三邊必須長得一模一樣——記者不該從
// 「怎麼問到的」看得出差別。
async function noteCalendarShown(targetId) {
  await setRecentTopic(targetId, 'calendar', { keepTurn: true });
}

export async function sendCalendarReply(replyToken, targetId, cards, currentEvent) {
  const suffix = isUsable(currentEvent)
    ? `\n\n（您目前在問的是《${currentEvent.name}》，直接發問就會回答這一場；想換場點下面的按鈕即可。）`
    : '';
  await replyCalendarList(replyToken, targetId, cards, { suffix });
  await noteCalendarShown(targetId);
}

// 「近期活動」清單的出口（批次 181，批次 182 起同時是「回首頁」）。送圖像卡（每一列點了就問那一場、底下是其他功能的按鈕，
// lib/router.js buildCalendarFlex()）；退回純文字＋最多 3 顆活動名稱按鈕的條件：
//   ・沒有任何場次（那句「目前沒有排定中的活動」本來就是文字）
//   ・Flex 送不出去（舊版 LINE、格式被拒）
// intro：接在清單前面的一小段話（回首頁）。suffix：清單後面的補充（正在問哪一場）。純文字版的順序跟以前一模一樣。
async function replyCalendarList(replyToken, targetId, cards, { intro = '', suffix = '' } = {}) {
  const note = suffix.replace(/^\s+/, '');
  // 批次 182：這張卡同時是「回首頁」——活動在上面、其他功能（技術與洽案、新聞、趨勢、邀訪窗口、找真人）在下面，
  // 記者一頁看完；群組也送卡（清單不經過模型、不需要引用原問題）。只有沒有任何場次時是一句文字。
  const card = buildCalendarFlex(cards, { notes: [note, CONTACT_MENU_TEXT_HINT], menuButtons: [BTN.tech, BTN.news, BTN.trend, BTN.contact, BTN.human] });
  if (card) {
    const flex = twFlex(card);
    flex.quickReply = quickReplyOf(CALENDAR_NAV_CHIPS);
    // 原始訊息不會自動過繁體防線（CLAUDE.md 第 1 條）：開場那段話自己轉；卡片上的字 twFlex() 已經轉過
    const messages = [...(intro ? [{ type: 'text', text: toTraditionalTW(intro) }] : []), flex];
    if (await replyOrPushMessages(replyToken, targetId, messages)) return;
  }
  await replyOrPush(replyToken, targetId,
    (intro ? intro + '\n\n' : '') + formatCalendarReply(cards) + suffix + CONTACT_MENU_TEXT_HINT,
    calendarQuickRepliesForReporter(cards));
}

// 沒有有效綁定時的自然語言處理（批次 3）：讓路由判斷這是查活動列表、問特定一場、
// 還是無關問題。路由失敗或判不出來，一律退回批次 2 原本的引導文案，不會卡住、
// 也不會誤觸問答。
//
// silentOnOther：群組的「免 @ 續問視窗」（見 handleGroupEvent）在用，判不出來要
// 問哪一場時，1 對 1 給引導文案是體貼，群組裡沒被直接 @ 又給同一句引導文案就是
// 插話——這種情況安靜比較安全，等真的被 @ 到再回。1 對 1 呼叫端不傳這個參數，
// 維持原本一定會給引導文案的行為。
//
// askMediaName：回報的意見——用打活動名稱軟綁定（這支）的記者從頭到尾沒被問過
// 媒體名稱，跟 #代碼 QR 掃碼綁定（有 ask_name 一次性擷取視窗）不一樣，後台的問答
// 分析永遠看到「（未填寫）」，沒辦法統計哪些媒體來過。群組不能問——一個群組裡有
// 多個不同媒體的人，「貴媒體名稱」這句話對群組沒有意義，group 呼叫端傳 false。
//
// remember（批次 28）：軟綁定命中、直接答一題時要不要開 1 對 1 的對話記憶（I 欄）。
// 群組傳 false——群組是照發問的人各記各的（speakerId → J 欄，批次 83，見 setGroupTurn()）。
export async function handleUnbound(replyToken, userId, text, { silentOnOther = false, askMediaName = true, remember = true, staff = false, speakerId = '' } = {}) {
  const rows = await getAllEventRows();
  const cards = buildCalendarCards(rows);
  // 上一則剛回答完的是不是產業趨勢／工研院技術題——沒有這個提示，記者接著打的
  // 追問（尤其是「太空」這種裸名詞）在 routeIntent() 眼裡跟純聊天沒兩樣，見
  // getRecentTopic() 開頭那段回報的截圖。讀的是 getBinding() 早就載入的那份 60 秒
  // 快取，不會多打一次 Sheets。
  const topicCtx = await recentTopicContext(userId);

  // 剛看完活動清單、接著點名清單上的某一場（批次 101）：「院士」原本被當成裸主題詞，
  // 回「產業趨勢還是工研院技術」——米亞明明剛剛才列出「院士授證典禮」。規則層先接，
  // 不等模型判斷。只有比中清單上的場次才接；比不中就照原流程。
  if (topicCtx.currentTopic === 'calendar') {
    const hit = matchShownEvents(cards, text);
    if (hit.length === 1) {
      const event = await getEventById(hit[0].id);
      if (isUsable(event)) {
        await upsertBinding(userId, event.id);
        const existingName = askMediaName ? await getStoredMediaName(userId) : '';
        setTrace({ intent: 'qa', event_ids: [event.id], confidence: 'high', context: 'pick', path: 'calendar_pick' });
        await answerQuestion(replyToken, userId, event, existingName, `${event.name}的重點資訊`, { memory: remember, speakerId });
        if (askMediaName && !existingName) await askMediaNameLater(userId, event);
        return;
      }
    } else if (hit.length > 1) {
      const names = hit.slice(0, 5).map(c => c.name);
      await replyOrPush(replyToken, userId,
        `清單裡有幾場跟「${String(text).trim()}」有關，您是想問哪一場？\n${names.map(n => '・' + n).join('\n')}`,
        names);
      return;
    }
  }
  // 記者只打日期（批次 184）：「11/3（二）的研討會」。那天剛好有一場（或多天活動的議程寫了那天）就直接答那一場，
  // 不叫記者再打全名；那天有好幾場才反問，一個都沒有就照原流程。訊息太長的（貼了整段文字）不攔。
  if (!silentOnOther && String(text).length <= 40 && parseAskedDates(text).length) {
    const dateHit = matchEventsByDate(rows, cards, text);
    if (dateHit.length === 1) {
      const event = await getEventById(dateHit[0].id);
      if (isUsable(event)) {
        await upsertBinding(userId, event.id);
        const existingName = askMediaName ? await getStoredMediaName(userId) : '';
        const { m, d } = parseAskedDates(text)[0];
        setTrace({ intent: 'qa', event_ids: [event.id], confidence: 'high', context: 'date', path: 'date_pick' });
        await answerQuestion(replyToken, userId, event, existingName, `${String(text).trim()}（請以 ${m}/${d} 當天的議程場次為主回答）`, { memory: remember, speakerId });
        if (askMediaName && !existingName) await askMediaNameLater(userId, event);
        return;
      }
    } else if (dateHit.length > 1) {
      const names = dateHit.slice(0, 5).map(c => c.name);
      await replyOrPush(replyToken, userId,
        `那天有幾場，您是想問哪一場？\n${names.map(n => '・' + n).join('\n')}`,
        names);
      return;
    }
  }
  // 整句只是在要完整新聞稿（選單「新聞稿全文」）：規則先接，不等模型（批次 115，見 FULL_TEXT_ASK_EXACT_RE）。
  // silentOnOther（群組裡沒被叫到）照舊不開口。
  if (!silentOnOther && isFullTextAsk(text) && await sendFullTextPicker(replyToken, userId, cards)) return;

  // groupChatter（批次 83）：群組裡沒被叫到的訊息，提醒路由「群組成員彼此也在聊天」——
  // silentOnOther 為 true 的情況正好就是這種（見 lib/router.js 的說明）。
  const { intent, event_ids, confidence, tech_keyword } = await routeIntent(text, cards, { ...topicCtx, groupChatter: silentOnOther });
  console.log(`[line] reporter route q="${text.slice(0, 60)}" → intent=${intent} event_ids=${JSON.stringify(event_ids)} confidence=${confidence} topic=${topicCtx.currentTopic || '-'}`);
  // 批次 195：路由結果記進 trace（qa_log／route_log 讀）。答題的分支各自再補「怎麼選到這場」(context)
  setTrace({ intent, event_ids: event_ids || [], confidence: confidence || '', path: intent, context: 'route' });

  if (intent === 'calendar') {
    await replyCalendarList(replyToken, userId, cards);
    await noteCalendarShown(userId);
    return;
  }

  if (intent === 'industry_trend') {
    // 不做軟綁定——這題跟任何一場活動都無關，沒有「場次」可以綁。
    await answerIndustryTrend(replyToken, userId, text);
    return;
  }

  // 批次 198：問工研院這個機構本身的一般事項（採訪怎麼申請、有幾個所…）。機構資料是空的、或沒有可回答這題的內容就往下走（兜底）。
  // 群組裡沒被叫到（silentOnOther）的不回：那是別人的聊天。
  if (intent === 'org_faq' && !silentOnOther && await answerOrgFaq(replyToken, userId, text)) return;

  if (intent === 'tech_query') {
    // 記者直接問「工研院在ＸＸ技術上有什麼進展」這種完整句子，不用先問一次要查
    // 什麼——但不能把整句原話直接丟給工研院官網的關鍵字搜尋：實測那邊接近精準
    // 比對，整句話（含「最近」「有什麼新聞」「嗎」這類語助詞）常常查不到任何
    // 結果，只有抽出來的核心關鍵字查得到（見 LINE-PLAN.md 批次 22 的說明）。
    // routeIntent() 判成 tech_query 時會順手抽一個關鍵字，優先用那個；抽不出來
    // （空字串）才退回整句原話，總比完全不查好。
    await answerNewsQuery(replyToken, userId, tech_keyword || text, { rawText: text });
    return;
  }

  if (intent === 'qa' && event_ids.length === 1 && confidence === 'high') {
    const event = await getEventById(event_ids[0]);
    if (isUsable(event)) {
      // 路由命中就順手軟綁定——下一題不用再重打一次活動名稱，也能重複利用
      // 6 小時 TTL 那套過期機制，不用另外維護一套「路由記憶」。
      await upsertBinding(userId, event.id);
      // 媒體名稱是跟著這個人走的（見 getStoredMediaName 的說明），不是這場才有——
      // 之前來問過別場、報過名字或按過略過的人，這裡沿用，不用再問一次。
      const existingName = askMediaName ? await getStoredMediaName(userId) : '';
      await answerQuestion(replyToken, userId, event, existingName, text, { memory: remember, speakerId });
      // 只在「這個人從沒被問過」時才順手問一次，而且不擋住剛剛的答案——用 push
      // 補問，記者不用先回答完媒體名稱才拿得到他真正想要的內容。
      if (askMediaName && !existingName) await askMediaNameLater(userId, event);
      return;
    }
  }

  // 要的是「某一場的完整新聞稿」，但沒講哪一場、目前也沒在問哪一場（批次 85）。以前掉到兜底
  // 「這句我不太確定該從哪邊幫您找答案」——其實我們很清楚他要什麼，只是不知道哪一場。
  // 反問一次，每一場一顆按鈕，按下去直接給那一場（見 FULL_TEXT_PICK_RE）。
  if (!silentOnOther && GROUP_FULL_TEXT_RE.test(text) && await sendFullTextPicker(replyToken, userId, cards, event_ids)) return;

  // 路由只剩一個候選、只是沒把握（批次 184）：問「您是想問這幾場的哪一場」卻只列一個選項，等於叫記者
  // 把剛剛打過的話再打一次。回報的截圖：記者問「11/2（二）的研討會」「11/3（二）的研討會」（眺望是一個活動、
  // 一連 8 天，議程在知識庫裡），米亞兩次都回「哪一場」＋同一個選項，記者只好整段活動名稱重打。
  // 只有一個候選時直接用那一場答——答案本身有知識庫把關（沒有就老實說沒有），比反問安全。
  if (intent === 'qa' && event_ids.length === 1) {
    const event = await getEventById(event_ids[0]);
    if (isUsable(event) && cards.some(c => c.id === event.id)) {
      await upsertBinding(userId, event.id);
      const existingName = askMediaName ? await getStoredMediaName(userId) : '';
      await answerQuestion(replyToken, userId, event, existingName, text, { memory: remember, speakerId });
      if (askMediaName && !existingName) await askMediaNameLater(userId, event);
      return;
    }
  }

  if (intent === 'qa' && event_ids.length > 0) {
    const names = event_ids.map(id => cards.find(c => c.id === id)?.name).filter(Boolean).slice(0, 3);
    if (names.length) {
      await replyOrPush(replyToken, userId,
        `您是想問這幾場的哪一場呢？\n${names.map(n => '・' + n).join('\n')}\n\n請直接打完整或部分活動名稱。`,
        names);
      return;
    }
  }

  // intent === 'other'，或 qa 但完全比對不到、或路由本身失敗。
  if (silentOnOther) return; // 群組裡沒被直接 @、又猜不到問題在問什麼 → 安靜，不要沒事跳出來說「不確定」

  // rememberMedia（批次 124）：招呼裡自報的媒體只在 1 對 1 記（群組裡一群人各是各的媒體，同 askMediaName），職員不記
  await sendFallbackGuide(replyToken, userId, text, { staff, rememberMedia: askMediaName && !staff });
}
// 任何 routeIntent() 判不出來的訊息最後都會走到這裡（1 對 1 的 handleUnbound()、
// 以及綁定中但連目前這場都接不上的情況）。
//
// ⚠️ 回報的截圖就是這句話造成的：記者問完產業趨勢、照著我們自己回覆裡的邀請打了
// 「太空」，收到的是「嗯～我沒抓到您想問哪一場活動耶」——他從頭到尾沒有在問活動。
// 舊文案把「猜不出來」一律講成「猜不出是哪一場活動」，等於每次猜錯都額外多答非所問
// 一次。這裡改成兩件事：
//   ① 措辭不再假設記者一定是在問活動（這個帳號有四條路，活動只是其中一條）
//   ② 看起來像主題詞的訊息，直接複誦回去給兩條真的走得通的路，不要叫記者自己猜
// 話題記憶（getRecentTopic）是第一道防線，但它有 10 分鐘 TTL、也可能是記者一進來
// 就直接打一個詞——這支是那道防線之外的第二層，兩層都不依賴對方。
// 固定兜底文案——智慧兜底（composeFallbackReply）組不出來時的保底。這份永遠不會
// 出錯、也永遠不會講錯話，是這條路徑的安全底線，不要因為有了智慧兜底就拿掉。
const FALLBACK_GUIDE_TEXT = [
  '這句我手上沒有對得上的資料，我先把能查的幾條路給您 🙂 這幾件事我都能查：',
  '・某一場記者會的內容 → 直接打活動名稱，或問我「最近有哪些活動」',
  '・產業趨勢 → 打「產業趨勢分析」，或直接問我某個領域的趨勢',
  '・工研院的技術 → 打「工研院」加技術名稱，例如「工研院 太空」',
  '・想找採訪窗口 → 打「媒體邀訪需求」'
].join('\n');

// ── 智慧兜底（批次 28）───────────────────────────────────────────────────
// 回報的意見：「回答不要答非所問」「希望能回答各種問題」。批次 26／27 兩次回報其實
// 都指向同一件事——記者問了一句我們四條資料來源都對不上的話，收到的是一份**跟他
// 那句話完全無關的功能選單**。選單本身沒寫錯，但對「請問可以申請採訪證嗎」「你們
// 上次那個發表會在哪裡辦」這種問句來說，貼一份四條路的清單就是答非所問：它沒有
// 表現出「我聽懂你在問什麼」，只是把說明書再念一次。
//
// 這支用一次 Haiku 呼叫，讓米亞針對「記者這一句」講一段真的貼題的話：先讓他知道
// 我聽懂了、老實說這個我這邊查不到，再指到真的走得通的那一條路。
//
// ⚠️ 這支**不回答問題本身**，這是它跟「讓 AI 自由發揮」的根本差別，也是它敢上線的
// 唯一理由：這個帳號掛著主辦單位名義、記者可能直接截圖引用，沒有資料來源就生成
// 事實內容是這整份規格從第一天就禁止的事（LINE-PLAN.md 第 3 節）。system prompt
// 把「不要提供任何事實內容」寫成最硬的一條，輸出再過一次長度／格式守門，出任何
// 差錯都退回上面那份固定文案。
//
// 成本只發生在兜底這條路（四條路都對不上才會走到），不是每則提問都多一次呼叫。
const FALLBACK_MAX_LEN = 300;

async function composeFallbackReply(text) {
  const question = sanitize(text, 300);
  if (!question) return '';
  const systemPrompt = [
    '你是工研院 LINE 官方帳號的 AI 新聞助理，名字叫「米亞」，現在的角色是「兜底引導員」。',
    '記者剛剛傳來一句話，我們四種資料來源（某一場記者會的內容、IEK 產業情報網的產業趨勢、工研院官網新聞中心的技術報導、媒體邀訪窗口名單）都比對不到可以回答它的資料。',
    '',
    '你這次的任務**不是回答那個問題**，而是：',
    '① 用一句話讓記者知道你聽懂了他想問什麼（用他自己的話複述，不要照抄整句）。',
    '② 講清楚這個超出這個帳號查得到的範圍（用「這個不在我手上的資料範圍」這類像在講自己角色界線的說法），不要道歉、不要連說兩次沒有。',
    '③ 從上面四條路裡挑出**最接近**他這個問題的一到兩條，具體告訴他該打什麼字。真的一條都不沾邊（例如問天氣、閒聊、數學題），就直接說這裡負責工研院的活動、產業趨勢、技術與聯絡窗口（媒體、一般民眾、企業都可以問），並簡短點出這四條路，不要硬拗成某一條。',
    '',
    '特別注意（批次 207，記者回報「鬼打牆」：問處長是誰，被指去官網；追問能不能幫忙查，又被指去官網）：',
    '- 問的是人事、組織、職稱、內部單位（例如「某某處處長是誰」）：說這類資料我這邊沒有收錄，然後直接講「要不要請同仁回覆您」，讓他打「找真人」。**不要叫他自己去官網查**，也不要拿「媒體邀訪窗口」搪塞——邀訪窗口只有在他想採訪、想聯絡人的時候才提。',
    '- 問「你能不能幫我去官網／上網查」：老實說我能查的是官網新聞中心的技術報導（打「工研院」加技術名稱）；其他官網頁面我查不到，這時一樣引導找真人，不要再叫他自己去官網，那等於把人推回原點。',
    '- 米亞服務的對象是媒體、一般民眾、企業，不要把對方當成一定是記者。',
    '',
    '絕對禁止（這幾條比上面的任務更優先）：',
    '- 不要提供任何事實內容：不要講數字、日期、人名、地點、技術細節、活動內容、聯絡方式，一個字都不要。你手上沒有任何資料，講出來的都是編的。',
    '- 不要假裝查過、不要說「根據我查到的」。',
    '- 不要承諾你做不到的事：不能說幫忙轉接、稍後回覆、代為查詢、幫他問同事。',
    '- 不要重複貼整份功能選單當作回答（那正是這次要修掉的答非所問）。',
    '- 不要用 Markdown 語法（LINE 不會渲染）。',
    '',
    '格式：3 行以內，總長度不超過 120 個字。不要加結尾警語（這則沒有引用任何資料，不需要）。',
    TONE_RULE
  ].join('\n');

  const reply = String(await askAnthropic(systemPrompt, question) || '').trim();
  // 守門：askAnthropic() 失敗時回的是它自己那幾句「抱歉，目前無法取得回應」，那句話
  // 拿來當兜底比固定文案還糟（記者會以為系統壞了，其實只是沒對上資料）；太長、或
  // 混進 Markdown 的輸出也一律不要，退回固定文案。
  if (!reply) return '';
  if (reply.length > FALLBACK_MAX_LEN) return '';
  if (/抱歉，目前無法取得回應|系統目前無法回答|無法取得回應/.test(reply)) return '';
  // 批次 134：模型拒答時 askAnthropic() 回的是「這一題我這邊沒辦法回答…」那句固定句。兜底引導的任務是「讓記者知道該打什麼字」，
  // 拿一句拒答當引導比失敗訊息更糟（記者以為自己問了不該問的東西），一樣退回固定文案。
  if (isRefusalReply(reply)) return '';
  // 批次 32 起不用在這裡擋 Markdown：askAnthropic() 的出口已經統一清過一次
  // （見 stripMarkdownForLine()），四條問答路線都受惠，不需要兜底自己再擋一次。
  return reply;
}

// staff（職員模式借道這條路時，見 handleStaffMessage 結尾）：底下的按鈕要換成職員
// 那組，並且補一句「這裡是職員模式」——同仁在職員模式裡拿到一整排記者按鈕會以為
// 自己被踢出去了。職員那組是「使用說明」＋「職員選單」（批次 125，見 lib/line-runtime.js staffChips()）：
// 尾巴那句叫他打「使用說明」，按鈕就給那一顆。
async function sendFallbackGuide(replyToken, targetId, text, { staff = false, rememberMedia = false } = {}) {
  const chips = staff ? staffChips('使用說明') : HOME_MENU;
  // 批次 81：每一條兜底都要留一條通往真人的路（世新事件的教訓：AI 答不出來又找不到人）。
  // 寫死在程式裡接在最後，不交給模型——兜底那支本來就禁止模型講聯絡方式。
  const staffTail = staff ? '\n\n（您在職員模式，打「使用說明」可以看內部功能。）' : '';
  const deadEndTail = staff ? staffTail : '\n\n（想直接找人，打「找真人」。）';

  // 天氣／告白／問個性這種閒聊：不呼叫 Haiku，直接送寫死的俏皮話（見上方
  // CHITCHAT_FIXED_REPLIES 的說明）。放在 looksLikeBareTopic 之前，因為裸主題詞判斷
  // 同樣會誤收「天氣」兩個字。
  // 收尾語：記者端早在 detectMetaIntent() 就攔下了，會走到這裡的是職員模式借道
  // （職員那邊不經過 handleMetaIntent() 的這個分支）。
  const courtesy = detectCourtesy(text);
  if (courtesy) {
    setTrace({ path: 'fallback:courtesy' }); // 批次 195：route_log 看得出兜底走了哪一條
    await replyOrPush(replyToken, targetId, COURTESY_REPLIES[courtesy] + staffTail, chips);
    return;
  }
  const chitchat = detectChitchat(text);
  if (chitchat) {
    setTrace({ path: 'fallback:chitchat' });
    // 招呼裡自報了媒體（「你好，我是聯合報記者」，批次 124）：記下來、招呼語帶上稱呼。之後問第一題就不會再
    // 補問「方便留個貴媒體的名稱嗎」（askMediaNameLater() 看的就是這一欄），這個人的問答也算得進服務媒體家數。
    const media = chitchat === 'greet' && rememberMedia && !isGroupTarget(targetId) ? mediaFromGreeting(text) : '';
    if (media) await rememberMediaName(targetId, sanitize(media, 40));
    await replyOrPush(replyToken, targetId, (media ? media + CHITCHAT_FIXED_REPLIES.greet : CHITCHAT_FIXED_REPLIES[chitchat]) + staffTail, chips);
    return;
  }

  if (looksLikeBareTopic(text)) {
    setTrace({ path: 'fallback:bare_topic' });
    const kw = String(text).trim();
    await replyOrPush(replyToken, targetId,
      `「${kw}」我可以從兩個方向幫您找 🙂\n・整體產業趨勢（IEK 產業情報網的免費焦點）\n・工研院自己在這方面的技術與發表\n想看哪一種？點下面的按鈕就可以。`,
      [
        { label: `${kw}的產業趨勢`, text: `${kw}產業趨勢` },
        { label: `工研院的${kw}技術`, text: techPickText({ keyword: kw }) },
        ...(staff ? staffChips('使用說明') : [BTN.home, BTN.human])
      ]);
    return;
  }

  // 先試著用米亞的口吻，針對記者「這一句」講一段真的貼題的話（見
  // composeFallbackReply()）；組不出來就退回下面這份固定文案。
  const smart = await composeFallbackReply(text);
  setTrace({ path: smart ? 'fallback:compose' : 'fallback:fixed' });
  await replyOrPush(replyToken, targetId, (smart || FALLBACK_GUIDE_TEXT) + deadEndTail, chips);
}
async function logQa(event, mediaName, question, reply, extra = {}) {
  if (!process.env.GOOGLE_SPREADSHEET_ID) return;
  markQaLogged(); // 這一題進 qa_log 了，就不另外寫 route_log（同一題不兩邊都記）
  try {
    const timestamp = new Date().toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' });
    await ensureQaLogHeader(); // J1:Q1 沒有表頭就補上（失敗只記 log，不擋寫入）
    // H 欄 source=line，G 欄（刪除旗標）補空字串佔位——跟 api/chat.js 用同一張表、
    // 同一個欄位順序，兩邊沒對齊的話後台會把資料判成已刪除。
    // I 欄（記者姓名）LINE 不填，J～Q 是批次 195 的決策紀錄（lib/route-trace.js qaExtraCells()）。
    await appendRows('qa_log!A:Q', [[
      timestamp, event.id, event.name, mediaName || '（未填寫）',
      sanitize(question, 2000), reply, '', 'line', '',
      ...qaExtraCells(extra)
    ]]);
    console.log(`[line] qa_log 寫入成功 event=${event.id}`);
  } catch (e) {
    console.error('LINE qa_log 寫入失敗:', e.message);
  }
}
