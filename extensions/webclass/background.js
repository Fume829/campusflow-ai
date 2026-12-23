/* global chrome */
const destinations = {
  production: "https://campusflow-ai-snowy.vercel.app",
  development: "http://localhost:3000",
};
const ttlMs = 15 * 60 * 1000;
const keyFor = (tabId) => `webclass:${tabId}`;

async function startImport(message) {
  const origin = destinations[message.destination];
  if (typeof origin !== "string" || !Number.isInteger(message.tabId)) throw new Error("Invalid destination");

  const [result] = await chrome.scripting.executeScript({
    target: { tabId: message.tabId },
    files: ["extract.js"],
  });
  const payload = result?.result;
  if (!payload || payload.error) return { error: payload?.error ?? "教材一覧を読み取れませんでした。" };

  // Store before navigating, so that a fast-loading dashboard cannot miss the data.
  const tab = await chrome.tabs.create({ url: "about:blank", active: false });
  try {
    await chrome.storage.session.set({
      [keyFor(tab.id)]: { origin, payload, expiresAt: Date.now() + ttlMs },
    });
    await chrome.tabs.update(tab.id, { url: origin + "/?webclass=1", active: true });
    return { ok: true };
  } catch (error) {
    await chrome.storage.session.remove(keyFor(tab.id));
    await chrome.tabs.remove(tab.id).catch(() => {});
    throw error;
  }
}

async function readImport(sender) {
  if (sender.frameId !== 0 || !sender.tab?.id || !sender.url) return { error: "無効な取得元です。" };
  const origin = new URL(sender.url).origin;
  if (!Object.values(destinations).includes(origin)) return { error: "無効な取得元です。" };
  const key = keyFor(sender.tab.id);
  const pending = (await chrome.storage.session.get(key))[key];
  if (!pending || pending.origin !== origin) {
    return { error: "このタブに取り込みデータがありません。WebClassで拡張機能を実行してください。" };
  }
  if (pending.expiresAt <= Date.now()) {
    await chrome.storage.session.remove(key);
    return { error: "取り込みの有効期限が切れました。WebClassで再度実行してください。" };
  }
  return { payload: pending.payload };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !message) return false;
  let task;
  if (message.type === "START_IMPORT" && sender.url === chrome.runtime.getURL("popup.html")) {
    task = startImport(message);
  } else if (message.type === "READ_IMPORT") {
    task = readImport(sender);
  } else {
    return false;
  }
  task.then(sendResponse, () => sendResponse({ error: "取り込みに失敗しました。課題実施状況一覧または教材一覧を開いて再試行してください。" }));
  return true;
});
chrome.tabs.onRemoved.addListener((tabId) => {
  void chrome.storage.session.remove(keyFor(tabId)).catch(() => {});
});
