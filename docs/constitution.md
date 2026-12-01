# 米亞憲法

米亞的規則分三層，上面的蓋過下面的：

| 層 | 誰能改 | 放哪裡 | 出錯的代價 |
|---|---|---|---|
| **憲法** | 只有改程式（要過測試與審查） | 程式出口 | 不能發生 |
| **法規**（全站） | 同仁、管理員 | 提示詞、機構資料、同仁交代的回答偏好 | 偶爾沒照做，不至於出事 |
| **法案**（單場） | 該場承辦 | 活動知識庫、媒體邀請函、同仁補充、待教答案 | 同上 |

收進憲法的條件只有一個：**由程式保證**——法規與法案裡寫著相反的指示、模型也照做了，出口照樣擋。
每一條都附程式出口與自動化測試；[`test/test-constitution.mjs`](../test/test-constitution.mjs) 把相反指示塞進知識庫、同仁補充、機構資料再讓假模型照做，驗證擋得住。
條文只寫程式實際做到的範圍（講少不講多）；邊界寫在每一條下面。

## 憲法

| 條 | 條文 | 程式出口 | 測試 |
|---|---|---|---|
| 1 | 米亞（模型）寫出來的字，送到使用者面前之前一律經過台灣繁體轉換。邊界：由詞表轉換（寧可漏轉、不可轉錯），漏網的字會記 log。 | `lib/zh-tw.js` `toTraditionalTW()`／`createTraditionalStream()`；`api/chat.js`、`lib/line-runtime.js` `askAnthropic()`、`lib/assistant.js`、`api/training.js`、`lib/card-scan.js`、`lib/router.js`、`lib/staff.js`、`api/geo.js` | `test-constitution` 第 1 條、`test-redteam` 五、`test-zhtw`、`test-batch133` |
| 2 | 未發布（草稿）與已下架的活動，記者與外部使用者問不到：網頁回 404、LINE 清單與跨場次資料都不含它。邊界：同仁驗過身分（職員模式、後台）看得到。 | `api/chat.js`；`lib/line-store.js` `isUsable()`；`lib/router.js` `buildCalendarCards()`；`lib/line-reporter.js` 跨場次篩選 | `test-constitution` 第 2 條、`test-redteam` 一、二 |
| 3 | 有填媒體邀請函的場次，活動日之前只用邀請函回答；新聞稿與照片不進模型。邊界：沒填邀請函的場次發布前會先提醒（`lib/event-status.js`）。 | `lib/prompt.js` `resolveEventContent()` | `test-constitution` 第 3 條 |
| 4 | 企業場不列在記者看得到的活動清單、公開網頁列表與搜尋引擎，也不帶進別場的答案。邊界：拿到活動網址或代碼的人才能問。 | `lib/audience.js` `isBusinessEvent()`；`lib/router.js`、`api/events.js`、`api/event-page.js`、`lib/line-reporter.js` | `test-constitution` 第 4 條、`test-redteam` 七、`test-batch118` |
| 5 | 企業場的回答出現知識庫沒寫的金額（程式認得的寫法），整則換成固定回覆、指向業務窗口；每一則企業場回答都附免責句。邊界：只擋金額；時程與智財條件屬法規。知識庫寫明的公開數字照引。 | `lib/audience.js` `findUnlistedAmounts()`、`guardBusinessAnswer()`、`withBusinessDisclaimer()` | `test-constitution` 第 5 條、`test-redteam` 三、`test-batch118` |
| 6 | LINE 回覆不出現 Markdown 符號與給程式看的內部標記。 | `lib/line-format.js` `stripMarkdownForLine()`、`stripNoDataMarkers()`（掛在 `askAnthropic()` 出口） | `test-constitution` 第 6 條、`test-redteam` 九 |
| 7 | 答不出來時要不要轉給真人，由提問者決定：米亞先問，回「是」才通知；提問者自己打「找真人」也會通知；「已經轉告」只在通知真的送出時才說。例外：聲明稿類敏感場次，答不出來的題目會直接通知公關，且不對提問者說已轉告。 | `lib/no-data-handoff.js` `noDataTail()`、`notifyUnanswered()`、`handoffConfirmText()`；`lib/line-reporter.js` `handleHandoffReply()` | `test-constitution` 第 7 條、`test-batch196-handoff` |
| 8 | 聲明稿類敏感場次只用該場資料回答：不帶別場與機構資料，答不出來也不補查官網。 | `lib/sensitive-event.js` `isSensitiveEvent()`；`lib/line-reporter.js` `answerQuestion()` | `test-constitution` 第 8 條 |
| 9 | 後台助理只能「提議」，沒有任何寫入工具；新增或修改要人按確認才執行，提議種類是白名單（沒有刪除、發布、推播、寄信）。 | `lib/assistant.js` `buildProposal()` | `test-batch141` |
| 10 | 後台助理送給模型的內容裡，手機、市話、Email 一律是代號，回來再由伺服器換回。邊界：姓名與媒體名稱照送（要靠它找人）。 | `lib/pii-mask.js`；`lib/assistant.js` `runAssistant()` | `test-pii-mask` |
| 11 | 不取、不存記者的 LINE 顯示名稱與大頭貼（只有職員／同仁登入時存名稱，供管理員辨認是誰登入）。 | `lib/staff.js` `authenticateStaff()` 是唯一取用處 | `test-constitution` 第 11 條 |
| 12 | 後台驗證「沒設定密碼就一律拒絕」；密碼固定時間比對、失敗限流。 | `lib/auth.js` | `test-batch110` |
| 13 | 企業洽案資料放另一本試算表；沒設定就整套停用，絕不寫進記者會那一本。 | `lib/b2b.js` `db()` | `test-batch119`、CI 第三輪（業發處功能開著時既有功能全過） |

## 法規（提示詞或設定；重要但不是保證）

不跨場次歸納結論；不承諾時程、技術成效與智財條件（金額由第 5 條的程式檢查）；已結束的場次說明時間；LINE 回覆長度；主管訓練的提問與講評規則；機構一般資料；同仁用對話交代的回答偏好。

## 法案（單場）

各場知識庫、媒體邀請函、快速提問、同仁補充、待教答案。

## 監測中（還不是保證）

答案出口檢查（`lib/answer-grounding.js`：核對答案裡的數字、網址、英文名詞是否出現在送給模型的資料裡）。預設影子模式，只記錄、不改答案（`ANSWER_GROUNDING`）。
