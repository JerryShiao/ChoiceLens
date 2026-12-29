/**
 * ChoiceLens 後端主程式。
 * 公開給 Web App 的入口只有 doGet、generateGuidedMenu、submitAndAnalyze。
 * 名稱以底線結尾的函式是私有函式：不會出現在編輯器下拉選單，也不能被 google.script.run 呼叫。
 * 編輯器驗收請改跑公開入口：runSetupSpreadsheet、runTestWriteSessionRow、runTestCallGeminiJSON、
 * runTestGenerateGuidedMenu、runTestSubmitAndAnalyze、runEditorChecks。
 * 這些驗收入口會檢查執行來源，若來自 Web App 就直接拒絕。
 */

/** Gemini 或其他內部失敗時，回給前端的固定安全訊息，避免洩漏 API 細節。 */
var SAFE_AI_ERROR_ = "AI 分析暫時忙碌中，請稍後重試";

/** 使用者輸入不合格時，回給前端的固定安全訊息。 */
var SAFE_INPUT_ERROR_ = "輸入資料不完整或格式不正確，請檢查後再試";

/** Web App 呼叫編輯器驗收函式時，回給前端的固定拒絕訊息。 */
var EDITOR_ONLY_ERROR_ = "此驗收函式僅能在 Apps Script 編輯器執行";

/** 一般長文字欄位上限，例如核心兩難、題目、報告段落。 */
var MAX_TEXT_LENGTH_ = 500;

/** 短文字欄位上限，例如領域名稱、選項名稱、題目 ID 以外的短標籤。 */
var MAX_SHORT_LENGTH_ = 80;

/** 前端一次送出的 answers JSON 字元上限，避免異常巨大 payload。 */
var MAX_JSON_CHARS_ = 20000;

/** 速率限制的時間窗，單位秒。 */
var RATE_LIMIT_WINDOW_SEC_ = 60;

/** 同一使用者在時間窗內允許的最大請求次數。 */
var RATE_LIMIT_MAX_ = 8;

/** 查詢 Apps Script 執行紀錄前的等待毫秒數，避免剛啟動的 process 還沒寫入清單。 */
var PROCESS_LOOKUP_WAIT_MS_ = 2000;

/**
 * 把前端可能傳來的決策狀態代碼，正規化成系統內部代碼。
 * A / NO_DIRECTION：沒方向。
 * B / AB_DILEMMA：有 A/B 選項卡關。
 * C / FEAR_OF_FAILURE：知道要做但怕失敗。
 */
var DECISION_TYPES_ = {
  // 前端階段 0 選項 A：沒有明確方向。
  A: "NO_DIRECTION",
  // 前端階段 0 選項 B：兩個具體選項卡住。
  B: "AB_DILEMMA",
  // 前端階段 0 選項 C：知道該做但害怕失敗。
  C: "FEAR_OF_FAILURE",
  // 已是內部代碼時原樣對應。
  NO_DIRECTION: "NO_DIRECTION",
  // 已是內部代碼時原樣對應。
  AB_DILEMMA: "AB_DILEMMA",
  // 已是內部代碼時原樣對應。
  FEAR_OF_FAILURE: "FEAR_OF_FAILURE",
};

/**
 * 依決策類型決定要套用的分析框架。
 * 這是 GAS 硬規則，不交給 Gemini 自行決定。
 */
var FRAMEWORK_ROUTES_ = {
  // 沒方向：用時間尺度、替代人生路徑與價值觀排序釐清方向。
  NO_DIRECTION: ["10-10-10", "奧德賽計畫", "價值觀排序"],
  // A/B 卡關：用加權矩陣量化取捨，並用 TOWS 看內外條件。
  AB_DILEMMA: ["加權決策矩陣", "TOWS"],
  // 怕失敗：先判斷可逆性，再事前驗屍與 WOOP 行動計畫。
  FEAR_OF_FAILURE: ["單雙向門", "事前驗屍法", "WOOP"],
};

/** 階段 0 允許的困境領域白名單。 */
var DOMAIN_OPTIONS_ = [
  // 工作與職業轉換相關困境。
  "職涯/轉職",
  // 親密關係與婚姻相關困境。
  "感情/婚姻",
  // 金錢與投資相關困境。
  "財務/投資",
  // 住處與搬遷相關困境。
  "居住/搬遷",
  // 創業或副業相關困境。
  "創業/副業",
  // 不在上述分類時使用，需另填 domainOther。
  "其他",
];

/**
 * Gemini #1 的結構化輸出 Schema。
 * 用來產生 4～6 題動態引導選單。
 */
var SCHEMA_GUIDED_MENU_ = {
  // Schema 根節點必須是物件。
  type: "OBJECT",
  properties: {
    // 給使用者看的開場說明。
    introMessage: { type: "STRING" },
    // 模型自報框架清單；實際回傳時會被 GAS 路由結果覆寫。
    selectedFrameworks: {
      // 框架名稱陣列。
      type: "ARRAY",
      // 每個框架名稱都是字串。
      items: { type: "STRING" },
    },
    // 動態引導題陣列。
    questions: {
      type: "ARRAY",
      items: {
        // 每一題都是物件。
        type: "OBJECT",
        properties: {
          // 題目識別碼，後續 answers 會用這個鍵回傳。
          id: { type: "STRING" },
          // 這題主要對應的框架標籤。
          frameworkTag: { type: "STRING" },
          // 題目本文。
          question: { type: "STRING" },
          // 題型，只能是規格允許的三種。
          type: {
            type: "STRING",
            enum: ["single_choice", "scale", "short_text"],
          },
          // 單選題選項；其他題型可為空陣列。
          options: {
            type: "ARRAY",
            items: { type: "STRING" },
          },
          // 為什麼要問這題的簡短提示。
          reasonHint: { type: "STRING" },
        },
        // options 與 reasonHint 可省略，其餘欄位必填。
        required: ["id", "frameworkTag", "question", "type"],
      },
    },
  },
  // 根物件三個欄位都必填。
  required: ["introMessage", "selectedFrameworks", "questions"],
};

/**
 * Gemini #2 的結構化輸出 Schema。
 * 用來產生最終分析報告。
 */
var SCHEMA_REPORT_ = {
  // Schema 根節點必須是物件。
  type: "OBJECT",
  properties: {
    // 一句話結論。
    headline: { type: "STRING" },
    // 較完整的分析摘要。
    summary: { type: "STRING" },
    // 單雙向門建議。
    reversibilityAdvice: {
      type: "OBJECT",
      properties: {
        // 門型只能是雙向或單向；最終仍以 GAS 判定為準。
        doorType: { type: "STRING", enum: ["TWO_WAY", "ONE_WAY"] },
        // 對這個門型的說明。
        comment: { type: "STRING" },
      },
      required: ["doorType", "comment"],
    },
    // 各框架的洞察。
    frameworkInsights: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          // 框架名稱。
          framework: { type: "STRING" },
          // 該框架對這次困境的洞察。
          insight: { type: "STRING" },
        },
        required: ["framework", "insight"],
      },
    },
    // 使用者可能忽略的盲點。
    blindSpots: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
    // 第三選擇或其他可行路徑。
    alternativeOptions: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
    // 未來 7～30 天的低成本最小可行行動。
    actionPlanMVA: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
  },
  // 報告根物件的必填欄位。
  required: [
    "headline",
    "summary",
    "reversibilityAdvice",
    "frameworkInsights",
    "blindSpots",
    "alternativeOptions",
    "actionPlanMVA",
  ],
};

/**
 * Web App 進入點。
 * 回傳 Index.html，並禁止被任意網站以 iframe 嵌入。
 * @return {HtmlOutput} 前端頁面
 */
function doGet() {
  // 從專案內的 Index.html 建立頁面輸出。
  return HtmlService.createHtmlOutputFromFile("Index")
    // 設定瀏覽器分頁標題。
    .setTitle("ChoiceLens")
    // 使用預設 X-Frame-Options，降低點擊劫持風險。
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

/**
 * 編輯器專用：初始化 Sessions / Responses 工作表。
 * 會出現在下拉選單；若被 Web App 呼叫則拒絕。
 */
function runSetupSpreadsheet() {
  // 確認這次執行來自編輯器，而不是 google.script.run。
  assertEditorOnly_("runSetupSpreadsheet");
  // 執行真正的試算表初始化。
  setupSpreadsheet_();
}

/**
 * 編輯器專用：寫入一筆測試 Session。
 */
function runTestWriteSessionRow() {
  // 拒絕 Web App 呼叫。
  assertEditorOnly_("runTestWriteSessionRow");
  // 執行寫入測試。
  testWriteSessionRow_();
}

/**
 * 編輯器專用：測試 Gemini 結構化輸出。
 * @return {Object} Gemini 測試結果
 */
function runTestCallGeminiJSON() {
  // 拒絕 Web App 呼叫。
  assertEditorOnly_("runTestCallGeminiJSON");
  // 執行 Gemini 連線與 Schema 測試。
  return testCallGeminiJSON_();
}

/**
 * 編輯器專用：用範例 profile 產生動態引導選單。
 * @return {Object} generateGuidedMenu 的回傳值
 */
function runTestGenerateGuidedMenu() {
  // 拒絕 Web App 呼叫。
  assertEditorOnly_("runTestGenerateGuidedMenu");
  // 執行引導選單測試。
  return testGenerateGuidedMenu_();
}

/**
 * 編輯器專用：跑完整分析流程，含加權矩陣與報告。
 * @return {Object} submitAndAnalyze 的回傳值
 */
function runTestSubmitAndAnalyze() {
  // 拒絕 Web App 呼叫。
  assertEditorOnly_("runTestSubmitAndAnalyze");
  // 執行完整分析測試。
  return testSubmitAndAnalyze_();
}

/**
 * 編輯器專用：依序執行全部驗收步驟。
 * 適合一次確認環境、Gemini、路由與報告流程。
 */
function runEditorChecks() {
  // 只檢查一次來源，避免每個步驟都重複等待 process 清單。
  assertEditorOnly_("runEditorChecks");
  // 步驟 1：建立或校正工作表，不清空舊資料。
  setupSpreadsheet_();
  // 步驟 2：寫入一筆測試 Session。
  testWriteSessionRow_();
  // 步驟 3：測試 Gemini JSON Schema。
  testCallGeminiJSON_();
  // 步驟 4：測試動態引導選單。
  testGenerateGuidedMenu_();
  // 步驟 5：測試完整分析與報告。
  testSubmitAndAnalyze_();
}

/**
 * 階段 0 完成後，產生 4～6 題動態引導選單。
 * 這是 Web App 可呼叫的公開 API。
 * @param {Object} profile 階段 0 入口資料
 * @return {Object} sessionId、路由結果與動態選單
 */
function generateGuidedMenu(profile) {
  try {
    // 先做簡易速率限制，降低 Gemini 配額被刷爆的風險。
    assertRateLimit_();
    // 確保工作表存在且標題正確；不會清空既有資料。
    setupSpreadsheet_();

    // 驗證並正規化入口資料。
    const normalizedProfile = normalizeProfile_(profile);
    // 取出系統內部決策類型。
    const decisionType = normalizedProfile.decisionType;
    // 依決策類型套用固定框架。
    const frameworks = routeFrameworks_(decisionType);
    // 把「不確定」轉成較保守的單向門判定。
    const reversibility = resolveReversibility_(normalizedProfile.reversibility);
    // 產生匿名 SessionId。
    const sessionId = Utilities.getUuid();

    // 組成給 Gemini #1 的提示詞。
    const prompt = buildGuidedMenuPrompt_(normalizedProfile, frameworks, reversibility);
    // 呼叫 Gemini，失敗時自動重試一次。
    const rawMenu = callGeminiJSONWithRetry_(prompt, SCHEMA_GUIDED_MENU_);
    // 清洗並限制 Gemini 回傳內容，框架清單以 GAS 路由結果為準。
    const menu = sanitizeGuidedMenu_(rawMenu, frameworks);

    // 把這次分類結果寫入 Sessions。
    appendSessionRow_({
      // 這次作答的匿名識別碼。
      sessionId: sessionId,
      // 建立時間。
      createdAt: new Date(),
      // 目前階段：已完成入口分類。
      stage: "CLASSIFIED",
      // 系統判定的決策類型。
      decisionType: decisionType,
      // 正規化後的入口資料 JSON。
      profileJson: JSON.stringify(normalizedProfile),
      // 清洗後的動態題目 JSON。
      dynamicQuestionsJson: JSON.stringify(menu),
    });

    // 回傳前端後續作答所需資料。
    return {
      // 後續 submitAndAnalyze 必須帶上這個 ID。
      sessionId: sessionId,
      // 系統判定的決策類型。
      decisionType: decisionType,
      // 實際套用的框架清單。
      frameworks: frameworks,
      // 系統判定的門型。
      reversibility: reversibility,
      // 動態引導選單。
      menu: menu,
    };
  } catch (err) {
    // 對外只丟出可公開的錯誤訊息。
    throw publicError_(err);
  }
}

/**
 * 階段 1 完成後，執行框架運算並產出分析報告。
 * 這是 Web App 可呼叫的公開 API。
 * @param {string} sessionId 對應 Sessions 的識別碼
 * @param {Object} profile 階段 0 資料；實際分析以 Sessions 內儲存值為準
 * @param {Object} answers 動態引導填答與可選的加權矩陣
 * @return {Object} 框架、矩陣分數、門型與報告
 */
function submitAndAnalyze(sessionId, profile, answers) {
  // 取得指令碼鎖，避免同一 Session 被同時重複送出。
  const lock = LockService.getScriptLock();
  // 最多等待 30 秒取得鎖。
  lock.waitLock(30000);

  try {
    // 套用速率限制。
    assertRateLimit_();
    // 確保工作表可用。
    setupSpreadsheet_();

    // 清掉 SessionId 前後空白。
    const safeSessionId = String(sessionId || "").trim();
    // SessionId 必須是合法 UUID。
    if (!isUuid_(safeSessionId)) {
      throw new Error(SAFE_INPUT_ERROR_);
    }

    // 從 Sessions 找出這次作答紀錄。
    const session = findSession_(safeSessionId);
    // 找不到就不能繼續分析。
    if (!session) {
      throw new Error("找不到對應的作答階段，請重新開始");
    }
    // 已完成的 Session 不可重送，避免重複寫入報告。
    if (session.stage === "COMPLETED") {
      throw new Error("此階段已完成分析，請重新開始新的評估");
    }

    // 以伺服器保存的 profile 作為分析依據。
    const storedProfile = JSON.parse(session.profileJson);
    // 若前端仍傳來 profile，就做一次格式檢查。
    const normalizedProfile = normalizeProfile_(profile || storedProfile);
    // 前端聲稱的決策類型必須與當初寫入的一致。
    if (normalizedProfile.decisionType !== session.decisionType) {
      throw new Error(SAFE_INPUT_ERROR_);
    }

    // 讀回 Gemini #1 產生並已清洗過的題目。
    const menu = JSON.parse(session.dynamicQuestionsJson || "{}");
    // 驗證填答內容，AB 類型還會驗證矩陣。
    const normalizedAnswers = normalizeAnswers_(answers, menu, session.decisionType);
    // 再次依 Session 內的決策類型取得框架。
    const frameworks = routeFrameworks_(session.decisionType);
    // 門型以當初保存的不可逆程度判定。
    const reversibility = resolveReversibility_(storedProfile.reversibility);
    // 只有 AB 類型才由 GAS 計算加權總分。
    const matrixScores =
      // 只有 A/B 卡關才需要加權矩陣。
      session.decisionType === "AB_DILEMMA"
        ? computeWeightedMatrix_(normalizedAnswers.matrix)
        : null;

    // 組成給 Gemini #2 的提示詞，並附上系統已算好的結果。
    const prompt = buildReportPrompt_({
      // 以伺服器保存的入口資料為準。
      profile: storedProfile,
      // 已驗證的階段 1 填答。
      answers: normalizedAnswers,
      // 系統路由出的框架。
      frameworks: frameworks,
      // 系統判定的門型。
      reversibility: reversibility,
      // AB 類型才有矩陣分數，其他類型為 null。
      matrixScores: matrixScores,
      // 當初產生的動態題目。
      menu: menu,
    });
    // 呼叫 Gemini 產生結構化報告。
    const rawReport = callGeminiJSONWithRetry_(prompt, SCHEMA_REPORT_);
    // 清洗報告，並強制門型與框架名稱跟系統判定一致。
    const report = sanitizeReport_(rawReport, reversibility, frameworks);

    // 把完整評估結果寫入 Responses。
    appendResponseRow_({
      // 對應的 SessionId。
      sessionId: safeSessionId,
      // 完成分析的時間。
      completedAt: new Date(),
      // 使用到的框架名稱，以逗號串接。
      frameworksUsed: frameworks.join(","),
      // AB 類型才寫入矩陣 JSON，其他類型留空。
      matrixScoresJson: matrixScores ? JSON.stringify(matrixScores) : "",
      // 正規化後的填答 JSON。
      answersJson: JSON.stringify(normalizedAnswers),
      // 清洗後的報告 JSON。
      reportJson: JSON.stringify(report),
    });
    // 把 Sessions 狀態改成 COMPLETED。
    updateSessionStage_(session.rowIndex, "COMPLETED");

    // 回傳前端渲染報告所需資料。
    return {
      // 實際套用的框架。
      frameworksUsed: frameworks,
      // 加權矩陣計算結果；非 AB 類型為 null。
      matrixScores: matrixScores,
      // 系統判定門型。
      reversibility: reversibility,
      // 清洗後的分析報告。
      report: report,
    };
  } catch (err) {
    // 對外只丟出可公開的錯誤訊息。
    throw publicError_(err);
  } finally {
    // 無論成功或失敗都要釋放鎖。
    lock.releaseLock();
  }
}

/**
 * 確認目前執行來自 Apps Script 編輯器或 Execution API。
 * 若偵測到 Web App / google.script.run，或其他無法確認的來源，一律拒絕。
 * @param {string} functionName 目前被執行的公開驗收函式名稱
 */
function assertEditorOnly_(functionName) {
  // 用來保存查到的目前 process；一開始視為尚未找到。
  let current = null;

  // 最多重試 3 次，避免剛啟動時 process 清單還沒寫入。
  for (let attempt = 1; attempt <= 3; attempt++) {
    // 每次查詢前先等待，讓 Apps Script API 有時間登記這次執行。
    Utilities.sleep(PROCESS_LOOKUP_WAIT_MS_);
    // 查詢目前函式仍在執行中的最新 process。
    current = findRunningProcess_(functionName);
    // 找到就可以停止重試。
    if (current) {
      break;
    }
    // 記錄這次還沒找到，方便之後對執行紀錄。
    Logger.log("第 " + attempt + " 次尚未找到執行中的 process：" + functionName);
  }

  // 重試後仍找不到，採拒絕策略。
  if (!current) {
    Logger.log("找不到目前執行中的 process：" + functionName);
    throw new Error(EDITOR_ONLY_ERROR_);
  }

  // 只允許編輯器手動執行，或 clasp / Execution API 呼叫。
  if (current.processType !== "EDITOR" && current.processType !== "EXECUTION_API") {
    // Web App 或其他來源都記下來後拒絕。
    Logger.log(
      "拒絕非編輯器呼叫：" + functionName + " / " + current.processType,
    );
    throw new Error(EDITOR_ONLY_ERROR_);
  }
}

/**
 * 向 Apps Script API 查詢目前函式仍在執行中的最新 process。
 * 查詢失敗或資料不完整時回傳 null，由呼叫端決定拒絕。
 * @param {string} functionName 公開驗收函式名稱
 * @return {Object|null} 最新的 process；找不到則回傳 null
 */
function findRunningProcess_(functionName) {
  // 取得目前專案的 Script ID，用來過濾執行紀錄。
  const scriptId = ScriptApp.getScriptId();
  // 取得目前有效使用者的 OAuth token，用來呼叫 Apps Script API。
  const token = ScriptApp.getOAuthToken();
  // 只查這個腳本、這個函式、而且仍在執行中的 process。
  const url =
    "https://script.googleapis.com/v1/processes" +
    "?pageSize=10" +
    "&userProcessFilter.scriptId=" +
    encodeURIComponent(scriptId) +
    "&userProcessFilter.functionName=" +
    encodeURIComponent(functionName) +
    "&userProcessFilter.statuses=RUNNING";

  // 呼叫 Apps Script API 查詢執行來源。
  const response = UrlFetchApp.fetch(url, {
    // 查詢 process 清單使用 GET。
    method: "get",
    // 以 Bearer token 證明目前授權使用者身分。
    headers: { Authorization: "Bearer " + token },
    // 非 200 時不要直接丟例外，改由下方統一拒絕。
    muteHttpExceptions: true,
  });

  // 讀取 HTTP 狀態碼。
  const code = response.getResponseCode();
  // 讀取回應本文，細節只寫進執行紀錄。
  const body = response.getContentText();

  // 權限不足時直接要求重新授權，避免編輯器誤以為函式被拒絕。
  if (code === 401 || code === 403) {
    Logger.log("執行來源查詢缺少授權 HTTP " + code + "：" + body);
    throw new Error("請在編輯器重新授權後再執行驗收函式");
  }

  // 其他查詢失敗時回傳 null，讓上層採拒絕策略。
  if (code !== 200) {
    Logger.log("無法確認執行來源 HTTP " + code + "：" + body);
    return null;
  }

  // 解析 process 清單。
  let json;
  try {
    json = JSON.parse(body);
  } catch (err) {
    Logger.log("執行來源回應不是合法 JSON：" + body);
    return null;
  }

  // 取出 process 陣列；沒有資料就視為尚未登記完成。
  const processes = json.processes || [];
  // 只保留函式名稱相符的紀錄。
  const matched = processes.filter(function (item) {
    /**
     * 只保留目前驗收函式的 process。
     * @param {Object} item Apps Script process
     * @return {boolean} 是否為目標函式
     */
    // 必須是物件，且 functionName 與目前驗收函式相同。
    return item && item.functionName === functionName;
  });

  // 沒有相符紀錄就回傳 null。
  if (!matched.length) {
    return null;
  }

  // 依 startTime 由新到舊排序，避免拿到較早的殘留 process。
  matched.sort(function (left, right) {
    /**
     * 依開始時間由新到舊排序。
     * @param {Object} left 左側 process
     * @param {Object} right 右側 process
     * @return {number} 排序結果
     */
    // 沒有 startTime 的紀錄排到後面。
    const leftTime = left.startTime || "";
    const rightTime = right.startTime || "";
    // 字串比較對 RFC3339 時間戳有效。
    if (leftTime < rightTime) return 1;
    if (leftTime > rightTime) return -1;
    return 0;
  });

  // 回傳最新的一筆執行紀錄。
  return matched[0];
}

/**
 * 讀取指令碼屬性中的必要設定。
 * 金鑰只存在 Script Properties，不會寫進程式碼。
 * @return {Object} apiKey、model、spreadsheetId
 */
function getConfig_() {
  // 取得指令碼屬性儲存區。
  const props = PropertiesService.getScriptProperties();
  // 讀取 Gemini API 金鑰。
  const apiKey = props.getProperty("GEMINI_API_KEY");
  // 讀取模型名稱。
  const model = props.getProperty("GEMINI_MODEL");
  // 讀取資料試算表 ID。
  const spreadsheetId = props.getProperty("SPREADSHEET_ID");

  // 缺少金鑰就中止，避免送出無效請求。
  if (!apiKey) throw new Error("尚未設定指令碼屬性 GEMINI_API_KEY");
  // 缺少模型名稱就中止。
  if (!model) throw new Error("尚未設定指令碼屬性 GEMINI_MODEL");
  // 缺少試算表 ID 就中止。
  if (!spreadsheetId) throw new Error("尚未設定指令碼屬性 SPREADSHEET_ID");

  // 回傳後續流程需要的設定。
  return {
    // Gemini API 金鑰，僅在伺服器端使用。
    apiKey: apiKey,
    // Gemini 模型名稱。
    model: model,
    // 資料試算表 ID。
    spreadsheetId: spreadsheetId,
  };
}

/**
 * 依 Script Properties 中的 SPREADSHEET_ID 開啟資料試算表。
 * @return {Spreadsheet} 試算表物件
 */
function getSpreadsheet_() {
  // 用設定中的 ID 開啟試算表。
  return SpreadsheetApp.openById(getConfig_().spreadsheetId);
}

/**
 * 建立或校正 Sessions / Responses 兩張工作表。
 * 已存在的資料列會保留，不會被清空。
 */
function setupSpreadsheet_() {
  // 開啟目標試算表。
  const spreadsheet = getSpreadsheet_();

  // 確保 Sessions 存在，且標題列符合規格。
  ensureSheet_(spreadsheet, "Sessions", [
    // 匿名 Session 識別碼。
    "SessionId",
    // 建立時間。
    "CreatedAt",
    // 目前階段，例如 CLASSIFIED 或 COMPLETED。
    "Stage",
    // 系統判定的決策類型。
    "DecisionType",
    // 入口資料 JSON。
    "ProfileJson",
    // 動態題目 JSON。
    "DynamicQuestionsJson",
  ]);

  // 確保 Responses 存在，且標題列符合規格。
  ensureSheet_(spreadsheet, "Responses", [
    // 對應的 Session 識別碼。
    "SessionId",
    // 完成分析的時間。
    "CompletedAt",
    // 使用到的框架清單。
    "FrameworksUsed",
    // 加權矩陣分數 JSON。
    "MatrixScoresJson",
    // 階段 1 填答 JSON。
    "AnswersJson",
    // 最終報告 JSON。
    "ReportJson",
  ]);

  // 把試算表網址寫到執行紀錄，方便開發者核對。
  Logger.log("試算表初始化完成：" + spreadsheet.getUrl());
}

/**
 * 若工作表不存在就建立；若標題列不符就只覆寫第一列。
 * @param {Spreadsheet} spreadsheet 試算表物件
 * @param {string} name 工作表名稱
 * @param {string[]} headers 預期標題列
 */
function ensureSheet_(spreadsheet, name, headers) {
  // 先嘗試取得既有工作表。
  let sheet = spreadsheet.getSheetByName(name);

  // 找不到就新增一張。
  if (!sheet) {
    sheet = spreadsheet.insertSheet(name);
  }

  // 讀取目前第一列標題。
  const headerRange = sheet.getRange(1, 1, 1, headers.length);
  // 取出標題值。
  const existingHeaders = headerRange.getValues()[0];
  // 逐欄比對是否已是正確標題。
  const headersMatch = headers.every(function (header, index) {
    /**
     * 比對單一標題欄位。
     * @param {string} header 預期標題
     * @param {number} index 欄位索引
     * @return {boolean} 是否相符
     */
    return existingHeaders[index] === header;
  });

  // 標題不符時只修正第一列，不動下面的作答資料。
  if (!headersMatch) {
    headerRange.setValues([headers]);
  }

  // 凍結標題列，方便之後人工查看。
  sheet.setFrozenRows(1);
  // 依標題內容調整欄寬。
  sheet.autoResizeColumns(1, headers.length);
}

/**
 * 取得指定工作表；不存在就丟出錯誤。
 * @param {string} name 工作表名稱
 * @return {Sheet} 工作表物件
 */
function getSheet_(name) {
  // 從資料試算表取出工作表。
  const sheet = getSpreadsheet_().getSheetByName(name);
  // 若不存在，代表還沒做過初始化。
  if (!sheet) {
    throw new Error("找不到工作表 " + name + "，請先執行 runSetupSpreadsheet");
  }
  // 回傳可用的工作表。
  return sheet;
}

/**
 * 把完整內部錯誤寫進執行紀錄，再對外拋出固定 AI 忙碌訊息。
 * @param {string} detail 僅供開發者查看的詳細原因
 */
function logAndThrowSafeAiError_(detail) {
  // 詳細原因只留在伺服器執行紀錄。
  Logger.log(detail);
  // 前端只會看到固定短訊息。
  throw new Error(SAFE_AI_ERROR_);
}

/**
 * 把內部例外轉成可回給前端的安全錯誤。
 * @param {Error} err 原始例外
 * @return {Error} 可公開的錯誤
 */
function publicError_(err) {
  // 取出錯誤訊息；沒有訊息就當空字串。
  const message = err && err.message ? String(err.message) : "";
  // 無論是否公開，都先寫進執行紀錄。
  Logger.log(message);

  // 這些是已設計過、可以給使用者看的訊息。
  if (
    message === SAFE_AI_ERROR_ ||
    message === SAFE_INPUT_ERROR_ ||
    message === EDITOR_ONLY_ERROR_ ||
    message.indexOf("請在編輯器重新授權") === 0 ||
    message.indexOf("找不到") === 0 ||
    message.indexOf("此階段已完成") === 0 ||
    message.indexOf("請求過於頻繁") === 0 ||
    message.indexOf("請") === 0
  ) {
    // 原樣回傳安全訊息。
    return new Error(message);
  }

  // 其他未預期錯誤一律改成固定 AI 忙碌訊息。
  return new Error(SAFE_AI_ERROR_);
}

/**
 * 呼叫 Gemini；第一次失敗時短暫等待後再試一次。
 * @param {string} prompt 提示詞
 * @param {Object} schema 結構化輸出 Schema
 * @return {Object} 解析後的 JSON
 */
function callGeminiJSONWithRetry_(prompt, schema) {
  try {
    // 先嘗試第一次呼叫。
    return callGeminiJSON_(prompt, schema);
  } catch (err) {
    // 記錄第一次失敗原因。
    Logger.log("Gemini 第一次呼叫失敗，準備重試：" + err);
    // 稍等一下再重試，避開短暫忙碌。
    Utilities.sleep(800);
    // 第二次失敗就直接往外拋。
    return callGeminiJSON_(prompt, schema);
  }
}

/**
 * 呼叫 Gemini generateContent，並強制回傳符合 Schema 的 JSON。
 * 這是私有函式，不能被前端直接呼叫。
 * @param {string} prompt 提示詞
 * @param {Object} schema responseSchema
 * @return {Object} 解析後的 JSON 物件
 */
function callGeminiJSON_(prompt, schema) {
  // 讀取 API 金鑰與模型名稱。
  const cfg = getConfig_();
  // 允許屬性值誤含 models/ 前綴。
  const modelId = String(cfg.model).replace(/^models\//, "");
  // 組成 Gemini REST 端點，模型名稱做 URL 編碼以防路徑注入。
  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/" +
    encodeURIComponent(modelId) +
    ":generateContent";

  // 組成請求內容：使用者提示 + JSON Schema 限制。
  const payload = {
    // Gemini 把這段內容當成使用者訊息。
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: {
      // 強制以 JSON 回傳。
      responseMimeType: "application/json",
      // 用 Schema 限制輸出結構。
      responseSchema: schema,
    },
  };

  // 以標頭傳遞 API Key，避免金鑰出現在 URL 與一般存取紀錄。
  const response = UrlFetchApp.fetch(url, {
    // Gemini generateContent 使用 POST。
    method: "post",
    // 請求本文是 JSON。
    contentType: "application/json",
    // API Key 放在標頭，不放進 URL。
    headers: { "x-goog-api-key": cfg.apiKey },
    // 把 payload 轉成 JSON 字串送出。
    payload: JSON.stringify(payload),
    // 非 200 時不要直接丟例外，改由下方統一處理。
    muteHttpExceptions: true,
  });

  // 讀取 HTTP 狀態碼。
  const code = response.getResponseCode();
  // 讀取完整回應，失敗時只寫執行紀錄。
  const body = response.getContentText();

  // 非 200 一律視為 AI 暫時不可用。
  if (code !== 200) {
    logAndThrowSafeAiError_("Gemini API 失敗 HTTP " + code + "：" + body);
  }

  // 準備解析 HTTP JSON。
  let json;
  try {
    json = JSON.parse(body);
  } catch (err) {
    logAndThrowSafeAiError_("Gemini HTTP 回應不是合法 JSON：" + body);
  }

  // 取出第一個候選答案。
  const candidate = json.candidates && json.candidates[0];
  // 沒有候選內容就視為失敗。
  if (!candidate || !candidate.content || !candidate.content.parts) {
    logAndThrowSafeAiError_("Gemini 回傳缺少 candidates：" + body);
  }

  // 只拼接真正的文字 part，略過 thought 區塊。
  const text = candidate.content.parts
    // 只保留有文字、且不是 thought 的 part。
    .filter(function (part) {
      /**
       * 判斷這個 part 是否為可解析文字。
       * @param {Object} part Gemini content part
       * @return {boolean} 是否保留
       */
      return part.text && !part.thought;
    })
    // 取出文字內容。
    .map(function (part) {
      /**
       * 取出 part 內的文字。
       * @param {Object} part Gemini content part
       * @return {string} 文字內容
       */
      return part.text;
    })
    // 多個 part 接成一段 JSON 字串。
    .join("");

  // 沒有可解析文字就失敗。
  if (!text) {
    logAndThrowSafeAiError_("Gemini 沒有回傳可解析文字：" + body);
  }

  try {
    // 把模型輸出的 JSON 字串轉成物件。
    return JSON.parse(text);
  } catch (err) {
    logAndThrowSafeAiError_("Gemini 回傳不是合法 JSON：" + text);
  }
}

/**
 * 私有測試：確認 Gemini 能依 Schema 回傳 JSON。
 * 請從編輯器執行 runTestCallGeminiJSON。
 * @return {Object} 測試結果
 */
function testCallGeminiJSON_() {
  // 定義最小測試 Schema。
  const schema = {
    // 測試回傳必須是物件。
    type: "OBJECT",
    properties: {
      // 連線是否成功。
      ok: { type: "BOOLEAN" },
      // 固定成功訊息。
      message: { type: "STRING" },
      // 模型名稱提示。
      modelHint: { type: "STRING" },
    },
    // 三個欄位都必須出現。
    required: ["ok", "message", "modelHint"],
  };

  // 呼叫 Gemini，要求固定成功訊息。
  const result = callGeminiJSON_(
    "請用繁體中文回傳一個 JSON。ok 必須是 true，message 寫「Phase 1 連線成功」，modelHint 寫目前模型名稱。",
    schema,
  );

  // 把結果印到執行紀錄。
  Logger.log(JSON.stringify(result, null, 2));
  // 回傳給上層驗收入口。
  return result;
}

/**
 * 私有測試：在 Sessions 寫入一筆假資料，確認試算表可寫。
 * 請從編輯器執行 runTestWriteSessionRow。
 */
function testWriteSessionRow_() {
  // 取得 Sessions 工作表。
  const sheet = getSheet_("Sessions");
  // 產生測試用 SessionId。
  const sessionId = Utilities.getUuid();
  // 附加一列測試資料，字串欄位會先做公式注入防護。
  sheet.appendRow([
    // 測試 SessionId。
    sanitizeSheetCell_(sessionId),
    // 寫入當下時間。
    new Date(),
    // 測試列也標成已分類。
    "CLASSIFIED",
    // 使用 AB 類型作為寫入範例。
    "AB_DILEMMA",
    // 不含真實個資的測試 profile。
    sanitizeSheetCell_(JSON.stringify({ note: "Phase 1 test" })),
    // 動態題目尚未產生，先留空。
    "",
  ]);
  // 把測試 SessionId 寫到執行紀錄。
  Logger.log("已寫入測試 SessionId：" + sessionId);
}

/**
 * 私有測試：用固定範例 profile 呼叫 generateGuidedMenu。
 * 請從編輯器執行 runTestGenerateGuidedMenu。
 * @return {Object} 引導選單結果
 */
function testGenerateGuidedMenu_() {
  // 使用不含真實個資的範例困境。
  const result = generateGuidedMenu({
    // 範例領域，不含真實個資。
    domain: "職涯/轉職",
    // 走 AB 類型，才能一併測到加權矩陣。
    decisionState: "B",
    // 不確定會被系統轉成較保守的單向門。
    reversibility: "不確定",
    // 範例兩難描述。
    coreDilemma: "要留在現職求穩定，還是轉到新產業接受較高不確定性。",
  });
  // 把完整結果印到執行紀錄。
  Logger.log(JSON.stringify(result, null, 2));
  // 回傳給上層，供後續分析測試重用 sessionId。
  return result;
}

/**
 * 私有測試：先產生選單，再自動填答並送出分析。
 * 請從編輯器執行 runTestSubmitAndAnalyze。
 * @return {Object} 分析結果
 */
function testSubmitAndAnalyze_() {
  // 先建立一筆可分析的 Session 與題目。
  const guided = testGenerateGuidedMenu_();
  // 準備依題型自動填入的答案。
  const responses = {};
  // 逐題產生合法測試答案。
  (guided.menu.questions || []).forEach(function (question) {
    /**
     * 依題型填入這一題的測試答案。
     * @param {Object} question 動態引導題
     */
    if (question.type === "scale") {
      // 量表題固定填 4 分。
      responses[question.id] = 4;
    } else if (question.type === "single_choice") {
      // 單選題選第一個選項；若沒有選項就給後備文字。
      responses[question.id] = (question.options && question.options[0]) || "選項A";
    } else {
      // 短文字題填入不含個資的測試句子。
      responses[question.id] = "希望兼顧成長與可回頭的試錯空間。";
    }
  });

  // 送出分析，並附上 AB 類型需要的加權矩陣。
  const result = submitAndAnalyze(
    // 使用剛才產生的 SessionId。
    guided.sessionId,
    {
      // 測試用入口資料必須與當初一致。
      domain: "職涯/轉職",
      decisionState: "B",
      reversibility: "不確定",
      coreDilemma: "要留在現職求穩定，還是轉到新產業接受較高不確定性。",
    },
    {
      // 自動填入的動態題答案。
      responses: responses,
      matrix: {
        // 選項 A 名稱。
        optionA: "留在現職",
        // 選項 B 名稱。
        optionB: "轉到新產業",
        criteria: [
          // 三個評估維度，權重與分數都在 1～5。
          { name: "成長性", weight: 5, scoreA: 2, scoreB: 5 },
          { name: "穩定收入", weight: 4, scoreA: 5, scoreB: 2 },
          { name: "學習曲線", weight: 3, scoreA: 2, scoreB: 4 },
        ],
      },
    },
  );

  // 把分析結果印到執行紀錄。
  Logger.log(JSON.stringify(result, null, 2));
  // 回傳給上層驗收入口。
  return result;
}

/**
 * 以暫時使用者鍵做每分鐘請求次數限制。
 */
function assertRateLimit_() {
  // 使用指令碼快取保存計數。
  const cache = CacheService.getScriptCache();
  // 取得匿名且短期的使用者鍵；取不到就退回 anon。
  const userKey = Session.getTemporaryActiveUserKey() || "anon";
  // 組成這位使用者的快取鍵。
  const cacheKey = "rl_" + userKey;
  // 讀取目前次數，沒有紀錄就當 0。
  const current = Number(cache.get(cacheKey) || "0");

  // 超過上限就拒絕。
  if (current >= RATE_LIMIT_MAX_) {
    throw new Error("請求過於頻繁，請稍後再試");
  }

  // 次數加一，並在時間窗結束後自動失效。
  cache.put(cacheKey, String(current + 1), RATE_LIMIT_WINDOW_SEC_);
}

/**
 * 驗證並正規化階段 0 的 profile。
 * @param {Object} profile 前端或測試資料
 * @return {Object} 正規化後的 profile
 */
function normalizeProfile_(profile) {
  // profile 必須是物件。
  if (!profile || typeof profile !== "object") {
    throw new Error(SAFE_INPUT_ERROR_);
  }

  // 清洗領域名稱。
  const domain = sanitizePlainText_(profile.domain, MAX_SHORT_LENGTH_);
  // 清洗「其他」領域的補充說明。
  const domainOther = sanitizePlainText_(profile.domainOther || "", MAX_SHORT_LENGTH_);
  // 把 A/B/C 或內部代碼轉成統一決策類型。
  const decisionType = DECISION_TYPES_[String(profile.decisionState || profile.decisionType || "").trim()];
  // 把中文或英文門型輸入轉成內部代碼。
  const reversibility = normalizeReversibilityInput_(profile.reversibility);
  // 清洗核心兩難描述。
  const coreDilemma = sanitizePlainText_(profile.coreDilemma, MAX_TEXT_LENGTH_);

  // 領域必須在白名單內。
  if (DOMAIN_OPTIONS_.indexOf(domain) === -1) {
    throw new Error("請選擇有效的困境領域");
  }
  // 選「其他」時必須補述。
  if (domain === "其他" && !domainOther) {
    throw new Error("請簡述其他困境領域");
  }
  // 決策狀態必須能對應到已知類型。
  if (!decisionType) {
    throw new Error("請選擇目前決策狀態");
  }
  // 不可逆程度必須能被辨識。
  if (!reversibility) {
    throw new Error("請選擇決定的不可逆程度");
  }
  // 核心描述太短就無法分析。
  if (coreDilemma.length < 8) {
    throw new Error("請用至少 8 個字簡述目前的兩難情境");
  }

  // 回傳乾淨且欄位固定的 profile。
  return {
    // 清洗後的領域名稱。
    domain: domain,
    // 只有選「其他」才保留補充說明。
    domainOther: domain === "其他" ? domainOther : "",
    // 對外也同步成內部決策類型代碼。
    decisionState: decisionType,
    // 系統內部決策類型。
    decisionType: decisionType,
    // 正規化後的不可逆程度。
    reversibility: reversibility,
    // 清洗後的核心兩難。
    coreDilemma: coreDilemma,
  };
}

/**
 * 把各種不可逆程度寫法轉成 TWO_WAY / ONE_WAY / UNCERTAIN。
 * @param {*} value 前端輸入
 * @return {string} 正規化結果；無法辨識時回傳空字串
 */
function normalizeReversibilityInput_(value) {
  // 轉成去空白字串。
  const raw = String(value || "").trim();
  // 辨識雙向門。
  if (raw === "TWO_WAY" || raw.indexOf("雙向門") !== -1 || raw.indexOf("容易反悔") !== -1) {
    return "TWO_WAY";
  }
  // 辨識單向門。
  if (raw === "ONE_WAY" || raw.indexOf("單向門") !== -1 || raw.indexOf("很難回頭") !== -1) {
    return "ONE_WAY";
  }
  // 辨識不確定。
  if (raw === "UNCERTAIN" || raw === "不確定") {
    return "UNCERTAIN";
  }
  // 其他值視為無效。
  return "";
}

/**
 * 把入口的不可逆程度轉成最終門型。
 * 「不確定」採保守策略，視為單向門，建議深度評估。
 * @param {string} value TWO_WAY / ONE_WAY / UNCERTAIN
 * @return {string} TWO_WAY 或 ONE_WAY
 */
function resolveReversibility_(value) {
  // 只有明確雙向門才標成 TWO_WAY，其餘都當 ONE_WAY。
  return value === "TWO_WAY" ? "TWO_WAY" : "ONE_WAY";
}

/**
 * 依決策類型取出框架清單複本。
 * @param {string} decisionType 內部決策類型
 * @return {string[]} 框架名稱陣列
 */
function routeFrameworks_(decisionType) {
  // 從硬規則表取出框架。
  const frameworks = FRAMEWORK_ROUTES_[decisionType];
  // 未知類型直接拒絕。
  if (!frameworks) {
    throw new Error(SAFE_INPUT_ERROR_);
  }
  // 回傳複本，避免外部改到常數表。
  return frameworks.slice();
}

/**
 * 清洗使用者輸入：去掉控制字元、去空白，並在超長時拒絕。
 * @param {*} value 原始輸入
 * @param {number} maxLength 最大長度
 * @return {string} 清洗後文字
 */
function sanitizePlainText_(value, maxLength) {
  // null / undefined 轉成空字串，並移除危險控制字元後再 trim。
  const text = String(value == null ? "" : value)
    // 移除可能破壞後續處理的控制字元，保留換行與定位字元以外的內容。
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    // 去掉前後空白。
    .trim();
  // 使用者輸入超長視為不合格，不做默默截斷。
  if (text.length > maxLength) {
    throw new Error(SAFE_INPUT_ERROR_);
  }
  // 回傳合格文字。
  return text;
}

/**
 * 清洗 AI 輸出：去掉控制字元後截斷到上限，避免模型偶發超長文字讓流程失敗。
 * @param {*} value 原始輸出
 * @param {number} maxLength 最大長度
 * @return {string} 截斷後文字
 */
function clipPlainText_(value, maxLength) {
  // 與輸入清洗相同，但不因超長而丟錯。
  return String(value == null ? "" : value)
    // 移除控制字元。
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    // 去掉前後空白。
    .trim()
    // 超長時截斷，避免模型偶發超長輸出中斷流程。
    .slice(0, maxLength);
}

/**
 * 防止試算表公式注入。
 * 若儲存格以 = + - @ 開頭，就在前面加上單引號，強迫當成文字。
 * @param {*} value 原始儲存值
 * @return {string} 可安全寫入的文字
 */
function sanitizeSheetCell_(value) {
  // 一律轉成字串再檢查。
  const text = String(value == null ? "" : value);
  // 試算表會把這些開頭解讀成公式。
  if (/^[=+\-@]/.test(text)) {
    return "'" + text;
  }
  // 一般文字原樣回傳。
  return text;
}

/**
 * 檢查字串是否為 UUID。
 * @param {*} value 待檢查值
 * @return {boolean} 是否符合 UUID 格式
 */
function isUuid_(value) {
  // 使用常見 UUID 正規表示式，不分大小寫。
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    // 空值轉成空字串後再比對。
    String(value || ""),
  );
}

/**
 * 組成 Gemini #1 提示詞，要求依使用者困境產出引導題。
 * @param {Object} profile 正規化後的入口資料
 * @param {string[]} frameworks 系統指定框架
 * @param {string} reversibility 系統判定門型
 * @return {string} 完整提示詞
 */
function buildGuidedMenuPrompt_(profile, frameworks, reversibility) {
  // 用陣列組句，最後再接成一段提示詞。
  return [
    // 角色與任務。
    "你是人生決策引導助手。請用繁體中文，依使用者困境產出 4 到 6 題動態引導題。",
    // 隱私限制，避免模型追問真實個資。
    "不要詢問真實姓名、公司名稱、身分證字號、帳戶或詳細財務數字。",
    // 題型白名單。
    "題型只能是 single_choice、scale、short_text。",
    // 單選與量表的格式要求。
    "single_choice 必須提供 3 到 5 個 options；scale 代表 1 到 5 分。",
    // 要求題目對準情境。
    "每題都要對準使用者情境與可能盲點，不要問空泛問題。",
    // 框架名稱由系統指定，不讓模型自行改路由。
    "系統已決定套用框架，selectedFrameworks 必須使用這些名稱：" + frameworks.join("、"),
    // 系統判定的決策類型。
    "決策類型：" + profile.decisionType,
    // 領域；若是其他，會附上補充說明。
    "困境領域：" + profile.domain + (profile.domainOther ? " / " + profile.domainOther : ""),
    // 系統判定的門型。
    "不可逆程度判定：" + reversibility,
    // 使用者描述的核心兩難。
    "核心兩難：" + profile.coreDilemma,
    // 依類型補上引導重點。
    routingHint_(profile.decisionType),
  ].join("\n");
}

/**
 * 依決策類型補上引導重點，讓 Gemini 題目對準該框架。
 * @param {string} decisionType 內部決策類型
 * @return {string} 引導重點說明
 */
function routingHint_(decisionType) {
  // A 類型：釐清時間尺度與價值觀。
  if (decisionType === "NO_DIRECTION") {
    return "引導重點：釐清 10 天 / 10 個月 / 10 年後的感受，並排序核心價值觀，例如自由、安全感、成就感。";
  }
  // B 類型：釐清評估維度與取捨。
  if (decisionType === "AB_DILEMMA") {
    return "引導重點：協助釐清 3 到 5 個評估維度。權重與各選項分數會在後續由系統收集，題目請聚焦真正在意的取捨與被忽略的利害關係人。";
  }
  // C 類型：事前驗屍與 WOOP。
  return "引導重點：假設兩年後徹底失敗以找出盲點，並釐清內在阻礙 Obstacle 與應對計畫 Plan。";
}

/**
 * 清洗 Gemini #1 回傳的引導選單。
 * 題數限制在 4～6；框架名稱強制改回 GAS 路由結果。
 * @param {Object} rawMenu Gemini 原始輸出
 * @param {string[]} frameworks 系統指定框架
 * @return {Object} 可安全回給前端的選單
 */
function sanitizeGuidedMenu_(rawMenu, frameworks) {
  // 必須是物件。
  if (!rawMenu || typeof rawMenu !== "object") {
    throw new Error(SAFE_AI_ERROR_);
  }

  // 取出題目陣列。
  const questions = Array.isArray(rawMenu.questions) ? rawMenu.questions : [];
  // 少於 4 題視為不合格輸出。
  if (questions.length < 4) {
    throw new Error(SAFE_AI_ERROR_);
  }

  // 用來避免題目 ID 重複。
  const usedIds = {};
  // 最多保留 6 題，並逐題清洗。
  const cleanedQuestions = questions.slice(0, 6).map(function (question, index) {
    /**
     * 清洗單一引導題。
     * @param {Object} question Gemini 回傳的題目
     * @param {number} index 題目序號
     * @return {Object} 清洗後的題目
     */
    // 讀取題型。
    const type = String(question.type || "");
    // 題型必須是規格允許的三種之一。
    if (["single_choice", "scale", "short_text"].indexOf(type) === -1) {
      throw new Error(SAFE_AI_ERROR_);
    }

    // 題目 ID 只保留安全字元。
    let id = String(question.id || "q" + (index + 1)).replace(/[^a-zA-Z0-9_\-]/g, "");
    // 若清完變空字串，就給預設 ID。
    if (!id) id = "q" + (index + 1);
    // 若 ID 重複，就加上序號。
    if (usedIds[id]) id = id + "_" + (index + 1);
    // 記錄這個 ID 已使用。
    usedIds[id] = true;

    // 組成清洗後的題目物件。
    const cleaned = {
      // 清洗後的題目 ID。
      id: id,
      // 框架標籤；缺值時退回第一個系統框架。
      frameworkTag: clipPlainText_(question.frameworkTag || frameworks[0], MAX_SHORT_LENGTH_),
      // 題目本文。
      question: clipPlainText_(question.question, MAX_TEXT_LENGTH_),
      // 已驗證的題型。
      type: type,
      // 選填的提問理由。
      reasonHint: clipPlainText_(question.reasonHint || "", MAX_TEXT_LENGTH_),
    };

    // 題目本文不可為空。
    if (!cleaned.question) {
      throw new Error(SAFE_AI_ERROR_);
    }

    // 單選題必須有足夠選項。
    if (type === "single_choice") {
      // 取出選項陣列。
      const options = Array.isArray(question.options) ? question.options : [];
      // 最多保留 5 個，並清掉空白選項。
      cleaned.options = options
        .slice(0, 5)
        .map(function (option) {
          /**
           * 清洗單一選項文字。
           * @param {*} option 原始選項
           * @return {string} 清洗後選項
           */
          return clipPlainText_(option, MAX_SHORT_LENGTH_);
        })
        .filter(function (option) {
          /**
           * 去掉空白選項。
           * @param {string} option 清洗後選項
           * @return {boolean} 是否保留
           */
          return !!option;
        });
      // 少於 2 個有效選項就視為失敗。
      if (cleaned.options.length < 2) {
        throw new Error(SAFE_AI_ERROR_);
      }
    } else {
      // 非單選題不回傳 options。
      cleaned.options = [];
    }

    // 回傳這一題的清洗結果。
    return cleaned;
  });

  // 回傳完整選單；框架清單不採用模型自行宣稱的名稱。
  return {
    // 開場說明；模型沒給時使用預設句。
    introMessage: clipPlainText_(rawMenu.introMessage || "請依直覺回答以下問題。", MAX_TEXT_LENGTH_),
    // 框架清單一律採用 GAS 路由結果。
    selectedFrameworks: frameworks.slice(),
    // 清洗後的題目。
    questions: cleanedQuestions,
  };
}

/**
 * 驗證階段 1 填答。
 * @param {Object} answers 前端送來的答案
 * @param {Object} menu 當初產生的題目
 * @param {string} decisionType 決策類型
 * @return {Object} 正規化後的 answers
 */
function normalizeAnswers_(answers, menu, decisionType) {
  // answers 必須是物件。
  if (!answers || typeof answers !== "object") {
    throw new Error(SAFE_INPUT_ERROR_);
  }

  // 計算 JSON 大小，避免異常巨大 payload。
  const jsonSize = JSON.stringify(answers).length;
  // 超過上限就拒絕。
  if (jsonSize > MAX_JSON_CHARS_) {
    throw new Error(SAFE_INPUT_ERROR_);
  }

  // 優先讀 responses 欄位；若沒有，就相容直接把 answers 當對照表。
  const rawResponses = answers.responses && typeof answers.responses === "object" ? answers.responses : answers;
  // 以當初產生的題目為準，不接受額外未知題目主導流程。
  const questions = (menu && menu.questions) || [];
  // 準備輸出的乾淨答案。
  const responses = {};

  // 每一題都必須有合法答案。
  questions.forEach(function (question) {
    /**
     * 驗證並寫入這一題的答案。
     * @param {Object} question 當初產生的題目
     */
    // 取出該題答案。
    const value = rawResponses[question.id];
    // 空白答案不接受。
    if (value == null || value === "") {
      throw new Error("請完成所有引導題後再送出");
    }

    // 量表題必須是 1～5 的整數。
    if (question.type === "scale") {
      const score = Number(value);
      if (score < 1 || score > 5 || score !== Math.round(score)) {
        throw new Error("量表題請填 1 到 5 的整數");
      }
      responses[question.id] = score;
      return;
    }

    // 其他題型先做文字清洗。
    const text = sanitizePlainText_(value, MAX_TEXT_LENGTH_);
    // 單選題答案必須剛好是題目提供的選項。
    if (question.type === "single_choice" && question.options.indexOf(text) === -1) {
      throw new Error("單選題答案必須是題目提供的選項");
    }
    // 寫入清洗後答案。
    responses[question.id] = text;
  });

  // 先放一般填答。
  const normalized = { responses: responses };

  // AB 類型還必須提供加權矩陣。
  if (decisionType === "AB_DILEMMA") {
    normalized.matrix = normalizeMatrix_(answers.matrix);
  }

  // 回傳正規化結果。
  return normalized;
}

/**
 * 驗證 AB 類型的加權決策矩陣輸入。
 * @param {Object} matrix 前端矩陣資料
 * @return {Object} 正規化後的矩陣
 */
function normalizeMatrix_(matrix) {
  // 矩陣必須存在。
  if (!matrix || typeof matrix !== "object") {
    throw new Error("請提供加權決策矩陣的選項、維度、權重與分數");
  }

  // 清洗兩個選項名稱。
  const optionA = sanitizePlainText_(matrix.optionA, MAX_SHORT_LENGTH_);
  const optionB = sanitizePlainText_(matrix.optionB, MAX_SHORT_LENGTH_);
  // 取出評估維度。
  const criteria = Array.isArray(matrix.criteria) ? matrix.criteria : [];

  // 兩個選項名稱都必填。
  if (!optionA || !optionB) {
    throw new Error("請填寫兩個具體選項名稱");
  }
  // 維度數量必須是 3～5。
  if (criteria.length < 3 || criteria.length > 5) {
    throw new Error("評估維度需為 3 到 5 個");
  }

  // 回傳清洗後矩陣。
  return {
    // 清洗後的選項 A 名稱。
    optionA: optionA,
    // 清洗後的選項 B 名稱。
    optionB: optionB,
    // 逐列驗證評估維度。
    criteria: criteria.map(function (item) {
      /**
       * 驗證單一評估維度。
       * @param {Object} item 前端送來的維度資料
       * @return {Object} 清洗後的維度
       */
      // 清洗維度名稱。
      const name = sanitizePlainText_(item && item.name, MAX_SHORT_LENGTH_);
      // 轉成數字後再檢查是否為 1～5 整數。
      const weight = Number(item && item.weight);
      // 選項 A 在這個維度的分數。
      const scoreA = Number(item && item.scoreA);
      // 選項 B 在這個維度的分數。
      const scoreB = Number(item && item.scoreB);
      // 任一欄不合格就拒絕。
      if (!name || !isScore_(weight) || !isScore_(scoreA) || !isScore_(scoreB)) {
        throw new Error("權重與分數都必須是 1 到 5 的整數");
      }
      // 回傳這一列乾淨資料。
      return { name: name, weight: weight, scoreA: scoreA, scoreB: scoreB };
    }),
  };
}

/**
 * 檢查是否為 1～5 的整數分數。
 * @param {number} value 待檢查數字
 * @return {boolean} 是否合格
 */
function isScore_(value) {
  // 同時檢查範圍與整數。
  return value >= 1 && value <= 5 && value === Math.round(value);
}

/**
 * 由 GAS 計算加權決策矩陣總分，避免把算術交給 Gemini。
 * @param {Object} matrix 已正規化的矩陣
 * @return {Object} 各列加權分數、總分與勝出方
 */
function computeWeightedMatrix_(matrix) {
  // 每一列計算 weight * score。
  const rows = matrix.criteria.map(function (item) {
    /**
     * 計算單一維度的加權分數。
     * @param {Object} item 已正規化的維度
     * @return {Object} 含加權分數的列
     */
    return {
      // 維度名稱。
      name: item.name,
      // 這個維度的權重。
      weight: item.weight,
      // 選項 A 原始分數。
      scoreA: item.scoreA,
      // 選項 B 原始分數。
      scoreB: item.scoreB,
      // A 的加權分數 = 權重 × 分數。
      weightedA: item.weight * item.scoreA,
      // B 的加權分數 = 權重 × 分數。
      weightedB: item.weight * item.scoreB,
    };
  });

  // 加總 A 方案分數。
  const totalA = rows.reduce(function (sum, row) {
    /**
     * 累加 A 方案加權分數。
     * @param {number} sum 目前累計
     * @param {Object} row 單一維度列
     * @return {number} 新的累計
     */
    return sum + row.weightedA;
  }, 0);
  // 加總 B 方案分數。
  const totalB = rows.reduce(function (sum, row) {
    /**
     * 累加 B 方案加權分數。
     * @param {number} sum 目前累計
     * @param {Object} row 單一維度列
     * @return {number} 新的累計
     */
    return sum + row.weightedB;
  }, 0);

  // 預設平手。
  let winner = "TIE";
  // A 總分較高。
  if (totalA > totalB) winner = "A";
  // B 總分較高。
  if (totalB > totalA) winner = "B";

  // 回傳完整計算結果，供報告提示詞與前端圖表使用。
  return {
    // 選項 A 名稱。
    optionA: matrix.optionA,
    // 選項 B 名稱。
    optionB: matrix.optionB,
    // 各維度明細。
    rows: rows,
    // A 的加權總分。
    totalA: totalA,
    // B 的加權總分。
    totalB: totalB,
    // A、B 或 TIE。
    winner: winner,
  };
}

/**
 * 組成 Gemini #2 提示詞。
 * 明確要求模型採用 GAS 已算好的框架、門型與矩陣分數。
 * @param {Object} context 分析所需上下文
 * @return {string} 完整提示詞
 */
function buildReportPrompt_(context) {
  // 把系統判定與使用者填答一併交給模型寫報告。
  return [
    // 角色與語氣要求。
    "你是人生決策分析助手。請用繁體中文產出結構化報告，語氣冷靜、具體、可執行。",
    // 禁止捏造事實與追問個資。
    "不要捏造使用者沒提供的事實，也不要要求或重述真實姓名、公司、證件或帳戶資料。",
    // 計算與路由已由 GAS 完成，模型只負責文案。
    "GAS 已完成框架路由與必要計算，請直接採用下列系統判定，不要自行改分數或門型。",
    // 系統路由出的框架。
    "系統套用框架：" + context.frameworks.join("、"),
    // 系統判定的門型與含義。
    "系統判定門型：" + context.reversibility + "（TWO_WAY=雙向門，建議快速試錯；ONE_WAY=單向門，建議深度評估）",
    // GAS 算好的矩陣結果；非 AB 類型會是 null。
    "加權矩陣計算結果：" + JSON.stringify(context.matrixScores),
    // 階段 0 入口資料。
    "階段 0 資料：" + JSON.stringify(context.profile),
    // 動態題目。
    "動態題目：" + JSON.stringify(context.menu),
    // 使用者填答。
    "階段 1 填答：" + JSON.stringify(context.answers),
    // 報告應涵蓋的內容。
    "報告需包含：一句話總結、框架洞察、盲點、第三選擇、未來 7 到 30 天的 3 個低成本 MVA。",
  ].join("\n");
}

/**
 * 清洗 Gemini #2 報告。
 * 門型以系統判定為準；框架洞察對齊系統框架清單。
 * @param {Object} rawReport Gemini 原始報告
 * @param {string} reversibility 系統判定門型
 * @param {string[]} frameworks 系統指定框架
 * @return {Object} 可回給前端的報告
 */
function sanitizeReport_(rawReport, reversibility, frameworks) {
  // 報告必須是物件。
  if (!rawReport || typeof rawReport !== "object") {
    throw new Error(SAFE_AI_ERROR_);
  }

  // 取出模型給的框架洞察。
  const insights = Array.isArray(rawReport.frameworkInsights) ? rawReport.frameworkInsights : [];
  // 依系統框架逐一對齊洞察內容。
  const cleanedInsights = frameworks.map(function (framework, index) {
    /**
     * 把系統框架對齊到一則洞察。
     * @param {string} framework 系統框架名稱
     * @param {number} index 框架序號
     * @return {Object} 清洗後的框架洞察
     */
    // 優先找名稱包含該框架的洞察。
    const matched = insights.filter(function (item) {
      /**
       * 判斷這則洞察是否對應該框架。
       * @param {Object} item 模型回傳的洞察
       * @return {boolean} 名稱是否包含框架
       */
      return item && String(item.framework || "").indexOf(framework) !== -1;
    })[0];
    // 找不到就退回同索引位置的洞察。
    const fallback = insights[index] || {};
    // 回傳固定框架名稱與清洗後洞察。
    return {
      // 框架名稱固定使用系統清單，不採用模型可能寫錯的名稱。
      framework: framework,
      // 優先使用名稱相符的洞察，其次用同位置洞察，最後用後備句。
      insight: clipPlainText_(
        (matched && matched.insight) || fallback.insight || "此框架提醒先把真正在意的條件說清楚，再決定下一步。",
        MAX_TEXT_LENGTH_,
      ),
    };
  });

  // 清洗標題與摘要。
  const headline = clipPlainText_(rawReport.headline, MAX_TEXT_LENGTH_);
  const summary = clipPlainText_(rawReport.summary, 1200);
  // 標題或摘要空白就視為不合格報告。
  if (!headline || !summary) {
    throw new Error(SAFE_AI_ERROR_);
  }

  // 回傳完整清洗後報告。
  return {
    // 清洗後的一句話結論。
    headline: headline,
    // 清洗後的分析摘要。
    summary: summary,
    reversibilityAdvice: {
      // 門型不採用模型可能寫錯的值。
      doorType: reversibility,
      // 優先使用模型說明；沒有時依門型給後備句。
      comment: clipPlainText_(
        (rawReport.reversibilityAdvice && rawReport.reversibilityAdvice.comment) ||
          (reversibility === "TWO_WAY"
            ? "這比較像可以回頭的雙向門，適合用低成本方式快速驗證。"
            : "這比較像難以回頭的單向門，適合先做深度評估再行動。"),
        MAX_TEXT_LENGTH_,
      ),
    },
    // 已對齊系統框架的洞察。
    frameworkInsights: cleanedInsights,
    // 最多 5 個盲點。
    blindSpots: sanitizeStringList_(rawReport.blindSpots, 5),
    // 最多 4 個替代選項。
    alternativeOptions: sanitizeStringList_(rawReport.alternativeOptions, 4),
    // 最多 3 個最小可行行動。
    actionPlanMVA: sanitizeStringList_(rawReport.actionPlanMVA, 3),
  };
}

/**
 * 清洗字串陣列，去掉空白項，並限制最多筆數。
 * @param {*} value 原始陣列
 * @param {number} maxItems 最多保留幾筆
 * @return {string[]} 清洗後陣列
 */
function sanitizeStringList_(value, maxItems) {
  // 非陣列就當空陣列。
  const list = Array.isArray(value) ? value : [];
  // 截斷、清洗、去掉空字串。
  const cleaned = list
    // 先限制最多筆數。
    .slice(0, maxItems)
    // 每一項都做 AI 輸出清洗。
    .map(function (item) {
      /**
       * 清洗清單中的單一句子。
       * @param {*} item 原始項目
       * @return {string} 清洗後文字
       */
      return clipPlainText_(item, MAX_TEXT_LENGTH_);
    })
    // 去掉清洗後變成空字串的項目。
    .filter(function (item) {
      /**
       * 判斷清洗後的句子是否仍有內容。
       * @param {string} item 清洗後文字
       * @return {boolean} 是否保留
       */
      return !!item;
    });

  // 報告必要清單若被清成空的，就視為 AI 輸出失敗。
  if (!cleaned.length) {
    throw new Error(SAFE_AI_ERROR_);
  }
  // 回傳可用清單。
  return cleaned;
}

/**
 * 新增一列 Sessions 紀錄。
 * @param {Object} row 要寫入的欄位
 */
function appendSessionRow_(row) {
  // 依規格欄位順序寫入，字串欄位先做公式注入防護。
  getSheet_("Sessions").appendRow([
    // 第 1 欄：SessionId。
    sanitizeSheetCell_(row.sessionId),
    // 第 2 欄：建立時間，日期型別不需公式防護。
    row.createdAt,
    // 第 3 欄：目前階段。
    sanitizeSheetCell_(row.stage),
    // 第 4 欄：決策類型。
    sanitizeSheetCell_(row.decisionType),
    // 第 5 欄：入口資料 JSON。
    sanitizeSheetCell_(row.profileJson),
    // 第 6 欄：動態題目 JSON。
    sanitizeSheetCell_(row.dynamicQuestionsJson),
  ]);
}

/**
 * 新增一列 Responses 紀錄。
 * @param {Object} row 要寫入的欄位
 */
function appendResponseRow_(row) {
  // 依規格欄位順序寫入，字串欄位先做公式注入防護。
  getSheet_("Responses").appendRow([
    // 第 1 欄：SessionId。
    sanitizeSheetCell_(row.sessionId),
    // 第 2 欄：完成時間。
    row.completedAt,
    // 第 3 欄：使用到的框架。
    sanitizeSheetCell_(row.frameworksUsed),
    // 第 4 欄：矩陣分數 JSON。
    sanitizeSheetCell_(row.matrixScoresJson),
    // 第 5 欄：填答 JSON。
    sanitizeSheetCell_(row.answersJson),
    // 第 6 欄：報告 JSON。
    sanitizeSheetCell_(row.reportJson),
  ]);
}

/**
 * 依 SessionId 在 Sessions 尋找資料列。
 * @param {string} sessionId 目標識別碼
 * @return {Object|null} 找到的列資料；找不到則回傳 null
 */
function findSession_(sessionId) {
  // 取得 Sessions 工作表。
  const sheet = getSheet_("Sessions");
  // 一次讀出目前所有資料。
  const values = sheet.getDataRange().getValues();

  // 從第 2 列開始找，因為第 1 列是標題。
  for (let i = 1; i < values.length; i++) {
    // SessionId 放在第 1 欄。
    if (String(values[i][0]) === sessionId) {
      // 回傳後續分析需要的欄位；rowIndex 是試算表列號，從 1 起算。
      return {
        // 試算表列號，後續更新 Stage 會用到。
        rowIndex: i + 1,
        // 第 1 欄 SessionId。
        sessionId: String(values[i][0]),
        // 第 3 欄 Stage。
        stage: String(values[i][2]),
        // 第 4 欄 DecisionType。
        decisionType: String(values[i][3]),
        // 第 5 欄 ProfileJson。
        profileJson: String(values[i][4]),
        // 第 6 欄 DynamicQuestionsJson。
        dynamicQuestionsJson: String(values[i][5]),
      };
    }
  }

  // 整張表都沒找到。
  return null;
}

/**
 * 更新某一列 Session 的 Stage 欄。
 * @param {number} rowIndex 試算表列號
 * @param {string} stage 新狀態
 */
function updateSessionStage_(rowIndex, stage) {
  // Stage 在第 3 欄；寫入前先做公式注入防護。
  getSheet_("Sessions").getRange(rowIndex, 3).setValue(sanitizeSheetCell_(stage));
}
