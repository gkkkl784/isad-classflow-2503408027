# 变更日志（CHANGELOG）

## [1.1.0] - 2026-12-25

### 新增 / 改进
- `classflow.js`：实现 **A1 名单导入健壮性**——`parseRosterText()` 支持粘贴文本 / CSV / JSON 与 `guessMapping()` 列映射，校验学号 8–12 位数字、检测重复学号并标注首次出现行、专业为空填「未填写」；`renderPreview()` 高亮非法/重复行并标注补填；`confirmImport()` 只导入有效行并输出「成功 N 行 / 跳过 M 行」，全部非法时不覆盖原名单。
- `classflow.js`：实现 **A4 答题统计增强**——`showStats()` 逐题统计各选项人数与占比、正确率，正确选项绿色高亮；`exportStatsCSV()` 导出带 UTF-8 BOM 的 CSV；无作答时显示空状态而非报错。
- `classflow.js`：保留 v1.0 基线接口 `openRoster()`、`rowsHtml()`、`setAttendance()`、`downloadJson()`、`performUpload()`、`getOnlineSha()`、`putOnline()`、`hideDanmaku()`、`withdrawQuestion()`、`toggleDanmaku()`、`openPractice()`。
- `classflow-cloud.js`：本地 mock 基线，保留 v1.0 八个云端方法与 `startLiveSync()` / `stopLiveSync()`，不触碰线上生产数据。
- `index.html` / `style.css`：演示与验收页面及样式。
- `05-实施成果/`：修改后源文件与关键实现说明。

### 改动原因
- 解决考试设计 1.1 中「重复学号、非法学号、专业字段缺失缺少校验与反馈」「统计维度单一」两项已知问题，对应任务 A 的 A1 与 A4。

### 验证命令与结果
```
node --check classflow.js        # 通过
node --check classflow-cloud.js  # 通过
```
- A1 样例（7 条数据行，含重复 2、非法 1、专业空 2）：输出「成功 4 行 / 跳过 3 行」，导入 4 行，预览含 `roster-row--invalid`、`roster-row--duplicate`、`roster-badge--major` 高亮。
- A4 空作答：显示空状态；5 人作答样例：Q1 正确率 60%、Q2 正确率 80%；CSV 含 BOM、共 9 行。
- 回归：名单导入、考勤标记、名单 JSON 下载、弹幕开关、练习入口均保持可用。

### 过程化课堂数据留存说明
- 路径：`data/classflow-roster-YYYYMMDD.json`（名单与考勤）、`data/classflow-stats-YYYYMMDD.csv`（答题统计）
- 格式：UTF-8 文本（JSON / CSV，CSV 带 BOM），字段口径见 `04-详细设计.md`
- 提交频率：每节课结束后由教师手动生成并通过 `downloadJson()` / `exportStatsCSV()` 导出，随当日课堂 commit 入仓
- 隐私边界：演示样例均为虚构学号；真实名单入仓前须对学号做脱敏或限定仓库访问权限
