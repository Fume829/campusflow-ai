import { validateWebClassPayload, type WebClassImportPayload } from "./webclass-import";

export function readWebClassExtension(signal: AbortSignal): Promise<WebClassImportPayload> {
  return new Promise((resolve, reject) => {
    const requestId = crypto.randomUUID();
    const cleanup = () => {
      window.clearTimeout(timer);
      window.clearInterval(retry);
      window.removeEventListener("message", onMessage);
      signal.removeEventListener("abort", onAbort);
    };
    const fail = (message: string) => { cleanup(); reject(new Error(message)); };
    const onAbort = () => fail("取り込みを中断しました。");
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin ||
        event.data?.type !== "CAMPUSFLOW_WEBCLASS_RESPONSE_V1" || event.data.requestId !== requestId) return;
      try {
        if (typeof event.data.result?.error === "string") return fail(event.data.result.error);
        const data = validateWebClassPayload(event.data.result?.payload);
        cleanup();
        resolve(data);
      } catch {
        fail("拡張機能のデータ形式が正しくありません。");
      }
    };
    const send = () => window.postMessage({ type: "CAMPUSFLOW_WEBCLASS_REQUEST_V1", requestId }, window.location.origin);
    // Hydration can finish before the document_idle content script is installed.
    const retry = window.setInterval(send, 250);
    const timer = window.setTimeout(() => fail("拡張機能から応答がありません。拡張機能を読み込み、WebClassから開いたタブで再試行してください。"), 4000);
    window.addEventListener("message", onMessage);
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) return onAbort();
    send();
  });
}
