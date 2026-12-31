/**
 * 編輯器驗收入口、來源檢查、測試資料與自動檢查。
 * 在 Apps Script 編輯器執行驗收前，請先開啟這個檔案，下拉選單才會列出這些函式。
 */

/**
 * 編輯器專用：初始化 Sessions / Responses 工作表。
 * 會出現在下拉選單；若被 Web App 呼叫則拒絕。
 */
function runSetupSpreadsheet() {
  assertEditorOnly_("runSetupSpreadsheet"); // 確認這次執行來自編輯器。
  withLock_(setupSpreadsheet_); // 在鎖內執行試算表初始化。
}

/**
 * 編輯器專用：執行不呼叫 Gemini 的單元檢查。
 * @return {number} 通過的檢查數量
 */
function runTestUnitChecks() {
  assertEditorOnly_("runTestUnitChecks"); // 確認這次執行來自編輯器。
  return testUnitChecks_(); // 執行單元檢查。
}

/**
 * 編輯器專用：寫入一筆測試 Session。
 */
function runTestWriteSessionRow() {
  assertEditorOnly_("runTestWriteSessionRow"); // 確認這次執行來自編輯器。
  testWriteSessionRow_(); // 執行寫入測試。
}

/**
 * 編輯器專用：測試 Gemini 結構化輸出。
 * @return {Object} Gemini 測試結果
 */
function runTestCallGeminiJSON() {
  assertEditorOnly_("runTestCallGeminiJSON"); // 確認這次執行來自編輯器。
  return testCallGeminiJSON_(); // 執行 Gemini 連線與 Schema 測試。
}

/**
 * 編輯器專用：用範例 profile 產生動態引導選單。
 * @return {Object} generateGuidedMenu 的回傳值
 */
function runTestGenerateGuidedMenu() {
  assertEditorOnly_("runTestGenerateGuidedMenu"); // 確認這次執行來自編輯器。
  return testGenerateGuidedMenu_(); // 執行引導選單測試。
}

/**
 * 編輯器專用：跑 B 類型完整分析流程，含加權矩陣與報告。
 * @return {Object} submitAndAnalyze 的回傳值
 */
function runTestSubmitAndAnalyze() {
  assertEditorOnly_("runTestSubmitAndAnalyze"); // 確認這次執行來自編輯器。
  return testSubmitAndAnalyze_(); // 執行 B 類型完整分析測試。
}

/**
 * 編輯器專用：跑 A 類型（沒方向）完整分析流程。
 * @return {Object} submitAndAnalyze 的回傳值
 */
function runTestNoDirection() {
  assertEditorOnly_("runTestNoDirection"); // 確認這次執行來自編輯器。
  return testFullFlow_("A"); // 執行 A 類型完整分析測試。
}

/**
 * 編輯器專用：跑 C 類型（怕失敗）完整分析流程。
 * @return {Object} submitAndAnalyze 的回傳值
 */
function runTestFearOfFailure() {
  assertEditorOnly_("runTestFearOfFailure"); // 確認這次執行來自編輯器。
  return testFullFlow_("C"); // 執行 C 類型完整分析測試。
}

/**
 * 編輯器專用：依序執行全部驗收步驟。
 * 任何一項檢查失敗都會立即中止。
 * 不包含清理測試與安裝觸發，避免全套驗收誤刪仍想保留的舊紀錄。
 */
function runEditorChecks() {
  assertEditorOnly_("runEditorChecks"); // 只檢查一次來源。
  withLock_(setupSpreadsheet_); // 步驟 1：建立或校正工作表。
  testUnitChecks_(); // 步驟 2：不呼叫 Gemini 的單元檢查。
  testWriteSessionRow_(); // 步驟 3：寫入一筆測試 Session。
  testCallGeminiJSON_(); // 步驟 4：測試 Gemini JSON Schema。
  testGenerateGuidedMenu_(); // 步驟 5：測試動態引導選單。
  testFullFlow_("A"); // 步驟 6：A 類型完整流程。
  testSubmitAndAnalyze_(); // 步驟 7：B 類型完整流程。
  testFullFlow_("C"); // 步驟 8：C 類型完整流程。
  Logger.log("全部驗收檢查通過"); // 所有步驟都成功才會印出。
}

/**
 * 編輯器專用：先跑完一筆 B 類型分析，再用 SessionId 查回報告。
 * @return {Object} 回顧讀回的報告
 */
function runTestGetDecisionReport() {
  assertEditorOnly_("runTestGetDecisionReport"); // 確認這次執行來自編輯器。
  return testGetDecisionReport_(); // 執行回顧測試。
}

/**
 * 每日時間觸發與編輯器手動清理的公開入口。
 * 未完成列保留 3 天，完成列保留 30 天。
 * @return {Object} 刪除統計
 */
function runScheduledCleanup() {
  assertCleanupSource_("runScheduledCleanup"); // 只允許時間觸發或編輯器。
  ensureSheetsReady_(); // 確認兩張工作表存在。
  return withLock_(purgeExpiredRecords_); // 在鎖內刪除過期列。
}

/**
 * 編輯器專用：安裝或重設每日清理觸發。
 * 會先刪除同名舊觸發，避免重複執行。
 */
function runInstallCleanupTrigger() {
  assertEditorOnly_("runInstallCleanupTrigger"); // 確認這次執行來自編輯器。
  installCleanupTrigger_(); // 安裝每日清理觸發。
}

/**
 * 編輯器專用：寫入過期與未過期測試列，執行清理後核對結果。
 * 這會刪除試算表上所有已過期列，不只測試資料。
 */
function runTestCleanupExpiredRecords() {
  assertEditorOnly_("runTestCleanupExpiredRecords"); // 確認這次執行來自編輯器。
  testCleanupExpiredRecords_(); // 執行清理測試。
}

/**
 * 確認目前執行來自 Apps Script 編輯器。
 * 其他來源或無法確認時一律拒絕。
 * @param {string} functionName 目前被執行的公開驗收函式名稱
 */
function assertEditorOnly_(functionName) {
  assertAllowedProcess_(functionName, ["EDITOR"], EDITOR_ONLY_ERROR_); // 驗收入口只允許編輯器。
}

/**
 * 確認清理函式來自時間觸發或編輯器。
 * Web App 與其他來源一律拒絕。
 * @param {string} functionName 目前被執行的公開清理函式名稱
 */
function assertCleanupSource_(functionName) {
  assertAllowedProcess_(functionName, ["EDITOR", "TIME_DRIVEN"], CLEANUP_SOURCE_ERROR_); // 允許編輯器與每日觸發。
}

/**
 * 確認目前執行來源屬於允許清單。
 * 其他來源或無法確認時一律拒絕。
 * @param {string} functionName 目前被執行的公開函式名稱
 * @param {string[]} allowedTypes 允許的 processType
 * @param {string} errorMessage 拒絕時對外顯示的固定訊息
 */
function assertAllowedProcess_(functionName, allowedTypes, errorMessage) {
  const startedAt = Date.now(); // 記錄本次執行開始的時間。
  let processes = []; // 查到的同名執行紀錄。

  // 最多查詢 3 次，等待執行紀錄登記完成。
  for (let attempt = 1; attempt <= 3; attempt++) {
    Utilities.sleep(PROCESS_LOOKUP_WAIT_MS_); // 每次查詢前先等待。
    processes = findRunningProcesses_(functionName); // 查詢同名且執行中的紀錄。
    if (processes.length) break; // 查到就停止重試。
    Logger.log("第 " + attempt + " 次尚未找到執行中的 process：" + functionName); // 留下重試紀錄。
  }

  const reason = checkAllowedProcess_(processes, startedAt, allowedTypes); // 判斷是否符合放行條件。
  // 有拒絕原因就中止。
  if (reason) {
    Logger.log("拒絕呼叫 " + functionName + "：" + reason); // 原因只寫進執行紀錄。
    throw new Error(errorMessage); // 對外只顯示固定拒絕訊息。
  }
}

/**
 * 判斷執行紀錄是否足以證明來自編輯器。
 * @param {Object[]} processes 同名且執行中的紀錄
 * @param {number} startedAt 本次執行開始的毫秒時間
 * @return {string} 拒絕原因；空字串代表放行
 */
function checkEditorProcess_(processes, startedAt) {
  return checkAllowedProcess_(processes, startedAt, ["EDITOR"]); // 既有驗收仍只放行編輯器。
}

/**
 * 判斷執行紀錄是否足以證明來自允許的來源。
 * @param {Object[]} processes 同名且執行中的紀錄
 * @param {number} startedAt 本次執行開始的毫秒時間
 * @param {string[]} allowedTypes 允許的 processType
 * @return {string} 拒絕原因；空字串代表放行
 */
function checkAllowedProcess_(processes, startedAt, allowedTypes) {
  if (!processes.length) return "找不到執行中的 process"; // 查不到就拒絕。
  if (processes.length > 1) return "同時有多筆同名執行，無法確認來源"; // 多筆同名紀錄無法分辨。
  const current = processes[0]; // 取出唯一的一筆。
  // 來源不在允許清單就拒絕。
  if (allowedTypes.indexOf(current.processType) === -1) return "非允許來源 " + current.processType;
  const processStart = parseTimestamp_(current.startTime); // 把開始時間轉成毫秒。
  if (isNaN(processStart)) return "無法解析開始時間"; // 時間無法解析就拒絕。
  const offset = processStart - startedAt; // 紀錄時間與本次開始時間的差。
  // 時間差距過大，代表這筆紀錄可能屬於另一次執行。
  if (offset < -PROCESS_START_BEFORE_MS_ || offset > PROCESS_START_AFTER_MS_) {
    return "開始時間不符，差距 " + offset + " 毫秒";
  }
  return ""; // 全部條件符合，放行。
}

/**
 * 把 RFC3339 時間字串轉成毫秒數。
 * @param {string} value 時間字串
 * @return {number} 毫秒數；無法解析時為 NaN
 */
function parseTimestamp_(value) {
  const text = String(value || "").replace(/(\.\d{3})\d+/, "$1"); // 小數秒只保留到毫秒。
  return text ? Date.parse(text) : NaN; // 空字串視為無法解析。
}

/**
 * 向 Apps Script API 查詢目前函式仍在執行中的紀錄。
 * @param {string} functionName 公開驗收函式名稱
 * @return {Object[]} 相符的紀錄；查詢失敗時回傳空陣列
 */
function findRunningProcesses_(functionName) {
  const scriptId = ScriptApp.getScriptId(); // 目前專案的 Script ID。
  const token = ScriptApp.getOAuthToken(); // 呼叫 Apps Script API 用的 OAuth token。
  // 只查這個腳本、這個函式、而且仍在執行中的紀錄。
  const url =
    "https://script.googleapis.com/v1/processes?pageSize=10" +
    "&userProcessFilter.scriptId=" + encodeURIComponent(scriptId) +
    "&userProcessFilter.functionName=" + encodeURIComponent(functionName) +
    "&userProcessFilter.statuses=RUNNING";

  let code; // HTTP 狀態碼。
  let body; // 回應本文。
  try {
    // 呼叫 Apps Script API 查詢執行來源。
    const response = UrlFetchApp.fetch(url, {
      method: "get", // 查詢使用 GET。
      headers: { Authorization: "Bearer " + token }, // 以 Bearer token 驗證。
      muteHttpExceptions: true, // 非 200 時由下方處理。
    });
    code = response.getResponseCode(); // 讀取狀態碼。
    body = response.getContentText(); // 讀取回應本文。
  } catch (err) {
    Logger.log("查詢執行來源時發生例外：" + err); // 連線例外視為查不到。
    return [];
  }

  // 授權或 API 未啟用時提示開發者。
  if (code === 401 || code === 403) {
    Logger.log("執行來源查詢缺少授權 HTTP " + code + "：" + body);
    throw new Error("請在編輯器重新授權後再執行驗收函式");
  }
  // 其他查詢失敗視為查不到。
  if (code !== 200) {
    Logger.log("無法確認執行來源 HTTP " + code + "：" + body);
    return [];
  }

  try {
    const json = JSON.parse(body); // 解析回應。
    const processes = Array.isArray(json.processes) ? json.processes : []; // 取出紀錄陣列。
    // 只保留函式名稱相符的紀錄。
    return processes.filter(function (item) {
      return item && item.functionName === functionName;
    });
  } catch (err) {
    Logger.log("執行來源回應不是合法 JSON：" + body); // 解析失敗視為查不到。
    return [];
  }
}

/** 本次執行累計通過的檢查數。 */
var passedChecks_ = 0;

/** 三類決策的測試資料與預期結果。 */
var TEST_CASES_ = {
  // A 類型：沒方向，選雙向門。
  A: {
    profile: {
      domain: "其他",
      domainOther: "生活方向",
      decisionState: "A",
      reversibility: "容易反悔（雙向門）",
      coreDilemma: "最近對工作和生活都提不起勁，不知道接下來想往哪個方向走。",
    },
    decisionType: "NO_DIRECTION",
    frameworks: ["10-10-10", "奧德賽計畫", "價值觀排序"],
    reversibility: "TWO_WAY",
  },
  // B 類型：A/B 卡關，不確定應判為單向門。
  B: {
    profile: {
      domain: "職涯/轉職",
      decisionState: "B",
      reversibility: "不確定",
      coreDilemma: "要留在現職求穩定，還是轉到新產業接受較高不確定性。",
    },
    decisionType: "AB_DILEMMA",
    frameworks: ["加權決策矩陣", "TOWS"],
    reversibility: "ONE_WAY",
  },
  // C 類型：怕失敗，選單向門。
  C: {
    profile: {
      domain: "創業/副業",
      decisionState: "C",
      reversibility: "很難回頭（單向門）",
      coreDilemma: "我想開始經營自己的線上課程，但擔心沒人買單，已經拖延半年。",
    },
    decisionType: "FEAR_OF_FAILURE",
    frameworks: ["單雙向門", "事前驗屍法", "WOOP"],
    reversibility: "ONE_WAY",
  },
};

/**
 * 檢查條件成立，失敗時中止測試。
 * @param {*} condition 條件
 * @param {string} label 檢查項目
 */
function assert_(condition, label) {
  if (!condition) throw new Error("檢查失敗：" + label); // 指出失敗項目。
  passedChecks_++; // 累計通過數。
}

/**
 * 檢查兩個值內容相同。
 * @param {*} actual 實際值
 * @param {*} expected 預期值
 * @param {string} label 檢查項目
 */
function assertEqual_(actual, expected, label) {
  const a = JSON.stringify(actual); // 轉成字串比較。
  const e = JSON.stringify(expected); // 預期值也轉成字串。
  assert_(a === e, label + "（預期 " + e + "，實際 " + a + "）");
}

/**
 * 檢查函式會拋錯，且對外訊息符合預期。
 * @param {Function} fn 受測函式
 * @param {string} expected 預期的對外訊息
 * @param {string} label 檢查項目
 */
function assertThrows_(fn, expected, label) {
  let caught = null; // 捕捉到的錯誤。
  try {
    fn(); // 執行受測函式。
  } catch (err) {
    caught = err; // 記下錯誤。
  }
  assert_(caught, label + " 應拋出錯誤");
  assertEqual_(publicError_(caught).message, expected, label);
}

/**
 * 建立測試用加權矩陣。預期 A 36 分、B 45 分。
 * @return {Object} 矩陣資料
 */
function sampleMatrix_() {
  return {
    optionA: "留在現職", // 選項 A。
    optionB: "轉到新產業", // 選項 B。
    criteria: [
      { name: "成長性", weight: 5, scoreA: 2, scoreB: 5 }, // A 10、B 25。
      { name: "穩定收入", weight: 4, scoreA: 5, scoreB: 2 }, // A 20、B 8。
      { name: "學習曲線", weight: 3, scoreA: 2, scoreB: 4 }, // A 6、B 12。
    ],
  };
}

/**
 * 建立單元檢查用的假選單。
 * @return {Object} 模擬 Gemini #1 輸出
 */
function sampleRawMenu_() {
  return {
    introMessage: "開場",
    selectedFrameworks: ["不存在的框架"],
    questions: [
      { id: "__proto__", frameworkTag: "TOWS 分析", question: "題一", type: "scale" },
      { id: "x", frameworkTag: "未知", question: "題二", type: "single_choice", options: ["甲", "乙", "丙"] },
      { id: "x", frameworkTag: "TOWS", question: "題三", type: "short_text" },
      { id: "y", frameworkTag: "TOWS", question: "題四", type: "scale" },
    ],
  };
}

/**
 * 建立單元檢查用的假報告。
 * @return {Object} 模擬 Gemini #2 輸出
 */
function sampleRawReport_() {
  return {
    headline: "結論",
    summary: "摘要",
    reversibilityAdvice: { doorType: "TWO_WAY", comment: "模型說明" },
    // 故意顛倒順序，確認依名稱對應。
    frameworkInsights: [
      { framework: "TOWS", insight: "洞察二" },
      { framework: "加權決策矩陣", insight: "洞察一" },
    ],
    blindSpots: ["盲點"],
    alternativeOptions: ["替代"],
    actionPlanMVA: ["一", "二", "三"],
  };
}

/**
 * 私有測試：不呼叫 Gemini、不寫試算表的單元檢查。
 * 過程中出現的錯誤紀錄是預期的。
 * @return {number} 通過的檢查數量
 */
function testUnitChecks_() {
  const before = passedChecks_; // 記錄起始通過數。
  Logger.log("單元檢查開始，以下錯誤訊息屬於預期的測試情境");

  // 三類路由與門型。
  ["A", "B", "C"].forEach(function (key) {
    const c = TEST_CASES_[key]; // 測試案例。
    const p = normalizeProfile_(c.profile); // 正規化。
    assertEqual_(p.decisionType, c.decisionType, key + " 決策類型");
    assertEqual_(routeFrameworks_(p.decisionType), c.frameworks, key + " 框架路由");
    assertEqual_(resolveReversibility_(p.reversibility), c.reversibility, key + " 門型");
    // 每個框架都要能用常見別名對回自己。
    c.frameworks.forEach(function (f) {
      assertEqual_(matchFramework_(f + " 法則", c.frameworks), f, f + " 別名比對");
    });
  });

  // 矩陣計算。
  const scores = computeWeightedMatrix_(normalizeMatrix_(sampleMatrix_()));
  assertEqual_([scores.totalA, scores.totalB, scores.winner], [36, 45, "B"], "矩陣總分");
  const tie = sampleMatrix_();
  tie.criteria.forEach(function (row) { row.scoreB = row.scoreA; }); // 讓兩邊同分。
  assertEqual_(computeWeightedMatrix_(tie).winner, "TIE", "矩陣平手");

  // 輸入驗證與對外錯誤訊息。
  const badProfile = Object.assign({}, TEST_CASES_.B.profile, { decisionState: "toString" });
  assertThrows_(function () { normalizeProfile_(badProfile); }, "請選擇目前決策狀態", "內建屬性不可當決策類型");
  assertThrows_(function () { routeFrameworks_("constructor"); }, SAFE_INPUT_ERROR_, "內建屬性不可路由");
  assertThrows_(function () { normalizeProfile_(null); }, SAFE_INPUT_ERROR_, "空 profile");
  assertThrows_(function () { throw new Error("請勿外洩的內部錯誤"); }, SAFE_AI_ERROR_, "內部錯誤不外洩");
  assertEqual_(parseStoredJson_("{"), null, "壞掉的 JSON 不當成物件");
  assertEqual_(parseStoredJson_("[]"), null, "陣列不當成報告物件");
  assertEqual_(parseStoredJson_("{\"ok\":true}").ok, true, "合法 JSON 物件可讀回");
  assertThrows_(function () { getDecisionReport_("not-a-uuid"); }, SESSION_REVIEW_MISSING_ERROR_, "非法 UUID 不能回顧");
  testReviewSheetChecks_(); // 未完成、完成後可讀回、過期不可讀。

  // 選單清洗。
  const fw = TEST_CASES_.B.frameworks;
  const menu = sanitizeGuidedMenu_(sampleRawMenu_(), fw);
  assertEqual_(menu.selectedFrameworks, fw, "選單框架以系統為準");
  assertEqual_(menu.questions.map(function (q) { return q.id; }), ["q1", "q2", "q3", "q4"], "題目 ID 由後端產生");
  assertEqual_([menu.questions[0].frameworkTag, menu.questions[1].frameworkTag], ["TOWS", fw[0]], "題目標籤對應");
  assertThrows_(function () { sanitizeGuidedMenu_({ questions: [] }, fw); }, SAFE_AI_ERROR_, "題數不足");

  // 填答驗證。
  const good = { q1: 3, q2: "甲", q3: "回答", q4: "5" };
  assertEqual_(normalizeAnswers_({ responses: good }, menu, "NO_DIRECTION").responses.q4, 5, "接受數字字串");
  const answerCases = [
    [{ q1: 9 }, "量表題請填 1 到 5 的整數"],
    [{ q1: true }, "量表題請填 1 到 5 的整數"],
    [{ q2: "丁" }, "單選題答案必須是題目提供的選項"],
    [{ q3: "   " }, "請完成所有引導題後再送出"],
  ];
  answerCases.forEach(function (item) {
    const responses = Object.assign({}, good, item[0]); // 套用錯誤值。
    assertThrows_(function () { normalizeAnswers_({ responses: responses }, menu, "NO_DIRECTION"); }, item[1], item[1]);
  });
  const few = sampleMatrix_();
  few.criteria.pop(); // 只剩 2 個維度。
  assertThrows_(function () { normalizeMatrix_(few); }, "評估維度需為 3 到 5 個", "維度不足");
  const badScore = sampleMatrix_();
  badScore.criteria[0].weight = 6; // 超出範圍。
  assertThrows_(function () { normalizeMatrix_(badScore); }, "權重與分數都必須是 1 到 5 的整數", "權重超出範圍");

  // 報告對齊。
  const report = sanitizeReport_(sampleRawReport_(), "ONE_WAY", fw);
  assertEqual_(report.frameworkInsights, [
    { framework: "加權決策矩陣", insight: "洞察一" },
    { framework: "TOWS", insight: "洞察二" },
  ], "洞察依名稱對應");
  assertEqual_(report.reversibilityAdvice.doorType, "ONE_WAY", "門型以系統為準");
  assert_(report.reversibilityAdvice.comment !== "模型說明", "門型不一致時改用後端說明");
  assertEqual_(sanitizeReport_(sampleRawReport_(), "TWO_WAY", fw).reversibilityAdvice.comment, "模型說明", "門型一致時保留說明");
  const missing = sampleRawReport_();
  missing.frameworkInsights[0].framework = "其他框架"; // 缺少 TOWS。
  assertThrows_(function () { sanitizeReport_(missing, "ONE_WAY", fw); }, SAFE_AI_ERROR_, "缺少洞察");
  const shortPlan = sampleRawReport_();
  shortPlan.actionPlanMVA.pop(); // 只剩 2 項。
  assertThrows_(function () { sanitizeReport_(shortPlan, "ONE_WAY", fw); }, SAFE_AI_ERROR_, "MVA 不足");

  // 提示詞分離。
  const prompt = buildGuidedMenuPrompt_(normalizeProfile_(TEST_CASES_.B.profile), fw, "ONE_WAY");
  assert_(prompt.system.indexOf(TEST_CASES_.B.profile.coreDilemma) === -1, "使用者資料不進入系統指示");
  assertEqual_(JSON.parse(prompt.user).untrustedUserData.coreDilemma, TEST_CASES_.B.profile.coreDilemma, "使用者資料以 JSON 傳遞");

  // 模型名稱正規化、去重與預設備援鏈。
  assertEqual_(normalizeGeminiModelId_(" models/gemini-helium "), "gemini-helium", "模型名稱去掉前綴與空白");
  assertEqual_(parseGeminiFallbackList_("gemini-3.5-flash-lite, models/gemini-3.1-flash-lite, "), [
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
  ], "備援屬性解析");
  assertEqual_(buildGeminiModelChain_("gemini-helium", ""), ["gemini-helium", "gemini-3.5-flash-lite"], "Helium 預設備援 Flash-Lite");
  assertEqual_(buildGeminiModelChain_("gemini-3.5-flash-lite", ""), [
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
  ], "主模型已是 Flash-Lite 時改備援 3.1");
  assertEqual_(buildGeminiModelChain_("models/gemini-helium", "gemini-helium, gemini-3.5-flash-lite, gemini-3.1-flash-lite, gemini-3.8-flash"), [
    "gemini-helium",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
  ], "自訂備援去重並限制鏈長");

  // HTTP 狀態對應的失敗類型與切換規則。
  assertEqual_(classifyGeminiHttpStatus_(401), "auth", "401 視為權限錯誤");
  assertEqual_(classifyGeminiHttpStatus_(403), "auth", "403 視為權限錯誤");
  assertEqual_(classifyGeminiHttpStatus_(400), "bad_request", "400 視為請求錯誤");
  assertEqual_(classifyGeminiHttpStatus_(404), "model_missing", "404 視為模型不可用");
  assertEqual_(classifyGeminiHttpStatus_(429), "quota", "429 視為配額用盡");
  assertEqual_(classifyGeminiHttpStatus_(408), "overload", "408 視為逾時");
  assertEqual_(classifyGeminiHttpStatus_(503), "overload", "503 視為過載");
  assert_(shouldStopGeminiChain_("auth") && shouldStopGeminiChain_("bad_request"), "權限與請求錯誤停止整條鏈");
  assert_(!shouldStopGeminiChain_("quota") && !shouldStopGeminiChain_("model_missing"), "配額與模型不存在不停止整條鏈");
  assert_(shouldRetrySameGeminiModel_("overload") && shouldRetrySameGeminiModel_("invalid_output"), "過載與輸出不合格先重試同模型");
  assert_(!shouldRetrySameGeminiModel_("quota") && !shouldRetrySameGeminiModel_("model_missing"), "配額與模型不存在立刻換模型");

  // 強化思考只接受嚴格 true，且只有報告會提高思考層級。
  assertEqual_(normalizeDeepThinking_(true), true, "嚴格 true 才啟用強化思考");
  assertEqual_(normalizeDeepThinking_(false), false, "false 不啟用強化思考");
  assertEqual_(normalizeDeepThinking_("true"), false, "字串 true 不能啟用強化思考");
  assertEqual_(normalizeDeepThinking_(1), false, "數字不能啟用強化思考");
  assertEqual_(normalizeDeepThinking_(null), false, "空值不能啟用強化思考");
  assertEqual_(buildGeminiCallOptions_("menu", true), {
    thinkingLevel: "MINIMAL",
    maxOutputTokens: GEMINI_MENU_MAX_OUTPUT_TOKENS_,
  }, "引導題即使要求強化思考仍走 MINIMAL");
  assertEqual_(buildGeminiCallOptions_("report", false), {
    thinkingLevel: "MINIMAL",
    maxOutputTokens: GEMINI_REPORT_FAST_MAX_OUTPUT_TOKENS_,
  }, "未勾選時報告走 MINIMAL");
  assertEqual_(buildGeminiCallOptions_("report", true), {
    thinkingLevel: "HIGH",
    maxOutputTokens: GEMINI_REPORT_DEEP_MAX_OUTPUT_TOKENS_,
  }, "勾選後報告走 HIGH");
  assertEqual_(buildGeminiCallOptions_("report", "true").thinkingLevel, "MINIMAL", "非布林值不能讓報告走 HIGH");
  assert_(prompt.system.indexOf("精簡輸出") !== -1, "引導題提示詞要求精簡輸出");
  assert_(buildReportPrompt_({
    frameworks: fw,
    reversibility: "ONE_WAY",
    matrixScores: null,
    profile: {},
    menu: { questions: [] },
    answers: { responses: {} },
  }).system.indexOf("精簡輸出") !== -1, "報告提示詞要求精簡輸出");

  // 執行來源判斷。
  const now = Date.parse("2026-01-01T00:00:00Z");
  const editor = { processType: "EDITOR", startTime: "2025-12-31T23:59:59.123456789Z" };
  assertEqual_(checkEditorProcess_([editor], now), "", "編輯器來源放行");
  assert_(checkEditorProcess_([], now), "查無紀錄拒絕");
  assert_(checkEditorProcess_([editor, editor], now), "多筆紀錄拒絕");
  assert_(checkEditorProcess_([{ processType: "WEBAPP", startTime: editor.startTime }], now), "Web App 來源拒絕");
  assert_(checkEditorProcess_([{ processType: "EXECUTION_API", startTime: editor.startTime }], now), "API 來源拒絕");
  assert_(checkEditorProcess_([editor], now + 120000), "時間不符拒絕");
  assert_(checkEditorProcess_([{ processType: "TIME_DRIVEN", startTime: editor.startTime }], now), "驗收入口拒絕時間觸發來源");
  assertEqual_(
    checkAllowedProcess_([{ processType: "TIME_DRIVEN", startTime: editor.startTime }], now, ["EDITOR", "TIME_DRIVEN"]),
    "",
    "清理入口允許時間觸發來源",
  );
  assert_(
    checkAllowedProcess_([{ processType: "WEBAPP", startTime: editor.startTime }], now, ["EDITOR", "TIME_DRIVEN"]),
    "清理入口拒絕 Web App 來源",
  );

  // 保留期限判斷：不寫試算表。
  const cleanupNow = new Date("2026-06-01T00:00:00Z"); // 固定目前時間，方便計算到期。
  const daysAgo = function (days) {
    return new Date(cleanupNow.getTime() - days * RETENTION_DAY_MS_); // 產生相對目前時間的過去時刻。
  };
  assertEqual_(
    collectExpiredSessionIds_(
      [{ sessionId: "keep-open", createdAt: daysAgo(2), stage: "CLASSIFIED" }],
      [],
      cleanupNow,
    ),
    [],
    "未完成未滿 3 天保留",
  );
  assertEqual_(
    collectExpiredSessionIds_(
      [{ sessionId: "drop-open", createdAt: daysAgo(3), stage: "CLASSIFIED" }],
      [],
      cleanupNow,
    ),
    ["drop-open"],
    "未完成滿 3 天刪除",
  );
  assertEqual_(
    collectExpiredSessionIds_(
      [{ sessionId: "keep-done", createdAt: daysAgo(40), stage: "COMPLETED" }],
      [{ sessionId: "keep-done", completedAt: daysAgo(29) }],
      cleanupNow,
    ),
    [],
    "完成未滿 30 天保留",
  );
  assertEqual_(
    collectExpiredSessionIds_(
      [{ sessionId: "drop-done", createdAt: daysAgo(40), stage: "COMPLETED" }],
      [{ sessionId: "drop-done", completedAt: daysAgo(30) }],
      cleanupNow,
    ),
    ["drop-done"],
    "完成滿 30 天刪除",
  );
  assertEqual_(
    collectExpiredSessionIds_(
      [{ sessionId: "half-done", createdAt: daysAgo(10), stage: "CLASSIFIED" }],
      [{ sessionId: "half-done", completedAt: daysAgo(10) }],
      cleanupNow,
    ),
    [],
    "已有報告但狀態未更新時走 30 天規則",
  );
  assertEqual_(
    collectExpiredSessionIds_(
      [{ sessionId: "half-expired", createdAt: daysAgo(40), stage: "CLASSIFIED" }],
      [{ sessionId: "half-expired", completedAt: daysAgo(30) }],
      cleanupNow,
    ),
    ["half-expired"],
    "已有報告且滿 30 天刪除",
  );
  assertEqual_(
    collectExpiredSessionIds_([], [{ sessionId: "orphan-old", completedAt: daysAgo(30) }], cleanupNow),
    ["orphan-old"],
    "孤兒報告滿 30 天刪除",
  );
  assertEqual_(
    collectExpiredSessionIds_(
      [{ sessionId: "bad-time", createdAt: "not-a-date", stage: "CLASSIFIED" }],
      [],
      cleanupNow,
    ),
    [],
    "時間無法解析時不刪",
  );

  const count = passedChecks_ - before; // 本次通過數。
  Logger.log("單元檢查通過：" + count + " 項");
  return count;
}

/**
 * 私有測試：確認 Gemini 能依 Schema 回傳 JSON。
 * @return {Object} 測試結果
 */
function testCallGeminiJSON_() {
  // 最小測試 Schema。
  const schema = {
    type: "OBJECT",
    properties: {
      ok: { type: "BOOLEAN" }, // 是否成功。
      message: { type: "STRING" }, // 訊息。
      modelHint: { type: "STRING" }, // 模型提示。
    },
    required: ["ok", "message", "modelHint"],
  };
  // 呼叫 Gemini 備援鏈，要求固定成功訊息。
  const result = callGeminiJSONWithRetry_(
    {
      system: "", // 連線測試不需要額外系統指示。
      user: "請用繁體中文回傳一個 JSON。ok 必須是 true，message 寫「Phase 1 連線成功」，modelHint 寫目前模型名稱。",
    },
    schema,
    function (raw) {
      return raw; // 連線測試只確認能解析 JSON，不再額外套用業務清洗。
    },
  );
  Logger.log(JSON.stringify(result, null, 2)); // 印出結果。
  assertEqual_(result.ok, true, "Gemini 回傳 ok");
  assert_(typeof result.message === "string" && result.message, "Gemini 回傳 message");
  assert_(typeof result.modelHint === "string", "Gemini 回傳 modelHint");
  return result;
}

/**
 * 私有測試：在 Sessions 寫入一筆假資料並讀回確認。
 */
function testWriteSessionRow_() {
  ensureSheetsReady_(); // 確認工作表存在。
  const sessionId = Utilities.getUuid(); // 測試用 SessionId。
  appendSessionRow_({
    sessionId: sessionId,
    createdAt: new Date(),
    stage: "CLASSIFIED",
    decisionType: "AB_DILEMMA",
    profileJson: JSON.stringify({ note: "Phase 1 test" }), // 不含個資的測試內容。
    dynamicQuestionsJson: "",
  });
  SpreadsheetApp.flush(); // 寫回試算表。
  const saved = findSession_(sessionId); // 讀回資料。
  assert_(saved && saved.stage === "CLASSIFIED", "測試列可讀回");
  Logger.log("已寫入測試 SessionId：" + sessionId);
}

/**
 * 私有測試：寫入過期與未過期測試列，執行清理並核對結果。
 * 會刪除試算表上所有已過期列。
 */
function testCleanupExpiredRecords_() {
  ensureSheetsReady_(); // 確認工作表存在。
  const now = new Date(); // 以目前時間回推測試列時間。
  const daysAgo = function (days) {
    return new Date(now.getTime() - days * RETENTION_DAY_MS_); // 產生過去時刻。
  };
  const keepOpenId = Utilities.getUuid(); // 未完成且未滿 3 天，應保留。
  const dropOpenId = Utilities.getUuid(); // 未完成且滿 3 天，應刪除。
  const keepDoneId = Utilities.getUuid(); // 完成且未滿 30 天，應保留。
  const dropDoneId = Utilities.getUuid(); // 完成且滿 30 天，應刪除。
  const leftoverIds = [keepOpenId, keepDoneId]; // 測試結束後要清掉的保留列。

  Logger.log("清理測試會刪除試算表上所有已過期列，不只本次測試資料");

  appendSessionRow_({
    sessionId: keepOpenId,
    createdAt: daysAgo(1),
    stage: "CLASSIFIED",
    decisionType: "AB_DILEMMA",
    profileJson: JSON.stringify({ note: "cleanup keep open" }),
    dynamicQuestionsJson: "",
  });
  appendSessionRow_({
    sessionId: dropOpenId,
    createdAt: daysAgo(4),
    stage: "CLASSIFIED",
    decisionType: "AB_DILEMMA",
    profileJson: JSON.stringify({ note: "cleanup drop open" }),
    dynamicQuestionsJson: "",
  });
  appendSessionRow_({
    sessionId: keepDoneId,
    createdAt: daysAgo(10),
    stage: "COMPLETED",
    decisionType: "AB_DILEMMA",
    profileJson: JSON.stringify({ note: "cleanup keep done" }),
    dynamicQuestionsJson: "",
  });
  appendResponseRow_({
    sessionId: keepDoneId,
    completedAt: daysAgo(10),
    frameworksUsed: "加權決策矩陣,TOWS",
    matrixScoresJson: "",
    answersJson: JSON.stringify({ note: "cleanup keep done" }),
    reportJson: JSON.stringify({ note: "cleanup keep done" }),
  });
  appendSessionRow_({
    sessionId: dropDoneId,
    createdAt: daysAgo(40),
    stage: "COMPLETED",
    decisionType: "AB_DILEMMA",
    profileJson: JSON.stringify({ note: "cleanup drop done" }),
    dynamicQuestionsJson: "",
  });
  appendResponseRow_({
    sessionId: dropDoneId,
    completedAt: daysAgo(31),
    frameworksUsed: "加權決策矩陣,TOWS",
    matrixScoresJson: "",
    answersJson: JSON.stringify({ note: "cleanup drop done" }),
    reportJson: JSON.stringify({ note: "cleanup drop done" }),
  });
  SpreadsheetApp.flush(); // 先把測試列寫回試算表。

  withLock_(purgeExpiredRecords_); // 執行與每日觸發相同的清理。

  assert_(!findSession_(dropOpenId), "過期未完成 Session 已刪除");
  assert_(!hasResponse_(dropOpenId), "過期未完成列沒有殘留報告");
  assert_(!findSession_(dropDoneId), "過期完成 Session 已刪除");
  assert_(!hasResponse_(dropDoneId), "過期完成報告已刪除");
  assert_(findSession_(keepOpenId), "未過期未完成 Session 仍保留");
  assert_(findSession_(keepDoneId), "未過期完成 Session 仍保留");
  assert_(hasResponse_(keepDoneId), "未過期完成報告仍保留");

  // 清掉本次刻意保留的測試列，避免留下測試資料。
  withLock_(function () {
    const idSet = {}; // 待刪測試識別碼。
    leftoverIds.forEach(function (sessionId) {
      idSet[sessionId] = true; // 標記要刪的測試列。
    });
    deleteRowsBySessionIds_(getSheet_("Responses"), idSet); // 先刪測試報告。
    deleteRowsBySessionIds_(getSheet_("Sessions"), idSet); // 再刪測試 Session。
  });
  Logger.log("清理測試通過");
}

/**
 * 產生指定類型的引導選單並檢查結果。
 * @param {string} key 測試案例代號 A / B / C
 * @return {Object} 引導選單結果
 */
function checkGuidedMenu_(key) {
  const c = TEST_CASES_[key]; // 測試案例。
  const result = generateGuidedMenu_(c.profile); // 走內部路徑，不計入限流。
  Logger.log(JSON.stringify(result, null, 2)); // 印出結果供人工檢視。

  assert_(isUuid_(result.sessionId), key + " sessionId 格式");
  assertEqual_(result.decisionType, c.decisionType, key + " 決策類型");
  assertEqual_(result.frameworks, c.frameworks, key + " 框架");
  assertEqual_(result.reversibility, c.reversibility, key + " 門型");
  const count = result.menu.questions.length; // 題數。
  assert_(count >= 4 && count <= 6, key + " 題數為 4～6（實際 " + count + "）");
  result.menu.questions.forEach(function (q) {
    assert_(c.frameworks.indexOf(q.frameworkTag) !== -1, key + " " + q.id + " 框架標籤");
  });

  const saved = findSession_(result.sessionId); // 讀回試算表。
  assert_(saved, key + " Sessions 已寫入");
  assertEqual_(saved.stage, "CLASSIFIED", key + " 初始狀態");
  return result;
}

/**
 * 私有測試：用 B 類型範例產生引導選單。
 * @return {Object} 引導選單結果
 */
function testGenerateGuidedMenu_() {
  return checkGuidedMenu_("B");
}

/**
 * 私有測試：B 類型完整分析流程。
 * @return {Object} 分析結果
 */
function testSubmitAndAnalyze_() {
  return testFullFlow_("B");
}

/**
 * 私有測試：跑完指定類型從選單到報告的流程並檢查結果。
 * @param {string} key 測試案例代號 A / B / C
 * @return {Object} 分析結果
 */
function testFullFlow_(key) {
  const c = TEST_CASES_[key]; // 測試案例。
  const guided = checkGuidedMenu_(key); // 產生並檢查選單。

  // 依題型自動填答。
  const answers = { responses: {} };
  guided.menu.questions.forEach(function (q) {
    if (q.type === "scale") answers.responses[q.id] = 4; // 量表填 4。
    else if (q.type === "single_choice") answers.responses[q.id] = q.options[0]; // 單選選第一項。
    else answers.responses[q.id] = "希望兼顧成長與可回頭的試錯空間。"; // 短文字。
  });
  if (key === "B") answers.matrix = sampleMatrix_(); // B 類型附上矩陣。

  const result = submitAndAnalyze_(guided.sessionId, c.profile, answers); // 送出分析。
  Logger.log(JSON.stringify(result, null, 2)); // 印出結果供人工檢視。

  assertEqual_(result.frameworksUsed, c.frameworks, key + " 使用框架");
  assertEqual_(result.reversibility, c.reversibility, key + " 分析門型");
  // 矩陣結果。
  if (key === "B") {
    const m = result.matrixScores;
    assertEqual_([m.totalA, m.totalB, m.winner], [36, 45, "B"], "B 矩陣總分");
  } else {
    assertEqual_(result.matrixScores, null, key + " 不應有矩陣");
  }

  // 報告欄位。
  const r = result.report;
  assert_(r.headline && r.summary, key + " 報告標題與摘要");
  assertEqual_(r.reversibilityAdvice.doorType, c.reversibility, key + " 報告門型");
  assert_(r.reversibilityAdvice.comment, key + " 門型說明");
  assertEqual_(r.frameworkInsights.map(function (i) { return i.framework; }), c.frameworks, key + " 洞察框架");
  assert_(r.blindSpots.length > 0, key + " 盲點");
  assert_(r.alternativeOptions.length > 0, key + " 替代方案");
  assertEqual_(r.actionPlanMVA.length, 3, key + " MVA 數量");

  // 試算表狀態與防重送。
  assertEqual_(findSession_(guided.sessionId).stage, "COMPLETED", key + " 完成狀態");
  assert_(hasResponse_(guided.sessionId), key + " Responses 已寫入");
  assertThrows_(function () { submitAndAnalyze_(guided.sessionId, c.profile, answers); }, SESSION_DONE_ERROR_, key + " 拒絕重送");

  // 完成後應能用同一組 SessionId 讀回報告與矩陣。
  const reviewed = getDecisionReport_(guided.sessionId);
  assertEqual_(reviewed.sessionId, guided.sessionId, key + " 回顧識別碼");
  assertEqual_(reviewed.frameworksUsed, c.frameworks, key + " 回顧框架");
  assertEqual_(reviewed.reversibility, c.reversibility, key + " 回顧門型");
  assert_(reviewed.report && reviewed.report.headline, key + " 回顧含報告");
  assert_(Array.isArray(reviewed.questions) && reviewed.questions.length, key + " 回顧含題目");
  assert_(reviewed.answers && typeof reviewed.answers === "object", key + " 回顧含填答");
  if (key === "B") {
    assertEqual_([reviewed.matrixScores.totalA, reviewed.matrixScores.totalB, reviewed.matrixScores.winner], [36, 45, "B"], "B 回顧矩陣");
  } else {
    assertEqual_(reviewed.matrixScores, null, key + " 回顧不應有矩陣");
  }

  Logger.log(key + " 類型完整流程檢查通過");
  return result;
}

/**
 * 私有測試：跑完 B 類型分析後再查回報告。
 * @return {Object} 回顧讀回的報告
 */
function testGetDecisionReport_() {
  const result = testFullFlow_("B"); // 先完成一筆 B 類型分析。
  const reviewed = getDecisionReport_(result.sessionId); // 再用回傳的識別碼回顧。
  assertEqual_(reviewed.sessionId, result.sessionId, "編輯器回顧識別碼");
  assert_(reviewed.report && reviewed.report.headline, "編輯器回顧含報告");
  assertEqual_([reviewed.matrixScores.totalA, reviewed.matrixScores.totalB, reviewed.matrixScores.winner], [36, 45, "B"], "編輯器回顧矩陣");
  Logger.log("回顧測試通過");
  return reviewed;
}

/**
 * 私有測試：不呼叫 Gemini 的回顧讀寫檢查。
 * 寫入未完成、完成與過期測試列，核對後刪除這些測試資料。
 */
function testReviewSheetChecks_() {
  ensureSheetsReady_(); // 確認工作表存在。
  const openId = Utilities.getUuid(); // 未完成 Session。
  const doneId = Utilities.getUuid(); // 剛完成且可回顧。
  const expiredId = Utilities.getUuid(); // 完成但已超過 30 天。
  const leftoverIds = [openId, doneId, expiredId]; // 測試結束後要清掉。
  const now = new Date(); // 目前時間。
  const expiredAt = new Date(now.getTime() - 31 * RETENTION_DAY_MS_); // 滿 31 天。

  try {
    appendSessionRow_({
      sessionId: openId,
      createdAt: now,
      stage: "CLASSIFIED",
      decisionType: "AB_DILEMMA",
      profileJson: JSON.stringify(TEST_CASES_.B.profile),
      dynamicQuestionsJson: JSON.stringify(sampleRawMenu_()),
    });
    assertThrows_(function () { getDecisionReport_(openId); }, SESSION_REVIEW_MISSING_ERROR_, "未完成 Session 不能回顧");

    writeCompletedReviewFixture_(doneId, now); // 寫入可回顧的完成列。
    const reviewed = getDecisionReport_(doneId); // 讀回完成報告。
    assertEqual_(reviewed.sessionId, doneId, "完成後可讀回識別碼");
    assert_(reviewed.report && reviewed.report.headline, "完成後可讀回報告");
    assertEqual_([reviewed.matrixScores.totalA, reviewed.matrixScores.totalB, reviewed.matrixScores.winner], [36, 45, "B"], "完成後可讀回矩陣");
    assert_(reviewed.questions.length > 0, "完成後可讀回題目");
    assertEqual_(reviewed.answers.y, 4, "完成後可讀回量表填答");

    writeCompletedReviewFixture_(expiredId, expiredAt); // 寫入過期完成列。
    assertThrows_(function () { getDecisionReport_(expiredId); }, SESSION_REVIEW_MISSING_ERROR_, "超過 30 天不能回顧");
  } finally {
    const idSet = {}; // 本次測試列。
    leftoverIds.forEach(function (sessionId) { idSet[sessionId] = true; });
    deleteRowsBySessionIds_(getSheet_("Responses"), idSet); // 先刪報告。
    deleteRowsBySessionIds_(getSheet_("Sessions"), idSet); // 再刪 Session。
  }
}

/**
 * 寫入一筆可供回顧的完成測試列。
 * @param {string} sessionId 測試識別碼
 * @param {Date} completedAt 完成時間
 */
function writeCompletedReviewFixture_(sessionId, completedAt) {
  const matrix = computeWeightedMatrix_(normalizeMatrix_(sampleMatrix_())); // 固定矩陣分數。
  appendSessionRow_({
    sessionId: sessionId,
    createdAt: completedAt,
    stage: "COMPLETED",
    decisionType: "AB_DILEMMA",
    profileJson: JSON.stringify(TEST_CASES_.B.profile),
    dynamicQuestionsJson: JSON.stringify(sampleRawMenu_()),
  });
  appendResponseRow_({
    sessionId: sessionId,
    completedAt: completedAt,
    frameworksUsed: "加權決策矩陣,TOWS",
    matrixScoresJson: JSON.stringify(matrix),
    answersJson: JSON.stringify({
      responses: { x: "甲", y: 4 },
      matrix: sampleMatrix_(),
    }),
    reportJson: JSON.stringify({
      headline: "先用可回頭的方式驗證轉職假設",
      summary: "這是回顧測試用的摘要，不含真實個資。",
      reversibilityAdvice: { doorType: "ONE_WAY", comment: "這次決定較難完全回到原點。" },
      frameworkInsights: [
        { framework: "加權決策矩陣", insight: "轉職選項在成長性較高。" },
        { framework: "TOWS", insight: "可把既有技能接到新產業需求。" },
      ],
      blindSpots: ["可能低估轉換期的收入空窗。"],
      alternativeOptions: ["先兼職驗證新產業，再決定是否轉職。"],
      actionPlanMVA: ["列出三項可轉移技能。", "約談一位轉職成功的人。", "設定兩週試水溫期限。"],
    }),
  });
}
