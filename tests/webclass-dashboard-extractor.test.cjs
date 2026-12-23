const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const code = readFileSync("extensions/webclass/extract.js", "utf8");
const { validateWebClassPayload, getWebClassDeadline } = require("../.webclass-test-build/app/lib/webclass-import.js");

const path = "/webclass/ip_mods.php/plugin/score_summary_table/dashboard";
const origin = "https://school.example";
const node = (innerText) => ({ innerText });
const avoidReadingScore = { get innerText() { throw new Error("score must not be read"); } };
function row(title, due, execution, state, visible = true) {
  return { cells: [node(title), node(due), node(execution), avoidReadingScore, node(state)],
    getClientRects: () => visible ? [{}] : [] };
}
const header = ["教材", "締切", "実施日", "最高点", "状態"].map(node);
function course(id, name, rows, headers = header) {
  const block = { querySelectorAll: () => [{ rows: [{ cells: headers }, ...rows] }] };
  return { innerText: `» ${name}(${id})`, getAttribute: () => `/webclass/course.php/${id}/login`,
    parentElement: { parentElement: block } };
}
function dashboard(links) {
  return { location: { origin, pathname: path }, querySelector: () => ({
    querySelector: () => node("課題実施状況一覧"),
    querySelectorAll: () => links,
  }) };
}
function run(doc, iframe = true) {
  const document = iframe ? {
    location: { origin, pathname: "/webclass/" },
    querySelector: () => ({ contentDocument: doc, getAttribute: () => path }),
  } : doc;
  return JSON.parse(JSON.stringify(vm.runInNewContext(code, { document })));
}

test("reads the observed iframe course/table layout and transfers only review metadata", () => {
  const due = "2026-12-27 23:59";
  const result = run(dashboard([
    course("123456789012", "科目A", [
      row("第8章小テスト", due, "-", "未実施"),
      row("提出済み演習", due, "2026-12-22 12:00", "回答済み"),
      row("実施済みか不明", due, "2026-12-22 12:00", "-"),
      row("非表示行", due, "-", "未回答", false),
      row("再試験", due, "2026-12-22 12:00", "不合格"),
    ]),
    course("123456789013", "科目B", [row("課題1", due, "-", "-")]),
  ]));
  assert.equal(result.source, "dashboard");
  assert.equal(result.completedCount, 1);
  assert.deepEqual(result.courses.map(c => [c.courseName, c.items.map(i => [i.title, i.dashboardState])]), [
    ["科目A", [["第8章小テスト", "unanswered"], ["実施済みか不明", "attempted"], ["再試験", "failed"]]],
    ["科目B", [["課題1", "unknown"]]],
  ]);
  assert.equal(result.courses[0].items[0].dashboardDue, due);
  assert.doesNotMatch(JSON.stringify(result), /2026-12-22|提出済み演習|非表示行|最高点/);
  assert.deepEqual(validateWebClassPayload(result), result);
  assert.equal(getWebClassDeadline(result.courses[0].items[0], new Date("2026-12-23T00:00:00Z")).suggestedDue, "2026-12-27T23:59");
});

test("recognizes a direct dashboard and rejects missing, unrelated or changed frame/table structures", () => {
  const valid = course("123456789012", "科目A", [row("演習", "-", "-", "-")]);
  assert.equal(run(dashboard([valid]), false).source, "dashboard");
  assert.ok(run(null).error);
  assert.ok(run({ ...dashboard([valid]), location: { origin: "https://other.example", pathname: path } }).error);
  assert.ok(run(dashboard([course("123456789012", "科目A", [], ["教材", "成績"].map(node))])).error);
  assert.ok(run(dashboard([valid, valid])).error);
  assert.ok(run(dashboard([])).error);
});

test("empty course sections are skipped; row limits fail without silently truncating", () => {
  const empty = {
    innerText: "空の科目", getAttribute: () => "/webclass/course.php/empty/login",
    parentElement: { parentElement: { innerText: "登録されている教材がありません", querySelectorAll: () => [] } },
  };
  assert.equal(run(dashboard([empty, course("1", "科目A", [row("課題", "-", "-", "-")])])).courses.length, 1);
  assert.ok(run(dashboard([course("1", "科目A", Array(1001).fill(row("課題", "-", "-", "-")))] )).error);
});
