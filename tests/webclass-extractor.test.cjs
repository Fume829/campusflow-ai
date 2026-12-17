const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const code = readFileSync("extensions/webclass/extract.js", "utf8");
const node = (innerText) => ({ innerText });
const makeName = (title, type, availability, noCard = false) => {
  const row = { querySelector: (selector) => selector.endsWith("Label") ? node("利用可能期間") : node(availability) };
  const card = {
    innerText: [title, type, availability].join("\n"),
    querySelector: () => null,
    querySelectorAll: () => availability ? [row] : [],
  };
  return { ...node(title), closest: () => noCard ? null : card };
};

const run = (course, names) => JSON.parse(JSON.stringify(vm.runInNewContext(code, {
  document: { querySelector: () => course ? node(course) : null, querySelectorAll: () => names },
})));

test("extracts visible names including non-link / future or expired items without reading hrefs", () => {
  const result = run("サンプル授業 123456789012", [
    makeName("New\n第4章 小テスト", "自習", "2026/10/01 10:00 - 2026/10/10 23:59"),
    makeName("資料", "資料", ""),
    makeName("種類未対応", "成績", ""),
  ]);
  assert.equal(result.courseName, "サンプル授業");
  assert.equal(result.courseId, "123456789012");
  assert.deepEqual(result.items, [
    { title: "第4章 小テスト", type: "自習", availability: "2026/10/01 10:00 - 2026/10/10 23:59" },
    { title: "資料", type: "資料", availability: "" },
    { title: "種類未対応", type: "種類不明", availability: "" },
  ]);
});

test("fails safely on missing course, missing card or too many items", () => {
  assert.ok(run("", []).error);
  assert.ok(run("授業", []).error);
  assert.ok(run("授業", [makeName("テスト", "自習", "", true)]).error);
  assert.ok(run("授業", Array(201).fill(makeName("課題", "自習", ""))).error);
});
