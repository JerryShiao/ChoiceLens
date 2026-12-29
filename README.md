# ChoiceLens（自動化人生決策分析系統）

Google Apps Script Web App + Google Sheets + Gemini API。

## 本地開發

1. 安裝 Node.js 22+ 與 `npm install -g @google/clasp`
2. 開啟 Apps Script API：https://script.google.com/home/usersettings
3. `clasp login`
4. 編輯 `src/` 後執行 `clasp push`
5. 在 GAS「專案設定 → 指令碼屬性」設定 `GEMINI_API_KEY`、`GEMINI_MODEL`、`SPREADSHEET_ID`
6. 若 `clasp push` 顯示 `Skipping push.`，代表 `appsscript.json` 有變更且目前終端無法跳出確認；此時改用 `clasp push --force`

## 資安約定

- 名稱以 `_` 結尾的函式為私有，不會出現在編輯器下拉選單，前端 `google.script.run` 也無法呼叫。
- 前端可呼叫的業務入口僅限 `doGet`、`generateGuidedMenu`、`submitAndAnalyze`。
- 編輯器驗收入口為公開函式，但會檢查執行來源；若從 Web App 呼叫會被拒絕。
- 開發階段 Web App 部署請維持「執行身分：我 / 誰可以存取：僅自己」。
- API 金鑰只放在指令碼屬性，不可寫進程式或提交到 GitHub。建議將 GitHub 儲存庫設為 private。
- 寫入 Google Sheets 前會處理公式注入；Gemini 失敗時只回傳固定短訊息，不把原始 API body 丟給前端。
- 新增 `script.processes` 權限後，第一次在編輯器執行驗收函式時需要重新授權。驗收函式會先等待約 2 秒查詢執行來源，這是為了拒絕 Web App 呼叫。若出現授權畫面，請同意新增的權限。

## 編輯器驗收

私有函式如 `setupSpreadsheet_` 不會出現在下拉選單。請改跑這些公開入口：

1. `runSetupSpreadsheet`：建立或校正 `Sessions`、`Responses` 標題列，不會清空既有資料
2. `runTestWriteSessionRow`：寫入一筆測試 Session
3. `runTestCallGeminiJSON`：確認 Gemini 結構化輸出可用
4. `runTestGenerateGuidedMenu`：確認框架路由與 Schema #1
5. `runTestSubmitAndAnalyze`：確認加權矩陣、Schema #2 與 Responses 寫入
6. `runEditorChecks`：依序執行以上全部步驟

## 公開 API

- `generateGuidedMenu(profile)`：寫入 Sessions，回傳 `sessionId` 與動態引導選單
- `submitAndAnalyze(sessionId, profile, answers)`：執行框架運算並回傳 `{ frameworksUsed, matrixScores, reversibility, report }`
