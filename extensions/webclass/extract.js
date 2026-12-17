// Runs only on the tab the user explicitly chooses. Read visible list metadata, not links, cookies or forms.
(() => {
  const text = (element) => (element?.innerText ?? "").trim();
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
