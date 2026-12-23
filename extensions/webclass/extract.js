// Runs only on the tab the user explicitly chooses. Never navigate or read cookies, submissions or scores.
(() => {
  const text = (element) => (element?.innerText ?? "").trim();
  // The dashboard is rendered in a same-origin iframe on the WebClass home page.
  const dashboardPath = "/webclass/ip_mods.php/plugin/score_summary_table/dashboard";
  const dashboardError = (message) => ({ error: message });
  const dashboardDoc = (() => {
    if (!document.location || !document.location.pathname.startsWith("/webclass/")) return null;
    if (document.location.pathname === dashboardPath) return document;
    const frame = document.querySelector("iframe#ip-iframe");
    if (!frame || frame.getAttribute("src")?.split("?")[0] !== dashboardPath) return null;
    const doc = frame.contentDocument;
    if (!doc || doc.location?.origin !== document.location.origin || doc.location.pathname !== dashboardPath) {
      return false;
    }
    return doc;
  })();
  if (dashboardDoc === false) return dashboardError("課題実施状況一覧が読み込まれるまで待ってから再実行してください。");

  if (dashboardDoc) {
    const main = dashboardDoc.querySelector("main[role='main']");
    if (!main || text(main.querySelector("h1")) !== "課題実施状況一覧") {
      return dashboardError("課題実施状況一覧を読み込めませんでした。");
    }
    const courses = new Map();
    let completedCount = 0;
    let totalRows = 0;
    let tableCount = 0;
    const links = [...main.querySelectorAll('a[target="course"][href]')];
    for (const link of links) {
      // The observed course header contains the link; its parent contains the adjacent table.
      const idMatch = /^\/webclass\/course\.php\/([A-Za-z0-9_-]{1,100})\/login$/.exec(link.getAttribute("href") || "");
      if (!idMatch) return dashboardError("コースリンクの形式が変わっています。");
      const courseId = idMatch[1];
      const courseName = text(link).replace(/^[»›>\s]+/, "").replace(/\s*[（(]\d{10,}[）)]\s*$/, "").trim();
      if (!courseName || courseName.length > 300) return dashboardError("コース名を特定できませんでした。");
      const block = link.parentElement?.parentElement;
      if (!block) return dashboardError("コースの一覧構造が変わっています。");
      const tables = [...block.querySelectorAll("table")];
      // Empty courses have an explicit message, not a table.
      if (tables.length === 0) {
        if (text(block).includes("登録されている教材がありません")) continue;
        return dashboardError("課題の表がまだ読み込まれていないか、形式が変わっています。");
      }
      if (tables.length !== 1) return dashboardError("課題の表を一意に特定できませんでした。");
      const rows = [...tables[0].rows];
      const headers = [...(rows[0]?.cells || [])].map(text);
      const titleIndex = headers.findIndex((h) => h === "教材");
      const dueIndex = headers.findIndex((h) => h === "締切");
      const executionIndex = headers.findIndex((h) => h === "実施日");
      const stateIndex = headers.findIndex((h) => h.startsWith("状態"));
      if ([titleIndex, dueIndex, executionIndex, stateIndex].some((i) => i < 0)) {
        return dashboardError("課題の表の列名が変わっています。");
      }
      if (courses.has(courseId)) return dashboardError("同じコースの表が複数あります。表示条件を確認してください。");
      tableCount++;
      const items = [];
      for (const row of rows.slice(1)) {
        if (!row.getClientRects().length) continue; // respect the user's visible filter
        totalRows++;
        if (totalRows > 1000) return dashboardError("表示中の教材が1000件を超えています。年度や表示条件を絞ってください。");
        const cells = row.cells;
        if (cells.length !== headers.length) return dashboardError("課題の行の形式が変わっています。");
        const title = text(cells[titleIndex]);
        const due = text(cells[dueIndex]);
        const state = text(cells[stateIndex]);
        const execution = text(cells[executionIndex]);
        if (!title || title.length > 300 || due.length > 100) return dashboardError("課題名または締切の形式が不正です。");
        if (["合格", "回答済み", "提出済み"].includes(state)) {
          completedCount++;
          continue;
        }
        // Only a categorical hint is transferred; the actual execution time and score are never sent.
        const dashboardState = state === "不合格" ? "failed" :
          execution && !/^[-–—－ー]+$/.test(execution) ? "attempted" :
          ["未実施", "未回答", "未提出"].includes(state) ? "unanswered" : "unknown";
        items.push({ title, type: "課題実施状況", availability: "", dashboardDue: due, dashboardState });
      }
      courses.set(courseId, { courseId, courseName, items });
    }
    if (!tableCount || courses.size > 100) return dashboardError("対象の課題表が見つからないか、コース数が多すぎます。");
    return { source: "dashboard", courses: [...courses.values()], completedCount };
  }

  const course = text(document.querySelector(".course-name"));
  const names = [...document.querySelectorAll(".cm-contentsList_contentName")];
  if (!course || !names.length) {
    return { error: "WebClassの授業内の教材一覧を開いてから実行してください。" };
  }
  if (names.length > 200) return { error: "教材が200件を超えています。取り込み対象を確認してください。" };

  const suffix = course.match(/\s*[（(]?(\d{10,})[）)]?\s*$/);
  const courseName = (suffix ? course.slice(0, suffix.index) : course).trim();
  const courseId = suffix?.[1] ?? "";
  const knownType = /^(?:レポート|自習|試験|一問一答|アンケート|資料|掲示板)(?:\s*[（(][^（）()]*[）)])?$/;
  const items = [];
  for (const name of names) {
    const card = name.closest(".cl-contentsList_content");
    const title = text(name).replace(/^New\s*\n\s*/i, "").trim();
    if (!card || !title) return { error: "教材一覧の形式を読み取れませんでした。" };
    // Some installations display type as a separate line rather than a dedicated element.
    const typeNode = card.querySelector(".cm-contentsList_contentType");
    const cardText = text(card);
    const nameText = text(name);
    const titlePosition = cardText.indexOf(nameText);
    const detailsText = titlePosition < 0 ? cardText : cardText.slice(titlePosition + nameText.length);
    const lines = detailsText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const type = text(typeNode) || lines.find((line) => knownType.test(line)) || "種類不明";
    const row = [...card.querySelectorAll(".cm-contentsList_contentDetailListItem")].find(
      (element) => text(element.querySelector(".cm-contentsList_contentDetailListItemLabel")).replace(/[:：]$/, "").trim() === "利用可能期間",
    );
    const availabilityLine = lines.findIndex((line) => /^利用可能期間(?:[:：]|\s|$)/.test(line));
    const fallbackAvailability = availabilityLine < 0 ? "" :
      lines[availabilityLine].replace(/^利用可能期間[:：]?\s*/, "") ||
      (/^\d{4}\//.test(lines[availabilityLine + 1] || "") ? lines[availabilityLine + 1] : "");
    const availability = text(row?.querySelector(".cm-contentsList_contentDetailListItemData")) || fallbackAvailability;
    items.push({ title, type, availability });
  }
  if (!courseName || courseName.length > 300 || items.some((item) => item.title.length > 300 || item.type.length > 100 || item.availability.length > 300)) {
    return { error: "教材の情報が長すぎるか、授業名を特定できませんでした。" };
  }
  return { courseId, courseName, items };
})()
