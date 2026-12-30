/** 작은 DOM 도우미. */

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function fmtTime(ms: number): string {
  const total = Math.floor(ms / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export function practiceHref(id: string, mode: "free" | "test" = "free", from = 0, seg = 0): string {
  return `#/practice/${encodeURIComponent(id)}?mode=${mode}${from > 0 ? `&from=${from}` : ""}${seg > 0 ? `&seg=${seg}` : ""}`;
}

const INPUT_KEY = "nihongo.inputMode";

/** 목록에서 고른 입력 방식(브라우저에 저장). 없으면 설정 파일의 inputMode를 쓴다. */
export function preferredInput(): "romaji" | "ime" | null {
  const v = localStorage.getItem(INPUT_KEY);
  return v === "romaji" || v === "ime" ? v : null;
}

export function setPreferredInput(v: "romaji" | "ime"): void {
  localStorage.setItem(INPUT_KEY, v);
}

export function readingHref(id: string, line = 0): string {
  return `#/reading/${encodeURIComponent(id)}${line > 0 ? `?line=${line}` : ""}`;
}

export function readPracticeHref(id: string): string {
  return `#/read-practice/${encodeURIComponent(id)}`;
}
