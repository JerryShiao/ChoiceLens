/**
 * ChoiceLens 後端主程式。
 * 公開給 Web App 的入口只有 doGet、generateGuidedMenu、submitAndAnalyze。
 * 名稱以底線結尾的函式是私有函式：不會出現在編輯器下拉選單，也不能被 google.script.run 呼叫。
 * 常數在 Config.gs，提示詞在 Prompts.gs，試算表在 Sheets.gs，Gemini 在 Gemini.gs，驗證在 Validation.gs。
 * 編輯器驗收請先開啟 Tests.gs，再跑以 run 開頭的公開入口，例如 runSetupSpreadsheet、runEditorChecks。
 * 這些驗收入口會檢查執行來源，若來自 Web App 就直接拒絕。
 */

/**
 * Web App 進入點。
 * 以樣板輸出 Index.html，讓頁面能引入樣式與腳本片段。
 * @return {HtmlOutput} 前端頁面
 */
function doGet() {
  // 用樣板引擎處理 Index.html 裡的引入標記。
  return HtmlService.createTemplateFromFile("Index")
    // 執行樣板，組成完整 HTML。
    .evaluate()
    // 設定瀏覽器分頁標題。
    .setTitle("ChoiceLens")
    // 使用預設 X-Frame-Options，降低點擊劫持風險。
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

/**
 * 讀取 HTML 片段內容，供 Index.html 樣板引入。
 * 名稱以底線結尾，前端 google.script.run 無法呼叫。
 * @param {string} filename 不含副檔名的 HTML 檔名
 * @return {string} 片段原始內容
 */
function include_(filename) {
  // 只允許已知片段，避免樣板被用來讀取其他檔案。
  if (filename !== "Stylesheet" && filename !== "JavaScript") {
    throw new Error("不支援的頁面片段");
  }
  // 回傳片段內容，交給樣板直接輸出。
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/**
 * 階段 0 完成後，產生 4～6 題動態引導選單。
 * 這是 Web App 可呼叫的公開 API。
 * @param {Object} profile 階段 0 入口資料
 * @return {Object} sessionId、路由結果與動態選單
 */
function generateGuidedMenu(profile) {
  try {
    assertRateLimit_(); // 先做速率限制，降低 Gemini 配額被耗盡的風險。
    return generateGuidedMenu_(profile); // 交給內部實作處理。
  } catch (err) {
    throw publicError_(err); // 對外只丟出可公開的錯誤訊息。
  }
}

/**
 * 產生動態引導選單的內部實作。
 * 編輯器測試直接呼叫這裡，因此不計入速率限制。
 * @param {Object} profile 階段 0 入口資料
 * @return {Object} sessionId、路由結果與動態選單
 */
function generateGuidedMenu_(profile) {
  const normalizedProfile = normalizeProfile_(profile); // 先驗證並正規化入口資料。
  const decisionType = normalizedProfile.decisionType; // 取出系統內部決策類型。
  const frameworks = routeFrameworks_(decisionType); // 依決策類型套用固定框架。
  const reversibility = resolveReversibility_(normalizedProfile.reversibility); // 判定最終門型。
  ensureSheetsReady_(); // 輸入合格後才確認工作表可用。
  const sessionId = Utilities.getUuid(); // 產生匿名 SessionId。
  const prompt = buildGuidedMenuPrompt_(normalizedProfile, frameworks, reversibility); // 組成提示詞。
  // 引導題固定走快速思考，避免第一段等待被拉長。
  const menu = callGeminiJSONWithRetry_(prompt, buildMenuSchema_(frameworks), function (rawMenu) {
    return sanitizeGuidedMenu_(rawMenu, frameworks); // 清洗並驗證選單。
  }, buildGeminiCallOptions_("menu", false));

  // 把這次分類結果寫入 Sessions。
  appendSessionRow_({
    sessionId: sessionId, // 這次作答的匿名識別碼。
    createdAt: new Date(), // 建立時間。
    stage: "CLASSIFIED", // 目前階段：已完成入口分類。
    decisionType: decisionType, // 系統判定的決策類型。
    profileJson: JSON.stringify(normalizedProfile), // 正規化後的入口資料。
    dynamicQuestionsJson: JSON.stringify(menu), // 清洗後的動態題目。
  });

  // 回傳前端後續作答所需資料。
  return {
    sessionId: sessionId, // 後續 submitAndAnalyze 必須帶上這個 ID。
    decisionType: decisionType, // 系統判定的決策類型。
    frameworks: frameworks, // 實際套用的框架清單。
    reversibility: reversibility, // 系統判定的門型。
    menu: menu, // 動態引導選單。
  };
}

/**
 * 階段 1 完成後，執行框架運算並產出分析報告。
 * 這是 Web App 可呼叫的公開 API。
 * @param {string} sessionId 對應 Sessions 的識別碼
 * @param {Object} profile 階段 0 資料；實際分析以 Sessions 內儲存值為準
 * @param {Object} answers 動態引導填答與可選的加權矩陣
 * @param {boolean=} deepThinking 是否強化思考；只有嚴格的 true 才生效
 * @return {Object} 框架、矩陣分數、門型與報告
 */
function submitAndAnalyze(sessionId, profile, answers, deepThinking) {
  try {
    assertRateLimit_(); // 套用速率限制。
    return submitAndAnalyze_(sessionId, profile, answers, deepThinking); // 交給內部實作處理。
  } catch (err) {
    throw publicError_(err); // 對外只丟出可公開的錯誤訊息。
  }
}

/**
 * 執行分析的內部實作。
 * 只在讀寫試算表時持有全域鎖，呼叫 Gemini 期間以處理中標記防止重送。
 * @param {string} sessionId 對應 Sessions 的識別碼
 * @param {Object} profile 前端傳來的階段 0 資料
 * @param {Object} answers 動態引導填答與可選的加權矩陣
 * @param {boolean=} deepThinking 是否強化思考；非法值視為未勾選
 * @return {Object} 框架、矩陣分數、門型與報告
 */
function submitAndAnalyze_(sessionId, profile, answers, deepThinking) {
  const safeSessionId = String(sessionId || "").trim(); // 清掉 SessionId 前後空白。
  if (!isUuid_(safeSessionId)) throw inputError_(SAFE_INPUT_ERROR_); // SessionId 必須是合法 UUID。
  assertAnswersShape_(answers); // 先檢查填答的基本格式與大小。
  const claimedProfile = profile ? normalizeProfile_(profile) : null; // 前端有傳 profile 就先驗證。
  ensureSheetsReady_(); // 輸入合格後才確認工作表可用。

  const busyKey = "busy_" + safeSessionId; // 這個 Session 的處理中標記鍵。
  const busyToken = Utilities.getUuid(); // 本次請求專屬的標記值。
  const cache = CacheService.getScriptCache(); // 處理中標記存在指令碼快取。

  // 第一段鎖：確認 Session 可分析、驗證填答，並標記為處理中。
  const job = withLock_(function () {
    const session = requireOpenSession_(safeSessionId); // 取得尚未完成的 Session。
    if (cache.get(busyKey)) throw inputError_(SESSION_BUSY_ERROR_); // 已有請求在分析就拒絕。
    // 前端聲稱的決策類型必須與當初寫入的一致。
    if (claimedProfile && claimedProfile.decisionType !== session.decisionType) {
      throw inputError_(SAFE_INPUT_ERROR_);
    }
    const storedProfile = JSON.parse(session.profileJson); // 以伺服器保存的 profile 為準。
    const menu = JSON.parse(session.dynamicQuestionsJson || "{}"); // 讀回當初產生的題目。
    // 沒有題目的 Session（例如寫入測試列）不能分析。
    if (!Array.isArray(menu.questions) || !menu.questions.length) {
      throw inputError_(SESSION_MISSING_ERROR_);
    }
    const normalizedAnswers = normalizeAnswers_(answers, menu, session.decisionType); // 驗證填答。
    cache.put(busyKey, busyToken, IN_PROGRESS_TTL_SEC_); // 驗證通過後才標記處理中。
    // 把後續分析需要的資料帶出鎖外。
    return {
      profile: storedProfile, // 伺服器保存的入口資料。
      answers: normalizedAnswers, // 已驗證的填答。
      frameworks: routeFrameworks_(session.decisionType), // 系統路由出的框架。
      reversibility: resolveReversibility_(storedProfile.reversibility), // 系統判定的門型。
      // 只有 B 類型才由 GAS 計算加權總分。
      matrixScores: session.decisionType === "AB_DILEMMA" ? computeWeightedMatrix_(normalizedAnswers.matrix) : null,
      menu: menu, // 當初產生的動態題目。
    };
  });

  try {
    const prompt = buildReportPrompt_(job); // 組成給 Gemini #2 的提示詞。
    // 只有嚴格的 true 才提高報告思考層級；引導題不受這個勾選影響。
    const reportOptions = buildGeminiCallOptions_("report", deepThinking);
    // 在鎖外呼叫 Gemini 並清洗報告；呼叫或驗證失敗時重試一次。
    const report = callGeminiJSONWithRetry_(prompt, buildReportSchema_(job.frameworks), function (rawReport) {
      return sanitizeReport_(rawReport, job.reversibility, job.frameworks); // 清洗並驗證報告。
    }, reportOptions);

    // 第二段鎖：重新確認狀態後才寫入結果。
    withLock_(function () {
      const session = requireOpenSession_(safeSessionId); // 再次確認尚未完成且沒有既有報告。
      // 把完整評估結果寫入 Responses。
      appendResponseRow_({
        sessionId: safeSessionId, // 對應的 SessionId。
        completedAt: new Date(), // 完成分析的時間。
        frameworksUsed: job.frameworks.join(","), // 使用到的框架名稱。
        matrixScoresJson: job.matrixScores ? JSON.stringify(job.matrixScores) : "", // 非 B 類型留空。
        answersJson: JSON.stringify(job.answers), // 正規化後的填答。
        reportJson: JSON.stringify(report), // 清洗後的報告。
      });
      updateSessionStage_(session.rowIndex, "COMPLETED"); // 把 Sessions 狀態改成 COMPLETED。
    });

    // 回傳前端渲染報告所需資料。
    return {
      frameworksUsed: job.frameworks, // 實際套用的框架。
      matrixScores: job.matrixScores, // 加權矩陣結果；非 B 類型為 null。
      reversibility: job.reversibility, // 系統判定門型。
      report: report, // 清洗後的分析報告。
    };
  } finally {
    // 只清除自己的標記；清除失敗也不蓋掉原本的結果，標記到期會自動消失。
    try {
      if (cache.get(busyKey) === busyToken) cache.remove(busyKey);
    } catch (err) {
      Logger.log("清除處理中標記失敗：" + err);
    }
  }
}
