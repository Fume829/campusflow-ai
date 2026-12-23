"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Assignment, AssignmentInput } from "../types/assignment";
import { createWebClassAssignmentInput } from "../lib/webclass-assignment";
import { readWebClassExtension } from "../lib/webclass-extension";
import {
  extractWebClassAssignments,
  getWebClassDeadline,
  getImportCourses,
  isDashboardImport,
  parseWebClassImport,
  webClassAssignmentKey,
  type WebClassImportPayload,
  type WebClassItem,
  type WebClassDeadline,
} from "../lib/webclass-import";

type Candidate = {
  item: WebClassItem;
  courseName: string;
  past: boolean;
  hint: WebClassDeadline;
  due: string;
  selected: boolean;
  duplicate: boolean;
};

type WebClassImportModalProps = {
  onClose: () => void;
  onImport: (assignments: AssignmentInput[]) => Promise<void>;
  isImporting: boolean;
  existingAssignments: Assignment[];
  submitError: string | null;
  autoRead?: boolean;
};

const inputClass = "min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:opacity-60";
const secondaryButton = "min-h-11 rounded-xl border border-slate-200 px-4 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50";

export function WebClassImportModal({
  onClose, onImport, isImporting, existingAssignments, submitError, autoRead = false,
}: WebClassImportModalProps) {
  const [jsonText, setJsonText] = useState("");
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [courseName, setCourseName] = useState("");
  const [excludedCount, setExcludedCount] = useState(0);
  const [dashboardPreview, setDashboardPreview] = useState(false);
  const [completedCount, setCompletedCount] = useState(0);
  const [showPast, setShowPast] = useState(false);
  const [courseFilter, setCourseFilter] = useState("");
  const courseOptions = [...new Set(candidates.map((candidate) => candidate.courseName))];
  const pastCount = candidates.filter((candidate) => candidate.past).length;
  const [hasPreview, setHasPreview] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const [isReading, setIsReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const requestRef = useRef<AbortController | null>(null);
  const autoReadDoneRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const busy = isReading || isImporting;
  const selectedCount = candidates.filter((candidate) => candidate.selected && !candidate.duplicate).length;

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    return () => {
      document.body.style.overflow = previous;
      requestRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
      if (event.key !== "Tab") return;
      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href]',
      ) ?? []).filter((element) => element.getClientRects().length > 0);
      if (!focusable.length) return;
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialogRef.current?.contains(document.activeElement))) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialogRef.current?.contains(document.activeElement))) {
        event.preventDefault(); first.focus();
      }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [busy, onClose]);

  const preview = useCallback((data: WebClassImportPayload) => {
    const multi = isDashboardImport(data);
    const courses = getImportCourses(data);
    const existingKeys = new Set(existingAssignments.map((item) => webClassAssignmentKey(item.subject, item.title)));
    const now = new Date();
    let excluded = 0;
    const nextCandidates = courses.flatMap((course) => {
      const items = extractWebClassAssignments(course);
      excluded += course.items.length - items.length;
      return items.map((item) => {
        const key = webClassAssignmentKey(course.courseName, item.title);
        const duplicate = existingKeys.has(key);
        existingKeys.add(key);
        const hint = getWebClassDeadline(item, now);
        const past = hint.reason === "締切を過ぎています";
        return {
          item, courseName: course.courseName, hint, duplicate, past,
          selected: !duplicate && !hint.needsReview,
          due: multi || !hint.needsReview ? hint.suggestedDue : "",
        };
      });
    });
    setCourseName(multi ? `課題実施状況一覧（${courses.length}コース）` : courses[0].courseName);
    setDashboardPreview(multi);
    setCompletedCount(multi ? data.completedCount : 0);
    setShowPast(false);
    setCourseFilter("");
    setCandidates(nextCandidates);
    setExcludedCount(excluded);
    setHasPreview(true);
    setConfirmed(false);
  }, [existingAssignments]);

  const handleReadExtension = useCallback(async () => {
    if (isImporting || requestRef.current) return;
    setError(null);
    setHasPreview(false);
    setIsReading(true);
    const controller = new AbortController();
    requestRef.current = controller;
    try {
      const data = await readWebClassExtension(controller.signal);
      if (!controller.signal.aborted) preview(data);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "取り込みに失敗しました。");
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
      if (!controller.signal.aborted) setIsReading(false);
    }
  }, [isImporting, preview]);

  useEffect(() => {
    if (!autoRead || autoReadDoneRef.current) return;
    const timer = window.setTimeout(() => {
      autoReadDoneRef.current = true;
      void handleReadExtension();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [autoRead, handleReadExtension]);

  const handlePreview = () => {
    setError(null);
    setHasPreview(false);
    try {
      preview(parseWebClassImport(jsonText));
    } catch {
      setError("JSONを読み込めませんでした。教材データの形式と件数を確認してください。");
    }
  };

  const updateCandidate = (index: number, changes: Partial<Pick<Candidate, "selected" | "due">>) => {
    setCandidates((current) => current.map((candidate, i) => i === index ? { ...candidate, ...changes } : candidate));
    setConfirmed(false);
    setError(null);
  };

  const handleImport = async () => {
    if (busy || !confirmed || selectedCount === 0) return;
    setError(null);
    let values: AssignmentInput[];
    try {
      values = candidates.filter((candidate) => candidate.selected && !candidate.duplicate).map(
        (candidate) => createWebClassAssignmentInput(candidate.item, candidate.courseName, candidate.due),
      );
    } catch {
      setError("選択した課題の提出期限をすべて正しい日時で入力してください。");
      return;
    }
    await onImport(values);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-6">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="webclass-import-title"
        className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <h2 id="webclass-import-title" className="text-lg font-extrabold text-slate-900 sm:text-xl">WebClassから取り込む</h2>
          <button ref={closeRef} type="button" onClick={onClose} disabled={busy} className={secondaryButton}>閉じる</button>
        </header>
        <div className="space-y-4 overflow-y-auto px-5 py-4">
          <section className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-4">
            <p className="text-sm font-bold text-indigo-950">Chrome拡張機能から読み込む</p>
            <p className="mt-1 text-sm leading-6 text-slate-600">WebClassの課題実施状況一覧（複数科目）または授業内の教材一覧（1科目）で拡張機能を実行してください。</p>
            <button type="button" onClick={() => void handleReadExtension()} disabled={busy}
              className="mt-3 min-h-11 w-full rounded-xl bg-indigo-600 px-4 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50">
              {isReading ? "読み込み中…" : "拡張機能から読み込む"}
            </button>
          </section>
          <button type="button" className="min-h-11 text-sm font-semibold text-indigo-700 underline underline-offset-4"
            disabled={busy} onClick={() => setShowJson((current) => !current)} aria-expanded={showJson}>
            {showJson ? "JSON入力を閉じる" : "JSONを手動で取り込む"}
          </button>
          {showJson && (
            <section className="rounded-xl border border-slate-200 p-4">
              <label htmlFor="webclass-json" className="text-sm font-semibold text-slate-700">WebClassのJSONデータ</label>
              <textarea id="webclass-json" className={inputClass + " mt-2 py-2"} rows={5} value={jsonText}
                disabled={busy} onChange={(event) => {
                  setJsonText(event.target.value);
                  setHasPreview(false);
                  setConfirmed(false);
                }} />
              <button type="button" onClick={handlePreview} disabled={busy || !jsonText.trim()} className={secondaryButton + " mt-2"}>
                課題候補を確認
              </button>
            </section>
          )}
          {hasPreview && (
            <section aria-labelledby="webclass-preview">
              <p className="text-sm font-semibold text-indigo-700 break-words">{courseName}</p>
              <h3 id="webclass-preview" className="mt-1 font-extrabold text-slate-900">課題候補 {candidates.length}件</h3>
              {dashboardPreview ? (
                <>
                  <p className="mt-1 text-xs leading-5 text-slate-600">
                    合格・回答済み・提出済み {completedCount}件を除外しました。実施日がある課題や状態が不明な課題は初期選択しません。表示中の年度・条件に基づく候補です。
                  </p>
                  <p className="mt-1 text-xs leading-5 text-slate-600">締切はWebClassの一覧に表示された日時です。実際の提出期限と提出状況を確認してください。</p>
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <label className="min-w-0 flex-1 text-xs font-semibold text-slate-700">
                      科目で絞り込む
                      <select value={courseFilter} disabled={busy} onChange={(event) => setCourseFilter(event.target.value)} className={inputClass + " mt-1"}>
                        <option value="">すべての科目</option>
                        {courseOptions.map((name) => <option key={name} value={name}>{name}</option>)}
                      </select>
                    </label>
                    {pastCount > 0 && (
                      <label className="flex items-center gap-2 text-sm text-slate-700">
                        <input type="checkbox" checked={showPast} disabled={busy} onChange={(event) => setShowPast(event.target.checked)}
                          className="size-5 accent-indigo-600" />
                        期限切れも表示（{pastCount}件）
                      </label>
                    )}
                  </div>
                  <p className="mt-2 text-xs text-slate-500">登録件数には絞り込みで非表示の選択課題も含まれます。</p>
                </>
              ) : (
                <p className="mt-1 text-xs leading-5 text-slate-600">資料・掲示板 {excludedCount}件を除外しました。利用可能期間の終了日時は提出期限の候補です。必ず実際の期限を確認してください。</p>
              )}
              {!candidates.some((candidate) => (!courseFilter || candidate.courseName === courseFilter) && (showPast || !candidate.past || candidate.selected)) &&
                <p className="my-4 text-sm text-slate-600">表示条件に合う課題候補がありません。</p>}
              <div className="mt-3 space-y-3">
                {candidates.map((candidate, index) =>
                  (courseFilter && candidate.courseName !== courseFilter) || (!showPast && candidate.past && !candidate.selected) ? null : (
                  <article key={index} className="rounded-xl border border-slate-200 p-3 sm:p-4">
                    {dashboardPreview && <p className="mb-2 text-xs font-semibold text-indigo-700 break-words">{candidate.courseName}</p>}
                    <label className="flex cursor-pointer items-start gap-3">
                      <input type="checkbox" checked={candidate.selected} disabled={busy || candidate.duplicate}
                        onChange={(event) => updateCandidate(index, { selected: event.target.checked })}
                        className="mt-1 size-5 shrink-0 accent-indigo-600" />
                      <span className="min-w-0 flex-1 break-words font-bold text-slate-900">{candidate.item.title}</span>
                    </label>
                    <div className="mt-2 flex flex-wrap gap-2 text-xs font-medium">
                      <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-700">{candidate.item.dashboardState ? {
                        unanswered: "未実施・未回答",
                        failed: "不合格",
                        attempted: "実施日あり",
                        unknown: "状態不明",
                      }[candidate.item.dashboardState] : candidate.item.type}</span>
                      {candidate.duplicate ? <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-600">同名の課題あり</span> :
                        candidate.hint.needsReview ? <span className="rounded-full bg-amber-100 px-2.5 py-1 text-amber-900">要確認：{candidate.hint.reason}</span> : null}
                    </div>
                    <p className="mt-2 break-words text-xs text-slate-600">{dashboardPreview ? "WebClassの締切：" + (candidate.item.dashboardDue || "記載なし") : "利用可能期間：" + (candidate.item.availability || "記載なし")}</p>
                    {!candidate.duplicate && (
                      <label className="mt-3 block text-sm font-semibold text-slate-700">
                        提出期限（日本時間）
                        <input type="datetime-local" value={candidate.due} disabled={busy}
                          onChange={(event) => updateCandidate(index, { due: event.target.value })}
                          className={inputClass + " mt-1"} />
                      </label>
                    )}
                    {candidate.selected && !candidate.due && <p className="mt-1 text-xs font-medium text-amber-800">正しい提出期限を入力してください。</p>}
                  </article>
                ))}
              </div>
            </section>
          )}
        </div>
        <footer className="shrink-0 space-y-3 border-t border-slate-100 bg-white px-5 py-4">
          {(error || submitError) && <p role="alert" className="max-h-24 overflow-y-auto rounded-lg bg-rose-50 p-3 text-sm font-medium text-rose-800">{error || submitError}</p>}
          {hasPreview && candidates.length > 0 && (
            <>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={confirmed} disabled={busy || selectedCount === 0}
                  onChange={(event) => setConfirmed(event.target.checked)} className="size-5 shrink-0 accent-indigo-600" />
                選択した課題と提出期限を確認しました
              </label>
              <button type="button" onClick={() => void handleImport()} disabled={busy || !confirmed || selectedCount === 0}
                className="min-h-11 w-full rounded-xl bg-indigo-600 px-4 text-sm font-bold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50">
                {isImporting ? "登録中…" : `選択した課題を登録（${selectedCount}件）`}
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}
