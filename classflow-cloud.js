/*
 * ClassFlow 云端互动接口（本地 mock 基线）
 * 保留 v1.0 的 8 个云端方法与 startLiveSync / stopLiveSync 签名，使用 localStorage
 * 模拟 cf_danmaku / cf_questions / cf_answers 三表，便于离线演示与回归测试。
 * 注意：考试期间禁止写入云端生产数据，因此本文件默认不访问任何线上数据库。
 */
(function (global) {
  'use strict';

  var TABLES = {
    danmaku: 'cf_danmaku',
    questions: 'cf_questions',
    answers: 'cf_answers'
  };
  var POLL_INTERVAL = 2000;
  var timer = null;
  var lastSeenId = 0;
  var failCount = 0;
  var degraded = false;

  function table(key) {
    try { return JSON.parse(global.localStorage.getItem(key) || '[]'); } catch (e) { return []; }
  }
  function saveTable(key, rows) {
    global.localStorage.setItem(key, JSON.stringify(rows));
    return rows;
  }
  function nextId(rows) {
    return rows.reduce(function (m, r) { return Math.max(m, Number(r.id) || 0); }, 0) + 1;
  }
  function notify(kind, payload) {
    if (typeof global.dispatchEvent === 'function' && global.Event) {
      global.dispatchEvent(new global.CustomEvent('classflow:' + kind, { detail: payload }));
    }
  }

  function sendDanmaku(text, user) {
    var rows = table(TABLES.danmaku);
    var row = { id: nextId(rows), text: String(text || ''), user: user || '匿名', at: Date.now() };
    rows.push(row); saveTable(TABLES.danmaku, rows);
    notify('danmaku', row);
    return Promise.resolve(row);
  }
  function fetchDanmaku(sinceId) {
    var since = Number(sinceId) || 0;
    var rows = table(TABLES.danmaku).filter(function (r) { return Number(r.id) > since; });
    if (rows.length) lastSeenId = Math.max(lastSeenId, rows[rows.length - 1].id);
    return Promise.resolve(rows);
  }
  function hideDanmaku(id) {
    var rows = table(TABLES.danmaku);
    var target = rows.find(function (r) { return String(r.id) === String(id); });
    if (target) target.hidden = true;
    saveTable(TABLES.danmaku, rows);
    return Promise.resolve(target || null);
  }
  function publishQuestion(question) {
    var rows = table(TABLES.questions);
    var row = Object.assign({ id: nextId(rows), at: Date.now() }, question || {});
    rows.push(row); saveTable(TABLES.questions, rows);
    notify('question', row);
    return Promise.resolve(row);
  }
  function fetchQuestions(sinceId) {
    var since = Number(sinceId) || 0;
    return Promise.resolve(table(TABLES.questions).filter(function (r) { return Number(r.id) > since; }));
  }
  function withdrawQuestion(id) {
    var rows = table(TABLES.questions).filter(function (r) { return String(r.id) !== String(id); });
    saveTable(TABLES.questions, rows);
    return Promise.resolve({ withdrawn: String(id) });
  }
  function submitAnswer(questionId, option, studentId) {
    var rows = table(TABLES.answers);
    var row = { id: nextId(rows), questionId: String(questionId), option: String(option), studentId: studentId || '', at: Date.now() };
    rows.push(row); saveTable(TABLES.answers, rows);
    notify('answer', row);
    return Promise.resolve(row);
  }
  function fetchAnswers(sinceId) {
    var since = Number(sinceId) || 0;
    return Promise.resolve(table(TABLES.answers).filter(function (r) { return Number(r.id) > since; }));
  }

  function poll() {
    return fetchDanmaku(lastSeenId).then(function (rows) {
      failCount = 0;
      degraded = false;
      if (rows.length) notify('sync', { danmaku: rows });
      return rows;
    }).catch(function () {
      failCount++;
      if (failCount >= 3 && !degraded) {
        degraded = true;
        stopLiveSync();
        notify('degraded', { message: '连接连续失败，已停止轮询；请检查本地存储或网络后重试' });
      }
      return [];
    });
  }

  function startLiveSync() {
    if (timer) return; // 避免定时器叠加
    degraded = false;
    poll();
    timer = setInterval(poll, POLL_INTERVAL);
    if (typeof global.document !== 'undefined') {
      global.document.addEventListener('visibilitychange', function () {
        if (!global.document.hidden) poll(); // 窗口重新可见时补拉一次
      });
    }
  }
  function stopLiveSync() {
    if (timer) { clearInterval(timer); timer = null; }
  }

  global.ClassFlowCloud = {
    sendDanmaku: sendDanmaku, fetchDanmaku: fetchDanmaku, hideDanmaku: hideDanmaku,
    publishQuestion: publishQuestion, fetchQuestions: fetchQuestions, withdrawQuestion: withdrawQuestion,
    submitAnswer: submitAnswer, fetchAnswers: fetchAnswers,
    startLiveSync: startLiveSync, stopLiveSync: stopLiveSync, poll: poll
  };
  global.sendDanmaku = sendDanmaku;
  global.fetchDanmaku = fetchDanmaku;
  global.hideDanmaku = hideDanmaku;
  global.publishQuestion = publishQuestion;
  global.fetchQuestions = fetchQuestions;
  global.withdrawQuestion = withdrawQuestion;
  global.submitAnswer = submitAnswer;
  global.fetchAnswers = fetchAnswers;
  global.startLiveSync = startLiveSync;
  global.stopLiveSync = stopLiveSync;
})(typeof window !== 'undefined' ? window : globalThis);
