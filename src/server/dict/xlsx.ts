/**
 * xlsx 시트를 문자열 표로 읽는다 (docs/05 §2.4: 앱 실행 중이 아니라 가져오기 때만).
 * 공유 문자열·인라인 문자열·숫자만 다룬다. 서식·수식은 보지 않는다.
 */
import { readZip } from "./zip.ts";

const td = new TextDecoder();

function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[e.toLowerCase()]!;
  });
}

/** <si>·<is> 안의 글자. 후리가나(<rPh>)는 뺀다. */
function richText(xml: string): string {
  const body = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
  let out = "";
  for (const m of body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += m[1];
  return unescapeXml(out);
}

const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];

/** "AB12" → 27 (0부터) */
function colIndex(ref: string): number {
  const letters = ref.match(/^[A-Z]+/)?.[0] ?? "A";
  let n = 0;
  for (const c of letters) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

/** xlsx 안 시트 이름 목록 */
export function sheetNames(xlsx: Uint8Array): string[] {
  const files = new Map(readZip(xlsx).map((f) => [f.name, f]));
  const wb = files.get("xl/workbook.xml");
  if (!wb) throw new Error("xlsx가 아닙니다");
  return [...td.decode(wb.data()).matchAll(/<sheet\b[^>]*>/g)].map((m) => unescapeXml(attr(m[0], "name") ?? ""));
}

/** 이름으로 시트를 찾아 행 배열(각 행은 열 순서의 문자열, 빈 칸은 "")로. 없으면 null. */
export function readSheet(xlsx: Uint8Array, sheetName: string): string[][] | null {
  const files = new Map(readZip(xlsx).map((f) => [f.name, f]));
  const text = (n: string) => {
    const f = files.get(n);
    return f ? td.decode(f.data()) : null;
  };
  const wb = text("xl/workbook.xml");
  const rels = text("xl/_rels/workbook.xml.rels");
  if (!wb || !rels) throw new Error("xlsx가 아닙니다");
  const sheetTag = [...wb.matchAll(/<sheet\b[^>]*>/g)].map((m) => m[0]).find((t) => unescapeXml(attr(t, "name") ?? "") === sheetName);
  if (!sheetTag) return null;
  const rid = attr(sheetTag, "r:id");
  const relTag = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((t) => attr(t, "Id") === rid);
  const target = relTag && attr(relTag, "Target");
  if (!target) return null;
  const sheetPath = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
  const sheet = text(sheetPath);
  if (!sheet) return null;

  const sstXml = text("xl/sharedStrings.xml") ?? "";
  const sst = [...sstXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => richText(m[1]!));

  const rows: string[][] = [];
  for (const rm of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(attr(` ${rm[1]}`, "r") ?? rows.length + 1) - 1;
    const row: string[] = [];
    for (const cm of (rm[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const a = ` ${cm[1]}`;
      const ref = attr(a, "r");
      const idx = ref ? colIndex(ref) : row.length;
      const t = attr(a, "t");
      const inner = cm[2] ?? "";
      let v = "";
      if (t === "inlineStr") v = richText(inner.match(/<is>([\s\S]*?)<\/is>/)?.[1] ?? "");
      else {
        const raw = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        if (raw !== undefined) v = t === "s" ? (sst[Number(raw)] ?? "") : unescapeXml(raw);
      }
      while (row.length < idx) row.push("");
      row[idx] = v;
    }
    while (rows.length < r) rows.push([]);
    rows[r] = row;
  }
  return rows;
}
