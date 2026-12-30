/**
 * 試算表讀寫、鎖與 Session 狀態。
 */

/** 本次執行中已開啟的試算表，避免重複開啟。 */
var spreadsheetCache_ = null;

/**
 * 在指令碼鎖內執行一段工作，結束前寫回試算表並釋放鎖。
 * 不可巢狀呼叫。
 * @param {Function} work 要在鎖內執行的函式
 * @return {*} work 的回傳值
 */
function withLock_(work) {
  const lock = LockService.getScriptLock(); // 取得指令碼層級的鎖。
  let acquired = false; // 記錄是否成功取得鎖。
  try {
    acquired = lock.tryLock(LOCK_WAIT_MS_); // 在時限內嘗試取鎖。
  } catch (err) {
    Logger.log("取得指令碼鎖失敗：" + err); // 細節只寫進執行紀錄。
  }
  if (!acquired) throw inputError_(SAFE_BUSY_ERROR_); // 取不到鎖就回傳安全訊息。

  try {
    return work(); // 執行受保護的工作。
  } finally {
    try {
      SpreadsheetApp.flush(); // 釋放鎖前先把變更寫回試算表。
    } finally {
      lock.releaseLock(); // 無論成功或失敗都釋放鎖。
    }
  }
}

/**
 * 取得尚未完成分析的 Session。必須在鎖內呼叫。
 * 若 Responses 已有報告但狀態未更新，會補標為 COMPLETED。
 * @param {string} sessionId 目標識別碼
 * @return {Object} Session 資料
 */
function requireOpenSession_(sessionId) {
  const session = findSession_(sessionId); // 從 Sessions 找出紀錄。
  if (!session) throw inputError_(SESSION_MISSING_ERROR_); // 找不到就拒絕。
  if (session.stage === "COMPLETED") throw inputError_(SESSION_DONE_ERROR_); // 已完成就拒絕。
  // 報告已寫入但狀態沒更新，代表上次中途失敗。
  if (hasResponse_(sessionId)) {
    updateSessionStage_(session.rowIndex, "COMPLETED"); // 補標完成狀態。
    throw inputError_(SESSION_DONE_ERROR_); // 拒絕重送，避免重複報告。
  }
  return session; // 回傳可分析的 Session。
}

/**
 * 開啟資料試算表，同一次執行內重複使用。
 * @return {Spreadsheet} 試算表物件
 */
function getSpreadsheet_() {
  // 第一次使用時才開啟。
  if (!spreadsheetCache_) {
    spreadsheetCache_ = SpreadsheetApp.openById(getConfig_().spreadsheetId);
  }
  return spreadsheetCache_; // 回傳試算表。
}

/**
 * 建立或校正 Sessions / Responses 兩張工作表。
 * 已存在的資料列會保留，不會被清空。
 */
function setupSpreadsheet_() {
  const spreadsheet = getSpreadsheet_(); // 開啟目標試算表。
  ensureSheet_(spreadsheet, "Sessions", SESSION_HEADERS_); // 確保 Sessions 存在且標題正確。
  ensureSheet_(spreadsheet, "Responses", RESPONSE_HEADERS_); // 確保 Responses 存在且標題正確。
  Logger.log("試算表初始化完成：" + spreadsheet.getUrl()); // 寫到執行紀錄方便核對。
}

/**
 * 確認兩張工作表都存在；只有缺少時才執行初始化。
 */
function ensureSheetsReady_() {
  const spreadsheet = getSpreadsheet_(); // 開啟目標試算表。
  // 兩張都在就直接返回，不做額外寫入。
  if (spreadsheet.getSheetByName("Sessions") && spreadsheet.getSheetByName("Responses")) return;
  withLock_(setupSpreadsheet_); // 缺少工作表時在鎖內建立。
}

/**
 * 若工作表不存在就建立；若標題列不符就只覆寫第一列。
 * @param {Spreadsheet} spreadsheet 試算表物件
 * @param {string} name 工作表名稱
 * @param {string[]} headers 預期標題列
 */
function ensureSheet_(spreadsheet, name, headers) {
  let sheet = spreadsheet.getSheetByName(name); // 先嘗試取得既有工作表。
  if (!sheet) sheet = spreadsheet.insertSheet(name); // 找不到就新增一張。

  const headerRange = sheet.getRange(1, 1, 1, headers.length); // 第一列標題範圍。
  const existingHeaders = headerRange.getValues()[0]; // 目前的標題值。
  // 逐欄比對是否已是正確標題。
  const headersMatch = headers.every(function (header, index) {
    return existingHeaders[index] === header;
  });
  if (!headersMatch) headerRange.setValues([headers]); // 不符時只修正第一列。

  sheet.setFrozenRows(1); // 凍結標題列。
  sheet.autoResizeColumns(1, headers.length); // 調整欄寬。
}

/**
 * 取得指定工作表；不存在就丟出內部錯誤。
 * @param {string} name 工作表名稱
 * @return {Sheet} 工作表物件
 */
function getSheet_(name) {
  const sheet = getSpreadsheet_().getSheetByName(name); // 取出工作表。
  if (!sheet) throw new Error("找不到工作表 " + name + "，請先執行 runSetupSpreadsheet"); // 尚未初始化。
  return sheet; // 回傳工作表。
}

/**
 * 新增一列 Sessions 紀錄。
 * @param {Object} row 要寫入的欄位
 */
function appendSessionRow_(row) {
  // 依規格欄位順序寫入。
  getSheet_("Sessions").appendRow([
    sanitizeSheetCell_(row.sessionId), // SessionId。
    row.createdAt, // 建立時間。
    sanitizeSheetCell_(row.stage), // 目前階段。
    sanitizeSheetCell_(row.decisionType), // 決策類型。
    sanitizeSheetCell_(row.profileJson), // 入口資料。
    sanitizeSheetCell_(row.dynamicQuestionsJson), // 動態題目。
  ]);
}

/**
 * 新增一列 Responses 紀錄。
 * @param {Object} row 要寫入的欄位
 */
function appendResponseRow_(row) {
  // 依規格欄位順序寫入。
  getSheet_("Responses").appendRow([
    sanitizeSheetCell_(row.sessionId), // SessionId。
    row.completedAt, // 完成時間。
    sanitizeSheetCell_(row.frameworksUsed), // 使用的框架。
    sanitizeSheetCell_(row.matrixScoresJson), // 矩陣分數。
    sanitizeSheetCell_(row.answersJson), // 填答。
    sanitizeSheetCell_(row.reportJson), // 報告。
  ]);
}

/**
 * 依 SessionId 在 Sessions 尋找資料列。
 * @param {string} sessionId 目標識別碼
 * @return {Object|null} 找到的列資料；找不到則回傳 null
 */
function findSession_(sessionId) {
  const values = getSheet_("Sessions").getDataRange().getValues(); // 一次讀出所有資料。
  // 從第 2 列開始找。
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][0]) === sessionId) {
      return {
        rowIndex: i + 1, // 試算表列號。
        sessionId: String(values[i][0]), // SessionId。
        stage: String(values[i][2]), // Stage。
        decisionType: String(values[i][3]), // DecisionType。
        profileJson: String(values[i][4]), // ProfileJson。
        dynamicQuestionsJson: String(values[i][5]), // DynamicQuestionsJson。
      };
    }
  }
  return null; // 找不到。
}

/**
 * 檢查 Responses 是否已有這個 Session 的報告。
 * @param {string} sessionId 目標識別碼
 * @return {boolean} 是否存在
 */
function hasResponse_(sessionId) {
  const sheet = getSheet_("Responses"); // 取得 Responses。
  const lastRow = sheet.getLastRow(); // 最後一列。
  if (lastRow < 2) return false; // 只有標題列。
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues(); // 只讀 SessionId 欄。
  return ids.some(function (row) {
    return String(row[0]) === sessionId; // 比對識別碼。
  });
}

/**
 * 更新某一列 Session 的 Stage 欄。
 * @param {number} rowIndex 試算表列號
 * @param {string} stage 新狀態
 */
function updateSessionStage_(rowIndex, stage) {
  getSheet_("Sessions").getRange(rowIndex, 3).setValue(sanitizeSheetCell_(stage)); // Stage 在第 3 欄。
}
