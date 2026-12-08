/**
 * 작은 zip·tar.gz 읽기 (의존성 없이 node:zlib으로). 상용한자 zip·xlsx(docs/05 §2.1)와 JMdict 릴리스 파일용.
 * zip64·암호화는 다루지 않는다.
 */
import { gunzipSync, inflateRawSync } from "node:zlib";

export type ZipItem = { name: string; data(): Uint8Array };

const utf8 = new TextDecoder("utf-8", { fatal: true });
const cp949 = new TextDecoder("euc-kr");

/** 파일 이름: UTF-8로 읽고 깨지면 CP949로. (상용한자 zip은 UTF-8 깃발을 켜고도 CP949로 적혀 있다.) */
function decodeName(b: Uint8Array): string {
  try {
    return utf8.decode(b);
  } catch {
    return cp949.decode(b);
  }
}

export function readZip(buf: Uint8Array): ZipItem[] {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("zip 파일이 아닙니다");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const items: ZipItem[] = [];
  for (let k = 0; k < count; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("zip 목차가 깨졌습니다");
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true);
    const xlen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = decodeName(buf.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    items.push({
      name,
      data() {
        const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
        const raw = buf.subarray(start, start + csize);
        if (method === 0) return raw;
        if (method === 8) return new Uint8Array(inflateRawSync(raw));
        throw new Error(`zip 압축 방식 ${method}은 읽지 못합니다: ${name}`);
      },
    });
  }
  return items;
}

/** .tar.gz 안의 파일들. 보통 파일만 돌려준다. */
export function readTarGz(buf: Uint8Array): { name: string; data: Uint8Array }[] {
  const tar = new Uint8Array(gunzipSync(buf));
  const out: { name: string; data: Uint8Array }[] = [];
  const td = new TextDecoder();
  let p = 0;
  while (p + 512 <= tar.length) {
    const h = tar.subarray(p, p + 512);
    if (h.every((b) => b === 0)) break;
    const str = (a: number, b: number) => td.decode(h.subarray(a, b)).replace(/\0.*$/s, "");
    const size = parseInt(str(124, 136).trim() || "0", 8);
    const type = str(156, 157);
    const name = str(345, 500) ? `${str(345, 500)}/${str(0, 100)}` : str(0, 100);
    p += 512;
    if (type === "0" || type === "") out.push({ name, data: tar.subarray(p, p + size) });
    p += Math.ceil(size / 512) * 512;
  }
  return out;
}
