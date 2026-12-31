/**
 * Gemini 設定、模型鏈、呼叫、重試，以及選單與報告的 Schema 與輸出清洗。
 */

/**
 * 讀取指令碼屬性中的必要設定。
 * 金鑰只存在 Script Properties，不會寫進程式碼。
 * @return {Object} apiKey、model、fallbacks、spreadsheetId
 */
function getConfig_() {
  const props = PropertiesService.getScriptProperties(); // 取得指令碼屬性儲存區。
  const apiKey = props.getProperty("GEMINI_API_KEY"); // Gemini API 金鑰。
  const model = props.getProperty("GEMINI_MODEL"); // 主模型名稱。
  const fallbacks = props.getProperty("GEMINI_MODEL_FALLBACKS"); // 可選備援模型，逗號分隔。
  const spreadsheetId = props.getProperty("SPREADSHEET_ID"); // 資料試算表 ID。

  if (!apiKey) throw new Error("尚未設定指令碼屬性 GEMINI_API_KEY"); // 缺少金鑰就中止。
  if (!model) throw new Error("尚未設定指令碼屬性 GEMINI_MODEL"); // 缺少模型就中止。
  if (!spreadsheetId) throw new Error("尚未設定指令碼屬性 SPREADSHEET_ID"); // 缺少試算表 ID 就中止。

  return { apiKey: apiKey, model: model, fallbacks: fallbacks || "", spreadsheetId: spreadsheetId }; // 回傳設定。
}

/**
 * 去掉模型名稱的 models/ 前綴與前後空白。
 * @param {string} name 原始模型名稱
 * @return {string} 正規化後的模型 ID；空白時回傳空字串
 */
function normalizeGeminiModelId_(name) {
  return String(name || "")
    .trim() // 去掉前後空白。
    .replace(/^models\//, ""); // 容許屬性值含 models/ 前綴。
}

/**
 * 把備援屬性拆成模型 ID 清單，並去掉空白項。
 * @param {string} raw 逗號分隔的備援模型
 * @return {string[]} 正規化後的備援模型
 */
function parseGeminiFallbackList_(raw) {
  return String(raw || "")
    .split(",") // 依逗號切開。
    .map(function (item) {
      return normalizeGeminiModelId_(item); // 逐項正規化。
    })
    .filter(function (item) {
      return !!item; // 去掉空白項。
    });
}

/**
 * 組成有順序的模型鏈：主模型在前，備援在後，去重且不超過上限。
 * 未設備援時，主模型不是 Flash-Lite 就備援 gemini-3.5-flash-lite；
 * 若主模型已是它，則備援 gemini-3.1-flash-lite。
 * @param {string} primary 主模型名稱
 * @param {string=} fallbacksRaw 可選的備援屬性值
 * @return {string[]} 模型鏈
 */
function buildGeminiModelChain_(primary, fallbacksRaw) {
  const chain = []; // 最終模型順序。
  /**
   * 把模型加入鏈中；重複、空白或已達上限時略過。
   * @param {string} name 候選模型名稱
   */
  function add(name) {
    const id = normalizeGeminiModelId_(name); // 正規化候選名稱。
    if (!id || chain.indexOf(id) !== -1 || chain.length >= GEMINI_MODEL_CHAIN_MAX_) return; // 略過無效或重複項。
    chain.push(id); // 加入模型鏈。
  }

  add(primary); // 主模型永遠排第一。
  const extras = parseGeminiFallbackList_(fallbacksRaw); // 解析可選備援屬性。
  if (extras.length) {
    extras.forEach(add); // 有自訂備援時依屬性順序加入。
  } else {
    // 未設備援時使用預設 Flash-Lite 鏈。
    if (normalizeGeminiModelId_(primary) !== GEMINI_DEFAULT_FALLBACK_) add(GEMINI_DEFAULT_FALLBACK_);
    else add(GEMINI_LITE_FALLBACK_);
  }
  return chain; // 回傳模型鏈。
}

/**
 * 讀取目前指令碼屬性組成的 Gemini 模型鏈。
 * @return {string[]} 主模型與備援模型
 */
function getGeminiModelChain_() {
  const cfg = getConfig_(); // 讀取主模型與可選備援。
  return buildGeminiModelChain_(cfg.model, cfg.fallbacks); // 組成有順序的模型鏈。
}

/**
 * 依 HTTP 狀態碼判斷 Gemini 失敗類型。
 * @param {number} code HTTP 狀態碼
 * @return {string} auth、bad_request、model_missing、quota 或 overload
 */
function classifyGeminiHttpStatus_(code) {
  const status = Number(code); // 轉成數字方便比對。
  if (status === 401 || status === 403) return "auth"; // 金鑰或權限問題。
  if (status === 404) return "model_missing"; // 該模型不可用。
  if (status === 429) return "quota"; // 該模型配額用盡。
  if (status === 408 || status >= 500) return "overload"; // 逾時或伺服器過載。
  if (status >= 400 && status < 500) return "bad_request"; // 其他 4xx 視為請求問題。
  return "overload"; // 其餘非 200 也當暫時失敗。
}

/**
 * 金鑰、權限或請求格式錯誤時，整條模型鏈都應停止。
 * @param {string} kind 失敗類型
 * @return {boolean} 是否停止整條鏈
 */
function shouldStopGeminiChain_(kind) {
  return kind === "auth" || kind === "bad_request"; // 換模型也救不了這兩類錯誤。
}

/**
 * 過載或輸出不合格時，同一模型可再試一次。
 * @param {string} kind 失敗類型
 * @return {boolean} 是否先重試同一模型
 */
function shouldRetrySameGeminiModel_(kind) {
  return kind === "overload" || kind === "invalid_output"; // 配額與模型不存在應立刻換模型。
}

/**
 * 從錯誤物件判斷失敗類型；缺少標記時視為輸出不合格。
 * @param {Error} err 原始錯誤
 * @return {string} 失敗類型
 */
function classifyGeminiFailure_(err) {
  if (err && err.failureKind) return String(err.failureKind); // 優先使用已標記類型。
  if (err && err.isPermanent) return "bad_request"; // 舊的永久錯誤視為請求問題。
  return "invalid_output"; // 清洗失敗等預設可重試並可換模型。
}

/**
 * 把完整內部錯誤寫進執行紀錄，再拋出固定 AI 忙碌訊息。
 * @param {string} detail 僅供開發者查看的詳細原因
 * @param {boolean=} permanent 是否為整條鏈都應停止的錯誤
 * @param {string=} failureKind 失敗類型，供重試與備援判斷
 * @param {number=} httpCode HTTP 狀態碼
 */
function logAndThrowSafeAiError_(detail, permanent, failureKind, httpCode) {
  Logger.log(detail); // 詳細原因只留在伺服器執行紀錄。
  const err = inputError_(SAFE_AI_ERROR_); // 前端只會看到固定短訊息。
  err.isPermanent = !!permanent; // 供重試流程判斷是否立刻停止。
  err.failureKind = failureKind || (permanent ? "bad_request" : "invalid_output"); // 缺少類型時給預設值。
  if (httpCode != null) err.httpCode = Number(httpCode); // 保留狀態碼方便紀錄。
  throw err; // 拋出錯誤。
}

/**
 * 組成這次 Gemini 呼叫的思考層級與輸出上限。
 * 引導題永遠走快速路徑；報告只有強化思考為 true 時才提高層級。
 * @param {string} kind menu 或 report
 * @param {*} deepThinking 前端傳來的強化思考值
 * @return {{thinkingLevel: string, maxOutputTokens: number}} 呼叫選項
 */
function buildGeminiCallOptions_(kind, deepThinking) {
  // 報告且嚴格勾選時，才使用較高思考與較高輸出上限。
  if (kind === "report" && normalizeDeepThinking_(deepThinking)) {
    return {
      thinkingLevel: GEMINI_THINKING_DEEP_, // 強化思考。
      maxOutputTokens: GEMINI_REPORT_DEEP_MAX_OUTPUT_TOKENS_, // 避免 JSON 被截斷。
    };
  }
  // 報告的預設快速路徑。
  if (kind === "report") {
    return {
      thinkingLevel: GEMINI_THINKING_FAST_, // 預設求快。
      maxOutputTokens: GEMINI_REPORT_FAST_MAX_OUTPUT_TOKENS_, // 限制報告長度。
    };
  }
  // 引導題與其他呼叫都走快速路徑。
  return {
    thinkingLevel: GEMINI_THINKING_FAST_, // 引導題不套用強化思考。
    maxOutputTokens: GEMINI_MENU_MAX_OUTPUT_TOKENS_, // 限制選單長度。
  };
}

/**
 * 呼叫 Gemini 並驗證結果；依錯誤類型重試同一模型或改打下一個備援模型。
 * @param {Object} prompt 含 system 與 user 的提示詞
 * @param {Object} schema 結構化輸出 Schema
 * @param {Function} validate 清洗並驗證輸出的函式，不合格時拋錯
 * @param {Object=} options 思考層級與輸出上限；省略時走快速路徑
 * @return {Object} 驗證後的結果
 */
function callGeminiJSONWithRetry_(prompt, schema, validate, options) {
  const chain = getGeminiModelChain_(); // 主模型在前，備援在後。
  const callOptions = options || buildGeminiCallOptions_("menu", false); // 未傳時走快速路徑。
  let lastErr = null; // 最後一次失敗，供整條鏈結束時拋出。

  // 依序嘗試模型鏈中的每一個模型。
  for (let modelIndex = 0; modelIndex < chain.length; modelIndex++) {
    const modelId = chain[modelIndex]; // 目前要呼叫的模型。
    let sameModelAttempts = 0; // 這個模型已嘗試次數。

    // 同一模型最多兩次：第一次失敗後，過載或輸出不合格可再試一次。
    while (sameModelAttempts < 2) {
      sameModelAttempts++; // 記錄這次第幾次嘗試。
      try {
        const result = validate(callGeminiJSON_(prompt.user, schema, prompt.system, modelId, callOptions)); // 呼叫並清洗。
        Logger.log("Gemini 呼叫成功，實際模型：" + modelId + "，思考層級：" + callOptions.thinkingLevel); // 記錄真正成功的模型。
        return result; // 成功就結束整條鏈。
      } catch (err) {
        lastErr = err; // 記下這次失敗。
        const kind = classifyGeminiFailure_(err); // 判斷失敗類型。
        Logger.log("Gemini 模型 " + modelId + " 第 " + sameModelAttempts + " 次失敗（" + kind + "）：" + err);

        if (shouldStopGeminiChain_(kind)) throw err; // 金鑰或請求格式錯誤不再換模型。

        // 過載或輸出不合格，且這個模型還沒重試過，就短退避後再打同一模型。
        if (shouldRetrySameGeminiModel_(kind) && sameModelAttempts < 2) {
          Utilities.sleep(GEMINI_RETRY_SLEEP_MS_); // 稍等一下再重試。
          continue;
        }

        break; // 配額、模型不存在，或同模型重試已用完，改打下一個備援。
      }
    }
  }

  throw lastErr || inputError_(SAFE_AI_ERROR_); // 整條鏈都失敗時回安全訊息。
}

/**
 * 呼叫 Gemini generateContent，並強制回傳符合 Schema 的 JSON。
 * 若模型拒絕思考層級，會改送不含該參數的請求。
 * @param {string} prompt 使用者內容
 * @param {Object} schema responseSchema
 * @param {string=} systemInstruction 系統指示
 * @param {string=} modelId 指定模型；未傳時使用主模型
 * @param {Object=} options 思考層級與輸出上限
 * @return {Object} 解析後的 JSON 物件
 */
function callGeminiJSON_(prompt, schema, systemInstruction, modelId, options) {
  const callOptions = options || buildGeminiCallOptions_("menu", false); // 未傳時走快速路徑。
  try {
    // 先帶思考層級呼叫。
    return requestGeminiJSON_(prompt, schema, systemInstruction, modelId, callOptions, true);
  } catch (err) {
    // 只有帶思考設定且被 HTTP 400 拒絕時，才改送不含思考參數的請求。
    if (err && err.httpCode === 400 && err.thinkingRejected) {
      Logger.log("模型不接受思考層級，改送不含思考設定的請求：" + (modelId || ""));
      return requestGeminiJSON_(prompt, schema, systemInstruction, modelId, callOptions, false);
    }
    throw err; // 其他錯誤交給重試與備援鏈。
  }
}

/**
 * 實際送出一次 Gemini generateContent 請求。
 * @param {string} prompt 使用者內容
 * @param {Object} schema responseSchema
 * @param {string=} systemInstruction 系統指示
 * @param {string=} modelId 指定模型；未傳時使用主模型
 * @param {Object} options 思考層級與輸出上限
 * @param {boolean} includeThinking 是否附上思考層級
 * @return {Object} 解析後的 JSON 物件
 */
function requestGeminiJSON_(prompt, schema, systemInstruction, modelId, options, includeThinking) {
  const cfg = getConfig_(); // 讀取 API 金鑰與模型名稱。
  const resolvedModel = normalizeGeminiModelId_(modelId || cfg.model); // 未指定時使用主模型。
  // 組成 Gemini REST 端點，模型名稱做 URL 編碼。
  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/" +
    encodeURIComponent(resolvedModel) +
    ":generateContent";

  // 組成請求內容。
  const payload = {
    contents: [{ role: "user", parts: [{ text: prompt }] }], // 使用者內容。
    generationConfig: {
      responseMimeType: "application/json", // 強制以 JSON 回傳。
      responseSchema: schema, // 用 Schema 限制輸出結構。
      maxOutputTokens: options.maxOutputTokens, // 限制輸出長度。
    },
  };
  // Gemini 3 使用 thinkingLevel，不使用已過時的 thinkingBudget。
  if (includeThinking) {
    payload.generationConfig.thinkingConfig = {
      thinkingLevel: options.thinkingLevel, // MINIMAL 或 HIGH。
    };
  }
  // 系統指示與使用者內容分開放。
  if (systemInstruction) {
    payload.systemInstruction = { parts: [{ text: systemInstruction }] };
  }

  let response; // HTTP 回應物件。
  try {
    // 送出請求；連線例外視為可重試的過載失敗。
    response = UrlFetchApp.fetch(url, {
      method: "post", // generateContent 使用 POST。
      contentType: "application/json", // 請求本文是 JSON。
      headers: { "x-goog-api-key": cfg.apiKey }, // API Key 放在標頭。
      payload: JSON.stringify(payload), // 轉成 JSON 字串。
      muteHttpExceptions: true, // 非 200 時由下方處理。
    });
  } catch (err) {
    logAndThrowSafeAiError_("Gemini 連線失敗（" + resolvedModel + "）：" + err, false, "overload");
  }

  const code = response.getResponseCode(); // 讀取 HTTP 狀態碼。
  const body = response.getContentText(); // 讀取完整回應。
  // 非 200 視為失敗，並依狀態碼決定停止、換模型或重試。
  if (code !== 200) {
    const kind = classifyGeminiHttpStatus_(code); // 把狀態碼轉成失敗類型。
    // 先組出錯誤，讓上層判斷要不要拿掉思考參數再試。
    Logger.log("Gemini API 失敗 HTTP " + code + "（" + resolvedModel + "）：" + body);
    const err = inputError_(SAFE_AI_ERROR_); // 前端只會看到固定短訊息。
    err.isPermanent = shouldStopGeminiChain_(kind); // 供重試流程判斷是否立刻停止。
    err.failureKind = kind; // 失敗類型。
    err.httpCode = Number(code); // 保留狀態碼方便紀錄。
    err.thinkingRejected = includeThinking && code === 400; // 標記這次可能是思考參數被拒。
    throw err; // 拋出錯誤。
  }

  let json; // 解析後的 HTTP 回應。
  try {
    json = JSON.parse(body);
  } catch (err) {
    logAndThrowSafeAiError_("Gemini HTTP 回應不是合法 JSON：" + body, false, "invalid_output");
  }

  const candidate = json && json.candidates && json.candidates[0]; // 取出第一個候選答案。
  // 沒有候選內容就視為失敗。
  if (!candidate || !candidate.content || !candidate.content.parts) {
    logAndThrowSafeAiError_("Gemini 回傳缺少 candidates：" + body, false, "invalid_output");
  }

  // 只拼接真正的文字 part，略過 thought 區塊。
  const text = candidate.content.parts
    .filter(function (part) {
      return part.text && !part.thought; // 保留非思考的文字。
    })
    .map(function (part) {
      return part.text; // 取出文字。
    })
    .join(""); // 接成一段字串。

  if (!text) logAndThrowSafeAiError_("Gemini 沒有回傳可解析文字：" + body, false, "invalid_output"); // 沒有文字就失敗。

  try {
    return JSON.parse(text); // 把模型輸出轉成物件。
  } catch (err) {
    logAndThrowSafeAiError_("Gemini 回傳不是合法 JSON：" + text, false, "invalid_output");
  }
}

/**
 * 把模型回傳的框架名稱對應到系統框架。
 * @param {*} name 模型回傳的名稱
 * @param {string[]} frameworks 系統指定框架
 * @return {string} 對應到的系統框架；對不到時回傳空字串
 */
function matchFramework_(name, frameworks) {
  const raw = String(name || "").trim(); // 原始名稱。
  if (frameworks.indexOf(raw) !== -1) return raw; // 完全相同就直接採用。
  const key = raw.toLowerCase().replace(/[\s\-_（）()／/：:、]/g, ""); // 去除空白與符號後比對。
  if (!key) return ""; // 空名稱無法對應。
  // 找出第一個別名相符的框架。
  const found = frameworks.filter(function (framework) {
    return (lookup_(FRAMEWORK_ALIASES_, framework) || []).some(function (alias) {
      return key.indexOf(alias) !== -1; // 名稱包含別名即視為相符。
    });
  });
  return found.length === 1 ? found[0] : ""; // 同時對到多個框架時不採用。
}

/**
 * 建立本次引導選單用的 Schema，把框架名稱限制在系統清單內。
 * @param {string[]} frameworks 系統指定框架
 * @return {Object} Schema 複本
 */
function buildMenuSchema_(frameworks) {
  const schema = JSON.parse(JSON.stringify(SCHEMA_GUIDED_MENU_)); // 複製常數，避免改到原表。
  schema.properties.selectedFrameworks.items.enum = frameworks.slice(); // 限制框架清單。
  schema.properties.questions.items.properties.frameworkTag.enum = frameworks.slice(); // 限制題目標籤。
  return schema; // 回傳 Schema。
}

/**
 * 建立本次報告用的 Schema，把框架名稱限制在系統清單內。
 * @param {string[]} frameworks 系統指定框架
 * @return {Object} Schema 複本
 */
function buildReportSchema_(frameworks) {
  const schema = JSON.parse(JSON.stringify(SCHEMA_REPORT_)); // 複製常數。
  schema.properties.frameworkInsights.items.properties.framework.enum = frameworks.slice(); // 限制洞察的框架名稱。
  return schema; // 回傳 Schema。
}

/**
 * 清洗 Gemini #1 回傳的引導選單。
 * @param {Object} rawMenu Gemini 原始輸出
 * @param {string[]} frameworks 系統指定框架
 * @return {Object} 可安全回給前端的選單
 */
function sanitizeGuidedMenu_(rawMenu, frameworks) {
  if (!rawMenu || typeof rawMenu !== "object") logAndThrowSafeAiError_("選單不是物件");
  const questions = Array.isArray(rawMenu.questions) ? rawMenu.questions : []; // 取出題目陣列。
  if (questions.length < 4) logAndThrowSafeAiError_("引導題少於 4 題：" + questions.length);

  // 最多保留 6 題，並逐題清洗。
  const cleanedQuestions = questions.slice(0, 6).map(function (question, index) {
    if (!question || typeof question !== "object") logAndThrowSafeAiError_("引導題格式錯誤");
    const type = String(question.type || ""); // 讀取題型。
    // 題型必須在白名單內。
    if (["single_choice", "scale", "short_text"].indexOf(type) === -1) {
      logAndThrowSafeAiError_("不支援的題型：" + type);
    }

    // 組成清洗後的題目。
    const cleaned = {
      id: "q" + (index + 1), // 題目 ID 一律由後端依序產生。
      frameworkTag: matchFramework_(question.frameworkTag, frameworks) || frameworks[0], // 只接受系統框架。
      question: clipPlainText_(question.question, MAX_TEXT_LENGTH_), // 題目本文。
      type: type, // 已驗證的題型。
      reasonHint: clipPlainText_(question.reasonHint || "", MAX_TEXT_LENGTH_), // 提問理由。
      options: [], // 預設沒有選項。
    };
    if (!cleaned.question) logAndThrowSafeAiError_("引導題本文為空");

    // 單選題需要足夠的選項。
    if (type === "single_choice") {
      const options = Array.isArray(question.options) ? question.options : []; // 取出選項。
      cleaned.options = options
        .slice(0, 5) // 最多 5 個。
        .map(function (option) {
          return clipPlainText_(option, MAX_SHORT_LENGTH_); // 清洗選項文字。
        })
        .filter(function (option, i, list) {
          return !!option && list.indexOf(option) === i; // 去掉空白與重複選項。
        });
      if (cleaned.options.length < 2) logAndThrowSafeAiError_("單選題有效選項不足");
    }
    return cleaned; // 回傳這一題。
  });

  return {
    introMessage: clipPlainText_(rawMenu.introMessage || "請依直覺回答以下問題。", MAX_TEXT_LENGTH_), // 開場說明。
    selectedFrameworks: frameworks.slice(), // 框架清單以 GAS 路由為準。
    questions: cleanedQuestions, // 清洗後的題目。
  };
}

/**
 * 清洗 Gemini #2 報告。內容不完整時拋錯，交由上層重試。
 * @param {Object} rawReport Gemini 原始報告
 * @param {string} reversibility 系統判定門型
 * @param {string[]} frameworks 系統指定框架
 * @return {Object} 可回給前端的報告
 */
function sanitizeReport_(rawReport, reversibility, frameworks) {
  if (!rawReport || typeof rawReport !== "object") logAndThrowSafeAiError_("報告不是物件");

  const insights = Array.isArray(rawReport.frameworkInsights) ? rawReport.frameworkInsights : []; // 模型洞察。
  // 每個系統框架只採用名稱相符的洞察。
  const cleanedInsights = frameworks.map(function (framework) {
    const matched = insights.filter(function (item) {
      return item && matchFramework_(item.framework, frameworks) === framework && clipPlainText_(item.insight, MAX_TEXT_LENGTH_);
    })[0];
    if (!matched) logAndThrowSafeAiError_("報告缺少框架洞察：" + framework);
    return {
      framework: framework, // 固定使用系統框架名稱。
      insight: clipPlainText_(matched.insight, MAX_TEXT_LENGTH_), // 清洗後的洞察。
    };
  });

  const headline = clipPlainText_(rawReport.headline, MAX_TEXT_LENGTH_); // 一句話結論。
  const summary = clipPlainText_(rawReport.summary, 1200); // 分析摘要。
  if (!headline || !summary) logAndThrowSafeAiError_("報告缺少標題或摘要");

  const advice = rawReport.reversibilityAdvice || {}; // 模型的門型建議。
  // 只有模型門型與系統一致時才採用模型說明。
  const modelComment = advice.doorType === reversibility ? clipPlainText_(advice.comment, MAX_TEXT_LENGTH_) : "";
  // 後端準備的門型說明。
  const defaultComment =
    reversibility === "TWO_WAY"
      ? "這比較像可以回頭的雙向門，適合用低成本方式快速驗證。"
      : "這比較像難以回頭的單向門，適合先做深度評估再行動。";

  return {
    headline: headline, // 一句話結論。
    summary: summary, // 分析摘要。
    reversibilityAdvice: {
      doorType: reversibility, // 門型以系統判定為準。
      comment: modelComment || defaultComment, // 不一致或缺漏時用後端說明。
    },
    frameworkInsights: cleanedInsights, // 已對齊的洞察。
    blindSpots: sanitizeStringList_(rawReport.blindSpots, 5, 1, "blindSpots"), // 1～5 個盲點。
    alternativeOptions: sanitizeStringList_(rawReport.alternativeOptions, 4, 1, "alternativeOptions"), // 1～4 個替代方案。
    actionPlanMVA: sanitizeStringList_(rawReport.actionPlanMVA, MVA_COUNT_, MVA_COUNT_, "actionPlanMVA"), // 剛好 3 項行動。
  };
}

/**
 * 清洗字串陣列，並限制筆數。
 * @param {*} value 原始陣列
 * @param {number} maxItems 最多保留幾筆
 * @param {number} minItems 最少需要幾筆
 * @param {string} field 欄位名稱，供紀錄使用
 * @return {string[]} 清洗後陣列
 */
function sanitizeStringList_(value, maxItems, minItems, field) {
  const list = Array.isArray(value) ? value : []; // 非陣列視為空陣列。
  const cleaned = list
    .map(function (item) {
      return clipPlainText_(item, MAX_TEXT_LENGTH_); // 清洗每一項。
    })
    .filter(function (item) {
      return !!item; // 去掉空字串。
    })
    .slice(0, maxItems); // 限制最多筆數。
  if (cleaned.length < minItems) logAndThrowSafeAiError_(field + " 筆數不足：" + cleaned.length);
  return cleaned; // 回傳清單。
}
