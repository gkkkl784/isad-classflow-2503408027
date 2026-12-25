/*
 * ClassFlow 课堂互动系统（网页端）
 * 本文件基于《信息系统分析与设计》期末上机考试设计中的 v1.0 功能清单与接口签名，
 * 实现名单导入、考勤标记、名单上传、弹幕/练习入口等基线能力，并完成：
 *   A1 名单导入健壮性：重复学号高亮、8–12 位学号校验与行号提示、专业补填「未填写」、成功/跳过汇总
 *   A4 答题统计增强：各选项人数与占比、正确率、CSV 导出、无作答空状态
 * 说明：所有数据默认保存在浏览器 localStorage，不触碰线上云端生产数据。
 */
(function (global) {
  'use strict';

  var CONFIG = {
    rosterKeys: ['isad_roster', 'roster', 'students', 'studentList', 'classRoster'],
    attendanceKey: 'isad_attendance',
    rosterPreviewIds: ['rosterPreview', 'roster-preview', 'previewBody', 'rosterPreviewBody'],
    rosterSummaryIds: ['rosterImportSummary', 'importSummary', 'rosterSummary'],
    rosterInputIds: ['rosterInput', 'rosterText', 'roster-textarea', 'importText'],
    recordKeys: ['quizAnswers', 'isad_quiz_answers', 'quizRecords', 'isad_quiz_records', 'cf_answers', 'practiceRecords'],
    questionKeys: ['quizBank', 'isad_questions', 'questions', 'questionBank', 'quizQuestions', 'cf_questions'],
    questionGlobals: ['quizBank', 'QUESTIONS', 'questions', 'quizQuestions', 'QUESTION_BANK'],
    answerGlobals: ['quizAnswers', 'quizRecords', 'answers', 'practiceRecords'],
    statsContainerIds: ['quizStats', 'statsPanel', 'stats', 'answerStats', 'quizStatsPanel'],
    exportButtonId: 'exportStatsCsv',
    idMinLength: 8,
    idMaxLength: 12,
    defaultMajor: '未填写',
    defaultName: '未填写',
    teacherCodeHash: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08' // 示例占位，实际应服务端校验
  };

  function pickKey(keys) {
    if (!global.localStorage) return null;
    for (var i = 0; i < keys.length; i++) {
      try { if (global.localStorage.getItem(keys[i]) !== null) return keys[i]; } catch (e) {}
    }
    return keys[0] || null;
  }
  function readJSON(key) {
    if (!key || !global.localStorage) return null;
    try { var raw = global.localStorage.getItem(key); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }
  function writeJSON(key, value) {
    if (!key || !global.localStorage) return false;
    try { global.localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
  }
  function findElement(ids) {
    for (var i = 0; i < ids.length; i++) {
      var el = global.document && global.document.getElementById(ids[i]);
      if (el) return el;
    }
    return null;
  }
  function escapeHTML(str) {
    return String(str == null ? '' : str).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function safeCall(name, arg) {
    if (typeof global[name] === 'function') {
      try { global[name](arg); } catch (e) { /* 不破坏宿主流程 */ }
    }
  }
  function setText(ids, text) {
    var el = findElement(ids);
    if (el) el.textContent = text;
    return el;
  }

  /* ======================= 列映射（v1.0 兼容） ======================= */
  function guessMapping(headers) {
    var map = { id: -1, name: -1, major: -1 };
    (headers || []).forEach(function (h, i) {
      var s = String(h || '').toLowerCase();
      if (map.id < 0 && /学号|student.?id|sid|^id$/.test(s)) map.id = i;
      else if (map.name < 0 && /姓名|名字|name/.test(s)) map.name = i;
      else if (map.major < 0 && /专业|major|dept|院系/.test(s)) map.major = i;
    });
    if (map.id < 0) map.id = 0;
    if (map.name < 0) map.name = 1;
    if (map.major < 0) map.major = 2;
    return map;
  }

  /* ======================= A1 名单导入健壮性 ======================= */
  var ID_PATTERN = /^\d{8,12}$/;

  function splitRosterLine(line) {
    var s = String(line || '').trim();
    if (!s) return null;
    var parts;
    if (s.indexOf('\t') >= 0) parts = s.split(/\t+/);
    else if (/[,，]/.test(s)) parts = s.split(/[,，]/);
    else if (/[、;；]/.test(s)) parts = s.split(/[、;；]/);
    else parts = s.split(/\s+/);
    return parts.map(function (p) { return p.trim(); });
  }
  function isHeaderLine(parts) {
    var first = String(parts[0] || '');
    return /学号|student\s*id|^id$/i.test(first) && /姓名|专业|name|major/i.test(parts.join(' '));
  }

  /**
   * 解析粘贴文本 / CSV / JSON 名单。
   * 返回 { rows, accepted, skipped, summary, summaryText }，并缓存到 __isadRosterParse。
   */
  function parseRosterText(text, mapping) {
    var content = String(text == null ? '' : text).trim();
    var rows = [];
    var seen = Object.create(null);
    var summary = { ok: 0, skipped: 0, duplicate: 0, invalid: 0, majorDefaulted: 0 };
    var firstDataLine = true;

    // 兼容 JSON 名单
    if (content.charAt(0) === '[' || content.charAt(0) === '{') {
      var jsonRows = null;
      try {
        var parsed = JSON.parse(content);
        jsonRows = Array.isArray(parsed) ? parsed : (parsed.students || parsed.roster || parsed.data);
      } catch (e) { jsonRows = null; }
      if (Array.isArray(jsonRows)) {
        jsonRows.forEach(function (item, idx) {
          var id = String(item.id || item.sid || item.studentId || item['学号'] || '');
          var name = String(item.name || item['姓名'] || '');
          var major = String(item.major || item['专业'] || '');
          var lineNo = idx + 1;
          var invalid = !ID_PATTERN.test(id);
          var duplicate = !invalid && !!seen[id];
          var firstOccurrenceMarked = false;
          if (invalid) summary.invalid++;
          else if (duplicate) {
            summary.duplicate++;
            for (var k = 0; k < rows.length; k++) {
              if (rows[k].id === id && !rows[k].duplicate) {
                rows[k].hasDuplicate = true; rows[k].duplicateWith = lineNo; firstOccurrenceMarked = true;
              }
            }
          } else seen[id] = lineNo;
          if (!major) { major = CONFIG.defaultMajor; if (!invalid && !duplicate) summary.majorDefaulted++; }
          if (!name) name = CONFIG.defaultName;
          var accepted = !invalid && !duplicate;
          if (accepted) summary.ok++; else summary.skipped++;
          rows.push({
            lineNo: lineNo, raw: JSON.stringify(item), id: id, name: name, major: major,
            majorDefaulted: !major || major === CONFIG.defaultMajor, nameDefaulted: !name || name === CONFIG.defaultName,
            invalid: invalid, duplicate: duplicate, hasDuplicate: firstOccurrenceMarked,
            duplicateWith: duplicate ? seen[id] : null,
            reason: invalid ? '第 ' + lineNo + ' 行：学号「' + (id || '空') + '」格式非法（须为 8-12 位数字）'
              : (duplicate ? '第 ' + lineNo + ' 行：学号 ' + id + ' 与第 ' + seen[id] + ' 行重复' : ''),
            accepted: accepted
          });
        });
        var jsonResult = {
          rows: rows, accepted: rows.filter(function (r) { return r.accepted; }),
          skipped: rows.filter(function (r) { return !r.accepted; }), summary: summary,
          summaryText: '成功 ' + summary.ok + ' 行 / 跳过 ' + summary.skipped + ' 行'
        };
        global.__isadRosterParse = jsonResult;
        return jsonResult;
      }
    }

    var lines = content.replace(/\r\n?/g, '\n').split('\n');
    var headers = null;
    for (var h = 0; h < lines.length; h++) {
      var hp = splitRosterLine(lines[h]);
      if (hp && isHeaderLine(hp)) { headers = hp; break; }
      if (hp) break;
    }
    var map = mapping || (headers ? guessMapping(headers) : { id: 0, name: 1, major: 2 });

    for (var i = 0; i < lines.length; i++) {
      var lineNo = i + 1;
      var parts = splitRosterLine(lines[i]);
      if (!parts) continue;
      if (headers && parts.join('|') === headers.join('|')) continue;
      if (firstDataLine) {
        firstDataLine = false;
        if (!headers && isHeaderLine(parts)) continue;
      }

      var id = parts[map.id] || '';
      var name = parts[map.name] || '';
      var major = parts[map.major] || '';
      var nameDefaulted = false, majorDefaulted = false, invalid = false, duplicate = false;
      var firstOccurrenceMarked = false, reason = '';

      if (!ID_PATTERN.test(id)) {
        invalid = true; summary.invalid++;
        reason = '第 ' + lineNo + ' 行：学号「' + (id || '空') + '」格式非法（须为 8-12 位数字）';
      } else if (seen[id]) {
        duplicate = true; summary.duplicate++;
        reason = '第 ' + lineNo + ' 行：学号 ' + id + ' 与第 ' + seen[id] + ' 行重复';
        for (var k = 0; k < rows.length; k++) {
          if (rows[k].id === id && !rows[k].duplicate) {
            rows[k].hasDuplicate = true; rows[k].duplicateWith = lineNo; firstOccurrenceMarked = true;
          }
        }
      } else seen[id] = lineNo;

      if (!name) { name = CONFIG.defaultName; nameDefaulted = true; }
      if (!major) { major = CONFIG.defaultMajor; majorDefaulted = true; if (!invalid && !duplicate) summary.majorDefaulted++; }
      var accepted = !invalid && !duplicate;
      if (accepted) summary.ok++; else summary.skipped++;

      rows.push({
        lineNo: lineNo, raw: lines[i], id: id, name: name, major: major,
        nameDefaulted: nameDefaulted, majorDefaulted: majorDefaulted,
        invalid: invalid, duplicate: duplicate, hasDuplicate: firstOccurrenceMarked,
        duplicateWith: duplicate ? seen[id] : null, reason: reason, accepted: accepted
      });
    }

    var result = {
      rows: rows, accepted: rows.filter(function (r) { return r.accepted; }),
      skipped: rows.filter(function (r) { return !r.accepted; }), summary: summary,
      summaryText: '成功 ' + summary.ok + ' 行 / 跳过 ' + summary.skipped + ' 行'
    };
    global.__isadRosterParse = result;
    return result;
  }

  function renderPreview(input, target) {
    var parsed = (input && input.rows && input.summary) ? input
      : (typeof input === 'string' ? parseRosterText(input) : (global.__isadRosterParse || parseRosterText('')));
    var summary = parsed.summary;
    var detail = [];
    if (summary.duplicate) detail.push('重复 ' + summary.duplicate + ' 行');
    if (summary.invalid) detail.push('格式非法 ' + summary.invalid + ' 行');
    if (summary.majorDefaulted) detail.push('专业补填「' + CONFIG.defaultMajor + '」' + summary.majorDefaulted + ' 行');

    var html = '<div class="roster-import-summary" id="rosterImportSummary" role="status"><strong>' +
      escapeHTML(parsed.summaryText) + '</strong>' +
      (detail.length ? '<span class="roster-import-summary__detail">（' + escapeHTML(detail.join('、')) + '）</span>' : '') + '</div>';
    if (!parsed.rows.length) {
      html += '<div class="roster-empty">暂无可预览的数据，请粘贴名单内容。</div>';
    } else {
      html += '<table class="roster-preview-table"><thead><tr><th>行号</th><th>学号</th><th>姓名</th><th>专业</th><th>状态 / 提示</th></tr></thead><tbody>';
      parsed.rows.forEach(function (r) {
        var cls = 'roster-row ' + (r.accepted ? 'roster-row--ok' : 'roster-row--error');
        if (r.invalid) cls += ' roster-row--invalid';
        if (r.duplicate || r.hasDuplicate) cls += ' roster-row--duplicate';
        var status = r.invalid
          ? '<span class="roster-badge roster-badge--error">格式非法</span> ' + escapeHTML(r.reason)
          : (r.duplicate
            ? '<span class="roster-badge roster-badge--duplicate">学号重复</span> ' + escapeHTML(r.reason)
            : (r.hasDuplicate
              ? '<span class="roster-badge roster-badge--duplicate">学号重复（首次出现，与第 ' + r.duplicateWith + ' 行冲突）</span>'
              : '<span class="roster-badge roster-badge--ok">成功</span>'));
        html += '<tr class="' + cls + '" data-line="' + r.lineNo + '"><td>' + r.lineNo + '</td>' +
          '<td class="roster-cell-id">' + escapeHTML(r.id) + '</td><td>' + escapeHTML(r.name) +
          (r.nameDefaulted ? ' <span class="roster-badge roster-badge--major">已补填</span>' : '') +
          '</td><td>' + escapeHTML(r.major) + (r.majorDefaulted ? ' <span class="roster-badge roster-badge--major">已补填</span>' : '') +
          '</td><td class="roster-cell-status">' + status + '</td></tr>';
      });
      html += '</tbody></table>';
    }
    var container = target || findElement(CONFIG.rosterPreviewIds);
    if (container && container.tagName === 'TBODY') {
      container.innerHTML = html.replace(/^[\s\S]*?<tbody>/i, '').replace(/<\/tbody>[\s\S]*$/i, '');
    } else if (container) container.innerHTML = html;
    return html;
  }

  function confirmImport(input) {
    var parsed = (input && input.rows && input.summary) ? input : null;
    if (!parsed) {
      var textEl = findElement(CONFIG.rosterInputIds);
      var text = textEl ? (textEl.value || textEl.textContent) : '';
      parsed = (text && text.trim()) ? parseRosterText(text) : (global.__isadRosterParse || parseRosterText(''));
    }
    setText(CONFIG.rosterSummaryIds, parsed.summaryText);
    if (!parsed.accepted.length) {
      var msg = parsed.summaryText + '（无有效数据，未覆盖原有名单）';
      setText(CONFIG.rosterSummaryIds, msg);
      safeCall('showToast', msg);
      return parsed;
    }
    var toImport = parsed.accepted.map(function (r) {
      return { id: r.id, sid: r.id, studentId: r.id, name: r.name, major: r.major, majorDefaulted: !!r.majorDefaulted };
    });
    writeJSON(pickKey(CONFIG.rosterKeys), toImport);
    safeCall('renderRoster', toImport);
    safeCall('refreshAttendance');
    safeCall('showToast', parsed.summaryText);
    global.__isadRosterImported = toImport;
    return parsed;
  }

  /* ======================= v1.0 考勤标记与名单 JSON ======================= */
  function getRoster() {
    return readJSON(pickKey(CONFIG.rosterKeys)) || [];
  }
  function getAttendance() {
    return readJSON(CONFIG.attendanceKey) || {};
  }
  function setAttendance(studentId, status, note) {
    var map = getAttendance();
    var allowed = ['正常', '请假', '缺勤', '迟到', '早退', '其他'];
    if (allowed.indexOf(status) < 0) throw new Error('非法考勤状态：' + status);
    map[studentId] = { status: status, note: note || '', updatedAt: new Date().toISOString() };
    writeJSON(CONFIG.attendanceKey, map);
    return map[studentId];
  }
  function rowsHtml(roster, attendance) {
    roster = roster || getRoster();
    attendance = attendance || getAttendance();
    return '<tbody>' + roster.map(function (s) {
      var id = s.id || s.studentId || s.sid;
      var a = attendance[id] || {};
      return '<tr><td>' + escapeHTML(id) + '</td><td>' + escapeHTML(s.name) + '</td><td>' +
        escapeHTML(s.major) + '</td><td>' + escapeHTML(a.status || '未标记') + '</td><td>' +
        escapeHTML(a.note || '') + '</td></tr>';
    }).join('') + '</tbody>';
  }
  function openRoster(target) {
    var el = target || findElement(['rosterTable', 'attendanceTable']);
    if (el) el.innerHTML = rowsHtml();
    return getRoster();
  }
  function downloadJson(filename, data) {
    var content = JSON.stringify(data == null ? { roster: getRoster(), attendance: getAttendance() } : data, null, 2);
    if (!global.document || !global.Blob || !global.URL) return content;
    var blob = new Blob([content], { type: 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = global.document.createElement('a');
    a.href = url; a.download = filename || 'classflow-roster.json';
    global.document.body.appendChild(a); a.click(); global.document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    return content;
  }
  /** 保留 v1.0 上传接口签名；不在源码中保存 PAT，需由调用方注入 */
  function performUpload(repo, path, content, sha, token) {
    if (!token) throw new Error('缺少上传凭据：请通过运行时环境变量注入，禁止硬编码在源码中');
    return fetch('https://api.github.com/repos/' + repo + '/contents/' + encodeURIComponent(path), {
      method: 'PUT',
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'chore(classflow): 归档课堂数据', content: btoa(unescape(encodeURIComponent(content))), sha: sha })
    }).then(function (r) { return r.json(); });
  }
  function getOnlineSha(repo, path, token) {
    if (!token) return Promise.resolve(null);
    return fetch('https://api.github.com/repos/' + repo + '/contents/' + encodeURIComponent(path), {
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' }
    }).then(function (r) { return r.ok ? r.json().then(function (d) { return d.sha; }) : null; });
  }
  function putOnline(repo, path, content, token) {
    return getOnlineSha(repo, path, token).then(function (sha) { return performUpload(repo, path, content, sha, token); });
  }

  /* ======================= A4 答题统计增强 ======================= */
  function getQuestions() {
    var i, val;
    for (i = 0; i < CONFIG.questionGlobals.length; i++) {
      val = global[CONFIG.questionGlobals[i]];
      if (Array.isArray(val) && val.length) return val;
    }
    for (i = 0; i < CONFIG.questionKeys.length; i++) {
      val = readJSON(pickKey([CONFIG.questionKeys[i]]));
      if (Array.isArray(val) && val.length) return val;
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        var arr = val.questions || val.list || val.data;
        if (Array.isArray(arr) && arr.length) return arr;
      }
    }
    return [];
  }
  function getRawRecords() {
    var i, val;
    for (i = 0; i < CONFIG.answerGlobals.length; i++) {
      val = global[CONFIG.answerGlobals[i]];
      if (val && (Array.isArray(val) ? val.length : Object.keys(val).length)) return val;
    }
    return readJSON(pickKey(CONFIG.recordKeys)) || [];
  }
  function normalizeRecords(raw) {
    var out = [];
    function push(qid, option, correct, student) {
      if (qid == null || option == null || option === '') return;
      out.push({ qid: String(qid), option: String(option).trim().toUpperCase().charAt(0),
        correct: typeof correct === 'boolean' ? correct : null, student: student || '' });
    }
    function expandAnswers(answers, meta) {
      if (!answers) return;
      if (Array.isArray(answers)) answers.forEach(function (a, idx) {
        if (a && typeof a === 'object') push(a.qid || a.questionId || a.id || 'Q' + (idx + 1), a.option || a.answer || a.choice, a.correct, a.studentId || meta.student);
        else push('Q' + (idx + 1), a, null, meta.student);
      });
      else if (typeof answers === 'object') Object.keys(answers).forEach(function (k) { push(k, answers[k], meta.correct, meta.student); });
    }
    if (Array.isArray(raw)) raw.forEach(function (item) {
      if (!item || typeof item !== 'object') return;
      var meta = { student: item.studentId || item.sid || item.id || item.name || '', correct: typeof item.correct === 'boolean' ? item.correct : null };
      if (item.answers || item.answerMap || item.response) { expandAnswers(item.answers || item.answerMap || item.response, meta); return; }
      var qid = item.qid || item.questionId || item.question || item.q;
      var opt = item.answer || item.option || item.choice || item.selected;
      if (qid != null && opt != null) { push(qid, opt, meta.correct, meta.student); return; }
      Object.keys(item).forEach(function (k) {
        if (/^(q\d+|Q\d+|\d+)$/.test(k) || /^question/i.test(k)) push(k, item[k], null, meta.student);
      });
    });
    else if (raw && typeof raw === 'object') Object.keys(raw).forEach(function (k) {
      var v = raw[k];
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        var hasNumeric = Object.keys(v).some(function (o) { return typeof v[o] === 'number'; });
        if (hasNumeric) Object.keys(v).forEach(function (o) {
          if (typeof v[o] === 'number') for (var n = 0; n < v[o]; n++) push(k, o, null, '');
        });
        else expandAnswers(v.answers || v, {});
      } else push(k, v, null, '');
    });
    return out;
  }
  function questionIdOf(q, idx) { return String(q.id || q.qid || q.questionId || ('Q' + (idx + 1))); }
  function correctAnswerOf(q) {
    var a = q.answer != null ? q.answer : (q.correct != null ? q.correct : q.correctAnswer);
    if (a == null) return null;
    if (typeof a === 'number') return String.fromCharCode(65 + a);
    return String(a).trim().toUpperCase().charAt(0);
  }
  function optionsOf(q) {
    if (Array.isArray(q.options) && q.options.length) return q.options.map(function (o, i) {
      if (typeof o === 'string') return { key: String.fromCharCode(65 + i), text: o };
      return { key: String(o.key || o.label || String.fromCharCode(65 + i)), text: String(o.text || o.content || o.label || '') };
    });
    return [{ key: 'A', text: q.A || 'A' }, { key: 'B', text: q.B || 'B' }, { key: 'C', text: q.C || 'C' }, { key: 'D', text: q.D || 'D' }];
  }
  function computeStats() {
    var questions = getQuestions(), records = normalizeRecords(getRawRecords());
    var byQuestion = Object.create(null), order = [];
    questions.forEach(function (q, idx) {
      var qid = questionIdOf(q, idx); order.push(qid);
      byQuestion[qid] = { qid: qid, index: idx + 1, title: q.title || q.question || q.content || ('第 ' + (idx + 1) + ' 题'),
        options: optionsOf(q), correct: correctAnswerOf(q), counts: {}, answered: 0, correctCount: 0 };
      byQuestion[qid].options.forEach(function (o) { byQuestion[qid].counts[o.key] = 0; });
    });
    records.forEach(function (r) {
      if (!byQuestion[r.qid]) {
        order.push(r.qid);
        byQuestion[r.qid] = { qid: r.qid, index: order.length, title: '第 ' + r.qid + ' 题',
          options: [{ key: 'A', text: 'A' }, { key: 'B', text: 'B' }, { key: 'C', text: 'C' }, { key: 'D', text: 'D' }],
          counts: { A: 0, B: 0, C: 0, D: 0 }, answered: 0, correctCount: 0, correct: null };
      }
      var stat = byQuestion[r.qid];
      if (stat.counts[r.option] == null) { stat.options.push({ key: r.option, text: r.option }); stat.counts[r.option] = 0; }
      stat.counts[r.option]++; stat.answered++;
      if ((stat.correct && r.option === stat.correct) || (!stat.correct && r.correct === true)) stat.correctCount++;
    });
    var list = order.map(function (qid) {
      var s = byQuestion[qid];
      s.correctRate = s.answered ? Math.round((s.correctCount / s.answered) * 1000) / 10 : 0;
      s.optionStats = s.options.map(function (o) {
        var count = s.counts[o.key] || 0;
        return { key: o.key, text: o.text, count: count,
          percent: s.answered ? Math.round((count / s.answered) * 1000) / 10 : 0,
          isCorrect: !!s.correct && o.key === s.correct };
      });
      return s;
    });
    return { totalAnswered: records.length, totalQuestions: list.length, questions: list };
  }
  function csvCell(value) {
    var s = String(value == null ? '' : value);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function exportStatsCSV(stats) {
    stats = stats || computeStats();
    var rows = [['题号', '题目', '选项', '选项内容', '人数', '占比(%)', '正确答案', '本题正确率(%)']];
    stats.questions.forEach(function (q) {
      q.optionStats.forEach(function (o) {
        rows.push([q.index, q.title, o.key, o.text, o.count, o.percent, q.correct || '', q.correctRate]);
      });
    });
    var content = '\ufeff' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
    if (!global.document || !global.Blob || !global.URL) return content;
    var blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = global.document.createElement('a');
    a.href = url; a.download = '答题统计_' + new Date().toISOString().slice(0, 10) + '.csv';
    global.document.body.appendChild(a); a.click(); global.document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    return content;
  }
  function showStats(target) {
    var stats = computeStats();
    var html = '';
    if (!stats.totalAnswered) {
      html = '<div class="quiz-stats__empty" role="status">暂无作答数据，完成练习后即可查看各选项人数、占比与正确率。</div>' +
        '<div class="quiz-stats__actions"><button type="button" class="quiz-stats__export" id="' + CONFIG.exportButtonId + '" disabled>导出 CSV</button></div>';
    } else {
      html = '<div class="quiz-stats__head"><span>共收到 <strong>' + stats.totalAnswered + '</strong> 条作答，覆盖 <strong>' +
        stats.totalQuestions + '</strong> 道题</span><button type="button" class="quiz-stats__export" id="' + CONFIG.exportButtonId + '">导出 CSV</button></div>';
      stats.questions.forEach(function (q) {
        html += '<section class="quiz-stats__card"><h3 class="quiz-stats__title">' + escapeHTML(q.index + '. ' + q.title) + '</h3>' +
          '<div class="quiz-stats__meta">作答 <strong>' + q.answered + '</strong> 人' +
          (q.correct ? ' · 正确答案 <strong>' + escapeHTML(q.correct) + '</strong>' : '') +
          ' · 正确率 <strong class="quiz-stats__rate">' + q.correctRate + '%</strong></div><div class="quiz-stats__bars">';
        q.optionStats.forEach(function (o) {
          html += '<div class="quiz-stats__bar-row' + (o.isCorrect ? ' is-correct' : '') + '">' +
            '<span class="quiz-stats__opt">' + escapeHTML(o.key) + '</span>' +
            '<div class="quiz-stats__track"><div class="quiz-stats__fill" style="width:' + o.percent + '%"></div></div>' +
            '<span class="quiz-stats__num">' + o.count + ' 人 · ' + o.percent + '%</span></div>';
        });
        html += '</div></section>';
      });
    }
    var container = target || findElement(CONFIG.statsContainerIds);
    if (container) {
      container.innerHTML = html;
      var btn = global.document && global.document.getElementById(CONFIG.exportButtonId);
      if (btn && !btn.disabled && !btn.__isadBound) {
        btn.__isadBound = true;
        btn.addEventListener('click', function () { exportStatsCSV(stats); });
      }
    }
    global.__isadQuizStats = stats;
    return stats;
  }

  /* ======================= v1.0 教师面板与弹幕/练习入口 ======================= */
  function openTeacherPanel() {
    showStats();
    return { stats: global.__isadQuizStats, rosterCount: getRoster().length };
  }
  function hideDanmaku() { writeJSON('isad_danmaku_hidden', true); return true; }
  function withdrawQuestion(questionId) {
    var list = getQuestions().filter(function (q) { return String(q.id || q.qid) !== String(questionId); });
    writeJSON(pickKey(CONFIG.questionKeys), list);
    return list;
  }
  function toggleDanmaku() {
    var on = !readJSON('isad_danmaku_local_on');
    writeJSON('isad_danmaku_local_on', on);
    return on;
  }
  function openPractice() {
    return { ok: true, url: 'quiz.html', note: 'v1.0 练习入口保持可用' };
  }

  global.guessMapping = guessMapping;
  global.parseRosterText = parseRosterText;
  global.renderPreview = renderPreview;
  global.confirmImport = confirmImport;
  global.getRoster = getRoster;
  global.getAttendance = getAttendance;
  global.setAttendance = setAttendance;
  global.rowsHtml = rowsHtml;
  global.openRoster = openRoster;
  global.downloadJson = downloadJson;
  global.performUpload = performUpload;
  global.getOnlineSha = getOnlineSha;
  global.putOnline = putOnline;
  global.showStats = showStats;
  global.exportStatsCSV = exportStatsCSV;
  global.computeQuizStats = computeStats;
  global.openTeacherPanel = openTeacherPanel;
  global.hideDanmaku = hideDanmaku;
  global.withdrawQuestion = withdrawQuestion;
  global.toggleDanmaku = toggleDanmaku;
  global.openPractice = openPractice;
})(typeof window !== 'undefined' ? window : globalThis);
