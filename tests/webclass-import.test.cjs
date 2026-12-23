const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  parseWebClassImport, validateWebClassImport, getWebClassDeadline,
  extractWebClassAssignments, webClassAssignmentKey,
} = require("../.webclass-test-build/app/lib/webclass-import.js");
const { createWebClassAssignmentInput } = require("../.webclass-test-build/app/lib/webclass-assignment.js");

const course = { courseId: "123456789012", courseName: "サンプル授業", items: [] };
const item = (title, type, availability) => ({ title, type, availability });
const now = new Date("2026-10-01T12:00:00+09:00");
const validRange = "2026/10/01 10:30 - 2026/10/05 23:59";

test("accepts old JSON format and excludes material and forum only", () => {
  const input = { ...course, items: [
    item("資料1", "資料", ""),
    item("質問コーナー", "掲示板", ""),
    item("レポート1", "レポート(成績非公開)", validRange),
    item("小テスト", "自習", validRange),
    item("アンケート", "アンケート", validRange),
    item("形式未確認", "種類不明", ""),
  ]};
  assert.deepEqual(extractWebClassAssignments(parseWebClassImport(JSON.stringify(input))).map(x => x.title),
    ["レポート1", "小テスト", "アンケート", "形式未確認"]);
});

test("checks malformed and oversized payloads, strips extra properties", () => {
  for (const bad of [null, [], {}, { ...course, courseName: " " },
    { ...course, items: Array(201).fill(item("課題", "試験", "")) },
    { ...course, items: [item("", "試験", "")] },
    { ...course, items: [item("課題", "試験", 123)] },
    { ...course, items: [item("x".repeat(301), "試験", "")] }]) {
    assert.throws(() => validateWebClassImport(bad));
  }
  assert.throws(() => parseWebClassImport("{broken"));
  assert.throws(() => parseWebClassImport(" ".repeat(400001)));
  assert.deepEqual(validateWebClassImport({ ...course, unexpected: true }), course);
});

test("suggests JST date for future standard tasks, including full-width separators", () => {
  for (const range of [validRange, "2026/10/01 10:30 ～ 2026/10/05 23:59"]) {
    const candidate = item("演習", "レポート", range);
    const deadline = getWebClassDeadline(candidate, now);
    assert.deepEqual(deadline, { suggestedDue: "2026-10-05T23:59", needsReview: false, reason: "" });
    assert.equal(createWebClassAssignmentInput(candidate, course.courseName, deadline.suggestedDue).dueAt,
      "2026-10-05T14:59:00.000Z");
  }
});

test("uncertain deadlines require review", () => {
  for (const candidate of [
    item("講義中の演習", "レポート", validRange),
    item("演習", "レポート", "2026/10/01 10:30 - 2026/10/01 23:59"),
    item("演習", "レポート", "2026/10/01 10:30 - 2026/12/31 23:59"),
    item("小テスト", "試験", "2026/09/01 10:30 - 2026/09/30 23:59"),
    item("アンケート", "アンケート", validRange),
    item("形式未確認", "種類不明", validRange),
  ]) {
    assert.equal(getWebClassDeadline(candidate, now).needsReview, true, candidate.title);
  }
});

test("does not invent a deadline for invalid, missing or reversed dates", () => {
  for (const range of ["", "利用期間なし", "2026/10/01 10:30 - 2026/02/30 23:59",
    "2026/10/01 10:30 - 2026/10/05 24:00", "2026/10/05 10:30 - 2026/10/01 23:59"]) {
    const candidate = item("演習", "レポート", range);
    assert.equal(getWebClassDeadline(candidate, now).suggestedDue, "");
    assert.throws(() => createWebClassAssignmentInput(candidate, course.courseName, ""));
  }
});

test("manual deadline validation and same-title deduplication", () => {
  assert.throws(() => createWebClassAssignmentInput(item("演習", "自習", ""), course.courseName, "2026-02-30T12:00"));
  assert.equal(webClassAssignmentKey(" 授業 ", " 課題 "), webClassAssignmentKey("授業", "課題"));
  assert.notEqual(webClassAssignmentKey("授業A", "課題"), webClassAssignmentKey("授業B", "課題"));
  assert.equal(webClassAssignmentKey("授業(2022カリ〜)", "課題"), webClassAssignmentKey("授業", "課題"));
  assert.notEqual(webClassAssignmentKey("授業(AJ)", "課題"), webClassAssignmentKey("授業", "課題"));
});

test("validates dashboard batches without copying scores or execution times", () => {
  const { validateWebClassPayload, getImportCourses, isDashboardImport } = require("../.webclass-test-build/app/lib/webclass-import.js");
  const data = { source: "dashboard", completedCount: 2, courses: [
    { ...course, items: [{ title: "演習", dashboardDue: "2026-10-05 23:59", dashboardState: "unanswered", score: 50, execution: "private" }] },
    { ...course, courseId: "123456789013", courseName: "科目B", items: [] },
  ] };
  const result = validateWebClassPayload(data);
  assert.equal(isDashboardImport(result), true);
  assert.equal(getImportCourses(result).length, 2);
  assert.equal(result.courses[0].items[0].dashboardState, "unanswered");
  assert.equal("score" in result.courses[0].items[0], false);
  assert.equal("execution" in result.courses[0].items[0], false);
  for (const bad of [{ ...data, completedCount: -1 }, { ...data, courses: [data.courses[0], data.courses[0]] },
    { ...data, completedCount: 1001 }, { ...data, courses: [] },
    { ...data, courses: [{ ...course, items: [{ title: "課題", dashboardDue: "x", dashboardState: "completed" }] }] }]) {
    assert.throws(() => validateWebClassPayload(bad));
  }
  assert.deepEqual(getImportCourses(validateWebClassPayload(course)), [course]);
});

test("dashboard deadline policy distinguishes explicit open work, attempts, ambiguity and past deadlines", () => {
  const base = { title: "第8章小テスト", type: "課題実施状況", availability: "", dashboardDue: "2026-10-05 23:59", dashboardState: "unanswered" };
  assert.deepEqual(getWebClassDeadline(base, now), { suggestedDue: "2026-10-05T23:59", needsReview: false, reason: "" });
  assert.equal(createWebClassAssignmentInput(base, "科目A", getWebClassDeadline(base, now).suggestedDue).dueAt, "2026-10-05T14:59:00.000Z");
  for (const state of ["attempted", "failed", "unknown"]) assert.equal(getWebClassDeadline({ ...base, dashboardState: state }, now).needsReview, true);
  assert.equal(getWebClassDeadline({ ...base, title: "アンケート" }, now).needsReview, true);
  assert.equal(getWebClassDeadline({ ...base, dashboardDue: "2026-09-30 23:59" }, now).reason, "締切を過ぎています");
  assert.equal(getWebClassDeadline({ ...base, dashboardDue: "2026-02-30 23:59" }, now).suggestedDue, "");
});
