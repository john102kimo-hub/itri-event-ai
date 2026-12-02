# AI 資料流盤點：每一次呼叫外部模型，送出什麼

盤點日期：2026-12-01（逐一讀程式核實，不是推測）。只寫目前程式的實際行為；程式改了，這張表要跟著改。

**資料類別**
- **公開**：已發布、對外本來就看得到的資料（新聞稿、邀請函、活動基本資料、官網新聞）。
- **內部**：尚未發布或只給同仁的資料（草稿、活動前的新聞稿、全站問答紀錄、掃描結果）。
- **個資**：可指向特定自然人（姓名、聯絡方式、聲音）。
- **企業資料**：客戶／合作企業相關（企業場的活動名稱與知識庫）。

「活動知識庫」「邀請函」指的是試算表 `events` 分頁裡的欄位；草稿與已下架場次不會出現在記者問答裡。

## 一、記者與外部使用者會碰到的呼叫

| # | 呼叫處（檔案／函式） | 供應商・模型 | 送出什麼 | 類別 | 主要保護（程式） |
|---|---|---|---|---|---|
| 1 | 網頁問答 `api/chat.js`（拒答時重答：`retryRefusedOnSonnet`） | Anthropic：`claude-haiku-5-5`；拒答重答 `claude-sonnet-5-5` | 該場知識庫（活動前只送邀請函，見 `lib/prompt.js` `resolveEventContent()`）、照片圖說與網址、日期時間地點與新聞聯絡人（姓名電話）、使用者最近最多 12 則對話（每則 ≤8,000 字）。**不送**媒體名稱、記者姓名、client_id、IP | 公開＋使用者自己打的字（可能含個資） | 草稿／下架回 404；限流；長度上限；企業場金額出口檢查（`lib/audience.js`）；繁體出口；拒答處理；答案出口檢查（`lib/answer-grounding.js`，預設只記錄） |
| 1b | 同仁試問「模擬記者會當天」（`api/chat.js`，需該場編輯碼或後台密碼） | 同上 | 同上，但活動日之前也送正式新聞稿 | 內部 | 驗身分才放行；問答記成內部職員，不算進統計 |
| 2 | LINE 活動問答 `lib/line-reporter.js` `answerQuestion()` → `lib/line-runtime.js` `askAnthropic()` | Anthropic：`claude-sonnet-5-5`（含伺服器端備援） | 該場知識庫／邀請函、同仁補充與語氣偏好（`bot_memory`）、機構一般資料、跨場次相關活動的資料（僅已發布、非企業場）、活動基本資料、上一輪對話、這一句。**不送** LINE userId 與顯示名稱 | 公開＋同仁補充＋使用者自己打的字 | 草稿不進跨場次與清單；聲明稿類場次不帶跨場次資料；企業場與聲明稿類場次不帶機構資料；金額出口檢查；繁體與 Markdown 出口；拒答固定句 |
| 3 | LINE 產業趨勢 `answerIndustryTrend()`、機構問答 `answerOrgFaq()`、聽不懂時的引導 `composeFallbackReply()`（皆經 `askAnthropic()`） | 同上 | IEK 公開焦點清單或機構一般資料（或固定引導規則）＋使用者這一句 | 公開＋使用者自己打的字 | 同上 |
| 4 | LINE 補查官網 `lib/line-nodata.js` `answerFromItriNews()` | 同上 | 工研院官網新聞中心的標題與摘要＋使用者這一句 | 公開＋使用者自己打的字 | 同上；模型講不出答案就只附連結 |
| 5 | LINE 判斷問題類型 `lib/router.js` `routeIntent()` | Anthropic：`claude-haiku-5-5` | 記者版活動清單（排除草稿、下架、企業場；目前綁定的那場例外）、目前話題提示與上一則回答節錄、使用者這一句（≤500 字） | 公開＋使用者自己打的字 | 清單過濾（`buildCalendarCards`）；逾時 15 秒；只接受固定的意圖種類與清單內的場次 id。群組裡只有 @ 米亞、或程式判斷是在對米亞說話的訊息才會送（`lib/line-group.js`） |

## 二、同仁／管理員後台的呼叫

| # | 呼叫處 | 供應商・模型 | 送出什麼 | 類別 | 主要保護（程式） |
|---|---|---|---|---|---|
| 6 | LINE 職員模式判斷意圖 `lib/staff.js` `routeStaffIntent()` | Anthropic：`claude-haiku-5-5` | 全部活動清單（含草稿與企業場的名稱、日期、狀態）、同仁這一句（≤500 字；更新聯絡人時會含姓名電話）、今天日期 | 內部＋企業資料（活動名稱）＋個資（同仁打的字） | 僅通過職員身分的 LINE 使用者；回覆只接受固定的意圖與欄位，改資料仍需確認 |
| 7 | 後台助理 `lib/assistant.js` `runAssistant()`（`api/events.js` `assistant_chat`） | Anthropic：`claude-haiku-5-5` | 對話、記憶、唯讀工具結果：活動清單與知識庫節錄、新聞聯絡人、報名摘要（查詢時含報名者姓名與媒體）、記者名單查詢（姓名、媒體、路線、受邀紀錄）、問答紀錄節錄、待教清單、AI 能見度統計。**常見寫法的手機、市話、Email 送出前換成代號**（`lib/pii-mask.js`），回覆時由伺服器換回 | 內部＋個資（姓名、媒體） | 僅管理員密碼；模型只能讀與「提議」，寫入要人按確認（白名單）；聯絡方式代號化（`test/test-pii-mask.mjs`） |
| 8 | 名片翻拍 `lib/card-scan.js` `scanCard()`（`api/media.js` `card_scan`） | Anthropic：`claude-haiku-5-5` | **名片照片**（姓名、單位、職稱、電話、Email） | 個資 | 管理員或同仁連結；操作者自己按才送；照片不存檔；讀出的只是草稿，人確認才寫入；同仁看到的既有資料遮罩（`maskEmail`／`maskPhone`） |
| 9 | 主管訓練出題與評語 `api/training.js`（`buildReporterPrompt`／`buildEvaluatePrompt`） | Anthropic：`claude-sonnet-5-5` | 該場知識庫（訓練常在發布前；「彙整」模式帶入多場，含草稿與企業場，僅管理員）、記者實際問過的問題（含媒體名稱；對象選企業客戶或審查委員時**不送**）、受訓者自填的稱謂與主題、對話逐字稿、語速等量測 | 內部＋個資（稱謂、回答內容）；彙整模式含企業資料 | 僅該場編輯碼或後台密碼；訓練紀錄不進記者問答紀錄 |
| 10 | 主管訓練語音轉寫 `api/training.js` `transcribeAnswer()` | Google Gemini；設定了 `OPENAI_API_KEY` 時改用 OpenAI | **錄音**＋提示（活動名稱與知識庫前 300 字） | 個資（聲音）＋內部 | 伺服器不存錄音（只回傳逐字稿）；大小與格式檢查 |
| 11 | 主管訓練即時字幕 `public/training.html` `setupSpeechRecognition()` | 使用者瀏覽器內建語音辨識 | 錄音期間的聲音，由瀏覽器處理（有些瀏覽器會送到廠商的伺服器） | 個資（聲音） | 只作畫面回饋與備援 |
| 12 | AI 能見度掃描 `api/geo.js` `probeClaude`／`probeGemini`／`probeOpenAI`／`probePerplexity` | Anthropic、Google Gemini（OpenAI、Perplexity 僅在設定各自金鑰時啟用），皆開網路搜尋 | 題庫裡的公開主題問句 | 公開 | 自動生成題目時濾掉含工研院名稱的問句 |
| 13 | AI 能見度判官與題目生成 `api/geo.js` `askJSON()`（`judgePrompt`／`genPrompt`） | Gemini 或 `claude-haiku-5-5` | 品牌與對照單位名稱、問句、各引擎的回答；生成題目時只送關鍵字 | 公開 | 分數由程式計算，模型只做觀察 |
| 14 | AI 能見度「發稿建議」`api/geo.js`（`advise`） | 同 13 | **同仁貼上的新聞稿／文案初稿**（可能尚未發布，≤6,000 字）＋歷史掃描統計 | 內部 | 管理員或同仁連結；同仁自己貼、自己按 |

| 15 | 洽案前 AI 情報卡 `lib/b2b-intel.js`（`api/events.js` `b2b_intel`，同仁按按鈕才跑） | Anthropic：`claude-sonnet-5-5`＋網路搜尋（搜尋詞由模型依公司名稱產生）；有 `ANTHROPIC_API_KEY_BUSINESS` 就用那一把 | **只有公司名稱**。不送聯絡人、職稱、電話、Email、需求、領域、洽詢編號 | 企業資料（名稱本身公開；「這家公司在洽詢」是未公開的業務資訊，提示詞不寫洽談背景） | 公司欄混到個資、網址、指令就整個不送；僅管理員或該筆承辦人；每天 20 次、同公司 7 天快取；來源只認搜尋工具回傳的網址（`test/test-batch218.mjs`） |

公司名稱是外部填的自由文字，程式的把關是規則比對，擋不住所有寫法；按下前畫面會顯示要送出的名稱讓同仁確認。

`lib/ai-refusal.js` `postAnthropic()` 只是包裝：被安全分類器攔下時，Anthropic 可能改用同公司另一個模型重答，送出的內容相同。

## 三、我們這邊保存什麼

- 記者與 LINE 的問答寫進 `qa_log`（問題、回答、媒體名稱、網頁版另有記者姓名）；LINE 另記每位使用者目前綁定的場次、最近話題與自報的媒體名稱（`line_users`）。記者的 LINE 顯示名稱與大頭貼不存。
- 主管訓練寫進 `training_log`／`training_qa`（受訓者稱謂、題目、回答、分數）。語音檔不存。
- AI 能見度掃描結果寫進 `geo_runs`。
- 伺服器日誌記用量（`[ai-usage]` token 與估價）、拒答分類、少量除錯用文字節錄。
- 後台助理的對話不存伺服器（瀏覽器自己保留）；使用者確認「記住」的內容才寫入 `assistant_memory`。

## 四、供應商怎麼處理資料（官方條款，2026-12-01 查閱；以官方現行版本為準）

| 供應商 | 是否用 API 內容訓練模型／改進產品 | 保存 | 出處 |
|---|---|---|---|
| Anthropic（API 商用條款） | 不用客戶內容訓練模型 | API 輸入與輸出預設 30 天內自動刪除；被信任與安全機制標記者最長 2 年 | [Commercial Terms](https://www.anthropic.com/legal/commercial-terms)、[資料保存說明](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data) |
| Google Gemini API | **付費服務**：不用於改進產品；**免費服務**：用於改進產品，且可能由真人審閱 | 付費服務為偵測濫用保存一段時間；搜尋接地功能保存 30 天 | [Gemini API 條款](https://ai.google.dev/gemini-api/terms) |
| OpenAI API（僅在設定金鑰時使用） | 預設不用於訓練 | 濫用監控日誌最長 30 天 | [Your data](https://platform.openai.com/docs/guides/your-data) |
| Perplexity（僅在設定金鑰時使用） | 啟用前需另行確認條款 | — | — |
| 瀏覽器語音辨識 | 由瀏覽器廠商的政策決定 | — | [MDN SpeechRecognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition) |
