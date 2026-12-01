// LINE 自然語言意圖路由（批次 3）——沒有 #代碼綁定時，讓記者直接打活動名稱、
// 或問「最近有哪些活動」也能得到回應，不用先知道任何代碼。
//
// 一次 Haiku 呼叫同時判斷「這是查活動列表、問特定活動、還是其他」與「是哪一場」，
// 不額外多打一次 API。輸入只給行事曆摘要（id/名稱/日期/類型/有無資料），不給知識庫
// 全文——場次上看幾百場也就一兩萬 token，比對「上個月那場醫療的」這種模糊指涉也比
// 精準比對字串更準。不要為了「跨場次檢索」就想裝向量資料庫，場次規模用不到。

import { reportAiFailure } from './ai-alert.js';
import { kbHasContent } from './kb-template.js';
import { logAiUsage } from './ai-usage.js';
import { isBusinessEvent } from './audience.js';
import { isRefusal, logRefusal } from './ai-refusal.js';
import { toTraditionalTW } from './zh-tw.js';

// 批次 120：Haiku 4.5 → Haiku 5.5
const ROUTER_MODEL = 'claude-haiku-5-5';

// events 表 F 欄有兩種既有格式：手動填的 "2026-07-08"，跟沒填日期時系統寫入的
// "2026/6/18 下午11:06:04"（建立時間戳記）。跟 api/event-page.js、public/index.html
// 的日期解析用同一套規則，三邊對日期的認定才會一致。
function parseEventDate(raw) {
  if (!raw) return null;
  const m = String(raw).trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (!m) return null;
  const dt = new Date(+m[1], +m[2] - 1, +m[3]);
  return isNaN(dt.getTime()) ? null : dt;
}
function toISODate(d) {
  return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '';
}
// 台灣的「今天」（不是伺服器的今天）。Vercel 跑在 UTC，原本的 `setHours(0,0,0,0)` 讓台灣
// 00:00–08:00 的「今天」變成昨天：昨天辦完的活動凌晨還掛在「近期活動」、不在「最近辦過」
// （批次 103）。回傳的是「伺服器時區的當天 0 點」，跟 parseEventDate() 同一種表示法，兩邊才比得起來。
function startOfToday() {
  const [y, m, d] = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }).split('-').map(Number);
  return new Date(y, m - 1, d);
}

// rows：api/line.js 的 getAllEventRows() 回傳的原始列（events!A2:O）。
export function buildAllCalendarCards(rows) {
  return (rows || [])
    .filter(r => r[0] && r[1])
    .map(r => ({
      id: r[0], name: r[1], status: r[4] || 'active',
      date: parseEventDate(r[5]), event_type: r[13] || '',
      // 批次 76：F 欄是「建立時間戳記」（沒填日期時系統寫的，後面帶著時間）就標記起來，
      // 顯示時寫「日期未定」。date 本身刻意不清掉——排序與「過期就不列」的篩選沿用舊行為，
      // 不然一批早就沒人管的舊活動會以「日期未定」的身分回到記者的近期清單。
      date_tbd: /^\d{4}[-/]\d{1,2}[-/]\d{1,2}\s+\S/.test(String(r[5] || '').trim()),
      // 批次 117：範本沒動過不算有資料（跟發布閘門同一套，見 lib/kb-template.js）。以前「有字就算」，
      // 只有範本的舊場次在清單上標「可問答」、按鈕也列它，點了只會得到「這部分我沒有資料」。
      has_kb: kbHasContent(r[3])
    }));
}

// 記者版：draft／archived 一律不出現在這裡——跟 isUsable() 同一條規則，統一窗口讀
// 「所有場次」時，草稿與下架的場次不能被路由到、也不能出現在「最近有哪些活動」的清單裡。
// ⚠️ 職員模式（api/line.js 的 handleStaffMessage）不能用這支，要用上面的
// buildAllCalendarCards()——職員問得到 draft／archived，候選清單裡卻沒有那些場次的
// id，路由回傳的 id 會被 routeStaffIntent() 自己的白名單過濾掉，變成「查得到內容、
// 卻永遠比對不到活動」的怪 bug（批次 4 開發時真的踩到這個）。
//
// 企業場（批次 118，見 lib/audience.js）也不在這裡：米亞的清單是給記者看的，客戶參訪的活動名稱常常就是
// 客戶的名字。企業場的與會者拿活動頁網址或 #代碼直接接上那一場，不靠清單與路由。
export function buildCalendarCards(rows) {
  return buildAllCalendarCards(rows).filter(c => c.status !== 'draft' && c.status !== 'archived' && !isBusinessEvent(c));
}

// 綁定中的路由用（批次 118）：記者版清單，但「目前綁定的這一場」一定在。企業場不在記者的清單裡，可是
// 已經用 #代碼接上企業場的人，路由要知道他正在問哪一場——routeIntent() 的 currentEventId 提示是從清單裡
// 找那一場的名字，找不到就整塊不給，「那授權條件呢」這種續問就會被判去產業趨勢或官網查詢。
export function buildCalendarCardsFor(rows, currentEventId) {
  const cards = buildCalendarCards(rows);
  if (!currentEventId || cards.some(c => c.id === currentEventId)) return cards;
  const own = buildAllCalendarCards(rows).find(c => c.id === currentEventId && c.status !== 'draft' && c.status !== 'archived');
  return own ? [...cards, own] : cards;
}

const VALID_INTENTS = ['calendar', 'qa', 'industry_trend', 'tech_query', 'org_faq', 'other'];

// ── 話題續問提示（批次 24 建立，批次 58 加寬）──────────────────────────────
// ⚠️ 批次 24 的版本只列了兩種「接續」的形狀：裸名詞（太空、半導體）跟「那ＸＸ呢」。
// 回報的截圖打破了這個假設——記者按「產業趨勢分析」拿到 IEK 兩則摘要（一則歐盟晶片
// 法案、一則人型機器人）之後，打的是「有談機器人發展的嗎」。那是一句完整的問句，
// 兩種形狀都不符合，於是這塊提示等於沒有生效，判斷權回到 currentEventId 那塊，
// 記者收到的是目前綁定那場活動的議程表。
//
// 真正的教訓不是「再多列一種形狀」——形狀列不完（「有沒有講到 AI 晶片」「那篇在講
// 什麼」「連結給我」「還有別的嗎」都是同一件事）。改成講**判準**：接續的定義是
// 「問的是我剛剛給他的那份資料」，而不是句子長什麼樣；反過來要明確列出「什麼情況
// 才算真的跳開話題」（指名了某一場、用了「這場／這次」這種指稱詞、或明顯無關），
// 讓模型有一份收斂的否定清單可用，不是憑感覺在兩塊提示之間選一塊。
//
// 這跟 api/line.js looksLikeBareTopic() 的「挑字原則」是同一種思路：不要維護一份
// 列不完的正面清單，要找出那個真正分得開兩邊的判準。
const TOPIC_HINTS = {
  industry_trend: [
    '上一則我剛回答完的是「產業趨勢」的問題（資料來源是 IEK 產業情報網的免費焦點清單）。',
    '這則訊息只要是在接著問那份資料裡的東西，就判成 "industry_trend"，即使目前有綁定活動也一樣。',
    '⚠️ 「接著問」不是只有「只丟一個產業或技術名詞」（太空、半導體、光通訊）跟「那ＸＸ呢」這兩種形狀。記者更常用的是**一句沒有指名任何活動的完整問句**，例如「有談機器人發展的嗎」「有沒有講到 AI 晶片」「那篇在講什麼」「還有別的嗎」「連結給我」——這種句子讀起來很像在問某一場活動的內容，但記者問的其實是我剛剛給他的那份趨勢資料。判準是「他問的是不是我剛剛講過的東西」，不是「這句話長什麼樣」。',
    '只有這三種情況才照前面的規則判成 "qa"／"tech_query"／"other"：① 訊息裡出現了活動清單中某一場的名稱或明確線索；② 訊息用了「這場」「這次」「本次」「現場」「會場」這類明確指著某一場活動的說法；③ 訊息明確提到「工研院」自己的技術，或明顯在聊完全無關的事。除此之外一律當成接著問趨勢。'
  ].join('\n'),
  tech_query: [
    '上一則我剛回答完的是「工研院自己在某項技術上的研發成果」的問題（資料來源是工研院官網新聞中心）。',
    '這則訊息只要是在接著問那份資料裡的東西，就判成 "tech_query"（並把那個技術名詞填進 tech_keyword），即使訊息裡沒有再提到「工研院」、即使目前有綁定活動也一樣。',
    '⚠️ 「接著問」不是只有「只丟一個技術名詞」跟「那ＸＸ呢」這兩種形狀。記者更常用的是**一句沒有指名任何活動的完整問句**，例如「有談到量產時程嗎」「有沒有別的應用」「那篇在講什麼」——這種句子讀起來很像在問某一場活動的內容，但記者問的其實是我剛剛給他的那份報導資料。判準是「他問的是不是我剛剛講過的東西」，不是「這句話長什麼樣」。',
    '只有這三種情況才照前面的規則判成 "qa"／"industry_trend"／"other"：① 訊息裡出現了活動清單中某一場的名稱或明確線索；② 訊息用了「這場」「這次」「本次」「現場」「會場」這類明確指著某一場活動的說法；③ 訊息明確在問整體產業／市場趨勢，或明顯在聊完全無關的事。除此之外一律當成接著問工研院技術。'
  ].join('\n')
};

// 上一則實際答出去的內容（節錄）。有了這段，「他問的是不是我剛剛講過的東西」這個
// 判準才真的可執行——否則那句話只是要求模型憑空猜。回報的案例就靠這段收斂：
// 「機器人」三個字剛剛就在自己的答案裡（那則人型機器人的摘要），不用猜。
//
// ⚠️ 只放「我們的答案」，不放「記者上一則的問題」——群組裡上一則的問題可能是別人
// 打的（api/line.js getRecentTurn() 開頭那段警告），我們自己的答案沒有這個問題。
// 節錄本身在 api/line.js 那端就已經截過長度（TURN_A_MAX），這裡不再截第二次。
function recentAnswerHint(recentTopicAnswer) {
  const excerpt = String(recentTopicAnswer || '').trim();
  if (!excerpt) return '';
  return `\n以下是我上一則實際回答的內容（節錄）。這則訊息提到的東西如果在下面出現過（某個產業、某項技術、某一篇的標題），那幾乎一定就是在追問同一件事，不要判成活動問答：\n「${excerpt}」`;
}

// 回傳 { intent, event_ids, confidence }。任何失敗（沒 API key、Anthropic 出錯、
// JSON 解析不出來）一律退回 { intent: 'other', event_ids: [], confidence: 'low' }——
// 路由失敗不該讓記者卡住，呼叫端看到 'other' 會走安全的引導文案，不會誤觸問答。
//
// currentEventId（批次 16）：呼叫端目前綁定／軟綁定的場次，選填。這支本身沒有
// 對話記憶，一次只看單一句話 + 行事曆清單——「那合作廠商有哪些」這種依賴上一句
// 才聽得懂的合法續問，跟「友信你覺得呢」這種純聊天，在它眼裡是同一種「看不出跟
// 哪場活動有關」，一律會判成 other。給它「目前正在聊哪一場」這個提示之後，才分得
// 出「像是在延續這場的討論」跟「真的無關」的差別。
//
// 這是批次 14 群組續問視窗留下的坑：當時想直接拿 intent==='other' 當安靜門檻，
// 驗證後發現會連合法續問一起擋掉，只好先只做「明確 @ 別人」這個較窄的子集
// （見 LINE-PLAN.md 批次 14）。這個提示補上之後，呼叫端才能安全地把「其餘的
// other」也當安靜門檻用——見 api/line.js handleGroupMessage() 的說明。
//
// currentTopic（'industry_trend' | 'tech_query'，選填）：上一則我們剛回答完的是
// 哪一類「跟活動無關」的問題。currentEventId 只解決了「活動題」的續問，產業趨勢／
// 工研院技術這兩條路答完完全不留痕跡——實際回報的截圖就是這個洞：記者問產業趨勢，
// 拿到答案（結尾還主動寫著「有更具體的技術領域，如衛星通訊、太空科技等，歡迎再
// 提問」），照著打了「太空」兩個字，這支看到的是一個沒有任何活動線索的裸名詞，
// 判成 other，記者收到的是「嗯～我沒抓到您想問哪一場活動耶」——他從頭到尾沒在問
// 活動，這句兜底本身就是答非所問。給了這個提示，「太空」才接得回上一輪的話題。
//
// recentTopicAnswer（批次 58，選填）：上一則我們**實際答出去的內容**（節錄）。
// currentTopic 只帶得動一個分類標籤，而標籤解決不了這次回報的截圖：記者按了
// 「產業趨勢分析」，拿到 IEK 兩則摘要（其中一則是人型機器人），接著打
// 「有談機器人發展的嗎」——這句話既不是裸名詞、也不是「那ＸＸ呢」，光看標籤沒有
// 任何依據判斷「機器人」是指剛剛那則摘要，於是被 currentEventId 那塊提示拉回目前
// 綁定的那場活動，記者拿到的是那場的議程表。給了這段節錄，模型才看得到「機器人」
// 這三個字剛剛就在自己的答案裡，判斷從「猜語氣」變成「比對內容」。
//
// groupChatter（批次 83，選填）：這則是群組裡**沒有 @ 我、也沒用「米亞」叫我**的訊息
// （續問視窗內、通過了字面守門）。上面 currentEventId 那塊提示要模型「看起來像在延續
// 這場的討論就判 qa」——在 1 對 1 那是對的，在群組裡會把成員彼此的問句也算進去：
// 綁定著一場記者會時，有人問同事「你明天幾點到？」，「幾點」看起來就像在問活動時間，
// 米亞跳出來回「活動 14:00 開始」，正是群組最怕的插話。這塊提示讓模型知道「群組裡的
// 人也在互相講話」，問其他成員私事或行程的判 other（呼叫端看到 other 就安靜）。
// 被 @ 到時呼叫端不會帶這個旗標——明確叫了就一定回。
export const GROUP_CHATTER_HINT = '⚠️ 這則訊息來自多人的 LINE 群組，而且傳訊息的人沒有 @ 我、也沒有用「米亞」叫我——群組成員彼此之間也在聊天。只有訊息明顯是在問記者會或活動資料、產業趨勢、工研院技術的時候，才判 qa／calendar／industry_trend／tech_query；像是在問群組裡其他人的私事、行程或安排（例如「你明天幾點到？」「你到了嗎？」「我們幾點集合？」「你有拿到資料嗎？」「晚點一起吃飯？」），一律判 "other"，即使它剛好提到時間、地點或資料。拿不準的時候判 "other"。';

export async function routeIntent(userText, cards, { currentEventId, currentTopic, recentTopicAnswer, groupChatter = false } = {}) {
  const fallback = { intent: 'other', event_ids: [], confidence: 'low', tech_keyword: '' };
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey || !cards.length) return fallback;

  const list = cards
    .slice()
    .sort((a, b) => (b.date?.getTime() || 0) - (a.date?.getTime() || 0))
    .slice(0, 200) // 規模防線：實務上遠遠用不到，見 LINE-PLAN.md 坑 7 的規模討論
    .map(c => `${c.id}｜${c.name}｜${c.date && !c.date_tbd ? toISODate(c.date) : '未排定'}｜${c.event_type || '—'}｜${c.has_kb ? '有資料' : '僅基本資料'}`)
    .join('\n');

  const systemPrompt = `你是記者會 LINE 問答系統的意圖判斷器。根據記者傳來的訊息，判斷屬於哪一種意圖，只回傳 JSON，不要有任何其他文字或說明。

意圖六選一：
- "calendar"：問活動列表、時程，例如「最近有哪些活動」「這個月有記者會嗎」「工研院最近都沒活動嗎」——不是問特定一場的內容，也**不是**問新聞稿（問新聞稿是 "tech_query"，見下面）
- "qa"：在問某一場特定活動的內容，訊息裡有線索（活動全名、部分名稱、關鍵字、大約時間）指向下面清單中的某一場或幾場
- "industry_trend"：問整體產業趨勢、市場現況，不是在問工研院自己做過的技術或研發成果，例如「半導體最近有什麼趨勢」「AI 晶片產業現況如何」「機器人市場現在怎麼樣」——問的是外部市場、產業走向，不是特定機構的研發內容
- "tech_query"：問句裡明確提到「工研院」，問的是工研院自己在某項技術上的研發成果、進展、發表會、產品，例如「工研院在機器人技術上有什麼進展」「工研院有沒有做半導體封裝」「工研院最近的 AI 技術」——重點是問句本身點名工研院這個機構；訊息裡沒提到工研院、只是單純問某個技術或產業的趨勢／現況，就判成 "industry_trend"，不要用猜的。**問「工研院最近發了哪些新聞／新聞稿」這種不指定技術領域的問題也算 "tech_query"**（資料來源同樣是工研院官網新聞中心），這時候 tech_keyword 就留空字串，不要硬湊一個關鍵字——⚠️ 特別注意「最近工研院有哪些新聞」這種句子，它跟 "calendar" 的「最近有哪些活動」句型幾乎一樣，但問的是新聞稿、不是記者會場次，兩者資料來源完全不同，不要判成 "calendar"
- "org_faq"：問工研院這個機構本身的一般事項，不是某一場活動的內容，也不是產業趨勢或某項技術的研發成果，例如「怎麼申請採訪」「想參訪工研院要找誰」「技術授權要洽哪個單位」「工研院有幾個研究所」「工研院是什麼時候成立的」——問的是機構的一般資訊與對外流程（活動清單裡找不到對應的一場，問句也沒有指向某項技術）
- "other"：閒聊、打招呼、政治或立場評論、與活動、產業趨勢、工研院技術都完全無關的問題、或訊息意義不明

判成 "tech_query" 時，另外從問句裡抽出一個簡短的技術關鍵字（例如「半導體」「機器人」「AI 晶片封裝」，2-6 個字，去掉「最近」「工研院」「有什麼」「新聞」「嗎」「呢」這類語助詞與泛稱），填進 "tech_keyword" 欄位——這個關鍵字會直接拿去查工研院官網的關鍵字搜尋，那邊是接近精準比對的搜尋，整句話（含語助詞、疑問句尾）常常查不到東西，只有抽出來的核心關鍵字查得到；問句裡沒有明確的技術或主題名詞時（例如「工研院最近在幹嘛」「工研院在忙什麼」），tech_keyword 留空字串，不要把整句話或口語片段填進去；其他意圖不需要這個欄位，留空字串即可。

以下是目前可查詢的活動清單（id｜名稱｜日期｜類型｜資料狀態），由新到舊：
${list}

只回傳這個格式的 JSON：
{"intent":"calendar|qa|industry_trend|tech_query|org_faq|other","event_ids":["符合的活動 id，qa 才需要，從清單裡的 id 挑，最多 3 個，信心不足就多列幾個"],"tech_keyword":"tech_query 才需要，從問句抽出的簡短技術關鍵字","confidence":"high|low"}`;

  // currentEventId 的提示刻意不塞進上面那份 systemPrompt——那份逐 byte 穩定才吃
  // 得到下面的 ephemeral cache，這段因人而異，混進同一個快取區塊只會讓每個使用者
  // 的綁定狀態互相打散快取。獨立成第二個不快取的 system 區塊，大檔案（行事曆清單）
  // 的快取命中率不受影響，只多這一小段的 token 成本。
  const system = [{ type: 'text', text: systemPrompt, cache_control: { type: 'ephemeral' } }];
  const currentEvent = currentEventId ? cards.find(c => c.id === currentEventId) : null;
  // 下面還會不會再推一塊話題提示——要先知道，這塊活動提示才講得出「跟那塊衝突時
  // 以那塊為準」。理由見那塊的說明（批次 58）。
  // hasOwnProperty 而不是 `!!TOPIC_HINTS[currentTopic]`：currentTopic 萬一是
  // 'constructor'／'toString' 這種原型上的名字，後者會是 truthy，然後把一個 function
  // 當成提示文字推進 system 陣列。目前的來源（getRecentTopic）有白名單擋著，但這支
  // 是匯出的公開介面，不該假設呼叫端都先過濾過。
  const hasTopicHint = Object.prototype.hasOwnProperty.call(TOPIC_HINTS, currentTopic);
  if (currentEvent) {
    system.push({
      type: 'text',
      text: `目前這個對話正在問的是「${currentEvent.name}」這一場。訊息如果沒有明確指向清單中的其他場次，但看起來像是在延續、追問這場活動的內容（即使沒有再提到活動名稱），請判成 "qa"，event_ids 填這一場的 id；如果訊息是在問整體產業趨勢、市場現況（不是這場活動本身的內容），請判成 "industry_trend"；如果訊息明確提到「工研院」、問的是工研院自己某項技術的研發成果（不是這場活動本身的內容），請判成 "tech_query"——這兩種都不要因為目前有綁定就硬塞成 "qa"；只有訊息明顯在聊完全無關的事、打招呼，才判為 "other"。${
        // ⚠️ 批次 58：這塊跟下面的話題提示對同一句話會給出相反的答案（這塊要判 qa、
        // 那塊要判 industry_trend／tech_query），原本只靠「話題那塊排在後面、是模型
        // 看到的最新指示」來決勝負——那是位置上的暗示，不是講出來的規則，實測就是
        // 輸給了這塊（回報的截圖：「有談機器人發展的嗎」被拉回目前綁定的那場活動）。
        // 把勝負規則直接寫進這塊，不要再讓兩段話默默互相矛盾。
        hasTopicHint
          ? '\n⚠️ 下一段會告訴你「上一則我剛回答完的是什麼」。那段講的是**剛剛真的發生過的事**，比這段「這個對話大方向在問哪一場」更貼近當下；兩段對同一句話給出不同答案時，一律以那段為準，不要因為目前有綁定活動就把追問硬拉回這一場。'
          : ''
      }`
    });
  }

  // 話題續問提示。刻意排在 currentEventId 那塊「後面」——兩塊提示對「一個沒有其他
  // 線索的裸名詞」會給出不同答案（那塊要判 qa、這塊要判 industry_trend／
  // tech_query），放在最後一塊才是模型看到的最新一條指示，而且這裡描述的是「上一則
  // 我剛回答完什麼」，本來就比「這個對話大方向在問哪一場」更貼近當下。
  // ⚠️ 批次 58 起「排在後面」不再是唯一的決勝依據——上面那塊會明講「跟這塊衝突時
  // 以這塊為準」。位置只是暗示，實測會輸；規則要寫出來。
  // 同樣不進上面那份吃 ephemeral cache 的 systemPrompt：這段因人而異，混進同一個
  // 快取區塊只會讓每個使用者的狀態互相打散快取（理由同 currentEventId 那段）。
  if (hasTopicHint) {
    system.push({ type: 'text', text: TOPIC_HINTS[currentTopic] + recentAnswerHint(recentTopicAnswer) });
  }

  if (groupChatter) system.push({ type: 'text', text: GROUP_CHATTER_HINT });

  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      // ⚠️ 逾時是必要的，不是保險（批次 57）：這支跑在每一則訊息的最前面，卡住的話
      // 後面的答題根本輪不到，而 Vercel 60 秒一到整支 function 直接消失——記者收到的
      // 不是「路由失敗」而是**完全沒有回應**。有了 signal，逾時會走進下面的 catch，
      // 退回 { intent:'other' }，呼叫端至少給得出引導文案。
      // 15 秒：這是一題 200 tokens 的分類題，Haiku 正常一兩秒就回來，超過 15 秒代表
      // 上游真的有事，再等下去只是把整個 60 秒預算燒在最不值錢的那一段。
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        model: ROUTER_MODEL,
        // 批次 120：Haiku 5.5 預設開 adaptive thinking，會吃掉這 200 tokens 的上限、還多等幾秒，分類題不需要，明確關掉
        thinking: { type: 'disabled' },
        max_tokens: 200,
        system,
        messages: [{ role: 'user', content: String(userText || '').slice(0, 500) }]
      })
    });
    const data = await response.json();
    logAiUsage('LINE 判斷問題類型', ROUTER_MODEL, data.usage); // 批次 117
    if (!response.ok) {
      // 批次 85：路由是每一則訊息最先呼叫 AI 的地方，金鑰一失效這裡最先知道（見 lib/ai-alert.js）
      await reportAiFailure({ status: response.status, message: data.error?.message, where: 'LINE 判斷問題類型' });
      throw new Error(data.error?.message || 'router API 錯誤');
    }

    // 批次 134：模型拒答（stop_reason:"refusal"）是 HTTP 200，不會走上面的 !ok。content 可能是空的，也可能只有一半——
    // 一半的 JSON 剛好是個完整物件時，下面的解析會把「被攔下的回應」當成正常的判斷結果用。
    // 這支的退路本來就是 { intent:'other' }（呼叫端會給引導文案），所以拒答就直接走退路，只多留一行 log。
    if (isRefusal(data)) {
      logRefusal('LINE 判斷問題類型', ROUTER_MODEL, data, { eventId: currentEventId });
      return fallback;
    }

    // 批次 120：不能寫死 content[0]——Haiku 5.5 的回應可能先有 thinking 區塊（見 api/line.js askAnthropic() 的說明）
    const text = (data.content || []).filter(b => b?.type === 'text').map(b => b.text).join('').trim();
    // 防呆：模型偶爾會在 JSON 前後多講幾句，抓第一個看起來像物件的區塊再解析
    const match = text.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(match ? match[0] : text);

    const intent = VALID_INTENTS.includes(parsed.intent) ? parsed.intent : 'other';
    const validIds = new Set(cards.map(c => c.id));
    const event_ids = Array.isArray(parsed.event_ids)
      ? parsed.event_ids.filter(id => validIds.has(id)).slice(0, 3)
      : [];
    const confidence = parsed.confidence === 'high' ? 'high' : 'low';
    // 只在真的是 tech_query 時才採用抽出來的關鍵字——其餘意圖用不到，模型偶爾在
    // 不相關的意圖裡也塞了字串進這個欄位，不要照單全收。呼叫端（api/line.js）
    // 沒拿到關鍵字（空字串）時會退回原始問句，不是這支的責任去保證一定有值。
    // 模型寫的字會被程式拼進回覆（「沒有找到跟『ＸＸ』直接相關的報導」），一樣要過繁體出口（CLAUDE.md 第 1、2 條）
    const tech_keyword = intent === 'tech_query' ? toTraditionalTW(String(parsed.tech_keyword || '').trim().slice(0, 40)) : '';
    return { intent, event_ids, confidence, tech_keyword };
  } catch (e) {
    console.error('意圖路由失敗:', e.message);
    return fallback;
  }
}

// 回報的意見：LINE 上的「最近有哪些活動」原本連已經辦完的場次都列出來（【近期已結束】
// 那一段），滑一輪手機螢幕全被過去式塞滿，想找的是「現在／接下來要辦哪些場」。
//
// 篩選規則（不是單純比日期，見下面三種狀態的理由）：
//   - draft   一律留著。草稿是「還沒發生、需要有人去處理」的事，性質上更接近
//             「未來要做的事」而不是「已經結束」，職員版本來就要看得到才不會忘記發布。
//   - archived 一律濾掉。已下架代表「不再是日常清單該出現的東西」，真要找回來
//             走後台管理頁，不該占用這份給日常掃一眼用的快速清單。
//   - active／ended 只在「日期還沒到、或日期未定」時留著；日期已經過去的
//             （多半是忘記按「已結束」的 active，或本來就是 ended）直接濾掉，
//             這正是使用者想拿掉的「已結束」清單。
//   「日期未定」以前被歸進「已結束」那組，其實它根本還沒發生——一併修正歸類。
function isUpcomingCard(c, today) {
  if (c.status === 'draft') return true;
  if (c.status === 'archived') return false;
  return !c.date || c.date >= today;
}

// 排序：有日期的按日期先後排，日期未定的排在最後面（有明確時程的優先看得到）。
export function sortUpcoming(cards) {
  const today = startOfToday();
  return cards
    .filter(c => isUpcomingCard(c, today))
    .sort((a, b) => (a.date?.getTime() ?? Infinity) - (b.date?.getTime() ?? Infinity));
}

// 最近辦過的場次（批次 85）。上面那段回報拿掉了「近期已結束」——過去式把整個畫面塞滿。
// 但測試同仁實際的需求正好相反：活動辦完之後才是記者寫稿、補問的時候（當天有人打
// 「晶鏈論壇」找 9/1 那一場，清單裡沒有、按鈕也沒有，只能自己猜名字）。折衷：只收
// **最近 30 天內**辦過的、最多 5 場，排在「近期活動」後面，舊的照樣不佔版面。
// 日期是建立時間戳記（date_tbd）的不算——那不是活動日期。
export const RECENT_PAST_DAYS = 30;
export const RECENT_PAST_MAX = 5;
export function recentPastCards(cards) {
  const today = startOfToday();
  const from = new Date(today.getTime() - RECENT_PAST_DAYS * 86400000);
  return (cards || [])
    .filter(c => c.status !== 'draft' && c.status !== 'archived' && c.date && !c.date_tbd && c.date < today && c.date >= from)
    .sort((a, b) => b.date.getTime() - a.date.getTime())
    .slice(0, RECENT_PAST_MAX);
}

// 直接用行事曆資料組回覆，不呼叫 Anthropic，快又零成本。
export function formatCalendarReply(cards) {
  if (!cards.length) return '目前查無已公開的活動資料，建議直接洽新聞聯絡人。';

  const upcoming = sortUpcoming(cards);
  const recent = recentPastCards(cards);
  if (!upcoming.length && !recent.length) return '目前沒有排定中的活動，想問已經辦過的場次，直接打活動名稱即可。';

  // 記者版的 cards 永遠不含 draft／archived，🔒未發布 這個標籤不會出現；職員版
  // （buildAllCalendarCards）會，讓職員一眼看出哪幾場還沒發布。
  const fmt = c => {
    const tag = c.status === 'draft' ? '　🔒未發布' : '';
    return `・${c.date && !c.date_tbd ? toISODate(c.date) : '日期未定'}　${c.name}${c.has_kb ? '' : '（僅基本資料）'}${tag}`;
  };
  const MAX = 8;
  const lines = [];
  if (upcoming.length) {
    lines.push('【近期活動】');
    upcoming.slice(0, MAX).forEach(c => lines.push(fmt(c)));
    if (upcoming.length > MAX) lines.push(`…還有 ${upcoming.length - MAX} 場`);
  } else {
    lines.push('目前沒有排定中的活動。');
  }
  if (recent.length) {
    lines.push('', `【最近辦過】（${RECENT_PAST_DAYS} 天內）`);
    recent.forEach(c => lines.push(fmt(c)));
  }

  lines.push('\n想問特定一場（含更早的場次），直接打活動名稱即可。');
  return lines.join('\n');
}

// 「近期活動」的圖像版（批次 181，記者端）。篩選、排序、上限跟 formatCalendarReply() 一模一樣（同一組 sortUpcoming／
// recentPastCards／MAX），純文字版還在：群組、Flex 送不出去、測試都用它。
// 一場一列：左邊日期方塊（月／日大字）、中間名稱＋星期與倒數、右邊「›」。整列可點，點了＝打活動名稱，跟原本的快速回覆
// 按鈕走同一條路由；只有「有資料」的場次可以點（沒有新聞稿的場次點了也問不出內容，跟 calendarQuickReplyItems() 同一個規則），
// 其餘寫「僅基本資料」。沒有任何場次時回傳 null（呼叫端照舊發那句文字）。
// notes：接在底下的補充說明，一則一行（例如「您目前在問的是《…》」）。
// menuButtons（批次 182）：「其他功能」按鈕（技術與洽案、新聞、趨勢、邀訪窗口、找真人）。這張卡同時是「回首頁」：活動在上面、
// 其他功能在下面，記者一頁看完、不用左右滑快速回覆。每顆 { label, text }，送出的字就是原本快速回覆的字。
const CAL_BRAND = '#0F9E7A';
const CAL_WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const CAL_MAX = 8;

function calendarRow(c, today, past) {
  const iso = c.date && !c.date_tbd ? toISODate(c.date) : '';
  const tappable = !!c.has_kb;
  const tone = past ? '#6B7280' : CAL_BRAND;
  const badge = iso
    ? [
        { type: 'text', text: `${c.date.getMonth() + 1}月`, size: 'xxs', color: tone, align: 'center' },
        { type: 'text', text: String(c.date.getDate()), size: 'lg', weight: 'bold', color: tone, align: 'center' }
      ]
    : [
        { type: 'text', text: '日期', size: 'xxs', color: '#6B7280', align: 'center' },
        { type: 'text', text: '未定', size: 'md', weight: 'bold', color: '#6B7280', align: 'center' }
      ];
  const sub = [];
  if (iso) {
    sub.push(`週${CAL_WEEKDAYS[c.date.getDay()]}`);
    const left = Math.round((c.date.getTime() - today.getTime()) / 86400000);
    if (!past) sub.push(left === 0 ? '今天' : left > 0 ? `還有 ${left} 天` : '');
  }
  if (!tappable) sub.push('僅基本資料');
  const row = {
    type: 'box', layout: 'horizontal', spacing: 'md', paddingAll: '8px', margin: 'sm', cornerRadius: '8px',
    backgroundColor: past ? '#F9FAFB' : '#F4FBF8',
    contents: [
      { type: 'box', layout: 'vertical', width: '46px', flex: 0, paddingAll: '4px', cornerRadius: '8px',
        backgroundColor: past ? '#F3F4F6' : '#E1F5EE', justifyContent: 'center', contents: badge },
      { type: 'box', layout: 'vertical', flex: 1, spacing: 'xs', justifyContent: 'center', contents: [
        { type: 'text', text: c.name, size: 'sm', weight: 'bold', wrap: true, color: '#1A1A2E' },
        ...(sub.filter(Boolean).length ? [{ type: 'text', text: sub.filter(Boolean).join('・'), size: 'xs', color: '#6B7280', wrap: true }] : [])
      ] },
      ...(tappable ? [{ type: 'text', text: '›', size: 'xl', color: '#9CA3AF', flex: 0, gravity: 'center' }] : [])
    ]
  };
  if (tappable) row.action = { type: 'message', label: String(c.name).length > 20 ? String(c.name).slice(0, 19) + '…' : String(c.name), text: c.name };
  return row;
}

export function buildCalendarFlex(cards, { notes = [], menuButtons = [] } = {}) {
  if (!cards || !cards.length) return null;
  const upcoming = sortUpcoming(cards);
  const recent = recentPastCards(cards);
  if (!upcoming.length && !recent.length) return null;
  const today = startOfToday();
  const section = (title) => ({ type: 'text', text: title, size: 'xs', weight: 'bold', color: '#6B7280', margin: 'lg' });
  const body = [];
  if (upcoming.length) {
    body.push(section('即將舉行'));
    upcoming.slice(0, CAL_MAX).forEach(c => body.push(calendarRow(c, today, false)));
    if (upcoming.length > CAL_MAX) body.push({ type: 'text', text: `…還有 ${upcoming.length - CAL_MAX} 場，直接打活動名稱就問得到。`, size: 'xs', color: '#6B7280', margin: 'sm', wrap: true });
  } else {
    body.push({ type: 'text', text: '目前沒有排定中的活動。', size: 'sm', color: '#6B7280', margin: 'md' });
  }
  if (recent.length) {
    body.push(section(`最近辦過（${RECENT_PAST_DAYS} 天內）`));
    recent.forEach(c => body.push(calendarRow(c, today, true)));
  }
  const foot = ['點一場就能問那一場；想問更早的場次，直接打活動名稱就可以。', ...notes.map(n => String(n || '').trim())].filter(Boolean);
  return {
    type: 'flex',
    altText: upcoming.length ? `近期活動：即將舉行 ${upcoming.length} 場${recent.length ? `、最近辦過 ${recent.length} 場` : ''}` : `近期活動：最近辦過 ${recent.length} 場`,
    contents: {
      type: 'bubble', size: 'mega',
      header: {
        type: 'box', layout: 'vertical', backgroundColor: CAL_BRAND, paddingAll: '14px', spacing: 'xs',
        contents: [
          { type: 'text', text: '📅 近期活動', size: 'md', weight: 'bold', color: '#FFFFFF' },
          { type: 'text', text: '點一場，米亞就回答那一場', size: 'xs', color: '#E5F6F0' }
        ]
      },
      body: { type: 'box', layout: 'vertical', paddingAll: '12px', spacing: 'none', contents: body },
      footer: {
        type: 'box', layout: 'vertical', paddingAll: '10px', spacing: 'sm',
        contents: [
          ...foot.map(t => ({ type: 'text', text: t, size: 'xs', color: '#6B7280', wrap: true })),
          ...(menuButtons.length ? [
            { type: 'separator', margin: 'md' },
            { type: 'text', text: '其他功能', size: 'xs', weight: 'bold', color: '#6B7280', margin: 'md' },
            ...menuButtons.reduce((rows, b, i) => {
              if (i % 2 === 0) rows.push({ type: 'box', layout: 'horizontal', spacing: 'sm', margin: 'sm', contents: [] });
              rows[rows.length - 1].contents.push({ type: 'button', height: 'sm', style: 'secondary', flex: 1, action: { type: 'message', label: b.label.slice(0, 20), text: b.text } });
              return rows;
            }, []).map(r => (r.contents.length === 1 ? { ...r, contents: [...r.contents, { type: 'filler' }] } : r))
          ] : [])
        ]
      }
    }
  };
}

// 記者剛看完「近期活動」清單，接著只打清單裡某場名稱的一小段（「院士」「晶鏈」）——
// 那是在點名清單上的那一場，不是丟一個裸主題詞。只比對**剛剛清單實際列出來的場次**
// （跟 formatCalendarReply() 同一組篩選與上限），所以清單上沒有的場次不會被撈進來。
// 純字串包含，不呼叫模型：這是「絕對不能答非所問」的那一類事（CLAUDE.md 第 2 條）。
export function matchShownEvents(cards, text) {
  const q = String(text || '').trim().toLowerCase();
  if (q.length < 2 || q.length > 30) return [];
  const shown = [...sortUpcoming(cards).slice(0, 8), ...recentPastCards(cards)];
  return shown.filter(c => c.status !== 'draft' && c.has_kb && String(c.name).toLowerCase().includes(q));
}

// 給快速回覆按鈕用：只挑「有資料」的場次——沒有 kb 的場次點了按鈕也問不出內容，
// 不占按鈕位置（LINE 上限 13 顆，要留給問得出東西的）。
// 批次 85：最近辦過的也放進來，而且先保留位置（最多 4 格）——近期活動多到八場時，剛辦完、
// 記者正在寫稿的那幾場不能被擠掉；反過來也不能讓過去式把接下來要辦的全擠掉。
export function calendarQuickReplyItems(cards, limit = 8) {
  const withKb = cards.filter(c => c.has_kb);
  const past = recentPastCards(withKb);
  const up = sortUpcoming(withKb).slice(0, Math.max(0, limit - Math.min(past.length, 4)));
  return [...up, ...past].slice(0, limit).map(c => c.name);
}

// ── 記者只打日期（批次 184）────────────────────────────────────────────────
// 「11/3（二）的研討會」「11月3日有什麼場次」——那天有活動，就直接跳那一場，不要叫記者再打活動全名。
// 純程式比對，不呼叫模型（CLAUDE.md 第 2 條：這是「不該讓記者重打」的那一類事）。
// 活動表只有一個日期欄位，眺望這種連續多天的活動，第二天起的日期只寫在知識庫議程裡，所以
// 兩個地方都看：① 活動日期欄位剛好是那天；② 活動開始後 31 天內，知識庫文字裡寫了那一天。
const CN_NUM = { 〇: 0, 零: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function cnToNum(t) {
  if (/^\d+$/.test(t)) return +t;
  if (t === '十') return 10;
  const m = /^([一二三四五六七八九])?十([一二三四五六七八九])?$/.exec(t);
  if (m) return (m[1] ? CN_NUM[m[1]] : 1) * 10 + (m[2] ? CN_NUM[m[2]] : 0);
  return t.length === 1 && t in CN_NUM ? CN_NUM[t] : NaN;
}
// 從訊息抓出所有「月／日」。接受 11/3、11-3、11.3、2026/11/03、11月3日、11月3號、十一月三日。
export function parseAskedDates(text) {
  const t = String(text || '');
  const out = [];
  const push = (m, d) => { if (m >= 1 && m <= 12 && d >= 1 && d <= 31 && !out.some(x => x.m === m && x.d === d)) out.push({ m, d }); };
  for (const x of t.matchAll(/(?<![\d./-])(?:\d{4}\s*[/.-]\s*)?(\d{1,2})\s*[/.-]\s*(\d{1,2})(?![\d/.-])/g)) push(+x[1], +x[2]);
  for (const x of t.matchAll(/(\d{1,2}|[〇零一二兩三四五六七八九十]{1,3})\s*月\s*(\d{1,2}|[〇零一二兩三四五六七八九十]{1,3})\s*[日號号]?/g)) push(cnToNum(x[1]), cnToNum(x[2]));
  // 相對日期（批次 185）：今天、明天、後天、大後天、昨天、前天。「今天」兩個字太常出現在閒聊裡（今天天氣），
  // 所以訊息裡要同時有「在問活動」的字眼才算；絕對日期（11/3）本來就不會出現在閒聊，不加這條限制。
  // 日期以台灣的今天為準（startOfToday），Vercel 跑在 UTC，凌晨不能算成昨天。
  if (EVENT_WORD_RE.test(t)) {
    const base = startOfToday();
    for (const [re, off] of RELATIVE_DAYS) {
      if (re.test(t)) {
        const dt = new Date(base.getFullYear(), base.getMonth(), base.getDate() + off);
        push(dt.getMonth() + 1, dt.getDate());
      }
    }
  }
  return out;
}
const EVENT_WORD_RE = /研討會|活動|場次|記者會|論壇|發表會|說明會|議程|場|有什麼|有哪些|幾點|在哪|地點|開始|報名|主題|講者|新聞稿|新聞資料/;
// 順序：長的詞在前，「大後天」不會再被「後天」重複算一次（push 本來就會去重，保險用）
const RELATIVE_DAYS = [[/大後天/, 3], [/(?<!大)後天/, 2], [/明天|明日/, 1], [/今天|今日|今晚|今早/, 0], [/昨天|昨日/, -1], [/前天/, -2]];
export const RELATIVE_DAY_RE = /大後天|後天|明天|明日|今天|今日|今晚|今早|昨天|昨日|前天/;
function kbMentionsDate(kb, m, d) {
  const re = new RegExp(`(?<![\\d])(?:${m}|0${m})\\s*(?:[/.\\-]\\s*(?:${d}|0${d})(?![\\d])|月\\s*(?:${d}|0${d})(?![\\d]))`);
  return re.test(String(kb || ''));
}
// rows：getAllEventRows() 的原始列（要讀 D 欄知識庫）。回傳符合那一天的記者版場次卡片。
export function matchEventsByDate(rows, cards, text) {
  const asked = parseAskedDates(text);
  if (!asked.length) return [];
  const kbOf = new Map((rows || []).map(r => [r[0], r[3]]));
  const hit = [];
  for (const c of cards) {
    if (!c.date || c.date_tbd || !c.has_kb) continue;
    const dayMs = 86400000;
    const ok = asked.some(({ m, d }) => {
      if (c.date.getMonth() + 1 === m && c.date.getDate() === d) return true;
      const dt = new Date(c.date.getFullYear(), m - 1, d);
      if (dt < c.date) dt.setFullYear(dt.getFullYear() + 1);
      const gap = Math.round((dt.getTime() - c.date.getTime()) / dayMs);
      return gap >= 0 && gap <= 31 && kbMentionsDate(kbOf.get(c.id), m, d);
    });
    if (ok) hit.push(c);
  }
  return hit;
}
