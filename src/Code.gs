/**
 * Phase 1：環境與版控建置
 * - doGet：最小 Web App
 * - setupSpreadsheet：建立 Sessions / Responses
 * - callGeminiJSON：結構化輸出測試
 */

function doGet() {
  // 回傳最小 Web App 的 HTML 頁面
  return HtmlService.createHtmlOutputFromFile("Index") // 載入 Index.html 作為 Web App 的內容
    .setTitle("ChoiceLens") // 設定網頁標題
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL); // 允許網頁被嵌入 iframe
}

/**
 * 取得指令碼屬性中的設定值 (私有函式)
 * @returns {Object} 包含 apiKey、model 與 spreadsheetId 的設定物件
 */
function getConfig_() {
  /** 取得指令碼屬性物件，用於後續取得 API Key、模型與試算表 ID */
  const props = PropertiesService.getScriptProperties();

  /** 從指令碼屬性中取得 API Key */
  const apiKey = props.getProperty("GEMINI_API_KEY");

  /** 從指令碼屬性中取得模型 */
  const model = props.getProperty("GEMINI_MODEL");

  /** 從指令碼屬性中取得試算表 ID */
  const spreadsheetId = props.getProperty("SPREADSHEET_ID");

  // 驗證是否有設定 API Key，若缺少則拋出錯誤
  if (!apiKey) throw new Error("尚未設定指令碼屬性 GEMINI_API_KEY");

  // 驗證是否有設定模型，若缺少則拋出錯誤
  if (!model) throw new Error("尚未設定指令碼屬性 GEMINI_MODEL");

  // 驗證是否有設定試算表 ID，若缺少則拋出錯誤
  if (!spreadsheetId) throw new Error("尚未設定指令碼屬性 SPREADSHEET_ID");

  // 回傳包含 API Key、模型與試算表 ID 的設定物件
  return { apiKey: apiKey, model: model, spreadsheetId: spreadsheetId };
}

/**
 * 取得試算表物件 (私有函式)
 * @returns {Spreadsheet} 試算表物件
 */
function getSpreadsheet_() {
  return SpreadsheetApp.openById(getConfig_().spreadsheetId);
}

/**
 * 在 GAS 編輯器手動執行一次即可。
 * 會建立 Sessions / Responses 兩張工作表與標題列。
 */
function setupSpreadsheet() {
  /** 取得試算表物件，用於後續建立工作表與標題列 */
  const spreadsheet = getSpreadsheet_();

  // 確保 Sessions 工作表存在，若不存在則建立並設定標題列
  ensureSheet_(spreadsheet, "Sessions", [
    "SessionId",
    "CreatedAt",
    "Stage",
    "DecisionType",
    "ProfileJson",
    "DynamicQuestionsJson",
  ]);

  // 確保 Responses 工作表存在，若不存在則建立並設定標題列
  ensureSheet_(spreadsheet, "Responses", [
    "SessionId",
    "CompletedAt",
    "FrameworksUsed",
    "MatrixScoresJson",
    "AnswersJson",
    "ReportJson",
  ]);

  Logger.log("試算表初始化完成：" + spreadsheet.getUrl());
}

/**
 * 確保指定名稱的工作表存在，若不存在則建立並設定標題列 (私有函式)
 * @param spreadsheet 試算表物件
 * @param name 工作表名稱
 * @param headers 標題列陣列
 */
function ensureSheet_(spreadsheet, name, headers) {
  // 取得指定名稱的工作表
  let sheet = spreadsheet.getSheetByName(name);

  // 若工作表不存在，則建立新的工作表
  if (!sheet) sheet = spreadsheet.insertSheet(name);

  // 清空工作表內容
  sheet.clear();

  // 設定標題列
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);

  // 凍結標題列
  sheet.setFrozenRows(1);

  // 自動調整欄寬以符合標題列內容
  sheet.autoResizeColumns(1, headers.length);
}

/**
 * 呼叫 Gemini，強制回傳符合 schema 的 JSON 物件。
 * @param {string} prompt 提示文字
 * @param {Object} schema  generateContent 的 responseSchema（type 用 OBJECT/STRING/ARRAY），用於驗證回傳的 JSON 結構
 * @return {Object} 驗證過的 JSON 物件
 */
function callGeminiJSON(prompt, schema) {
  /** 取得設定物件，包括 API Key、模型與試算表 ID */
  const cfg = getConfig_();

  /** 組成 Gemini API 的 URL */
  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/" + // Gemini API 的模型 URL
    encodeURIComponent(cfg.model) + // 模型名稱
    ":generateContent"; // generateContent API 的端點

  /** 組成 API 請求的 payload */
  const payload = {
    /** 使用者的提示文字，會包含在 API 請求中 */
    contents: [{ role: "user", parts: [{ text: prompt }] }],

    /** 生成內容的設定，包括回傳格式與驗證 schema */
    generationConfig: {
      /** 設定回傳的 MIME 類型與驗證 schema */
      responseMimeType: "application/json",

      /** 設定回傳的 JSON 結構驗證 schema */
      responseSchema: schema,
    },
  };

  /** 呼叫 Gemini API 並取得回應 */
  const response = UrlFetchApp.fetch(url, {
    /** 設定 HTTP 請求的方法為 POST */
    method: "post",
    /** 設定 HTTP 請求的內容類型為 JSON */
    contentType: "application/json",
    /** 設定 HTTP 請求的標頭，包括 API Key */
    headers: { "x-goog-api-key": cfg.apiKey },
    /** 設定 HTTP 請求的內容 */
    payload: JSON.stringify(payload),
    /** 設定 HTTP 請求的內容，包含是否靜默處理 HTTP 例外 */
    muteHttpExceptions: true,
  });

  /** 取得 HTTP 回應的狀態碼 */
  const code = response.getResponseCode();

  /** 取得 HTTP 回應的內容文字 */
  const body = response.getContentText();

  /** 若 HTTP 回應狀態碼不是 200，則拋出錯誤 */
  if (code !== 200) {
    throw new Error("Gemini API 失敗 HTTP " + code + "：" + body);
  }

  /** 解析 HTTP 回應的 JSON 內容 */
  const json = JSON.parse(body);

  /** 取得第一個候選內容 */
  const candidate = json.candidates && json.candidates[0];

  // 若候選內容不存在或格式不正確，則拋出錯誤
  if (!candidate || !candidate.content || !candidate.content.parts) {
    throw new Error("Gemini 回傳缺少 candidates：" + body);
  }

  /** 取得候選內容的文字部分 */
  const text = candidate.content.parts
    // 過濾掉包含 thought 的部分，只保留純文字部分
    .filter(function (part) {
      return part.text && !part.thought;
    })
    // 只保留文字部分
    .map(function (part) {
      return part.text;
    })
    // 將文字部分合併成單一字串
    .join("");

  /** 若文字部分為空，則拋出錯誤 */
  if (!text) {
    throw new Error("Gemini 沒有回傳可解析文字：" + body);
  }

  try {
    // 嘗試解析文字部分為 JSON
    return JSON.parse(text);
  } catch (err) {
    // 若解析失敗，拋出錯誤，並附上原始文字內容
    throw new Error("Gemini 回傳不是合法 JSON：" + text);
  }
}

/**
 * Phase 1 驗收：在編輯器執行 testCallGeminiJSON，查看「執行紀錄」。
 */
function testCallGeminiJSON() {
  /** 設定回傳 JSON 的驗證 schema */
  const schema = {
    /** 回傳的 JSON 必須是物件類型 */
    type: "OBJECT",
    /** 回傳的 JSON 必須包含的屬性 */
    properties: {
      /** 是否成功 */
      ok: { type: "BOOLEAN" },
      /** 訊息內容 */
      message: { type: "STRING" },
      /** 模型提示 */
      modelHint: { type: "STRING" },
    },
    /** 必須包含的屬性 */
    required: ["ok", "message", "modelHint"],
  };

  /** 呼叫 Gemini API 並取得回應 */
  const result = callGeminiJSON(
    "請用繁體中文回傳一個 JSON。ok 必須是 true，message 寫「Phase 1 連線成功」，modelHint 寫目前模型名稱。",
    schema,
  );

  // 將 Gemini API 回傳的結果記錄到執行紀錄中
  Logger.log(JSON.stringify(result, null, 2));

  // 回傳 Gemini API 的結果
  return result;
}

/**
 * Phase 1 驗收：確認能寫入 Sessions。
 */
function testWriteSessionRow() {
  /** 取得 Sessions 工作表 */
  const sheet = getSpreadsheet_().getSheetByName("Sessions");

  // 若找不到 Sessions 工作表，則拋出錯誤
  if (!sheet) throw new Error("找不到 Sessions，請先執行 setupSpreadsheet");

  /** 產生新的 SessionId */
  const sessionId = Utilities.getUuid();

  // 將新的 SessionId 寫入 Sessions 工作表
  sheet.appendRow([
    sessionId,
    new Date(),
    "CLASSIFIED",
    "AB_DILEMMA",
    JSON.stringify({ note: "Phase 1 test" }),
    "",
  ]);

  // 記錄已寫入的測試 SessionId
  Logger.log("已寫入測試 SessionId：" + sessionId);
}
