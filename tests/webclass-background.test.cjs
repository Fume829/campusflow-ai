const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { readFileSync } = require("node:fs");
const code = readFileSync("extensions/webclass/background.js", "utf8");

function setup() {
  const data = new Map();
  let handler, onRemoved;
  const calls = [];
  const chrome = {
    runtime: { id: "test", getURL: (p) => "chrome-extension://test/" + p, onMessage: { addListener: (fn) => { handler = fn; } } },
    scripting: { executeScript: async () => [{ result: { courseId: "1", courseName: "授業", items: [] } }] },
    tabs: {
      create: async (opts) => { calls.push(["create", opts.url]); return {id: 7}; },
      update: async (id, opts) => { calls.push(["update", id, opts.url, data.has("webclass:7")]); },
      remove: async () => {},
      onRemoved: { addListener: (fn) => { onRemoved = fn; } },
    },
    storage: { session: {
      set: async (entries) => { for (const [k, v] of Object.entries(entries)) data.set(k, v); },
      get: async (k) => ({ [k]: data.get(k) }),
      remove: async (k) => { data.delete(k); },
    }},
  };
  vm.runInNewContext(code, { chrome, URL, Date });
  const send = (message, sender) => new Promise((resolve) => {
    if (!handler(message, { id: "test", ...sender }, resolve)) resolve(null);
  });
  return { data, send, onRemoved, calls };
}
const popup = { url: "chrome-extension://test/popup.html" };
const campus = (id = 7) => ({ url: "http://localhost:3000/", frameId: 0, tab: { id } });

test("captures only from popup and stores metadata before opening destination", async () => {
  const { send, calls } = setup();
  const message = { type: "START_IMPORT", tabId: 2, destination: "development" };
  assert.equal(await send(message, campus()), null);
  assert.equal((await send(message, popup)).ok, true);
  assert.deepEqual(calls, [["create", "about:blank"], ["update", 7, "http://localhost:3000/?webclass=1", true]]);
  assert.equal((await send({ type: "READ_IMPORT" }, campus())).payload.courseName, "授業");
});

test("restricts read to matching tab, origin and top frame; expires and clears on close", async () => {
  const { send, data, onRemoved } = setup();
  await send({ type: "START_IMPORT", tabId: 2, destination: "development" }, popup);
  for (const sender of [campus(8), { ...campus(), url: "https://example.com" }, { ...campus(), frameId: 1 },
    { ...campus(), url: "https://campusflow-ai-snowy.vercel.app" }]) {
    assert.ok((await send({ type: "READ_IMPORT" }, sender)).error);
  }
  data.get("webclass:7").expiresAt = Date.now() - 1;
  assert.ok((await send({ type: "READ_IMPORT" }, campus())).error);
  assert.equal(data.has("webclass:7"), false);
  await send({ type: "START_IMPORT", tabId: 2, destination: "development" }, popup);
  onRemoved(7);
  assert.equal(data.has("webclass:7"), false);
});
