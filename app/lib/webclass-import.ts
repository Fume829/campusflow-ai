import { tokyoLocalDateTimeToIso } from "./assignments";

export type WebClassItem = {
  title: string;
  type: string;
  availability: string;
  dashboardDue?: string;
  dashboardState?: DashboardState;
};

export type DashboardState = "unanswered" | "failed" | "attempted" | "unknown";

export type WebClassImportData = {
  courseId: string;
  courseName: string;
  items: WebClassItem[];
};

export type WebClassDashboardImportData = {
  source: "dashboard";
  courses: WebClassImportData[];
  completedCount: number;
};

export type WebClassImportPayload = WebClassImportData | WebClassDashboardImportData;

export function isDashboardImport(data: WebClassImportPayload): data is WebClassDashboardImportData {
  return "source" in data && data.source === "dashboard";
}

export const assignmentTypes = ["レポート", "自習", "試験", "一問一答"] as const;

// Include unfamiliar types for explicit review rather than silently losing assignments.
export function isWebClassAssignment(item: WebClassItem): boolean {
  return !/^(資料|掲示板)(?:$|\s*[（(])/.test(item.type.trim());
}

export function extractWebClassAssignments(data: WebClassImportData): WebClassItem[] {
  return data.items.filter(isWebClassAssignment);
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown, limit: number, required = true): string {
  if (typeof value !== "string" || value.length > limit || (required && !value.trim())) {
    throw new Error("WebClassのデータ形式が正しくありません。");
  }
  return value.trim();
}

export function validateWebClassImport(data: unknown): WebClassImportData {
  if (!record(data) || !Array.isArray(data.items) || data.items.length > 200) {
    throw new Error("教材データは200件以内で取り込んでください。");
  }
  return {
    courseId: readString(data.courseId, 100, false),
    courseName: readString(data.courseName, 300),
    items: data.items.map((item: unknown) => {
      if (!record(item)) throw new Error("教材データが正しくありません。");
      return {
        title: readString(item.title, 300),
        type: readString(item.type, 100),
        availability: readString(item.availability, 300, false),
      };
    }),
  };
}

export function parseWebClassImport(jsonText: string): WebClassImportData {
  if (jsonText.length > 400_000) throw new Error("データが大きすぎます。");
  return validateWebClassImport(JSON.parse(jsonText));
}

// Dashboard batches use a separate envelope. Legacy single-course JSON remains unchanged.
export function validateWebClassPayload(data: unknown): WebClassImportPayload {
  if (!record(data) || data.source !== "dashboard") return validateWebClassImport(data);
  if (!Array.isArray(data.courses) || data.courses.length < 1 || data.courses.length > 100 ||
      typeof data.completedCount !== "number" || !Number.isInteger(data.completedCount) || data.completedCount < 0) {
    throw new Error("課題実施状況の形式が正しくありません。");
  }
  let total = data.completedCount;
  const ids = new Set<string>();
  const courses = data.courses.map((course: unknown): WebClassImportData => {
    if (!record(course) || !Array.isArray(course.items) || course.items.length > 1000) {
      throw new Error("コースデータの形式が正しくありません。");
    }
    total += course.items.length;
    if (total > 1000) throw new Error("教材データは1000件以内で取り込んでください。");
    const courseId = readString(course.courseId, 100);
    if (ids.has(courseId)) throw new Error("コースが重複しています。");
    ids.add(courseId);
    return {
      courseId,
      courseName: readString(course.courseName, 300),
      items: course.items.map((item: unknown) => {
        if (!record(item) || !["unanswered", "failed", "attempted", "unknown"].includes(String(item.dashboardState)) ||
            typeof item.dashboardState !== "string") {
          throw new Error("課題の状態が正しくありません。");
        }
        return {
          title: readString(item.title, 300),
          type: "課題実施状況",
          availability: "",
          dashboardDue: readString(item.dashboardDue, 100, false),
          dashboardState: item.dashboardState as DashboardState,
        };
      }),
    };
  });
  return { source: "dashboard", courses, completedCount: data.completedCount };
}

export function getImportCourses(data: WebClassImportPayload): WebClassImportData[] {
  return isDashboardImport(data) ? data.courses : [data];
}

export type WebClassDeadline = {
  suggestedDue: string;
  needsReview: boolean;
  reason: string;
};

// The end of the availability window is a suggestion, never a verified submission deadline.
export function getWebClassDeadline(item: WebClassItem, now = new Date()): WebClassDeadline {
  if (item.dashboardState) {
    const raw = (item.dashboardDue ?? "").normalize("NFKC").trim();
    const match = /^(\d{4})[-/](\d{2})[-/](\d{2})\s+(\d{2}):(\d{2})$/.exec(raw);
    const suggestedDue = match ? `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}` : "";
    const iso = suggestedDue && tokyoLocalDateTimeToIso(suggestedDue);
    if (!iso) return { suggestedDue: "", needsReview: true, reason: "締切が不明・形式未対応" };
    const reason = Date.parse(iso) <= now.getTime() ? "締切を過ぎています" :
      item.dashboardState === "attempted" ? "実施日あり・提出状況を確認" :
      item.dashboardState === "failed" ? "不合格・再実施の要否を確認" :
      item.dashboardState === "unknown" ? "提出状況を確認" :
      /授業内|講義内|授業中|講義中|出席|当日|アンケート|調査|申請|申込/.test(item.title) ||
        !/課題|演習|レポート|宿題|小テスト|試験|テスト|問題/.test(item.title) ? "提出が必要か要確認" : "";
    return { suggestedDue, needsReview: Boolean(reason), reason };
  }
  const value = item.availability.normalize("NFKC").trim();
  const match = /^(\d{4})\/(\d{2})\/(\d{2})\s+(\d{2}):(\d{2})\s*[-–—〜~]\s*(\d{4})\/(\d{2})\/(\d{2})\s+(\d{2}):(\d{2})$/.exec(value);
  if (!match) return { suggestedDue: "", needsReview: true, reason: "利用期間が不明・形式未対応" };
  const start = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}`;
  const end = `${match[6]}-${match[7]}-${match[8]}T${match[9]}:${match[10]}`;
  const startIso = tokyoLocalDateTimeToIso(start);
  const endIso = tokyoLocalDateTimeToIso(end);
  if (!startIso || !endIso || Date.parse(startIso) > Date.parse(endIso)) {
    return { suggestedDue: "", needsReview: true, reason: "利用期間が不正" };
  }
  const duration = Date.parse(endIso) - Date.parse(startIso);
  const reason =
    Date.parse(endIso) <= now.getTime() ? "利用期間が終了" :
    /授業内|講義内|授業中|講義中|出席|当日/.test(item.title) || start.slice(0, 10) === end.slice(0, 10) ? "授業内提出の可能性" :
    duration > 35 * 86400000 ? "利用期間が長い" :
    !assignmentTypes.some((type) => item.type.startsWith(type)) ? "提出が必要か要確認" : "";
  return { suggestedDue: end, needsReview: Boolean(reason), reason };
}

// Preserve the existing title/subject deduplication rule, including imported duplicates in a batch.
export function webClassAssignmentKey(subject: string, title: string): string {
  // The dashboard includes curriculum suffixes that the single-course view can omit.
  const normalizedSubject = subject.trim().normalize("NFC").replace(/\s*[（(]\d{4}カリ[〜～~][）)]$/, "").trim();
  return JSON.stringify([normalizedSubject, title.trim().normalize("NFC")]);
}
