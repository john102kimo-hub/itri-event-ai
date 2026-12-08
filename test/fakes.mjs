// 假的 Sheets／LINE／Anthropic，給 test-flow.mjs 用。
// events 欄位順序照 events!A2:R：A id, B name, C color, D kb, E status, F date,
// G chips, H images, I greeting, J organizer, K edit_code, L time, M venue, N type,
// O press_contact, P contacts（邀訪窗口分工）, Q invite_letter（媒體邀請函）,
// R invite_letter_chips（活動前快速提問）

// ── 相對「今天」的日期（台灣時間）──────────────────────────────────────
// 批次 103：以前這裡寫死 `2026-10-01`，日期一過，「近期場次」的測試就在沒人改程式的情況下
// 全紅（2026-10-02 發生）。凡是「還沒到／剛辦完／很久以前」這種**相對今天**的關係，一律用
// 這兩支算，不要再寫死日期。想驗證有沒有漏網的，跑 SHIFT_DAYS=90 npm test（見 tools/time-travel）。
export const isoOffset = (days) => {
  const t = new Date(Date.now() + days * 86400000);
  return t.toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
};
let staffModelCalls = 0;
export const getStaffModelCalls = () => staffModelCalls; // 批次 115：職員路由模型被呼叫了幾次
export const weekdayOf = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return '日一二三四五六'[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
};

// 全域技術窗口分工（contacts_directory!A2，見 lib/contacts-directory.js）的預設假
// 資料，格式：主題｜單位｜聯絡人｜電話｜LINE ID｜簡介，一行一組。獨立成常數（不是
// 直接寫進 state 物件字面量）是因為 reset() 要能把它還原回這份預設值——見 reset()
// 開頭的說明。
const DEFAULT_CONTACTS_DIRECTORY = [
  '生醫｜生醫所｜丁嘉琳｜03-1111111｜lineid_ding｜智慧醫療、醫材相關技術',
  '機械｜機械所｜林潔玲｜｜｜機械、自動化系統相關技術',
  '機器人｜機械所｜譚宇哲｜03-3333333｜｜機器人相關技術議題',
  '產業趨勢分析｜產科國際所｜朱則瑋｜0934-266-766｜｜產業趨勢分析、國際布局相關議題',
  '其他｜｜朱則瑋｜03-9999999｜｜找不到對應窗口時的綜合聯絡人'
].join('\n');

// lib/industry-trends.js 抓的 IEK 免費焦點清單假 HTML（結構節錄自實測的真實網站
// 原始碼，見 test-industry-trends.mjs 開頭的說明）。同樣獨立成常數，理由跟上面
// DEFAULT_CONTACTS_DIRECTORY 一樣。
const DEFAULT_IEK_HTML = `<div class="listItem row no-gutters"><article class="col-md-11 listText"><h2 class="g-font-weight-600"><a href="./rpt_more.aspx?actiontype=rpt&amp;indu_idno=0&amp;domain=2&amp;rpt_idno=997557802" title="IEK精華包：半導體先進封裝供需展望">IEK精華包：半導體先進封裝供需展望</a></h2><small class="date">2026/08/26</small><p> 先進封裝需求持續攀升，帶動測試與載板產能吃緊。 </p></article></div>`;

// lib/itri-news.js 抓的工研院官網新聞中心清單假 HTML（結構節錄自實測的真實網站
// 原始碼，見 test-itri-news.mjs 開頭的說明）。同樣獨立成常數，理由跟上面
// DEFAULT_CONTACTS_DIRECTORY 一樣。
// 批次 86：多一則「院士／得獎名單」的報導——補查官網改成「標題或摘要要真的提到那個詞」才附，
// 原本只有一則機器人新聞、卻拿「院士」去查的測試，在真的官網上本來就不會命中。
const DEFAULT_ITRI_HTML = `<dl class="Bb_dotted pic_list sline" id="divContent"><dt><img src='x.webp' alt='x'></dt><dd><a href='ListStyle.aspx?DisplayStyle=01_content&SiteID=1&MmmID=1036276263153520257&MGID=115082015023981066' class='title'>&#24037;&#30740;&#38498;&#25884;AMRA&#25171;&#36896;&#36275;&#22411;&#27231;&#22120;&#20154;&#26032;&#27161;&#28310;</a><div class='Lb'><p>日期：2026/08/20</p></div><p>&#27231;&#22120;&#20154;&#25033;&#29992;&#33853;&#22320;&#30340;&#26368;&#22823;&#35506;&#38988;&#65292;&#24050;&#32147;&#24478;&#25171;&#36896;&#29986;&#21697;&#12290;</p></dd><dt><img src='y.webp' alt='y'></dt><dd><a href='ListStyle.aspx?DisplayStyle=01_content&SiteID=1&MmmID=1036276263153520257&MGID=115090715023981099' class='title'>工研院第十屆院士授證 年度得獎名單同步揭曉</a><div class='Lb'><p>日期：2026/09/07</p></div><p>工研院今日舉行院士授證典禮，並公布年度得獎名單與受證院士。</p></dd></dl>`;


// ── 官網「產業服務」技術清單假資料（批次 121，結構節錄自實測的真實網站原始碼）──────────────────
// 清單頁：<li><a href='…13_content…&Trt_idx=編號'>名稱</a></li> ＋ 隱藏的 lblDataSum（總數）；
// 內容頁：技術簡介 <h4>…</h4><P>…</P>，聯絡資訊「聯絡人：姓名 組別」「電話：… 或 Email：xxx＠itri.org.tw」（⚠️ 全形＠）。
// 領域 B（通訊與光電）多放 12 筆填充項，才測得到「翻第二頁、第三頁」。
const TECH_DB = [
  { id: '11246', d: 'C', title: '無基材乾式可撓性膜電極成型技術', intro: '本技術揭示一種無基材乾式可撓性膜電極成型技術，無需使用傳統濕式塗佈所需之有機溶劑。', name: '曾謙順', mail: 'fengshuntseng＠itri.org.tw' },
  { id: '11245', d: 'D', title: '高效無鹵環保放電劑', intro: 'none', feat: '以無鹵配方取代傳統放電劑，兼顧環保與放電效率。', name: '李彥良', mail: 'nicklee＠itri.org.tw' },
  { id: '10843', d: 'F', title: '【先期技術】藻類回收技術', intro: '根據水中藻類，進行絮凝劑配方設計，以達到快速且大面積藻類回收。', name: '劉晏嘉', mail: 'yanjia＠itri.org.tw' },
  { id: '10842', d: 'F', title: '竹材多元應用加工技術', intro: '本技術結合生物科技、建築材料與農業生技等領域的創新技術，致力於開發多元化的竹材加工產品，目前已研發出七項具創新性的竹製產品，包括新型態空氣淨化產品、優質化竹炭貓砂、多樣居家驅蟻產品。', name: '黃盈賓', mail: 'YPHuang@itri.org.tw' },
  { id: '10790', d: 'E', title: '核酸片段化裝置與方法', intro: '以微流道快速打斷核酸，提升定序前處理效率。&ge; 300 &mu;m', name: '林展生', mail: 'ZSLin＠itri.org.tw' },
  { id: '10701', d: 'N', title: '電池電極奈米塗層技術', intro: '利用奈米塗層提升鋰電池電極循環壽命。', name: '王羽淇', mail: 'yuchiw＠itri.org.tw' },
  { id: '10650', d: 'B', title: 'AI晶片先進封裝散熱技術', intro: '針對高功率 AI 晶片的 2.5D 封裝提出微流道散熱方案。', name: '張家豪', mail: 'changch＠itri.org.tw' },
  ...Array.from({ length: 12 }, (_, i) => ({ id: String(9000 + i), d: 'B', title: `通訊模組範例技術 ${i + 1}`, intro: `第 ${i + 1} 項通訊技術的簡介。`, name: '測試員', mail: `tester${i + 1}＠itri.org.tw` }))
];
const techDetailHtml = (t) => `<h3 class="tt_title">技術名稱：<span id="spanTitle">
    ${t.title}
</span></h3>
<div id="divContent">
    <h4>技術簡介</h4><P>${t.intro}</P>
                              <h4> Abstract </h4><P>none</P>
                              <h4> 技術特色 </h4> <P>${t.feat || 'none'}</P>
                              <h4>聯絡資訊</h4>
                             <div class='connection Lb'>
                             <p>聯絡人：${t.name} 低碳與儲能技術組</p>
                             <p>電話：+886-6-3636952 或 Email：${t.mail}</p>
                             <p>客服專線：+886-800-45-8899 </p></div>
</div>
<ul class="tt_contact_info" id="ul_tt_contact_info"></ul>`;
function techListHtml(url) {
  const kw = decodeURIComponent((url.match(/[?&]keyword=([^&]*)/) || [])[1] || '');
  const dom = (url.match(/[?&]keyword2=([A-Z])/) || [])[1] || '';
  const page = Number((url.match(/[?&]Page=(\d+)/) || [])[1] || 1);
  const hit = TECH_DB.filter(t => (!dom || t.d === dom) && (!kw || t.title.includes(kw)));
  const lis = hit.slice((page - 1) * 10, page * 10)
    .map(t => `<li><a href='ListStyle.aspx?DisplayStyle=13_content&SiteID=1&MmmID=1036233405427625204&Trt_idx=${t.id}'>${t.title}</a></li>`).join('\n');
  return `<div id="divContent"><ul>${lis}</ul></div><label id="lblDataSum" style="display:none">
            ${hit.length}
        </label>`;
}

export const state = {
  events: [
    ['quad', '經濟部四足機器人國產研發平台發表記者會', '#0F9E7A', '【新聞稿】四足機器人…', 'ended', '2026-08-08', '重點\n應用', '', '', '工研院', 'code1', '', '', '', '王小明 03-1111111',
      '技術規格｜陳美玲｜03-1111111 分機9999｜lineid_amy\n新聞稿｜王小明｜03-1111111 分機1234', '', ''],
    ['semi', '半導體先進封裝技術發表會', '#0F9E7A', '【新聞稿】先進封裝…', 'active', isoOffset(-4), '', '', '', '工研院', 'code2', '', '', '', '陳大文 03-2222222 分機5678', '', '', ''],
    ['med', '智慧醫療解決方案記者會', '#0F9E7A', '【新聞稿】智慧醫療…', 'active', isoOffset(7), '', '', '', '工研院', 'code3', '', '', '', '', '', '', ''],
    // 活動日期動態算「明天」，配合媒體邀請函測試（見 test-flow.mjs 情境 14）——不能寫死
    // 日期字串，不然這個 fixture 過幾個月就會變成「已過期」，測試會跟著失效。
    // chips（G 欄）刻意填一題「活動內容」問句，invite_letter_chips（R 欄）刻意填一題
    // 完全不同的「邀請函」問句——這樣才測得出來活動前記者看到的按鈕真的換了一組，
    // 不是剛好兩組長一樣。
    ['soon', '奈米材料前瞻應用發表會', '#0F9E7A', '【正式新聞稿】完整技術規格與時程…', 'active',
      isoOffset(1),
      '這場的技術突破是什麼？', 'https://example.com/photo.jpg', '', '工研院', 'code4', '', '', '', '',
      '', '【邀請函】誠摯邀請貴媒體蒞臨採訪本次記者會…', '邀請函內容是什麼？\n採訪申請方式？']
  ],
  bindings: new Map(),
  staff: [],                 // line_staff!A2:F 的列：userId | name | authorized_at | note | pending | role
  richMenus: [],             // listRichMenus() 回傳的 [{richMenuId, name}]
  linkedMenus: new Map(),    // userId → richMenuId（per-user 連結）
  // 全域技術窗口分工（contacts_directory!A2，見 lib/contacts-directory.js）。
  // 格式：主題｜單位｜聯絡人｜電話｜LINE ID｜簡介，一行一組。
  contactsDirectory: DEFAULT_CONTACTS_DIRECTORY,
  // lib/industry-trends.js 抓的 IEK 免費焦點清單——api/line.js 的 getIndustryTrendDigest()
  // 呼叫 fetchIndustryTrendDigest()，內部打 https://ieknet.iek.org.tw/...，這裡用
  // installFetchStub() 攔截並回傳這份假 HTML（結構節錄自實測的真實網站原始碼，
  // 見 test-industry-trends.mjs 開頭的說明）。iekFetchFail 設 true 可以模擬抓取失敗。
  iekHtml: DEFAULT_IEK_HTML,
  iekFetchFail: false,
  // lib/itri-news.js 抓的工研院官網新聞中心清單——api/line.js 的 answerTechQuery()
  // 呼叫 fetchItriNews()，內部打 https://www.itri.org.tw/ListStyle.aspx?...，這裡用
  // installFetchStub() 攔截並回傳這份假 HTML（結構節錄自實測的真實網站原始碼，
  // 見 test-itri-news.mjs 開頭的說明）。itriFetchFail 設 true 模擬抓取失敗；
  // itriHtml 設空字串模擬「查無資料」（HTTP 200 但清單是空的，兩者是不同情境，
  // 見 fetchItriNews() 的說明）。
  itriHtml: DEFAULT_ITRI_HTML,
  itriFetchFail: false,
  techFetchFail: false,        // 批次 121：官網「產業服務」技術清單抓取失敗
  techDetailFail: '',           // 批次 121：非空＝該編號的內容頁抓失敗（只有那一項受影響）
  // 空字串＝預設關掉，不管 keyword 是什麼都回 itriHtml（見上面 fetch stub 的說明）。
  itriKeywordMustInclude: '',
  // 「輸入中」動畫被呼叫的紀錄（批次 60），見下面 line.startLoading() 的說明。
  loadingCalls: []
};
export const sent = [];

// 只清假資料。api/line.js（批次 117 起在 lib/line-store.js）的模組層快取（eventsCache／lineUsersCache）從外面
// 碰不到，由 test-flow.mjs 的 freshModule() 重新 import 整支模組來清。
//
// ⚠️ contactsDirectory／iekHtml／itriHtml 這三個自由格式的假資料也要還原：批次 20
// 的產業趨勢情境會把 contactsDirectory 整個換成另一份（測「後台完全沒設定窗口」
// 退回預設值那條路），這支原本沒有把它還原，之後任何情境如果剛好用到
// getContactsDirectory() 就會讀到殘留的那份精簡版，不是預期的完整清單——這是實際
// 加「想問什麼技術」測試時踩到的坑：情境 18 比對「機器人」窗口，讀到的卻是被
// 情境 17 換掉、沒有「機器人」這個主題的精簡版，比對永遠落空。三個都在這裡統一
// 還原，之後不管哪個情境換了假資料，後面的情境都拿得回原本的預設值。
// ⚠️ events 是共用 fixture，而且情境會改它（例如驗「同仁放了 20 顆自訂提問」時會覆寫
// chips 欄）。reset() 原本沒有還原它，改過的值會一路漏到後面每一個情境——那種 bug 的
// 症狀是「單獨跑會過、整份跑會紅」，最難查。存一份深拷貝，每次 reset 都還原。
const EVENTS_SNAPSHOT = state.events.map(r => [...r]);

export function reset() {
  state.events = EVENTS_SNAPSHOT.map(r => [...r]);
  state.bindings.clear();
  state.staff.length = 0;
  state.richMenus.length = 0;
  state.linkedMenus.clear();
  state.contactsDirectory = DEFAULT_CONTACTS_DIRECTORY;
  state.iekHtml = DEFAULT_IEK_HTML;
  state.iekFetchFail = false; // 個別情境會開這個旗標模擬抓取失敗，其餘情境要看到預設值
  state.itriHtml = DEFAULT_ITRI_HTML;
  state.itriFetchFail = false;
  state.techFetchFail = false;
  state.techDetailFail = '';
  state.itriKeywordMustInclude = '';
  state.fallbackReply = null; // null＝用上面的預設假回覆，見 installFetchStub() 的兜底分支
  state.staffRouteForce = null; // 批次 115：同上，職員那一支
  staffModelCalls = 0;
  state.routeForce = null; // 批次 115：(text) => 路由結果，覆蓋假模型的判斷，用來重現「正式環境的模型判成別的意圖」
  state.staffSheetFail = null; // 批次 161：'read'／'write'＝模擬 line_staff 分頁讀不到／寫不進去
  state.anthropicFail = null; // 批次 85：'auth'＝金鑰失效（401）、'overload'＝過載（529），見 installFetchStub()
  state.noDataKeyword = ''; // 非空＝模擬「這場答不出來」，見 installFetchStub() 的問答分支
  state.newsDigestText = ''; // 非空＝模擬「官網補查那支模型」吐出這段話（批次 44）
  state.memories = [];       // bot_memory 的列（批次 46）：[時間, 範圍, 類型, 內容, 建立者, 狀態]
  state.changes = [];
  state.qaLog = [];          // 批次 139：qa_log!A2:I 的列
  state.qaAppended = [];     // 批次 175：LINE／網頁問答真的 append 進 qa_log 的列（要設 GOOGLE_SPREADSHEET_ID 才會寫）
  state.answerRules = [];   // 批次 229：answer_rules 分頁的列 [對象, 內容, 最後修改]
  state.orgKb = '';          // 批次 198：org_kb 分頁那一格的內容（空字串＝沒填，整個機制不影響原有行為）
  state.failPushTo = '';     // 批次 196：非空＝推播給這個 LINE ID 會失敗
  state.routeLog = [];       // 批次 195：route_log 的列 [時間, 1:1/group, intent, 場次, 把握度, 路徑, 問題前 60 字]
  state.teachQueue = [];     // 批次 139：teach_queue!A2:J 的列
  state.sheetLatencyMs = 0;  // 批次 80：>0 時每次讀寫都延遲，讓同時進來的兩個請求真的交錯（測競態用）
  state.eventOwners = [];    // 批次 177：event_owners 的列 [活動 id, LINE ID, 姓名, 時間, 來源]
  state.eventReminders = []; // 批次 177：event_reminders 的列 [發送時間, 活動 id, 活動日期, 種類, 收件人, 結果]
  state.photoInbox = [];     // 批次 80：line_photo_inbox 的列 [LINE ID, messageId, 時戳, 已用]
  state.photoUploads = [];   // 批次 79：saveEventPhoto() 被呼叫的紀錄 [eventId, messageId]
  state.imagePushes = [];    // 批次 83：pushImages() 被呼叫的紀錄（群組裡不該再有）
  state.photoFailIds = [];   // 這些 messageId 模擬下載失敗        // event_changes 的列（批次 78）：[時間, LINE ID, 姓名, 活動 id, 活動名稱, 欄位, 改前, 改後, 來源]
  state.answerText = ''; // 非空＝模擬模型吐出這段原始文字，見 installFetchStub() 的問答分支
  state.loadingCalls.length = 0;
  sent.length = 0;
}

// H 欄（索引 7）是話題記憶 last_topic，格式 `industry_trend@<時間戳>`，
// 見 api/line.js getRecentTopic()／setRecentTopic() 的說明。
// I 欄（索引 8）是上一輪對話記憶 last_turn，格式是一段 JSON（{t,e,q,a}），
// 見 api/line.js getRecentTurn()／setRecentTurn() 的說明。
function bindingRows() {
  return [...state.bindings.entries()].map(([id, b]) => [
    id, b.event_id || '', b.media_name || '', b.bound_at ? String(b.bound_at) : '', String(Date.now()), b.note || '',
    b.groupSessionUntil ? String(b.groupSessionUntil) : '',
    b.lastTopic || '',
    b.lastTurn || '',
    b.groupTurns || ''   // J 欄（批次 83）：群組裡每位發問者各自的上一輪
  ]);
}

// ── lib/sheets.js ────────────────────────────────────────────────────
const lag = () => (state.sheetLatencyMs ? new Promise(r => setTimeout(r, state.sheetLatencyMs)) : null);
export const sheets = {
  async readRange(range) {
    await lag();
    if (range.startsWith('events!')) return state.events.map(r => [...r]);
    if (range.startsWith('line_users!')) return bindingRows();
    if (range.startsWith('line_staff!')) {
      if (state.staffSheetFail === 'read') throw new Error('模擬：line_staff 讀取失敗（配額或網路）'); // 批次 161
      return state.staff.map(r => [...r]);
    }
    if (range.startsWith('contacts_directory!')) return state.contactsDirectory ? [[state.contactsDirectory]] : [];
    if (range.startsWith('bot_memory!')) return state.memories.map(r => [...r]);
    if (range.startsWith('org_kb!')) return state.orgKb ? [[state.orgKb]] : []; // 批次 198：機構資料（一格存整份）
    if (range.startsWith('answer_rules!')) return (state.answerRules || []).map(r => [...r]); // 批次 229：可編輯的通則規範
    if (range.startsWith('qa_log!')) return (state.qaLog || []).map(r => [...r]);          // 批次 139：待教清單掃的問答紀錄
    if (range.startsWith('teach_queue!')) return (state.teachQueue || []).map(r => [...r]); // 批次 139
    if (range.startsWith('event_changes!')) return (state.changes || []).map(r => [...r]);
    if (range.startsWith('line_photo_inbox!')) return (state.photoInbox || []).map(r => [...r]);
    if (range.startsWith('event_owners!')) return (state.eventOwners || []).map(r => [...r]);       // 批次 177
    if (range.startsWith('event_reminders!')) return (state.eventReminders || []).map(r => [...r]); // 批次 177
    return [];
  },
  async appendRows(range, rows) {
    await lag();
    if (range.startsWith('qa_log!')) state.qaAppended.push(...rows.map(r => [...r]));
    if (range.startsWith('route_log!')) (state.routeLog ||= []).push(...rows.map(r => [...r])); // 批次 195
    if (range.startsWith('line_users!')) {
      for (const r of rows) state.bindings.set(r[0], {
        event_id: r[1], media_name: r[2], bound_at: Number(r[3]), note: r[5],
        groupSessionUntil: r[6] ? Number(r[6]) : 0,
        lastTopic: r[7] || '',
        lastTurn: r[8] || '',
        groupTurns: r[9] || ''
      });
    }
    if (range.startsWith('line_staff!')) {
      if (state.staffSheetFail === 'write') throw new Error('模擬：line_staff 寫入失敗'); // 批次 161
      state.staff.push(...rows.map(r => [...r]));
    }
    if (range.startsWith('bot_memory!')) state.memories.push(...rows.map(r => [...r]));
    if (range.startsWith('teach_queue!')) (state.teachQueue ||= []).push(...rows.map(r => [...r]));
    if (range.startsWith('events!')) state.events.push(...rows.map(r => [...r]));
    if (range.startsWith('event_changes!')) (state.changes ||= []).push(...rows.map(r => [...r]));
    if (range.startsWith('line_photo_inbox!')) (state.photoInbox ||= []).push(...rows.map(r => [...r]));
    if (range.startsWith('event_owners!')) (state.eventOwners ||= []).push(...rows.map(r => [...r]));
    if (range.startsWith('event_reminders!')) (state.eventReminders ||= []).push(...rows.map(r => [...r]));
  },
  async updateRange(range, values) {
    await lag();
    if (range === 'contacts_directory!A2') { state.contactsDirectory = values[0][0]; return; }
    // events!K12 這種單欄寫入（補編輯碼）。A=0 起算，K 是索引 10。
    const evM = range.match(/^events!([A-R])(\d+)(?::([A-R])(\d+))?$/);
    if (evM) {
      const row = state.events[Number(evM[2]) - 2];
      if (row) values[0].forEach((v, i) => { row[evM[1].charCodeAt(0) - 65 + i] = v; });
      return;
    }
    const inM = range.match(/^line_photo_inbox!([A-D])(\d+)$/);
    if (inM) {
      const row = (state.photoInbox || [])[Number(inM[2]) - 2];
      if (row) row[inM[1].charCodeAt(0) - 65] = values[0][0];
      return;
    }
    const tqM = range.match(/^teach_queue!([A-J])(\d+)$/);
    if (tqM) {
      const row = (state.teachQueue || [])[Number(tqM[2]) - 2];
      if (row) row[tqM[1].charCodeAt(0) - 65] = values[0][0];
      return;
    }
    const memM = range.match(/^bot_memory!([A-F])(\d+)$/);
    if (memM) {
      const row = state.memories[Number(memM[2]) - 2];
      if (row) row[memM[1].charCodeAt(0) - 65] = values[0][0];
      return;
    }
    const staffM = range.match(/^line_staff!([A-F])(\d+)(?::([A-F])(\d+))?$/);
    if (staffM) {
      if (state.staffSheetFail === 'write') throw new Error('模擬：line_staff 寫入失敗'); // 批次 161
      const row = state.staff[Number(staffM[2]) - 2];
      if (row) values[0].forEach((v, i) => { row[staffM[1].charCodeAt(0) - 65 + i] = v; });
      return;
    }
    const m = range.match(/^line_users!([A-J])(\d+)(?::([A-J])(\d+))?$/);
    if (!m) return;
    const rowNum = Number(m[2]);
    const keys = [...state.bindings.keys()];
    const userId = keys[rowNum - 2];
    if (!userId) return;
    const b = state.bindings.get(userId);
    const startCol = m[1].charCodeAt(0) - 65;
    const row = values[0];
    // 欄位對應：0=id 1=event_id 2=media_name 3=bound_at 4=last_active 5=note
    //           6=group_session_until 7=last_topic 8=last_turn
    row.forEach((v, i) => {
      const col = startCol + i;
      if (col === 1) b.event_id = v;
      if (col === 2) b.media_name = v;
      if (col === 3) b.bound_at = v === '' ? 0 : Number(v);
      if (col === 5) b.note = v;
      if (col === 6) b.groupSessionUntil = v === '' ? 0 : Number(v);
      if (col === 7) b.lastTopic = v;
      if (col === 8) b.lastTurn = v;
      if (col === 9) b.groupTurns = v;
    });
  },
  // 回傳空陣列＝「分頁本來就存在」，不觸發 lib/contacts-directory.js 的
  // 「剛建立就種預設名單」那段——測試要用的是上面 state.contactsDirectory 那份
  // 固定小名單，不是正式站的完整種子內容。
  async ensureSheets() { return []; }
};

// ── lib/line.js（只換掉會對外送東西的那幾支）─────────────────────────
export const line = {
  // quoteToken：批次 83 起群組回答會引用記者那一則問題，測試要驗得到「引用了哪一則」。
  async replyOrPush(replyToken, userId, text, quickReplyItems, opts = {}) {
    if (replyToken === null && state.failPushTo && state.failPushTo === userId) return { ok: false }; // 批次 196：模擬推播給這位失敗（對方封鎖、額度用完）
    // to：批次 78 起要驗「通知是推給管理員、不是推給改資料的人」
    sent.push({ kind: 'text', text, quickReply: quickReplyItems || [], to: userId, push: replyToken === null, quoteToken: opts?.quoteToken || null });
    return true;
  },
  // 批次 83：文字答案＋照片同一則 reply 送出（不再另外 push，群組 push 照人數計費）。
  // 記成一則文字（既有斷言都靠 out[0] 拿文字答案），照片另外記在 images 上。
  async replyTextWithImages(replyToken, userId, text, quickReplyItems, images, opts = {}) {
    sent.push({ kind: 'text', text, quickReply: quickReplyItems || [], to: userId, push: replyToken === null, quoteToken: opts?.quoteToken || null, images: String(images || ''), isGroup: !!opts?.isGroup });
    return true;
  },
  // messages 原封不動帶出來：使用說明現在是「影片 ＋ 文字」兩則一起送（批次 46），
  // 測試要驗得到影片那則的網址，不能只看有沒有送出去。
  async replyOrPushMessages(replyToken, userId, messages) {
    if (state.flexFails) return false; // 批次 178：測「Flex 送不出去 → 退回純文字」
    // 批次 181：記者的「近期活動」清單改成圖像卡。大量既有測試問的是「記者看到的那份清單裡有什麼、點得到什麼」，
    // 所以預設把它攤平成文字＋按鈕記下來（viaFlex 標記、原始訊息放在 calendarFlex），舊斷言照樣驗內容；
    // 要驗卡片本身的測試設 state.rawCalendarFlex = true 拿原始 Flex。
    // 批次 181：技術與洽案、近期新聞、產業趨勢、邀訪窗口也是圖像卡。既有測試驗的是那份文字的版面與內容（編號、分隔線、
    // 信箱網址…），預設讓這幾種卡「送不出去」、走純文字退路，舊斷言照樣驗；要驗卡片本身的測試設 state.reporterCards = true。
    const REPORTER_CARD = /^(工研院技術｜|近期工研院新聞|工研院新聞｜|IEK 產業趨勢|邀訪窗口：(?!想找))/;
    if (!state.reporterCards && (messages || []).some(m => m?.type === 'flex' && REPORTER_CARD.test(m.altText || ''))) return false;
    // 批次 182：選單與選項（領域、窗口、完整新聞稿、這場可以問什麼）也改成卡片上的按鈕。同樣攤平成「文字＋可點的按鈕」，
    // 舊斷言驗的是「記者眼前有哪些按鈕可以點」，卡片上的按鈕與快速回覆都算。
    const calCard = (messages || []).find(m => m?.type === 'flex' && /^(近期活動|產業趨勢：|技術與洽案：|邀訪窗口：想找|完整新聞稿：|《.+》可以問的題目)/.test(m.altText || ''));
    if (calCard && !state.rawCalendarFlex) {
      const texts = [];
      const taps = [];
      const walk = (n) => {
        if (Array.isArray(n)) return n.forEach(walk);
        if (!n || typeof n !== 'object') return;
        if (n.action?.type === 'message') taps.push({ label: n.action.label, text: n.action.text });
        if (n.type === 'text') texts.push(n.text);
        else Object.values(n).forEach(walk);
      };
      walk(calCard.contents);
      const intro = (messages || []).filter(m => m?.type === 'text').map(m => m.text);
      const flat = texts.map(t => (t === '即將舉行' ? '【近期活動】' : /^最近辦過/.test(t) ? t.replace(/^最近辦過（/, '【最近辦過】（') : t));
      const nav = (calCard.quickReply?.items || []).map(i => ({ label: i.action.label, text: i.action.text }));
      sent.push({ kind: 'text', text: [...intro, flat.join('\n')].join('\n\n'), quickReply: [...taps, ...nav], to: userId, push: replyToken === null, viaFlex: true, calendarFlex: messages });
      return true;
    }
    sent.push({ kind: 'flex', messages, text: (messages || []).filter(m => m?.type === 'text').map(m => m.text).join('\n') });
    return true;
  },
  // 批次 60：改成記錄下來。回報是「動畫只有時候才出現」，而當初它只掛在活動問答
  // 那一支上——測試要驗得到「哪幾條路真的呼叫了它」，不能再是一個什麼都不做的空殼。
  //
  // ⚠️ 記在 loadingCalls，**不是** sent。sent 代表「記者在對話裡看到的訊息」，幾十條
  // 既有斷言都靠 out[0] 取第一則回覆；「輸入中」動畫是一個 UI 狀態、不是一則訊息，
  // 混進 sent 會把那些斷言整批推移一格。分開記也比較貼近它實際上是什麼。
  async startLoading(userId, seconds) {
    state.loadingCalls.push({ userId, seconds });
  },
  // 批次 83：記下來——群組裡不該再有照片 push（照人數計費），測試要驗得到。
  async pushImages(userId, images) { (state.imagePushes ||= []).push({ to: userId, images }); return { ok: true, skipped: true }; },
  async createRichMenu() { return 'rm_fake'; },
  async uploadRichMenuImage() { return true; },
  async setDefaultRichMenu() { return true; },
  async listRichMenus() { return state.richMenus; },
  async deleteRichMenu() { return true; },
  async linkRichMenuToUser(userId, id) { state.linkedMenus.set(userId, id); return true; },
  async unlinkRichMenuFromUser(userId) { state.linkedMenus.delete(userId); return true; },
  async pushChartImage(userId, url) {
    if (!url) return { ok: true, skipped: true };
    sent.push({ kind: 'chart', url });
    return { ok: true };
  },
  async getProfile() { return null; }
};

// ── 假的意圖路由 ─────────────────────────────────────────────────────
// routeStaffIntent()／routeIntent() 真的會打 Anthropic，測試裡要換掉。
//
// ⚠️ 這份對照表是「假設模型會這樣判」，不是在測模型判得準不準（那要靠真的跑）。
// 它存在的目的，是讓 handleStaffMessage() 拿到一組固定的路由結果，好驗證**它自己**
// 的邏輯——尤其是「追問哪一場」那段狀態承接。回報的 bug 正是出在這裡：模型把
// 「四足」判成 qa 其實完全合理，錯的是沒有人記得上一句在問什麼。
const EVENT_KEYWORDS = {
  quad: ['四足', '機器人', '經濟部'],
  semi: ['半導體', '封裝'],
  med: ['醫療'],
  soon: ['奈米材料', '前瞻應用']
};

function matchEventIds(text) {
  return Object.entries(EVENT_KEYWORDS)
    .filter(([id, kws]) => {
      const name = state.events.find(e => e[0] === id)?.[1] || '';
      return (name && text.includes(name)) || kws.some(k => text.includes(k));
    })
    .map(([id]) => id);
}

// 批次 78：「某某那場地點改成南港展覽館」「改到 10/30」→ update_event。只是夠測試用的
// 簡化規則，真的判斷在 lib/staff.js routeStaffIntent() 那份 prompt。
const FAKE_FIELD = [['新聞聯絡人', 'press_contact'], ['聯絡人', 'press_contact'], ['地點', 'venue'], ['時間', 'time'], ['日期', 'date'], ['名稱', 'name']];
function fakeUpdate(text) {
  const m = text.match(/(改成|改到|改為|換成|改在)\s*(.+)$/);
  if (!m) return null;
  let value = m[2].trim();
  let field = (FAKE_FIELD.find(([w]) => text.includes(w)) || [])[1] || '';
  const d = value.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (d) { field = field || 'date'; value = `${isoOffset(0).slice(0, 4)}-${d[1].padStart(2, '0')}-${d[2].padStart(2, '0')}`; }
  // 完整日期：測試用 isoOffset() 算相對今天的日期，直接傳 YYYY-MM-DD，不受跨年影響（批次 103）
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) field = field || 'date';
  if (!field && /點/.test(value)) field = 'time';
  return { field, value };
}

function fakeStaffRoute(text) {
  const ids = matchEventIds(text);
  const base = { event_ids: ids, new_event_name: '', new_event_date: '', update_field: '', update_value: '', confidence: 'high' };
  const upd = fakeUpdate(text);
  if (upd) return { ...base, intent: 'update_event', update_field: upd.field, update_value: upd.value };
  if (/^發布|發布$/.test(text)) return { ...base, intent: 'publish' };
  if (/設定圖文選單/.test(text)) return { ...base, intent: 'setup_richmenu', event_ids: [] };
  if (/GEO/i.test(text)) return { ...base, intent: 'geo_status', event_ids: [] };
  if (/後台數據|問答統計|成效/.test(text)) return { ...base, intent: 'event_analytics' };
  if (/媒體訓練/.test(text)) return { ...base, intent: 'training_link' };
  if (/新增活動|建立活動/.test(text)) return { ...base, intent: 'create_event', event_ids: [] };
  if (/最近|哪些活動|活動列表/.test(text)) return { ...base, intent: 'calendar', event_ids: [] };
  if (ids.length) return { ...base, intent: 'qa' };
  return { ...base, intent: 'other', confidence: 'low' };
}

// currentEventHint：批次 16，模擬 lib/router.js routeIntent() 多的 currentEventId
// 提示——沒有其他場次的線索、也不是查活動列表時，「看起來像是在延續目前這場」
// 還是「真的無關」。這裡不是要精準模擬真的 LLM 判斷（那要看真的跑），只用夠讓
// 測試分得清楚「續問視窗合法追問」跟「回報案例的閒聊」兩種情況的簡單規則：
// 文字裡出現「你覺得」這種問別人主觀意見的語氣，判定跟活動無關；否則當作延續。
// 產業趨勢題的判斷放在活動關鍵字之前——真的遇到「半導體」這種同時可能是活動
// 關鍵字（quad 場次沒有，但避免以後加了活動撞到）也可能是產業趨勢問題的字，
// 「趨勢／市場現況／產業現況」這種明確詞優先判成 industry_trend，比較貼近
// lib/router.js 系統提示裡「跟清單中任何一場都無關」的判斷精神。
//
// tech_query 的判斷放在 industry_trend 之前：跟真的系統提示同一個規則（見
// lib/router.js 的說明），問句裡明確提到「工研院」就判成 tech_query，不管句子
// 裡是否同時也出現「趨勢」之類的字——這是刻意選的、對 AI 來說夠機械化的判斷依據，
// 不是猜的。
// 實際回報：問「最近半導體 工研院有什麼新聞嗎」，answerTechQuery() 把整句原話
// 拿去查工研院官網的關鍵字搜尋，查到 0 筆——實測過真的網站，那邊接近精準比對，
// 整句話（含「最近」「有什麼新聞」「嗎」這類語助詞）幾乎都查不到，只有抽出來的
// 核心關鍵字（例如「半導體」）查得到 214 筆。修法是 routeIntent() 判成 tech_query
// 時順手抽一個關鍵字（見 lib/router.js 的說明）。這支不是要精準模擬真的 LLM
// 抽詞（那要看真的跑），只要「大致抽掉常見語助詞、剩下核心關鍵字」就夠測試用，
// 抽得不夠乾淨（例如殘留一兩個字）不影響測試要驗證的重點：呼叫端有沒有真的用
// 這個欄位、而不是繼續傳整句原話下去。
function extractFakeTechKeyword(text) {
  return String(text || '')
    .replace(/工研院|最近|最新|有什麼|有沒有|新聞|進展|技術上|請問|想了解|想問|嗎|呢|[?？！!。]/g, '')
    .replace(/\s+/g, '')
    .trim();
}

// topicHint：模擬 lib/router.js routeIntent() 的 currentTopic 提示——上一則剛回答完
// 的是產業趨勢題還是工研院技術題。這裡同樣不是要精準模擬真的 LLM（那要看真的跑），
// 只用一條夠機械化的規則表達那段提示的精神：這則訊息如果只是一個沒有其他線索的
// 裸名詞（回報截圖裡的「太空」就是這種），就接回上一輪的話題。
//
// ⚠️ 順序刻意排在 currentEventHint 之前：兩個提示對同一個裸名詞會給出不同答案，
// 真的系統提示裡話題那塊排在活動那塊後面（是模型看到的最新一條指示），這裡用
// 順序表達同一件事——不然綁定中問完趨勢再打個裸名詞，會被硬拉回「延續這場活動」，
// 記者拿到的是那場的 AI 說「這部分我沒有資料」，一樣答非所問。
// 「這句話是在接著問上一則趨勢／技術題，還是真的跳去問某一場活動」——模擬批次 58
// 加寬後的話題提示（見 lib/router.js TOPIC_HINTS）。真的提示講的判準是「他問的是不是
// 我剛剛講過的東西」，這裡沒有語意理解可用，用兩件機械化的事表達同一個精神：
//   ① 先擋掉那份「才算真的跳開話題」的否定清單（指名了活動全名／用了「這場」這種
//      指稱詞）——這兩項在真的提示裡也是明文列出來的例外。
//   ② 剩下的算不算接續，就看這句話的核心詞有沒有出現在「我上一則實際答了什麼」裡面。
//      2 個字的滑動視窗夠粗糙但夠用：測試要驗的是「呼叫端有沒有把答案節錄帶上去、
//      路由有沒有真的拿它當依據」，不是模擬 LLM 的比對品質。
function looksLikeTopicFollowUp(text, topicAnswer) {
  const s = String(text || '').trim();
  if (/這場|那場|這次|本場|本次|現場|會場|展區/.test(s)) return false;
  if (state.events.some(e => e[1] && s.includes(e[1]))) return false;
  // 裸名詞（批次 24 就接得住的那種，例如回報截圖裡的「太空」）——這條不需要答案節錄，
  // 話題記憶過期成只剩標籤時也要照樣接得回來。
  if (/^[^\s?？]{2,6}$/.test(s) && !/(什麼|哪|嗎|呢|怎|多少|是否|重點|你|我)/.test(s)) return true;
  if (!topicAnswer) return false;
  const core = extractFakeTechKeyword(s).replace(/有談|有沒有|談到|講到|的|了|嗎|呢|還有|別的/g, '').trim();
  for (let i = 0; i + 2 <= core.length; i++) {
    if (topicAnswer.includes(core.slice(i, i + 2))) return true;
  }
  return false;
}

function fakeReporterRoute(text, currentEventHint, topicHint, topicAnswer, groupChatter = false) {
  const ids = matchEventIds(text);
  // 批次 184：模擬「只猜到一個候選、但沒把握」（記者只打日期＋「研討會」，路由挑得出唯一一場卻不敢說 high）。
  if (/低信心單一候選/.test(text) && ids.length === 1) return { intent: 'qa', event_ids: ids, confidence: 'low' };
  // 批次 83：群組裡沒被叫到的訊息，路由會多收到一段「群組成員彼此也在聊天」的提示
  // （lib/router.js GROUP_CHATTER_HINT）。這裡模擬模型照那段提示做：問「你／你們」私事、
  // 行程的判 other。只是夠測試用的近似，不是在測模型判得準不準。
  if (groupChatter && /^(那)?(你|妳|你們|妳們|我們)[^?？]{0,12}(到|在哪|拿到|集合|出發|吃|去|來)/.test(text)) {
    return { intent: 'other', event_ids: [], confidence: 'low' };
  }
  // 綁定中、而且句子裡有「這場／這次／現場」這種指稱詞 → 在問這一場的事，判 qa。
  // 這是在模擬 lib/router.js currentEventId 那塊提示的精神（「看起來像是在延續、
  // 追問這場活動的內容，請判成 qa」）。批次 57 補上：detectMetaIntent() 那邊同時
  // 收緊了 CALENDAR_RE（「這場還有哪些活動安排」不再被當成查全站清單，見
  // lib/menu.js EVENT_LOCAL_RE），這裡沒有跟上的話，那句話會在這支被判成 calendar，
  // 測不出真正要驗的「交給該場回答」。
  if (currentEventHint && /這場|這次|本場|本次|現場|會場|展區/.test(text)) {
    return { intent: 'qa', event_ids: [currentEventHint], confidence: 'high' };
  }
  if (/最近|哪些活動|活動列表/.test(text)) return { intent: 'calendar', event_ids: [], confidence: 'high' };
  if (/工研院/.test(text)) return { intent: 'tech_query', event_ids: [], confidence: 'high', tech_keyword: extractFakeTechKeyword(text) };
  if (/趨勢|市場現況|產業現況/.test(text)) return { intent: 'industry_trend', event_ids: [], confidence: 'high' };
  // ⚠️ 話題追問要排在活動關鍵字比對（ids）「前面」——這正是回報截圖的形狀：記者問完
  // 產業趨勢後打「有談機器人發展的嗎」，而「機器人」同時也是 quad 那場的關鍵字
  // （EVENT_KEYWORDS），排在後面就永遠輪不到這條，一律被判成那場的活動問答。
  // 真的系統提示裡對應的是「跟活動提示衝突時以話題提示為準」那條明文規則
  // （見 lib/router.js）。
  if (topicHint && looksLikeTopicFollowUp(text, topicAnswer)) {
    return topicHint === 'tech_query'
      ? { intent: 'tech_query', event_ids: [], confidence: 'high', tech_keyword: extractFakeTechKeyword(text) }
      : { intent: 'industry_trend', event_ids: [], confidence: 'high' };
  }
  if (ids.length) return { intent: 'qa', event_ids: ids, confidence: 'high' };
  if (currentEventHint && !/你覺得/.test(text)) return { intent: 'qa', event_ids: [currentEventHint], confidence: 'high' };
  return { intent: 'other', event_ids: [], confidence: 'low' };
}

// answerQuestion 也是走 fetch → Anthropic，這裡一併攔掉，比替換整支 askAnthropic 乾淨。
export function installFetchStub() {
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes('api.anthropic.com')) {
      // 批次 85：模擬 Anthropic 那邊出事（2026-09-24 正式站真的發生過金鑰失效）。
      if (state.anthropicFail === 'auth') {
        return { ok: false, status: 401, json: async () => ({ type: 'error', error: { type: 'authentication_error', message: 'API key is invalid.' } }) };
      }
      if (state.anthropicFail === 'overload') {
        return { ok: false, status: 529, json: async () => ({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }) };
      }
      const body = JSON.parse(opts.body);
      const sys = body.system?.[0]?.text || '';
      // 批次 36 起 system 可能有第二個區塊（跨場次相關資料，見 api/line.js
      // askAnthropic 的 extraSystem）。sys 維持只看第一塊（既有測試都靠它辨識是
      // 哪一場），要驗跨場次就看 sysAll。
      const sysAll = (body.system || []).map(b => b?.text || '').join('\n');
      // routeIntent() 的 currentEventId 提示是獨立的第二個 system 區塊（見
      // lib/router.js 的說明，刻意不塞進第一塊以免打散 ephemeral cache）——
      // 從那段話裡把活動名稱抓出來，反查回 id 給 fakeReporterRoute() 用。
      const sysHint = body.system?.[1]?.text || '';
      const hintName = sysHint.match(/目前這個對話正在問的是「(.+?)」/)?.[1];
      const currentEventHint = hintName ? state.events.find(e => e[1] === hintName)?.[0] : null;
      // 話題提示（currentTopic）可能是第 2 或第 3 個 system 區塊（有沒有活動綁定會
      // 差一塊），所以整份掃過去找特徵字串，不要硬寫索引。
      const allSys = (body.system || []).map(s => s?.text || '').join('\n');
      const topicHint = /上一則我剛回答完的是「產業趨勢」/.test(allSys) ? 'industry_trend'
        : /上一則我剛回答完的是「工研院自己在某項技術/.test(allSys) ? 'tech_query'
        : '';
      // 話題提示裡附的「我上一則實際回答的內容（節錄）」（批次 58，見 lib/router.js
      // recentAnswerHint()）——真的模型靠這段比對「他問的是不是我剛剛講過的東西」，
      // 這裡也一樣，所以要真的從系統提示裡撈出來，不是從 state 走後門拿。撈得到就
      // 代表呼叫端真的把它帶上去了，撈不到 fakeReporterRoute() 自然退回舊行為。
      const topicAnswer = allSys.match(/（節錄）[^「]*「([\s\S]*?)」\s*$/)?.[1] || '';
      const userText = body.messages?.[0]?.content || '';

      // 路由呼叫跟問答呼叫都打同一個端點，用 system prompt 的特徵分辨
      const json = o => ({ ok: true, json: async () => ({ content: [{ type: 'text', text: JSON.stringify(o) }] }) });
      if (sys.includes('內部職員助理')) { staffModelCalls++; return json(state.staffRouteForce ? state.staffRouteForce(userText) : fakeStaffRoute(userText)); }
      if (sys.includes('意圖判斷器') && state.routeForce) { const forced = state.routeForce(userText); if (forced) return json(forced); }
      if (sys.includes('意圖判斷器')) return json(fakeReporterRoute(userText, currentEventHint, topicHint, topicAnswer, /群組成員彼此之間也在聊天/.test(allSys)));

      // 智慧兜底（api/line.js composeFallbackReply()）——四條路都對不上時，用米亞的
      // 口吻針對記者這一句講一段貼題的話。這裡回一段固定的假回覆，並把記者原話一起
      // 記下來，測試才驗得到「送上去的是記者那句話」而不是別的東西。
      // state.fallbackReply 可以覆寫回覆內容，用來測輸出守門（太長／像是 API 失敗
      // 的訊息 → 退回固定文案），見 composeFallbackReply() 的說明。
      if (sys.includes('兜底引導員')) {
        const text = state.fallbackReply ?? '這題我這邊查不到耶 🙂 我手上有的是工研院的活動、產業趨勢跟技術報導，要不要從這幾個方向找找看？';
        sent.push({ kind: 'fallback', text, sys, question: userText });
        return { ok: true, json: async () => ({ content: [{ type: 'text', text }] }) };
      }

      // 問答：system prompt 裡會帶該場的知識庫，從中反推是哪一場回答的。
      // sys 一併存起來——媒體邀請函測試要驗證 system prompt 裡到底帶的是正式新聞稿
      // 還是邀請函內容，不能只看「有沒有回答」。userText 也存起來——實際回報的
      // bug：按「產業趨勢分析」這種按鈕文字直接當「使用者這一輪的話」丟給 AI，
      // 記者跟按鈕不是同一種輸入，要能驗證呼叫端到底送了什麼字串上去，不能只看
      // system prompt。
      const ev = state.events.find(e => sys.includes(e[1]))?.[0] || 'unknown';
      // msgs：整個 messages 陣列。批次 28 的對話記憶會在使用者這一則「前面」補上一輪
      // user／assistant（見 api/line.js buildTurnHistory()），只看 question（＝
      // messages[0]）分不出有沒有回放，要驗回放就得看整串。
      // state.noDataKeyword 設了字串時，模擬 AI 判斷「背景資料答不出這題」而在結尾加上
      // 機器可讀標記（見 api/line.js lineExtraRules() 那條規則與 extractNoDataKeyword()）。
      // state.answerText 設了字串時，模擬模型吐出那段原始文字（用來測 Markdown 清理）。
      // 標記只該出現在「活動問答」那份 prompt 的回覆裡——官網補查那支（批次 38 的
      // answerFromItriNews）是另一份 prompt、沒有要求標記，模擬時也不該吐標記出來。
      const isEventQa = sys.includes('【本次活動背景資料】');
      // 官網補查那一支（answerFromItriNews）是另一份 prompt。要驗「它自己說答不出來
      // 的時候，呼叫端不能把那段話當答案用」，就得能單獨控制它的輸出。
      const isNewsDigest = sys.includes('工研院官網新聞中心 搜尋');
      if (isNewsDigest && state.newsDigestText) {
        sent.push({ kind: 'digest', text: state.newsDigestText, sys, sysAll, question: userText });
        return { ok: true, json: async () => ({ content: [{ type: 'text', text: state.newsDigestText }] }) };
      }
      const answerText = state.answerText
        ? state.answerText
        : (state.noDataKeyword && isEventQa)
          // ⚠️ 標記刻意放在**警語前面**，不是整段最後——那是實際回報的形狀（批次 33）：
          // lib/prompt.js 的警語規則佔住最後一行，標記被擠到它前面。第一版的正則錨定
          // 在字串結尾，就是在這個形狀上漏掉的。
          ? `這部分我沒有資料。我手上的資訊主要是本次論壇的活動相關內容。\n\n如果你是想詢問出席的國際專家，現場包括美國、日本等 38 國代表。\n\n若需更詳細的出席名單，建議洽新聞聯絡人 徐喬涵 03-5915128。\n[[NO_DATA:${state.noDataKeyword}]]\n\n內容僅供參考，以工研院官網新聞稿或發言為準。`
          : '（假回答）';
      sent.push({ kind: 'answer', event: ev, text: answerText, sys, sysAll, question: userText, msgs: body.messages });
      return { ok: true, json: async () => ({ content: [{ type: 'text', text: answerText }] }) };
    }
    // lib/industry-trends.js fetchIndustryTrendDigest() 打的 IEK 免費焦點清單頁。
    if (u.includes('ieknet.iek.org.tw')) {
      if (state.iekFetchFail) return { ok: false, status: 500, text: async () => '', json: async () => ({}) };
      return { ok: true, text: async () => state.iekHtml || '' };
    }
    // lib/itri-news.js fetchItriNews() 打的工研院官網新聞中心清單頁（含 &keyword=
    // 搜尋參數）。預設不管有沒有帶關鍵字都回同一份假 HTML——大多數測試要驗證的是
    // 「查到結果／查無結果／抓取失敗」三種分支，不是真的模擬關鍵字比對。
    // itriKeywordMustInclude 設了字串時才會真的看 keyword 參數：只有真的包含那個
    // 字串才回 state.itriHtml，其餘（含沒帶關鍵字）一律回空清單——用來模擬真的
    // 官網「接近精準比對」搜尋的落差（整句問句查不到、去語助詞剩下的關鍵字才查
    // 得到），見 fetchItriNews() 查無資料自動重試那段、test-flow.mjs 情境 18 的
    // 驗證。
    // 批次 121：官網「產業服務」技術清單與內容頁（lib/itri-tech.js）。要放在下面通用的 itri.org.tw 分支之前。
    if (u.includes('itri.org.tw') && u.includes('DisplayStyle=13')) {
      if (state.techFetchFail) return { ok: false, status: 500, text: async () => '', json: async () => ({}) };
      if (u.includes('DisplayStyle=13_content')) {
        const id = (u.match(/Trt_idx=(\d+)/) || [])[1];
        const t = TECH_DB.find(x => x.id === id);
        if (!t || state.techDetailFail === id) return { ok: false, status: 500, text: async () => '', json: async () => ({}) };
        return { ok: true, text: async () => techDetailHtml(t) };
      }
      return { ok: true, text: async () => techListHtml(u) };
    }
    if (u.includes('itri.org.tw')) {
      if (state.itriFetchFail) return { ok: false, status: 500, text: async () => '', json: async () => ({}) };
      if (state.itriKeywordMustInclude) {
        const kw = decodeURIComponent((u.match(/[?&]keyword=([^&]*)/) || [])[1] || '');
        if (!kw.includes(state.itriKeywordMustInclude)) return { ok: true, text: async () => '' };
      }
      return { ok: true, text: async () => state.itriHtml || '' };
    }
    return { ok: false, status: 500, text: async () => '', json: async () => ({}) };
  };
}
installFetchStub();

// ── lib/photo-upload.js（批次 79）────────────────────────────────────
export const photo = {
  async saveEventPhoto(eventId, messageId) {
    if ((state.photoFailIds || []).includes(messageId)) throw new Error('模擬下載失敗');
    (state.photoUploads ||= []).push([eventId, messageId]);
    return `https://x.public.blob.vercel-storage.com/line-${eventId}-${messageId}.jpg`;
  }
};
