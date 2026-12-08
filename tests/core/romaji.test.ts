import { describe, expect, it } from "vitest";
import { EMPTY, convert, feed, flush, pendingCompatible } from "../../src/core/romaji.ts";

const conv = (keys: string) => {
  const s = convert(keys);
  return { out: s.committed.join(""), pending: s.pending };
};

describe("로마자 → 가나", () => {
  it("헵번식·훈령식·기타 표기를 모두 받는다", () => {
    for (const k of ["shi", "si", "ci"]) expect(conv(k).out).toBe("し");
    for (const k of ["chi", "ti"]) expect(conv(k).out).toBe("ち");
    for (const k of ["tsu", "tu"]) expect(conv(k).out).toBe("つ");
    for (const k of ["fu", "hu"]) expect(conv(k).out).toBe("ふ");
    for (const k of ["ja", "zya", "jya"]) expect(conv(k).out).toBe("じゃ");
    for (const k of ["cha", "tya", "cya"]) expect(conv(k).out).toBe("ちゃ");
  });

  it("ん: 자음 앞의 n, nn, n'", () => {
    expect(conv("kanji").out).toBe("かんじ");
    expect(conv("kanni").out).toBe("かんい");
    expect(conv("kani").out).toBe("かに");
    expect(conv("kannni").out).toBe("かんに");
    expect(conv("kan'i").out).toBe("かんい");
  });

  it("n은 다음 키가 올 때까지 결정을 미루고, flush에서 ん으로 확정한다", () => {
    const s = convert("hon");
    expect(s.committed.join("")).toBe("ほ");
    expect(s.pending).toBe("n");
    expect(flush(s).committed.join("")).toBe("ほん");
  });

  it("자음을 겹치면 っ, x/l 접두사는 작은 글자", () => {
    expect(conv("kitte").out).toBe("きって");
    expect(conv("macchi").out).toBe("まっち");
    expect(conv("xtu").out).toBe("っ");
    expect(conv("ltsu").out).toBe("っ");
    expect(conv("xya").out).toBe("ゃ");
    expect(conv("la").out).toBe("ぁ");
  });

  it("기호는 punctMap을 따른다", () => {
    expect(conv("ko-hi-,.[]").out).toBe("こーひー、。「」");
  });

  it("어떤 표기의 앞부분도 아닌 키는 그 글자 그대로 내보낸다", () => {
    expect(conv("q1").out).toBe("q1");
    expect(conv("kq")).toEqual({ out: "k", pending: "q" });
  });

  it("feed는 상태를 바꾸지 않고 새 상태를 돌려준다", () => {
    const a = feed(EMPTY, "k");
    const b = feed(a, "a");
    expect(a.pending).toBe("k");
    expect(b.committed).toEqual(["か"]);
  });
});

describe("pendingCompatible: 조합 중인 로마자가 목표와 맞는가", () => {
  const t = (s: string) => [...s];
  it("목표 가나의 표기 앞부분이면 참", () => {
    expect(pendingCompatible("sh", t("しゃ"), 0)).toBe(true);
    expect(pendingCompatible("s", t("し"), 0)).toBe(true);
    expect(pendingCompatible("ky", t("きょう"), 0)).toBe(true);
  });
  it("아니면 거짓", () => {
    expect(pendingCompatible("t", t("か"), 0)).toBe(false);
    expect(pendingCompatible("sh", t("さ"), 0)).toBe(false);
  });
  it("っ 자리에서 다음 가나의 첫 자음이면 참", () => {
    expect(pendingCompatible("k", t("っか"), 0)).toBe(true);
    expect(pendingCompatible("x", t("っか"), 0)).toBe(true);
    expect(pendingCompatible("s", t("っか"), 0)).toBe(false);
  });
  it("ん 자리에서 n은 참", () => {
    expect(pendingCompatible("n", t("ほん"), 1)).toBe(true);
  });
  it("빈 pending은 참", () => {
    expect(pendingCompatible("", t("か"), 0)).toBe(true);
  });
});
