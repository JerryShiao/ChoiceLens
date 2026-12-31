/**
 * ChoiceLens 後端常數。
 * 只放固定值，不在載入時引用其他檔案的變數。
 */

/** Gemini 或其他內部失敗時，回給前端的固定安全訊息，避免洩漏 API 細節。 */
var SAFE_AI_ERROR_ = "AI 分析暫時忙碌中，請稍後重試";

/** 使用者輸入不合格時，回給前端的固定安全訊息。 */
var SAFE_INPUT_ERROR_ = "輸入資料不完整或格式不正確，請檢查後再試";

/** Web App 呼叫編輯器驗收函式時，回給前端的固定拒絕訊息。 */
var EDITOR_ONLY_ERROR_ = "此驗收函式僅能在 Apps Script 編輯器執行";

/** Web App 呼叫清理函式時，回給前端的固定拒絕訊息。 */
var CLEANUP_SOURCE_ERROR_ = "此清理函式僅能由時間觸發或 Apps Script 編輯器執行";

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

/** 主模型不是 Flash-Lite 時，未設備援屬性所用的預設備援模型。 */
var GEMINI_DEFAULT_FALLBACK_ = "gemini-3.5-flash-lite";

/** 主模型已是預設備援時，改用的第二順位備援模型。 */
var GEMINI_LITE_FALLBACK_ = "gemini-3.1-flash-lite";

/** 模型鏈最長長度，避免重試次數過多超過 Apps Script 執行上限。 */
var GEMINI_MODEL_CHAIN_MAX_ = 3;

/** 同一模型短退避重試前的等待毫秒數。 */
var GEMINI_RETRY_SLEEP_MS_ = 800;

/** 預設快速路徑使用的思考層級。Flash-Lite 預設也是這一層。 */
var GEMINI_THINKING_FAST_ = "MINIMAL";

/** 使用者勾選強化思考後，報告呼叫使用的思考層級。 */
var GEMINI_THINKING_DEEP_ = "HIGH";

/** 引導題呼叫的輸出長度上限。 */
var GEMINI_MENU_MAX_OUTPUT_TOKENS_ = 2048;

/** 快速報告呼叫的輸出長度上限。 */
var GEMINI_REPORT_FAST_MAX_OUTPUT_TOKENS_ = 3072;

/** 強化思考報告呼叫的輸出長度上限，避免思考佔用後 JSON 被截斷。 */
var GEMINI_REPORT_DEEP_MAX_OUTPUT_TOKENS_ = 8192;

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


/** 系統忙碌（等鎖逾時）時回給前端的訊息。 */
var SAFE_BUSY_ERROR_ = "系統忙碌中，請稍後再試";

/** Session 已完成分析時回給前端的訊息。 */
var SESSION_DONE_ERROR_ = "此階段已完成分析，請重新開始新的評估";

/** 同一個 Session 正在分析時回給前端的訊息。 */
var SESSION_BUSY_ERROR_ = "此階段正在分析中，請稍候";

/** 找不到 Session 時回給前端的訊息。 */
var SESSION_MISSING_ERROR_ = "找不到對應的作答階段，請重新開始";

/** 回顧找不到、未完成、過期或格式不合格時，回給前端的固定訊息。 */
var SESSION_REVIEW_MISSING_ERROR_ = "找不到可回顧的報告，請確認 SessionId 或重新開始";

/** 等待指令碼鎖的最長毫秒數。 */
var LOCK_WAIT_MS_ = 10000;

/** 處理中標記的存活秒數，等同 Apps Script 單次執行上限 6 分鐘。 */
var IN_PROGRESS_TTL_SEC_ = 360;

/** 執行紀錄的開始時間最多可比本次檢查早多少毫秒。 */
var PROCESS_START_BEFORE_MS_ = 30000;

/** 執行紀錄的開始時間最多可比本次檢查晚多少毫秒，容忍時鐘誤差。 */
var PROCESS_START_AFTER_MS_ = 10000;

/** 報告中最小可行行動的固定數量。 */
var MVA_COUNT_ = 3;

/** 未完成 Session 的保留天數。 */
var INCOMPLETE_RETENTION_DAYS_ = 3;

/** 已完成 Session 與孤兒報告的保留天數。 */
var COMPLETED_RETENTION_DAYS_ = 30;

/** 一天的毫秒數，用於保留期限換算。 */
var RETENTION_DAY_MS_ = 24 * 60 * 60 * 1000;

/** 每日清理觸發要呼叫的公開函式名稱。 */
var CLEANUP_TRIGGER_HANDLER_ = "runScheduledCleanup";

/** 每日清理觸發的小時，使用專案時區 Asia/Taipei。 */
var CLEANUP_TRIGGER_HOUR_ = 3;

/** Sessions 工作表的標題列。 */
var SESSION_HEADERS_ = [
  "SessionId", // 匿名 Session 識別碼。
  "CreatedAt", // 建立時間。
  "Stage", // 目前階段：CLASSIFIED 或 COMPLETED。
  "DecisionType", // 系統判定的決策類型。
  "ProfileJson", // 入口資料 JSON。
  "DynamicQuestionsJson", // 動態題目 JSON。
];

/** Responses 工作表的標題列。 */
var RESPONSE_HEADERS_ = [
  "SessionId", // 對應的 Session 識別碼。
  "CompletedAt", // 完成分析的時間。
  "FrameworksUsed", // 使用到的框架清單。
  "MatrixScoresJson", // 加權矩陣分數 JSON。
  "AnswersJson", // 階段 1 填答 JSON。
  "ReportJson", // 最終報告 JSON。
];

/** 各框架可接受的別名，已正規化為小寫且去除符號，用於比對模型回傳的框架名稱。 */
var FRAMEWORK_ALIASES_ = {
  "10-10-10": ["101010"], // 10-10-10 法則。
  "奧德賽計畫": ["奧德賽", "odyssey"], // 奧德賽計畫。
  "價值觀排序": ["價值觀"], // 價值觀排序。
  "加權決策矩陣": ["加權決策", "加權矩陣", "weighteddecision"], // 加權決策矩陣。
  "TOWS": ["tows", "swot"], // TOWS 分析。
  "單雙向門": ["單雙向門", "單向門", "雙向門"], // 單雙向門。
  "事前驗屍法": ["事前驗屍", "premortem"], // 事前驗屍法。
  "WOOP": ["woop"], // WOOP 法則。
};
