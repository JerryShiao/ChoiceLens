# ChoiceLens（自動化人生決策分析系統）

Google Apps Script Web App + Google Sheets + Gemini API。

後端依職責分成這些檔案，全部放在 `src/`：

- `Code.gs`：`doGet`、`generateGuidedMenu`、`submitAndAnalyze`、`getDecisionReport`
- `Config.gs`：常數、框架路由、Schema 與工作表標題
- `Sheets.gs`：試算表讀寫、鎖、Session 狀態與過期紀錄清理
- `Gemini.gs`：模型鏈、呼叫、重試，以及選單與報告清洗
- `Validation.gs`：輸入驗證、矩陣計算、限流與對外錯誤
- `Prompts.gs`：Gemini 提示詞
- `Tests.gs`：編輯器驗收入口與自動檢查
- `Index.html`：三層漏斗單頁介面
- `Stylesheet.html`：前端樣式片段
- `JavaScript.html`：前端流程、草稿與報告渲染
- `appsscript.json`：權限與 Web App 設定

## 本地開發

1. 安裝 Node.js 22+ 與 `npm install -g @google/clasp`
2. 開啟 Apps Script API：https://script.google.com/home/usersettings
3. `clasp login`
4. 編輯 `src/` 後執行 `clasp push`
5. 在 GAS「專案設定 → 指令碼屬性」設定 `GEMINI_API_KEY`、`GEMINI_MODEL`、`SPREADSHEET_ID`。建議把 `GEMINI_MODEL` 設成較快的 `gemini-3.5-flash-lite`。可選設定 `GEMINI_MODEL_FALLBACKS`（逗號分隔的備援模型）。未設時，主模型失敗會自動改打 `gemini-3.5-flash-lite`；若主模型已是它，則改打 `gemini-3.1-flash-lite`
6. 若 `clasp push` 顯示 `Skipping push.`，代表 `appsscript.json` 有變更且目前終端無法跳出確認；此時改用 `clasp push --force`

## 資安約定

- 名稱以 `_` 結尾的函式為私有，不會出現在編輯器下拉選單，前端 `google.script.run` 也無法呼叫。
- 前端可呼叫的業務入口僅限 `doGet`、`generateGuidedMenu`、`submitAndAnalyze`、`getDecisionReport`。
- 歷史回顧只靠 `SessionId` 查詢，不另做登入綁定。找不到、未完成、超過 30 天或格式不合格時，都回同一則公開訊息，不揭露試算表內容。
- 編輯器驗收入口為公開函式，但會檢查執行來源；若從 Web App 呼叫會被拒絕。
- `runScheduledCleanup` 只允許時間觸發或編輯器執行；Web App 呼叫會被拒絕。
- 開發階段 Web App 部署請維持「執行身分：我 / 誰可以存取：僅自己」。
- API 金鑰只放在指令碼屬性，不可寫進程式或提交到 GitHub。建議將 GitHub 儲存庫設為 private。
- 寫入 Google Sheets 前會處理公式注入；Gemini 失敗時只回傳固定短訊息，不把原始 API body 丟給前端。
- Gemini 呼叫會依序使用主模型與備援模型。`429` 配額用盡或 `404` 模型不可用時立刻換下一個模型；`503` 過載或輸出不合格時先重試同一模型一次，仍失敗再換模型。金鑰或請求格式錯誤會立刻停止。成功時執行紀錄會寫出實際使用的模型名稱。
- 預設呼叫使用思考層級 `MINIMAL` 並限制輸出長度。若模型不接受思考層級，會改送不含該參數的請求。程式不會改寫你已設定的 `GEMINI_MODEL`；若要加快測試，請自行把該屬性改成 `gemini-3.5-flash-lite`。未勾選強化思考時，品質可能比更高階主模型低。
- 新增 `script.processes` 或 `script.scriptapp` 權限後，第一次在編輯器執行驗收或安裝清理觸發時需要重新授權。驗收函式會先等待約 2 秒查詢執行來源，這是為了拒絕 Web App 呼叫。若出現授權畫面，請同意新增的權限。
- 來源檢查需要 Apps Script 綁定標準 Google Cloud 專案，並在該專案啟用 Apps Script API。
- 驗收函式只有在同名執行紀錄恰好一筆、來源為編輯器且開始時間吻合時才放行。`runScheduledCleanup` 另外允許 `TIME_DRIVEN`。請勿同時執行同一個受保護函式。

## 編輯器驗收

私有函式如 `setupSpreadsheet_` 不會出現在下拉選單。Apps Script 編輯器的下拉選單只列出目前開啟檔案的函式，執行驗收前請先開啟 `Tests.gs`。請改跑這些公開入口：

1. `runSetupSpreadsheet`：建立或校正 `Sessions`、`Responses` 標題列，不會清空既有資料
2. `runTestUnitChecks`：不呼叫 Gemini 的單元檢查；過程中的錯誤訊息是預期的測試情境
3. `runTestWriteSessionRow`：寫入並讀回一筆測試 Session
4. `runTestCallGeminiJSON`：確認 Gemini 結構化輸出可用
5. `runTestGenerateGuidedMenu`：確認框架路由與 Schema #1
6. `runTestNoDirection`：A 類型完整流程
7. `runTestSubmitAndAnalyze`：B 類型完整流程，含加權矩陣
8. `runTestFearOfFailure`：C 類型完整流程
9. `runTestGetDecisionReport`：先跑完一筆 B 類型分析，再用 `SessionId` 查回報告
10. `runEditorChecks`：依序執行步驟 1 到 8，最後印出「全部驗收檢查通過」。回顧讀寫已包含在單元檢查與完整流程中
11. `runInstallCleanupTrigger`：安裝或重設每日清理觸發；會先刪除同名舊觸發
12. `runScheduledCleanup`：立刻清理過期紀錄；未完成列保留 3 天，完成列保留 30 天
13. `runTestCleanupExpiredRecords`：寫入過期與未過期測試列後執行清理。這會刪除試算表上**所有**已過期列

`runEditorChecks` 不包含安裝觸發與清理測試，避免全套驗收誤刪仍想保留的舊紀錄。

任何檢查失敗都會中止並顯示「檢查失敗：…」。`runEditorChecks` 約呼叫 Gemini 8 次；若超過 Apps Script 6 分鐘上限，請改為逐一執行。主模型若是免費層配額較緊的模型（例如 `gemini-helium`），備援鏈是為了讓測試較不容易因 429 / 503 中斷；整條鏈仍會消耗各模型自己的配額。

## 資料保留與定期清理

- 未完成列（Sessions 仍非 `COMPLETED`，且 Responses 沒有同一 `SessionId`）保留 3 天，以 `CreatedAt` 起算。
- 完成列（`Stage` 為 `COMPLETED`，或 Responses 已有報告）保留 30 天，以 `CompletedAt` 起算；沒有完成時間時改用 `CreatedAt`。
- 到期後刪除同一個 `SessionId` 的 Sessions 列與 Responses 列。找不到對應 Session 的孤兒報告，也依 `CompletedAt` 保留 30 天。
- 時間無法解析的列不會刪除。分析進行中的 Session 本次會跳過。
- 每日清理觸發預設在 `Asia/Taipei` 凌晨 3 點執行 `runScheduledCleanup`。

安裝步驟：

1. `clasp push`；若 `appsscript.json` 有變更且出現 `Skipping push.`，改用 `clasp push --force`
2. 在編輯器執行任一需新權限的函式，同意 `script.scriptapp`
3. 開啟 `Tests.gs`，執行 `runInstallCleanupTrigger`
4. 在 Apps Script「觸發條件」確認只有一筆每日清理觸發

之後可手動執行 `runScheduledCleanup`。若要確認 Web App 無法呼叫清理函式，可對測試部署呼叫 `runScheduledCleanup`，應收到拒絕訊息。

## 使用 Web App

1. 在 Apps Script 編輯器選「部署 → 測試部署」，開啟 `/dev` 網址。
2. 完成狀態分類、引導問題；若是 B 類型，再填兩個選項與 3 到 5 個評估維度。
3. 若希望報告較深入，可在送出前勾選「強化思考」。這會拉長等待，且不保證品質一定提升。未勾選時走較快的預設路徑。引導問題固定走快速產生。
4. 送出後查看報告。B 類型會顯示加權總分圖與各維度分數圖；若有量表題，也會顯示你自己填的分數。結果頁會顯示 `SessionId` 與回顧連結，也可下載純文字摘要。下載在瀏覽器產生，不會寄 Email。
5. 填答會暫存在這個瀏覽器的 `localStorage`。重新整理可回到未完成階段；分析完成或按「重新開始」會清除草稿。載入期間會顯示估計進度，這不是模型的實際完成率。
6. 若要回顧，可在首頁貼上 `SessionId`，或開啟結果頁的回顧連結。只有已完成且仍在 30 天保留期內的報告可以查回；到期後即使列尚未被清理，也無法再回顧。

### 確認 Web App 無法執行驗收函式

正式頁不再放置除錯按鈕。若要重測，可在瀏覽器主控台執行 `google.script.run.withFailureHandler(function (error) { console.log(error.message); }).runTestWriteSessionRow();`，應看到「此驗收函式僅能在 Apps Script 編輯器執行」。

## 公開 API

- `generateGuidedMenu(profile)`：寫入 Sessions，回傳 `sessionId` 與動態引導選單
- `submitAndAnalyze(sessionId, profile, answers, deepThinking)`：執行框架運算並回傳 `{ sessionId, frameworksUsed, matrixScores, reversibility, report, questions, answers }`。`deepThinking` 只有嚴格的 `true` 才會讓報告改用較高思考層級
- `getDecisionReport(sessionId)`：讀回已完成且仍在 30 天保留期內的報告。回傳形狀與分析結果相容，並附上量表重繪需要的 `questions` 與 `answers`。找不到、未完成、過期或格式不合格時回傳固定公開訊息
