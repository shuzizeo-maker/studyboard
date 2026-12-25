/**
 * =====================================================================
 *  動態線上講義 × GAS 課程回饋系統 — 後端腳本 Code.gs（第一版公版輪廓，相容多題投票／多選作答／多任務）
 * ---------------------------------------------------------------------
 *  搭配前端：handout.html（學員動態講義）、dashboard.html（講師即時儀表板）
 *
 *  模組分區：
 *    1. CONFIG 與 Script Properties 讀取
 *    2. setupDatabase()：一鍵建立 6 張工作表
 *    3. doGet(e) / doPost(e) 路由分發與統一 JSON 回應
 *    4. 資料存取層（工作表讀寫、LockService 防併發、CacheService 快取）
 *    5. 學員端動作（投票、概念檢核、問卷、實作繳交、提問、按讚）
 *    6. 講師管理動作（儀表板彙整、批改回饋、回覆提問）
 *    7. 生成式 AI 教學診斷（Gemini，API Key 僅存於伺服器端）
 *    8. 工具函式
 *
 *  原創：萬城多學
 * =====================================================================
 */

/* =====================================================================
 *  1. CONFIG 與 Script Properties 讀取
 * ---------------------------------------------------------------------
 *  請在 Apps Script 編輯器「專案設定 → 指令碼屬性」設定：
 *    INSTRUCTOR_PIN  ：講師 PIN 碼（批改、回覆、查看儀表板、AI 診斷皆需驗證）
 *    GEMINI_API_KEY  ：Gemini API 金鑰（選填；未設定時 AI 診斷會回傳提示）
 *    CACHE_TTL_SEC   ：儀表板彙整快取秒數（選填，預設 10）
 *    GEMINI_MODEL    ：Gemini 模型名稱（選填，預設 gemini-2.5-flash）
 *    SPREADSHEET_ID  ：試算表 ID（選填；若腳本不是從試算表建立，請填入）
 * ===================================================================== */
var CONFIG = {
  DEFAULT_CACHE_TTL_SEC: 10,
  DEFAULT_GEMINI_MODEL: 'gemini-2.5-flash',
  LOCK_WAIT_MS: 20000,
  MAX_TEXT_LEN: 3000,
  SHEETS: {
    CourseConfig:   ['設定鍵', '設定值', '說明'],
    Polls:          ['時間戳記', '課程ID', '學員ID', '姓名', '單位/組別', '投票ID', '選項ID', '選項文字'],
    ConceptChecks:  ['時間戳記', '課程ID', '學員ID', '姓名', '單位/組別', '題目ID', '作答選項', '是否答對', '題目文字'],
    Surveys:        ['時間戳記', '課程ID', '學員ID', '姓名', '單位/組別', '理解度(1-5)', '回饋文字'],
    Submissions:    ['時間戳記', '課程ID', '學員ID', '姓名', '單位/組別', '任務ID', '作品連結', '文字說明',
                     '修訂次數', '狀態', '講師回饋', '最後更新', '修訂歷程JSON'],
    Questions:      ['時間戳記', '課程ID', '提問ID', '學員ID', '顯示名稱', '是否匿名', '提問內容',
                     '按讚數', '按讚者JSON', '講師回覆', '是否已解決', '最後更新']
  }
};

/** 讀取指令碼屬性（不存在時回傳預設值） */
function getProp_(key, defaultValue) {
  var v = PropertiesService.getScriptProperties().getProperty(key);
  return (v === null || v === undefined || v === '') ? defaultValue : v;
}

/** 取得資料庫試算表 */
function getDb_() {
  var id = getProp_('SPREADSHEET_ID', '');
  if (id) return SpreadsheetApp.openById(id);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('找不到試算表：請從 Google Sheets 建立 Apps Script，或在指令碼屬性設定 SPREADSHEET_ID。');
  return ss;
}

/* =====================================================================
 *  2. setupDatabase()：一鍵自動建立 6 張工作表
 * ===================================================================== */
function setupDatabase() {
  var ss = getDb_();
  var names = Object.keys(CONFIG.SHEETS);
  names.forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    var headers = CONFIG.SHEETS[name];
    sh.getRange(1, 1, 1, headers.length).setValues([headers])
      .setFontWeight('bold').setBackground('#1f4e79').setFontColor('#ffffff');
    sh.setFrozenRows(1);
    for (var c = 1; c <= headers.length; c++) sh.setColumnWidth(c, 150);
  });

  // CourseConfig 寫入預設設定（僅在尚無資料時寫入，避免覆蓋既有設定）
  var cfg = ss.getSheetByName('CourseConfig');
  if (cfg.getLastRow() < 2) {
    cfg.getRange(2, 1, 4, 3).setValues([
      ['courseId', 'ai-classroom-demo-2026', '課程代碼，需與前端 COURSE_CONFIG.courseId 相同'],
      ['courseTitle', 'AI 融入課堂實作研習 — 公版示範課程', '課程名稱（僅供辨識）'],
      ['allowAnonymousQuestions', 'TRUE', '是否允許匿名提問'],
      ['version', 'v1-mvp', '後端版本']
    ]);
  }

  // 移除預設空白工作表（若存在且為空）
  var def = ss.getSheetByName('工作表1') || ss.getSheetByName('Sheet1');
  if (def && def.getLastRow() === 0 && ss.getSheets().length > names.length) ss.deleteSheet(def);

  // 提醒尚未設定講師 PIN
  if (!getProp_('INSTRUCTOR_PIN', '')) {
    Logger.log('提醒：尚未設定指令碼屬性 INSTRUCTOR_PIN，講師功能將無法使用。');
  }
  clearDashboardCache_();
  Logger.log('資料庫初始化完成：' + names.join('、'));
  return '資料庫初始化完成';
}

/* =====================================================================
 *  3. doGet(e) / doPost(e) 路由分發與統一 JSON 回應
 * ---------------------------------------------------------------------
 *  統一回應格式：{ ok: true, data: {...} } 或 { ok: false, error: "訊息" }
 *  GET ：查詢類（參數放在網址 query string）
 *  POST：寫入類與講師類（前端以 Content-Type: text/plain 傳送 JSON 字串）
 * ===================================================================== */
function doGet(e) {
  var p = (e && e.parameter) || {};
  return handleRequest_(p.action || 'ping', p);
}

function doPost(e) {
  var body = {};
  try {
    if (e && e.postData && e.postData.contents) body = JSON.parse(e.postData.contents);
  } catch (err) {
    return jsonOut_({ ok: false, error: '請求格式錯誤：無法解析 JSON。' });
  }
  // 若 POST 同時帶 query 參數，以 body 為優先
  var p = (e && e.parameter) || {};
  Object.keys(p).forEach(function (k) { if (body[k] === undefined) body[k] = p[k]; });
  return handleRequest_(body.action || '', body);
}

function handleRequest_(action, p) {
  try {
    var data;
    switch (action) {
      case 'ping':            data = { message: '動態講義回饋系統後端運作中', time: nowIso_(), version: 'v1-mvp-compat2' }; break;
      // ---- 學員端 ----
      case 'getHandoutState': data = getHandoutState_(p); break;
      case 'submitPoll':      data = withLock_(function () { return submitPoll_(p); }); break;
      case 'submitCheck':     data = withLock_(function () { return submitCheck_(p); }); break;
      case 'submitSurvey':    data = withLock_(function () { return submitSurvey_(p); }); break;
      case 'submitWork':      data = withLock_(function () { return submitWork_(p); }); break;
      case 'askQuestion':     data = withLock_(function () { return askQuestion_(p); }); break;
      case 'likeQuestion':    data = withLock_(function () { return likeQuestion_(p); }); break;
      // ---- 講師端（需 PIN）----
      case 'getDashboard':    requireInstructor_(p); data = getDashboard_(p); break;
      case 'reviewSubmission':requireInstructor_(p); data = withLock_(function () { return reviewSubmission_(p); }); break;
      case 'replyQuestion':   requireInstructor_(p); data = withLock_(function () { return replyQuestion_(p); }); break;
      case 'resolveQuestion': requireInstructor_(p); data = withLock_(function () { return resolveQuestion_(p); }); break;
      case 'aiDiagnose':      requireInstructor_(p); data = aiDiagnose_(p); break;
      default:
        return jsonOut_({ ok: false, error: '未知的動作：' + action });
    }
    return jsonOut_({ ok: true, data: data });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/* =====================================================================
 *  4. 資料存取層
 * ===================================================================== */

/** 以 LockService 包住寫入操作，避免多人同時送出造成資料覆蓋 */
function withLock_(fn) {
  var lock = LockService.getScriptLock();
  var got = lock.tryLock(CONFIG.LOCK_WAIT_MS);
  if (!got) throw new Error('目前同時送出的人數較多，請稍候幾秒再試一次。');
  try {
    var result = fn();
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

/** 取得工作表（不存在時提示先執行 setupDatabase） */
function sheet_(name) {
  var sh = getDb_().getSheetByName(name);
  if (!sh) throw new Error('找不到工作表「' + name + '」，請先執行 setupDatabase()。');
  return sh;
}

/** 讀取整張工作表為物件陣列（附 _row 列號，方便更新） */
function readRows_(name) {
  var sh = sheet_(name);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var headers = CONFIG.SHEETS[name];
  var values = sh.getRange(2, 1, last - 1, headers.length).getValues();
  return values.map(function (row, i) {
    var o = { _row: i + 2 };
    headers.forEach(function (h, c) { o[h] = row[c]; });
    return o;
  }).filter(function (o) { return String(o['課程ID'] || '') !== '' || name === 'CourseConfig'; });
}

/** 物件轉為依標題順序排列的列 */
function toRow_(name, obj) {
  return CONFIG.SHEETS[name].map(function (h) { return obj[h] === undefined ? '' : obj[h]; });
}

function appendRow_(name, obj) {
  sheet_(name).appendRow(toRow_(name, obj).map(safeCell_));
}

function updateRow_(name, rowIndex, obj) {
  var row = toRow_(name, obj).map(safeCell_);
  sheet_(name).getRange(rowIndex, 1, 1, row.length).setValues([row]);
}

/** 依課程ID過濾 */
function byCourse_(rows, courseId) {
  if (!courseId) return rows;
  return rows.filter(function (r) { return String(r['課程ID']) === String(courseId); });
}

/** 儀表板快取 */
function cacheKey_(courseId) { return 'dash_' + (courseId || 'all'); }

function clearDashboardCache_(courseId) {
  var cache = CacheService.getScriptCache();
  cache.remove(cacheKey_(courseId));
  cache.remove(cacheKey_(''));
}

/* =====================================================================
 *  5. 學員端動作
 * ===================================================================== */

/** 學員講義所需狀態：投票統計、提問牆、個人實作繳交狀態 */
function getHandoutState_(p) {
  var courseId = clean_(p.courseId, 100);
  var studentId = clean_(p.studentId, 100);

  var polls = {};
  byCourse_(readRows_('Polls'), courseId).forEach(function (r) {
    var pid = String(r['投票ID']);
    polls[pid] = polls[pid] || { total: 0, counts: {}, mine: '' };
    polls[pid].total++;
    var oid = String(r['選項ID']);
    polls[pid].counts[oid] = (polls[pid].counts[oid] || 0) + 1;
    if (studentId && String(r['學員ID']) === studentId) polls[pid].mine = oid;
  });

  var questions = byCourse_(readRows_('Questions'), courseId).map(function (r) {
    return questionToPublic_(r, studentId);
  });

  var submissions = [];
  if (studentId) {
    submissions = byCourse_(readRows_('Submissions'), courseId)
      .filter(function (r) { return String(r['學員ID']) === studentId; })
      .map(submissionToPublic_);
  }
  return { polls: polls, questions: questions, submissions: submissions, serverTime: nowIso_() };
}

/** 即時投票：同一學員同一題只保留最新一票 */
function submitPoll_(p) {
  var courseId = req_(p.courseId, '課程ID');
  var studentId = req_(p.studentId, '學員ID');
  var pollId = req_(p.pollId, '投票ID');
  var optionId = req_(p.optionId, '選項ID');
  var rows = readRows_('Polls');
  var found = rows.filter(function (r) {
    return String(r['課程ID']) === courseId && String(r['學員ID']) === studentId && String(r['投票ID']) === pollId;
  })[0];
  var obj = {
    '時間戳記': nowIso_(), '課程ID': courseId, '學員ID': studentId,
    '姓名': clean_(p.name, 50), '單位/組別': clean_(p.unit, 80),
    '投票ID': pollId, '選項ID': optionId, '選項文字': clean_(p.optionText, 200)
  };
  if (found) updateRow_('Polls', found._row, obj); else appendRow_('Polls', obj);
  clearDashboardCache_(courseId);
  return getHandoutState_({ courseId: courseId, studentId: studentId }).polls;
}

/** 概念檢核：同一學員同一題保留最新作答。多選題的 optionId 以逗號串接，例如 a,c,d */
function submitCheck_(p) {
  var courseId = req_(p.courseId, '課程ID');
  var studentId = req_(p.studentId, '學員ID');
  var questionId = req_(p.questionId, '題目ID');
  var rows = readRows_('ConceptChecks');
  var found = rows.filter(function (r) {
    return String(r['課程ID']) === courseId && String(r['學員ID']) === studentId && String(r['題目ID']) === questionId;
  })[0];
  var obj = {
    '時間戳記': nowIso_(), '課程ID': courseId, '學員ID': studentId,
    '姓名': clean_(p.name, 50), '單位/組別': clean_(p.unit, 80),
    '題目ID': questionId, '作答選項': clean_(p.optionId, 80),
    '是否答對': toBool_(p.correct) ? 'TRUE' : 'FALSE', '題目文字': clean_(p.questionText, 300)
  };
  if (found) updateRow_('ConceptChecks', found._row, obj); else appendRow_('ConceptChecks', obj);
  clearDashboardCache_(courseId);
  return { saved: true };
}

/** 理解度問卷：同一學員保留最新一筆 */
function submitSurvey_(p) {
  var courseId = req_(p.courseId, '課程ID');
  var studentId = req_(p.studentId, '學員ID');
  var score = parseInt(p.score, 10);
  if (!(score >= 1 && score <= 5)) throw new Error('理解度分數需介於 1 到 5。');
  var found = readRows_('Surveys').filter(function (r) {
    return String(r['課程ID']) === courseId && String(r['學員ID']) === studentId;
  })[0];
  var obj = {
    '時間戳記': nowIso_(), '課程ID': courseId, '學員ID': studentId,
    '姓名': clean_(p.name, 50), '單位/組別': clean_(p.unit, 80),
    '理解度(1-5)': score, '回饋文字': clean_(p.comment, 1000)
  };
  if (found) updateRow_('Surveys', found._row, obj); else appendRow_('Surveys', obj);
  clearDashboardCache_(courseId);
  return { saved: true };
}

/** 實作繳交／重新提交修正版：保留修訂次數與歷程，重新提交後狀態回到「待檢閱」 */
function submitWork_(p) {
  var courseId = req_(p.courseId, '課程ID');
  var studentId = req_(p.studentId, '學員ID');
  var taskId = clean_(p.taskId, 50) || 'task-1';
  var link = clean_(p.link, 1000);
  var content = clean_(p.content, CONFIG.MAX_TEXT_LEN);
  if (!link && !content) throw new Error('請至少填寫作品連結或文字說明。');
  var found = readRows_('Submissions').filter(function (r) {
    return String(r['課程ID']) === courseId && String(r['學員ID']) === studentId && String(r['任務ID']) === taskId;
  })[0];
  var now = nowIso_();
  var history = found ? parseJson_(found['修訂歷程JSON'], []) : [];
  var revision = found ? (parseInt(found['修訂次數'], 10) || 1) + 1 : 1;
  history.push({ revision: revision, link: link, content: content, time: now });
  var obj = {
    '時間戳記': found ? found['時間戳記'] : now, '課程ID': courseId, '學員ID': studentId,
    '姓名': clean_(p.name, 50), '單位/組別': clean_(p.unit, 80), '任務ID': taskId,
    '作品連結': link, '文字說明': content, '修訂次數': revision,
    '狀態': 'pending', '講師回饋': found ? found['講師回饋'] : '',
    '最後更新': now, '修訂歷程JSON': JSON.stringify(history)
  };
  if (found) updateRow_('Submissions', found._row, obj); else appendRow_('Submissions', obj);
  clearDashboardCache_(courseId);
  obj._row = 0;
  return submissionToPublic_(obj);
}

/** 提問牆：新增提問 */
function askQuestion_(p) {
  var courseId = req_(p.courseId, '課程ID');
  var text = clean_(p.text, 1000);
  if (!text) throw new Error('提問內容不可空白。');
  var anon = toBool_(p.anonymous);
  var now = nowIso_();
  var obj = {
    '時間戳記': now, '課程ID': courseId, '提問ID': 'q_' + Utilities.getUuid().slice(0, 8),
    '學員ID': clean_(p.studentId, 100),
    '顯示名稱': anon ? '匿名學員' : (clean_(p.name, 50) || '學員'),
    '是否匿名': anon ? 'TRUE' : 'FALSE', '提問內容': text,
    '按讚數': 0, '按讚者JSON': '[]', '講師回覆': '', '是否已解決': 'FALSE', '最後更新': now
  };
  appendRow_('Questions', obj);
  clearDashboardCache_(courseId);
  return questionToPublic_(obj, obj['學員ID']);
}

/** 提問牆：按讚附議（同一學員再按一次即取消） */
function likeQuestion_(p) {
  var courseId = req_(p.courseId, '課程ID');
  var studentId = req_(p.studentId, '學員ID');
  var qid = req_(p.questionId, '提問ID');
  var found = readRows_('Questions').filter(function (r) {
    return String(r['課程ID']) === courseId && String(r['提問ID']) === qid;
  })[0];
  if (!found) throw new Error('找不到這則提問。');
  var likers = parseJson_(found['按讚者JSON'], []);
  var idx = likers.indexOf(studentId);
  if (idx >= 0) likers.splice(idx, 1); else likers.push(studentId);
  found['按讚者JSON'] = JSON.stringify(likers);
  found['按讚數'] = likers.length;
  found['最後更新'] = nowIso_();
  updateRow_('Questions', found._row, found);
  clearDashboardCache_(courseId);
  return questionToPublic_(found, studentId);
}

/* =====================================================================
 *  6. 講師管理動作
 * ===================================================================== */

/** 驗證講師 PIN 碼 */
function requireInstructor_(p) {
  var pin = getProp_('INSTRUCTOR_PIN', '');
  if (!pin) throw new Error('後端尚未設定講師 PIN 碼（指令碼屬性 INSTRUCTOR_PIN）。');
  if (String(p.instructorPin || '') !== String(pin)) throw new Error('講師 PIN 碼錯誤。');
}

/**
 * 儀表板彙整：一次讀取所有工作表並計算統計。
 * 使用 CacheService 快取（預設 10 秒），任何寫入都會清除快取，
 * 可大幅減少多人同時開啟儀表板時的試算表讀取次數。
 */
function getDashboard_(p) {
  var courseId = clean_(p.courseId, 100);
  var cache = CacheService.getScriptCache();
  var key = cacheKey_(courseId);
  if (!toBool_(p.noCache)) {
    var hit = cache.get(key);
    if (hit) {
      var cached = JSON.parse(hit);
      cached.fromCache = true;
      return cached;
    }
  }

  var polls = byCourse_(readRows_('Polls'), courseId);
  var checks = byCourse_(readRows_('ConceptChecks'), courseId);
  var surveys = byCourse_(readRows_('Surveys'), courseId);
  var subs = byCourse_(readRows_('Submissions'), courseId);
  var qs = byCourse_(readRows_('Questions'), courseId);

  // 參與人數：所有活動中出現過的不重複學員ID
  var people = {};
  [polls, checks, surveys, subs].forEach(function (list) {
    list.forEach(function (r) { if (r['學員ID']) people[String(r['學員ID'])] = true; });
  });
  qs.forEach(function (r) { if (r['學員ID']) people[String(r['學員ID'])] = true; });

  // 投票分布
  var pollStats = {};
  polls.forEach(function (r) {
    var pid = String(r['投票ID']);
    pollStats[pid] = pollStats[pid] || { total: 0, counts: {} };
    pollStats[pid].total++;
    var oid = String(r['選項ID']);
    pollStats[pid].counts[oid] = (pollStats[pid].counts[oid] || 0) + 1;
  });

  // 概念檢核：各題答對率與錯誤選項分布
  var checkStats = {};
  var correctTotal = 0;
  checks.forEach(function (r) {
    var qid = String(r['題目ID']);
    checkStats[qid] = checkStats[qid] || { total: 0, correct: 0, wrongOptions: {}, text: String(r['題目文字'] || '') };
    checkStats[qid].total++;
    if (toBool_(r['是否答對'])) { checkStats[qid].correct++; correctTotal++; }
    else {
      var oid = normalizeOptionKey_(r['作答選項']);
      checkStats[qid].wrongOptions[oid] = (checkStats[qid].wrongOptions[oid] || 0) + 1;
    }
  });

  // 理解度
  var dist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  var sum = 0;
  var surveyList = surveys.map(function (r) {
    var s = parseInt(r['理解度(1-5)'], 10) || 0;
    if (dist[s] !== undefined) dist[s]++;
    sum += s;
    return { name: String(r['姓名'] || ''), unit: String(r['單位/組別'] || ''), score: s,
             comment: String(r['回饋文字'] || ''), time: String(r['時間戳記'] || '') };
  });

  var result = {
    kpi: {
      participants: Object.keys(people).length,
      avgUnderstanding: surveys.length ? Math.round(sum / surveys.length * 100) / 100 : null,
      surveyCount: surveys.length,
      avgCheckAccuracy: checks.length ? Math.round(correctTotal / checks.length * 1000) / 10 : null,
      checkAnswers: checks.length,
      submissions: subs.length,
      pendingSubmissions: subs.filter(function (r) { return String(r['狀態']) === 'pending'; }).length,
      pendingQuestions: qs.filter(function (r) { return !String(r['講師回覆'] || '') && !toBool_(r['是否已解決']); }).length
    },
    polls: pollStats,
    checks: checkStats,
    understanding: { distribution: dist, responses: surveyList },
    submissions: subs.map(submissionToPublic_),
    questions: qs.map(function (r) { return questionToPublic_(r, ''); }),
    generatedAt: nowIso_(),
    fromCache: false
  };

  try {
    var ttl = parseInt(getProp_('CACHE_TTL_SEC', CONFIG.DEFAULT_CACHE_TTL_SEC), 10) || CONFIG.DEFAULT_CACHE_TTL_SEC;
    var json = JSON.stringify(result);
    if (json.length < 95000) cache.put(key, json, Math.min(Math.max(ttl, 1), 21600));
  } catch (e) { /* 快取失敗不影響回應 */ }
  return result;
}

/** 講師批改實作：status = revise（建議修正）或 passed（已通過） */
function reviewSubmission_(p) {
  var courseId = req_(p.courseId, '課程ID');
  var studentId = req_(p.studentId, '學員ID');
  var taskId = clean_(p.taskId, 50) || 'task-1';
  var status = String(p.status || '');
  if (['revise', 'passed', 'pending'].indexOf(status) < 0) throw new Error('狀態只能是 revise、passed 或 pending。');
  var found = readRows_('Submissions').filter(function (r) {
    return String(r['課程ID']) === courseId && String(r['學員ID']) === studentId && String(r['任務ID']) === taskId;
  })[0];
  if (!found) throw new Error('找不到這筆實作繳交。');
  found['狀態'] = status;
  found['講師回饋'] = clean_(p.feedback, 2000);
  found['最後更新'] = nowIso_();
  updateRow_('Submissions', found._row, found);
  clearDashboardCache_(courseId);
  return submissionToPublic_(found);
}

/** 講師回覆提問 */
function replyQuestion_(p) {
  var courseId = req_(p.courseId, '課程ID');
  var qid = req_(p.questionId, '提問ID');
  var found = readRows_('Questions').filter(function (r) {
    return String(r['課程ID']) === courseId && String(r['提問ID']) === qid;
  })[0];
  if (!found) throw new Error('找不到這則提問。');
  found['講師回覆'] = clean_(p.reply, 2000);
  if (p.resolved !== undefined) found['是否已解決'] = toBool_(p.resolved) ? 'TRUE' : 'FALSE';
  found['最後更新'] = nowIso_();
  updateRow_('Questions', found._row, found);
  clearDashboardCache_(courseId);
  return questionToPublic_(found, '');
}

/** 講師標記提問已解決／取消 */
function resolveQuestion_(p) {
  var courseId = req_(p.courseId, '課程ID');
  var qid = req_(p.questionId, '提問ID');
  var found = readRows_('Questions').filter(function (r) {
    return String(r['課程ID']) === courseId && String(r['提問ID']) === qid;
  })[0];
  if (!found) throw new Error('找不到這則提問。');
  found['是否已解決'] = toBool_(p.resolved) ? 'TRUE' : 'FALSE';
  found['最後更新'] = nowIso_();
  updateRow_('Questions', found._row, found);
  clearDashboardCache_(courseId);
  return questionToPublic_(found, '');
}

/* =====================================================================
 *  7. 生成式 AI 教學診斷（Gemini）
 * ---------------------------------------------------------------------
 *  API Key 只存在指令碼屬性，前端永遠不會取得金鑰。
 * ===================================================================== */
function aiDiagnose_(p) {
  var apiKey = getProp_('GEMINI_API_KEY', '');
  if (!apiKey) throw new Error('尚未設定 GEMINI_API_KEY，無法使用 AI 診斷。可先參考儀表板的統計數據。');
  var model = getProp_('GEMINI_MODEL', CONFIG.DEFAULT_GEMINI_MODEL);
  var courseId = clean_(p.courseId, 100);

  // 取得最新彙整資料（不使用快取，確保診斷依據最新）
  var dash = getDashboard_({ courseId: courseId, noCache: true });
  var summary = {
    課程: clean_(p.courseTitle, 200),
    統計: dash.kpi,
    投票分布: dash.polls,
    概念檢核各題: dash.checks,
    題目對照: p.questionMap || {},
    理解度分布: dash.understanding.distribution,
    學員回饋文字: dash.understanding.responses.map(function (r) { return r.score + '分：' + r.comment; }).filter(function (s) { return s.length > 3; }).slice(0, 60),
    實作繳交摘要: dash.submissions.map(function (s) { return { 狀態: s.status, 修訂次數: s.revision, 說明: String(s.content || '').slice(0, 200) }; }).slice(0, 60),
    提問: dash.questions.map(function (q) { return q.text; }).slice(0, 60)
  };

  var prompt = [
    '你是一位協助教師進行形成性評量的教學顧問。以下是一堂課的即時學習資料（JSON）。',
    '請用繁體中文、以 Markdown 條列方式回答，包含三個段落：',
    '1. 作答摘要：整體參與與理解情形。',
    '2. 學習困難診斷：指出概念盲點、常見錯誤與可能原因。',
    '3. 教學策略建議：給出接下來 5～10 分鐘可立即採用的具體做法。',
    '請根據資料推論，不要捏造資料中沒有的數字。',
    '',
    JSON.stringify(summary)
  ].join('\n');

  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
  var res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-goog-api-key': apiKey },
    payload: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }] }),
    muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  var body = parseJson_(res.getContentText(), {});
  if (code !== 200) {
    var msg = body && body.error && body.error.message ? body.error.message : ('HTTP ' + code);
    throw new Error('AI 服務回應錯誤：' + msg);
  }
  var text = '';
  try {
    text = body.candidates[0].content.parts.map(function (x) { return x.text || ''; }).join('');
  } catch (e) { text = ''; }
  if (!text) throw new Error('AI 沒有回傳內容，請稍後再試。');
  return { text: text, model: model, generatedAt: nowIso_() };
}

/* =====================================================================
 *  8. 工具函式
 * ===================================================================== */
function nowIso_() { return new Date().toISOString(); }

function clean_(v, maxLen) {
  if (v === null || v === undefined) return '';
  var s = String(v).trim();
  return maxLen ? s.slice(0, maxLen) : s;
}

function req_(v, label) {
  var s = clean_(v, 200);
  if (!s) throw new Error('缺少必要欄位：' + label);
  return s;
}

function toBool_(v) {
  if (v === true) return true;
  var s = String(v).toUpperCase();
  return s === 'TRUE' || s === '1' || s === 'YES';
}

function parseJson_(s, fallback) {
  try { return s ? JSON.parse(s) : fallback; } catch (e) { return fallback; }
}

/** 將單選或多選作答整理成穩定鍵值，方便統計常見錯誤組合 */
function normalizeOptionKey_(v) {
  var parts = String(v || '').split(/[,|，、\s]+/).map(function (x) { return String(x).trim(); }).filter(function (x) { return !!x; });
  parts.sort();
  return parts.join(',') || String(v || '');
}

/** 避免學員輸入以 = + - @ 開頭時被試算表當成公式執行 */
function safeCell_(v) {
  if (typeof v === 'string' && /^[=+\-@]/.test(v)) return "'" + v;
  return v;
}

function submissionToPublic_(r) {
  return {
    studentId: String(r['學員ID'] || ''),
    name: String(r['姓名'] || ''),
    unit: String(r['單位/組別'] || ''),
    taskId: String(r['任務ID'] || 'task-1'),
    link: String(r['作品連結'] || ''),
    content: String(r['文字說明'] || ''),
    revision: parseInt(r['修訂次數'], 10) || 1,
    status: String(r['狀態'] || 'pending'),
    feedback: String(r['講師回饋'] || ''),
    createdAt: String(r['時間戳記'] || ''),
    updatedAt: String(r['最後更新'] || ''),
    history: parseJson_(r['修訂歷程JSON'], [])
  };
}

function questionToPublic_(r, studentId) {
  var likers = parseJson_(r['按讚者JSON'], []);
  return {
    id: String(r['提問ID'] || ''),
    name: String(r['顯示名稱'] || '學員'),
    anonymous: toBool_(r['是否匿名']),
    text: String(r['提問內容'] || ''),
    likes: parseInt(r['按讚數'], 10) || 0,
    likedByMe: !!studentId && likers.indexOf(studentId) >= 0,
    reply: String(r['講師回覆'] || ''),
    resolved: toBool_(r['是否已解決']),
    createdAt: String(r['時間戳記'] || ''),
    updatedAt: String(r['最後更新'] || '')
  };
}
