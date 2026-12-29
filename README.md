# ChoiceLens（自動化人生決策分析系統）

Google Apps Script Web App + Google Sheets + Gemini API。

## 本地開發

1. 安裝 Node.js 22+ 與 `npm install -g @google/clasp`
2. 開啟 Apps Script API：https://script.google.com/home/usersettings
3. `clasp login`
4. 編輯 `src/` 後執行 `clasp push`
5. 在 GAS「專案設定 → 指令碼屬性」設定 `GEMINI_API_KEY`、`GEMINI_MODEL`、`SPREADSHEET_ID`