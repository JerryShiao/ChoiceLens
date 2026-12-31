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
        createdAt: values[i][1], // CreatedAt，回顧保留期在沒有完成時間時會用到。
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
  return !!findResponse_(sessionId); // 能讀到對應列就視為已有報告。
}

/**
 * 依 SessionId 在 Responses 尋找報告列。
 * @param {string} sessionId 目標識別碼
 * @return {Object|null} 找到的列資料；找不到則回傳 null
 */
function findResponse_(sessionId) {
  const values = getSheet_("Responses").getDataRange().getValues(); // 一次讀出所有報告列。
  // 從第 2 列開始找，與 Sessions 讀取方式一致。
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][0]) === sessionId) {
      return {
        rowIndex: i + 1, // 試算表列號。
        sessionId: String(values[i][0]), // SessionId。
        completedAt: values[i][1], // CompletedAt。
        frameworksUsed: String(values[i][2] || ""), // 使用的框架，逗號分隔。
        matrixScoresJson: String(values[i][3] || ""), // 矩陣分數 JSON；非 B 類型為空。
        answersJson: String(values[i][4] || ""), // 填答 JSON。
        reportJson: String(values[i][5] || ""), // 報告 JSON。
      };
    }
  }
  return null; // 找不到。
}

/**
 * 更新某一列 Session 的 Stage 欄。
 * @param {number} rowIndex 試算表列號
 * @param {string} stage 新狀態
 */
function updateSessionStage_(rowIndex, stage) {
  getSheet_("Sessions").getRange(rowIndex, 3).setValue(sanitizeSheetCell_(stage)); // Stage 在第 3 欄。
}

/**
 * 把試算表讀回的時間轉成 Date。
 * 接受 Date、毫秒數、試算表序列值或可解析字串。
 * @param {*} value 儲存格原始值
 * @return {Date|null} 有效時間；無法解析時為 null
 */
function parseSheetTime_(value) {
  // Date 物件直接檢查是否有效。
  if (Object.prototype.toString.call(value) === "[object Date]") {
    return isNaN(value.getTime()) ? null : value;
  }
  // 數字可能是毫秒或 Sheets 序列日。
  if (typeof value === "number" && isFinite(value)) {
    // 大於一天毫秒數時視為 epoch 毫秒。
    if (value > RETENTION_DAY_MS_) {
      const fromMs = new Date(value); // 用毫秒建立時間。
      return isNaN(fromMs.getTime()) ? null : fromMs;
    }
    // Sheets 序列日以 1899-12-30 為原點，對應 Unix 第 25569 日。
    const fromSerial = new Date(Math.round((value - 25569) * RETENTION_DAY_MS_));
    return isNaN(fromSerial.getTime()) ? null : fromSerial;
  }
  const text = String(value == null ? "" : value).trim(); // 其餘值轉成字串再解析。
  if (!text) return null; // 空白視為無法解析。
  const parsed = Date.parse(text); // 嘗試解析常見時間字串。
  return isNaN(parsed) ? null : new Date(parsed);
}

/**
 * 判斷某個時間是否已超過保留天數。
 * @param {Date} time 起算時間
 * @param {Date} now 目前時間
 * @param {number} days 保留天數
 * @return {boolean} 已到期則為 true
 */
function isRetentionExpired_(time, now, days) {
  return now.getTime() - time.getTime() >= days * RETENTION_DAY_MS_; // 用經過毫秒判斷，與時區無關。
}

/**
 * 依保留規則找出應刪除的 SessionId。
 * 時間無法解析的列會略過，避免誤刪。
 * @param {Object[]} sessions Sessions 列：sessionId、createdAt、stage
 * @param {Object[]} responses Responses 列：sessionId、completedAt
 * @param {Date} now 目前時間
 * @return {string[]} 應刪除的識別碼
 */
function collectExpiredSessionIds_(sessions, responses, now) {
  const responseMap = {}; // 依 SessionId 彙整報告時間。
  (responses || []).forEach(function (row) {
    const sessionId = String(row && row.sessionId ? row.sessionId : "").trim(); // 清掉識別碼空白。
    if (!sessionId) return; // 沒有識別碼就略過。
    const completedAt = parseSheetTime_(row.completedAt); // 解析完成時間。
    const current = responseMap[sessionId] || { latestCompletedAt: null }; // 取出或建立彙整結果。
    // 同一 Session 若有多筆報告，改用最晚的完成時間。
    if (completedAt && (!current.latestCompletedAt || completedAt.getTime() > current.latestCompletedAt.getTime())) {
      current.latestCompletedAt = completedAt;
    }
    responseMap[sessionId] = current; // 寫回彙整結果。
  });

  const seenSessions = {}; // 記錄 Sessions 裡出現過的識別碼。
  const expired = []; // 收集應刪除的識別碼。
  const expiredSet = {}; // 避免重複加入。

  /**
   * 把識別碼加入待刪清單。
   * @param {string} sessionId 目標識別碼
   */
  function markExpired_(sessionId) {
    if (expiredSet[sessionId]) return; // 已加入就不再重複。
    expiredSet[sessionId] = true; // 標記已加入。
    expired.push(sessionId); // 寫入待刪清單。
  }

  (sessions || []).forEach(function (row) {
    const sessionId = String(row && row.sessionId ? row.sessionId : "").trim(); // 清掉識別碼空白。
    if (!sessionId) return; // 沒有識別碼就略過。
    seenSessions[sessionId] = true; // 記下這筆 Session 存在。
    const createdAt = parseSheetTime_(row.createdAt); // 解析建立時間。
    const responseInfo = responseMap[sessionId]; // 對應的報告彙整。
    const completed = String(row.stage || "") === "COMPLETED" || !!responseInfo; // 有報告也視為完成。

    // 完成列走 30 天規則。
    if (completed) {
      // 優先用報告完成時間；沒有時改用建立時間。
      const basis = (responseInfo && responseInfo.latestCompletedAt) || createdAt;
      if (!basis) {
        Logger.log("完成列時間無法解析，略過清理：" + sessionId); // 無法判斷就不刪。
        return;
      }
      if (isRetentionExpired_(basis, now, COMPLETED_RETENTION_DAYS_)) markExpired_(sessionId); // 滿 30 天就刪。
      return;
    }

    // 未完成列走 3 天規則。
    if (!createdAt) {
      Logger.log("未完成列時間無法解析，略過清理：" + sessionId); // 無法判斷就不刪。
      return;
    }
    if (isRetentionExpired_(createdAt, now, INCOMPLETE_RETENTION_DAYS_)) markExpired_(sessionId); // 滿 3 天就刪。
  });

  // 沒有對應 Session 的孤兒報告，依完成時間走 30 天規則。
  Object.keys(responseMap).forEach(function (sessionId) {
    if (seenSessions[sessionId]) return; // 有 Session 的已在上面處理。
    const completedAt = responseMap[sessionId].latestCompletedAt; // 孤兒報告的完成時間。
    if (!completedAt) {
      Logger.log("孤兒報告時間無法解析，略過清理：" + sessionId); // 無法判斷就不刪。
      return;
    }
    if (isRetentionExpired_(completedAt, now, COMPLETED_RETENTION_DAYS_)) markExpired_(sessionId); // 滿 30 天就刪。
  });

  return expired; // 回傳應刪除的識別碼。
}

/**
 * 依 SessionId 由下往上刪除工作表列，避免列號位移。
 * @param {Sheet} sheet 目標工作表
 * @param {Object} idSet 要刪除的識別碼對照表
 * @return {number} 實際刪除的列數
 */
function deleteRowsBySessionIds_(sheet, idSet) {
  const lastRow = sheet.getLastRow(); // 最後一列。
  if (lastRow < 2) return 0; // 只有標題列時不必刪。
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues(); // 只讀 SessionId 欄。
  let deleted = 0; // 累計刪除列數。
  // 由下往上刪，後面的列號才不會被前面的刪除影響。
  for (let i = ids.length - 1; i >= 0; i--) {
    if (!idSet[String(ids[i][0])]) continue; // 不在待刪清單就保留。
    sheet.deleteRow(i + 2); // 資料從第 2 列開始。
    deleted++; // 累計刪除數。
  }
  return deleted; // 回傳刪除列數。
}

/**
 * 刪除超過保留期限的 Sessions 與對應 Responses。
 * 必須在鎖內呼叫。
 * @return {Object} 刪除統計
 */
function purgeExpiredRecords_() {
  const sessionSheet = getSheet_("Sessions"); // 取得 Sessions。
  const responseSheet = getSheet_("Responses"); // 取得 Responses。
  const sessionValues = sessionSheet.getDataRange().getValues(); // 一次讀出 Sessions。
  const responseValues = responseSheet.getDataRange().getValues(); // 一次讀出 Responses。
  const sessions = []; // 轉成判斷用資料。
  const responses = []; // 轉成判斷用資料。

  // 從第 2 列開始轉成物件。
  for (let i = 1; i < sessionValues.length; i++) {
    sessions.push({
      sessionId: String(sessionValues[i][0] || ""), // SessionId。
      createdAt: sessionValues[i][1], // CreatedAt。
      stage: String(sessionValues[i][2] || ""), // Stage。
    });
  }
  // 從第 2 列開始轉成物件。
  for (let j = 1; j < responseValues.length; j++) {
    responses.push({
      sessionId: String(responseValues[j][0] || ""), // SessionId。
      completedAt: responseValues[j][1], // CompletedAt。
    });
  }

  const now = new Date(); // 以本次執行時間判斷是否到期。
  const expiredIds = collectExpiredSessionIds_(sessions, responses, now); // 找出應刪識別碼。
  const cache = CacheService.getScriptCache(); // 處理中標記存在指令碼快取。
  const idSet = {}; // 最終要刪的識別碼。
  const keptBusy = []; // 因處理中而跳過的識別碼。

  expiredIds.forEach(function (sessionId) {
    // 分析進行中的 Session 本次不刪，避免清到正在寫入的列。
    if (cache.get("busy_" + sessionId)) {
      keptBusy.push(sessionId); // 記下跳過原因。
      return;
    }
    idSet[sessionId] = true; // 加入待刪清單。
  });

  const deletedResponses = deleteRowsBySessionIds_(responseSheet, idSet); // 先刪報告列。
  const deletedSessions = deleteRowsBySessionIds_(sessionSheet, idSet); // 再刪 Session 列。
  const deletedCount = Object.keys(idSet).length; // 實際刪除的識別碼數。
  Logger.log(
    "定期清理完成：刪除 " +
      deletedCount +
      " 筆 Session，Sessions " +
      deletedSessions +
      " 列，Responses " +
      deletedResponses +
      " 列" +
      (keptBusy.length ? "，略過處理中 " + keptBusy.length + " 筆" : ""),
  );
  return {
    deletedCount: deletedCount, // 刪除的識別碼數。
    deletedSessions: deletedSessions, // 刪除的 Sessions 列數。
    deletedResponses: deletedResponses, // 刪除的 Responses 列數。
    skippedBusy: keptBusy.length, // 因處理中而跳過的筆數。
  };
}

/**
 * 刪除既有同名清理觸發後，重新建立每日觸發。
 */
function installCleanupTrigger_() {
  const handler = CLEANUP_TRIGGER_HANDLER_; // 觸發要呼叫的公開函式。
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    // 只移除這個清理函式的舊觸發，避免重複執行。
    if (trigger.getHandlerFunction() === handler) ScriptApp.deleteTrigger(trigger);
  });
  // 每天在指定小時執行一次。
  ScriptApp.newTrigger(handler).timeBased().everyDays(1).atHour(CLEANUP_TRIGGER_HOUR_).create();
  Logger.log("已安裝每日清理觸發：" + handler + "，時區 Asia/Taipei，" + CLEANUP_TRIGGER_HOUR_ + " 時");
}
