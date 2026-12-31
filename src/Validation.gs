/**
 * 輸入驗證、框架路由、矩陣計算、文字清洗、限流與對外錯誤。
 */

/**
 * 建立可公開給使用者看的錯誤。
 * @param {string} message 要顯示的訊息
 * @return {Error} 帶有公開標記的錯誤
 */
function inputError_(message) {
  const err = new Error(message); // 建立錯誤物件。
  err.isPublic = true; // 標記這則訊息可以對外顯示。
  return err; // 回傳錯誤。
}

/**
 * 把內部例外轉成可回給前端的安全錯誤。
 * @param {Error} err 原始例外
 * @return {Error} 可公開的錯誤
 */
function publicError_(err) {
  const message = err && err.message ? String(err.message) : ""; // 取出錯誤訊息。
  Logger.log(message); // 先寫進執行紀錄。
  // 只有明確標記為可公開的錯誤才原樣回傳。
  if (err && err.isPublic === true && message) return new Error(message);
  return new Error(SAFE_AI_ERROR_); // 其他錯誤一律改成固定訊息。
}

/**
 * 以暫時使用者鍵限制每分鐘請求次數。
 * 讀取與累加都在鎖內完成，避免同時送出的請求漏算。
 */
function assertRateLimit_() {
  const cache = CacheService.getScriptCache(); // 使用指令碼快取保存計數。
  const userKey = Session.getTemporaryActiveUserKey() || "anon"; // 匿名且短期的使用者鍵。
  const cacheKey = "rl_" + userKey; // 這位使用者的快取鍵。
  withLock_(function () {
    const current = Number(cache.get(cacheKey) || "0"); // 目前次數。
    if (current >= RATE_LIMIT_MAX_) throw inputError_("請求過於頻繁，請稍後再試"); // 達上限就拒絕。
    cache.put(cacheKey, String(current + 1), RATE_LIMIT_WINDOW_SEC_); // 次數加一。
  });
}

/**
 * 只從對照表自己的鍵取值，避免取到物件內建屬性。
 * @param {Object} table 對照表
 * @param {*} key 查詢鍵
 * @return {*} 對應值；不存在時回傳 undefined
 */
function lookup_(table, key) {
  const name = String(key == null ? "" : key); // 鍵一律轉成字串。
  return Object.prototype.hasOwnProperty.call(table, name) ? table[name] : undefined; // 只接受自有鍵。
}

/**
 * 驗證並正規化階段 0 的 profile。
 * @param {Object} profile 前端或測試資料
 * @return {Object} 正規化後的 profile
 */
function normalizeProfile_(profile) {
  if (!profile || typeof profile !== "object") throw inputError_(SAFE_INPUT_ERROR_); // 必須是物件。

  const domain = sanitizePlainText_(profile.domain, MAX_SHORT_LENGTH_); // 困境領域。
  const domainOther = sanitizePlainText_(profile.domainOther || "", MAX_SHORT_LENGTH_); // 其他領域說明。
  const stateKey = String(profile.decisionState || profile.decisionType || "").trim(); // 原始決策狀態。
  const decisionType = lookup_(DECISION_TYPES_, stateKey); // 轉成內部決策類型。
  const reversibility = normalizeReversibilityInput_(profile.reversibility); // 轉成內部門型代碼。
  const coreDilemma = sanitizePlainText_(profile.coreDilemma, MAX_TEXT_LENGTH_); // 核心兩難。

  if (DOMAIN_OPTIONS_.indexOf(domain) === -1) throw inputError_("請選擇有效的困境領域");
  if (domain === "其他" && !domainOther) throw inputError_("請簡述其他困境領域");
  if (!decisionType) throw inputError_("請選擇目前決策狀態");
  if (!reversibility) throw inputError_("請選擇決定的不可逆程度");
  if (coreDilemma.length < 8) throw inputError_("請用至少 8 個字簡述目前的兩難情境");

  // 回傳欄位固定的 profile。
  return {
    domain: domain, // 清洗後的領域。
    domainOther: domain === "其他" ? domainOther : "", // 只有「其他」才保留補充說明。
    decisionState: decisionType, // 同步成內部代碼。
    decisionType: decisionType, // 系統內部決策類型。
    reversibility: reversibility, // 正規化後的不可逆程度。
    coreDilemma: coreDilemma, // 清洗後的核心兩難。
  };
}

/**
 * 把各種不可逆程度寫法轉成 TWO_WAY / ONE_WAY / UNCERTAIN。
 * @param {*} value 前端輸入
 * @return {string} 正規化結果；無法辨識時回傳空字串
 */
function normalizeReversibilityInput_(value) {
  const raw = String(value || "").trim(); // 轉成去空白字串。
  // 雙向門。
  if (raw === "TWO_WAY" || raw.indexOf("雙向門") !== -1 || raw.indexOf("容易反悔") !== -1) return "TWO_WAY";
  // 單向門。
  if (raw === "ONE_WAY" || raw.indexOf("單向門") !== -1 || raw.indexOf("很難回頭") !== -1) return "ONE_WAY";
  // 不確定。
  if (raw === "UNCERTAIN" || raw === "不確定") return "UNCERTAIN";
  return ""; // 其他值視為無效。
}

/**
 * 把入口的不可逆程度轉成最終門型。
 * 「不確定」採保守策略，視為單向門。
 * @param {string} value TWO_WAY / ONE_WAY / UNCERTAIN
 * @return {string} TWO_WAY 或 ONE_WAY
 */
function resolveReversibility_(value) {
  return value === "TWO_WAY" ? "TWO_WAY" : "ONE_WAY"; // 只有明確雙向門才是 TWO_WAY。
}

/**
 * 依決策類型取出框架清單複本。
 * @param {string} decisionType 內部決策類型
 * @return {string[]} 框架名稱陣列
 */
function routeFrameworks_(decisionType) {
  const frameworks = lookup_(FRAMEWORK_ROUTES_, decisionType); // 從硬規則表取出框架。
  if (!frameworks) throw inputError_(SAFE_INPUT_ERROR_); // 未知類型直接拒絕。
  return frameworks.slice(); // 回傳複本。
}

/**
 * 清洗使用者輸入，超長時拒絕。
 * @param {*} value 原始輸入
 * @param {number} maxLength 最大長度
 * @return {string} 清洗後文字
 */
function sanitizePlainText_(value, maxLength) {
  const text = String(value == null ? "" : value) // 空值轉成空字串。
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "") // 移除控制字元，保留定位與換行。
    .trim(); // 去掉前後空白。
  if (text.length > maxLength) throw inputError_(SAFE_INPUT_ERROR_); // 超長就拒絕。
  return text; // 回傳合格文字。
}

/**
 * 清洗 AI 輸出，超長時截斷。
 * @param {*} value 原始輸出
 * @param {number} maxLength 最大長度
 * @return {string} 截斷後文字
 */
function clipPlainText_(value, maxLength) {
  return String(value == null ? "" : value) // 空值轉成空字串。
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "") // 移除控制字元。
    .trim() // 去掉前後空白。
    .slice(0, maxLength) // 截斷到上限。
    .trim(); // 截斷後再去掉尾端空白，確保單選答案比對一致。
}

/**
 * 防止試算表公式注入。
 * @param {*} value 原始儲存值
 * @return {string} 可安全寫入的文字
 */
function sanitizeSheetCell_(value) {
  const text = String(value == null ? "" : value); // 一律轉成字串。
  if (/^[=+\-@]/.test(text)) return "'" + text; // 可能被當成公式時加上單引號。
  return text; // 一般文字原樣回傳。
}

/**
 * 檢查字串是否為 UUID。
 * @param {*} value 待檢查值
 * @return {boolean} 是否符合 UUID 格式
 */
function isUuid_(value) {
  // 檢查 8-4-4-4-12 格式、版本與變體位元。
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ""));
}

/**
 * 解析試算表裡保存的 JSON 物件。
 * 空白、無法解析、陣列或非物件都回傳 null，不把解析細節丟給呼叫端。
 * @param {*} raw 試算表欄位值
 * @return {Object|null} 物件；不合格時為 null
 */
function parseStoredJson_(raw) {
  const text = String(raw == null ? "" : raw).trim(); // 空白字串視為沒有內容。
  if (!text) return null; // 沒有 JSON 就不解析。
  try {
    const parsed = JSON.parse(text); // 嘗試讀回當初寫入的物件。
    // 只接受一般物件，避免把陣列或純量當成報告資料。
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed; // 回傳可繼續檢查的物件。
  } catch (err) {
    return null; // 解析失敗視為找不到可用資料。
  }
}

/**
 * 判斷是否啟用強化思考。
 * 只有嚴格的布林 true 才生效，字串、數字或其他值都視為未勾選。
 * @param {*} value 前端傳來的值
 * @return {boolean} 是否強化思考
 */
function normalizeDeepThinking_(value) {
  return value === true; // 只有真正的 true 才打開強化思考。
}

/**
 * 檢查填答的基本格式與大小。
 * @param {Object} answers 前端送來的答案
 */
function assertAnswersShape_(answers) {
  if (!answers || typeof answers !== "object") throw inputError_(SAFE_INPUT_ERROR_); // 必須是物件。
  if (JSON.stringify(answers).length > MAX_JSON_CHARS_) throw inputError_(SAFE_INPUT_ERROR_); // 限制大小。
}

/**
 * 驗證階段 1 填答。
 * @param {Object} answers 前端送來的答案
 * @param {Object} menu 當初產生的題目
 * @param {string} decisionType 決策類型
 * @return {Object} 正規化後的 answers
 */
function normalizeAnswers_(answers, menu, decisionType) {
  assertAnswersShape_(answers); // 檢查基本格式。
  // 優先讀 responses 欄位；沒有時相容直接把 answers 當對照表。
  const rawResponses = answers.responses && typeof answers.responses === "object" ? answers.responses : answers;
  const questions = (menu && menu.questions) || []; // 以當初產生的題目為準。
  const responses = {}; // 清洗後的答案。

  // 每一題都必須有合法答案。
  questions.forEach(function (question) {
    const value = lookup_(rawResponses, question.id); // 取出該題答案。
    if (value == null || value === "") throw inputError_("請完成所有引導題後再送出");

    // 量表題。
    if (question.type === "scale") {
      const score = toScore_(value); // 轉成數字。
      if (!isScore_(score)) throw inputError_("量表題請填 1 到 5 的整數");
      responses[question.id] = score; // 寫入分數。
      return;
    }

    const text = sanitizePlainText_(value, MAX_TEXT_LENGTH_); // 其他題型做文字清洗。
    if (!text) throw inputError_("請完成所有引導題後再送出"); // 只有空白也算未填。
    // 單選題答案必須是題目提供的選項。
    if (question.type === "single_choice" && question.options.indexOf(text) === -1) {
      throw inputError_("單選題答案必須是題目提供的選項");
    }
    responses[question.id] = text; // 寫入答案。
  });

  const normalized = { responses: responses }; // 一般填答。
  if (decisionType === "AB_DILEMMA") normalized.matrix = normalizeMatrix_(answers.matrix); // B 類型需要矩陣。
  return normalized; // 回傳結果。
}

/**
 * 驗證 B 類型的加權決策矩陣輸入。
 * @param {Object} matrix 前端矩陣資料
 * @return {Object} 正規化後的矩陣
 */
function normalizeMatrix_(matrix) {
  if (!matrix || typeof matrix !== "object") throw inputError_("請提供加權決策矩陣的選項、維度、權重與分數");

  const optionA = sanitizePlainText_(matrix.optionA, MAX_SHORT_LENGTH_); // 選項 A 名稱。
  const optionB = sanitizePlainText_(matrix.optionB, MAX_SHORT_LENGTH_); // 選項 B 名稱。
  const criteria = Array.isArray(matrix.criteria) ? matrix.criteria : []; // 評估維度。

  if (!optionA || !optionB) throw inputError_("請填寫兩個具體選項名稱");
  if (criteria.length < 3 || criteria.length > 5) throw inputError_("評估維度需為 3 到 5 個");

  return {
    optionA: optionA, // 清洗後的選項 A。
    optionB: optionB, // 清洗後的選項 B。
    // 逐列驗證評估維度。
    criteria: criteria.map(function (item) {
      const row = item || {}; // 空列視為空物件。
      const name = sanitizePlainText_(row.name, MAX_SHORT_LENGTH_); // 維度名稱。
      const weight = toScore_(row.weight); // 權重。
      const scoreA = toScore_(row.scoreA); // A 分數。
      const scoreB = toScore_(row.scoreB); // B 分數。
      if (!name) throw inputError_("請填寫每個評估維度的名稱");
      if (!isScore_(weight) || !isScore_(scoreA) || !isScore_(scoreB)) {
        throw inputError_("權重與分數都必須是 1 到 5 的整數");
      }
      return { name: name, weight: weight, scoreA: scoreA, scoreB: scoreB }; // 回傳這一列。
    }),
  };
}

/**
 * 把分數輸入轉成數字，只接受數字或數字字串。
 * @param {*} value 原始輸入
 * @return {number} 轉換結果；型別不符時為 NaN
 */
function toScore_(value) {
  if (typeof value === "number") return value; // 數字直接使用。
  if (typeof value === "string" && value.trim()) return Number(value); // 接受表單傳來的數字字串。
  return NaN; // 布林、陣列等一律不接受。
}

/**
 * 檢查是否為 1～5 的整數分數。
 * @param {number} value 待檢查數字
 * @return {boolean} 是否合格
 */
function isScore_(value) {
  return value >= 1 && value <= 5 && value === Math.round(value); // 同時檢查範圍與整數。
}

/**
 * 由 GAS 計算加權決策矩陣總分。
 * @param {Object} matrix 已正規化的矩陣
 * @return {Object} 各列加權分數、總分與勝出方
 */
function computeWeightedMatrix_(matrix) {
  let totalA = 0; // A 總分。
  let totalB = 0; // B 總分。
  // 逐列計算加權分數並累加。
  const rows = matrix.criteria.map(function (item) {
    const weightedA = item.weight * item.scoreA; // A 加權分數。
    const weightedB = item.weight * item.scoreB; // B 加權分數。
    totalA += weightedA; // 累加 A。
    totalB += weightedB; // 累加 B。
    return {
      name: item.name, // 維度名稱。
      weight: item.weight, // 權重。
      scoreA: item.scoreA, // A 原始分數。
      scoreB: item.scoreB, // B 原始分數。
      weightedA: weightedA, // A 加權分數。
      weightedB: weightedB, // B 加權分數。
    };
  });

  let winner = "TIE"; // 預設平手。
  if (totalA > totalB) winner = "A"; // A 較高。
  if (totalB > totalA) winner = "B"; // B 較高。

  return {
    optionA: matrix.optionA, // 選項 A 名稱。
    optionB: matrix.optionB, // 選項 B 名稱。
    rows: rows, // 各維度明細。
    totalA: totalA, // A 總分。
    totalB: totalB, // B 總分。
    winner: winner, // A、B 或 TIE。
  };
}
