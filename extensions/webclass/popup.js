/* global chrome */
const button = document.getElementById("import");
const status = document.getElementById("status");
const destination = document.getElementById("destination");
button.addEventListener("click", async () => {
  button.disabled = true;
  destination.disabled = true;
  status.textContent = "教材一覧を確認しています…";
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error("Tab unavailable");
    const response = await chrome.runtime.sendMessage({
      type: "START_IMPORT",
      tabId: tab.id,
      destination: destination.value,
    });
    if (response?.ok) {
      window.close();
      return;
    }
    status.textContent = response?.error ?? "教材を取得できませんでした。";
  } catch {
    status.textContent = "WebClassの課題実施状況一覧または教材一覧を開いて再試行してください。";
  } finally {
    button.disabled = false;
    destination.disabled = false;
  }
});
