const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const { readWebClassExtension } = require("../.webclass-test-build/app/lib/webclass-extension.js");

function mockWindow() {
  const listeners = new Set();
  const window = {
    location: {origin: "http://localhost:3000"},
    setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener: (type, fn) => { if (type === "message") listeners.add(fn); },
    removeEventListener: (type, fn) => { if (type === "message") listeners.delete(fn); },
    postMessage: (data, origin) => queueMicrotask(() => {
      for (const fn of [...listeners]) fn({ source: window, origin, data });
    }),
  };
  return { window, listeners };
}

test("page and content script communicate with correlated requests; data is validated again", async () => {
  const { window, listeners } = mockWindow();
  const previous = global.window;
  global.window = window;
  const data = {courseName: "架空の授業", courseId: "1", items: [{title:"課題",type:"自習",availability:""}]};
  let payload = data;
  const chrome = { runtime: { sendMessage: async () => ({payload}) } };
  try {
    vm.runInNewContext(readFileSync("extensions/webclass/bridge.js", "utf8"), { window, location: window.location, chrome });
    assert.deepEqual(await readWebClassExtension(new AbortController().signal), data);
    assert.equal(listeners.size, 1); // only the bridge remains
    payload = { courseName: "不正" };
    await assert.rejects(readWebClassExtension(new AbortController().signal), /データ形式/);
    assert.equal(listeners.size, 1);
  } finally { global.window = previous; }
});

test("cancellation cleans up listeners and late content script gets retry", async () => {
  const { window, listeners } = mockWindow();
  const previous = global.window;
  global.window = window;
  const controller = new AbortController();
  try {
    const canceled = readWebClassExtension(controller.signal);
    controller.abort();
    await assert.rejects(canceled, /中断/);
    assert.equal(listeners.size, 0);
    const pending = readWebClassExtension(new AbortController().signal);
    await new Promise((resolve) => setTimeout(resolve, 30));
    const data = {courseName:"授業",courseId:"",items:[]};
    vm.runInNewContext(readFileSync("extensions/webclass/bridge.js","utf8"), {
      window, location: window.location, chrome: {runtime: {sendMessage: async () => ({payload:data})}},
    });
    assert.deepEqual(await pending,data);
    assert.equal(listeners.size,1);
  } finally { global.window = previous; }
});
