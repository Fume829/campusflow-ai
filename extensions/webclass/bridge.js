/* global chrome */
// The web app explicitly requests data. No auto-save or cross-origin messages.
(() => {
  if (!["https://campusflow-ai-snowy.vercel.app", "http://localhost:3000"].includes(location.origin)) return;
  window.addEventListener("message", async (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const message = event.data;
    if (message?.type !== "CAMPUSFLOW_WEBCLASS_REQUEST_V1" || typeof message.requestId !== "string" || message.requestId.length > 100) return;
    let result;
    try {
      result = await chrome.runtime.sendMessage({ type: "READ_IMPORT" });
    } catch {
      result = { error: "拡張機能を再読み込みし、WebClassからやり直してください。" };
    }
    window.postMessage({
      type: "CAMPUSFLOW_WEBCLASS_RESPONSE_V1",
      requestId: message.requestId,
      result,
    }, location.origin);
  });
})();
