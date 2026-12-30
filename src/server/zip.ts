/**
 * 외부 의존성 없는 표준 ZIP 생성/해제 (Node 24 내장 node:zlib 사용).
 * - Export: 모든 경로를 NFC 정규화 + POSIX '/' + 비ASCII 경로에 UTF-8 EFS 플래그(Bit 11, 0x0800) 설정
 * - Import: Info-ZIP Unicode Path Extra Field(0x7075, CRC 일치 시) 지원 + 모든 경로 NFC 정규화
 * - OS 잡파일(.DS_Store, __MACOSX, AppleDouble ._*, Thumbs.db, desktop.ini) 자동 제외
 */
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";

export type ZipEntry = { name: string; data: Buffer };

const OS_JUNK_NAMES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

/** macOS/Windows OS 메타·잡파일 경로인가 */
export function isOsJunkPath(rawPath: string): boolean {
  const norm = rawPath.replace(/\\/g, "/");
  const parts = norm.split("/").filter(Boolean);
  if (parts.length === 0) return true;
  for (const p of parts) {
    if (p === "__MACOSX") return true;
    if (OS_JUNK_NAMES.has(p)) return true;
    if (p.startsWith("._")) return true;
  }
  return false;
}

/** 경로 정규화: \ → /, 앞 / 제거, Unicode NFC */
export function normalizeZipPath(rawPath: string): string {
  return rawPath.replace(/\\/g, "/").replace(/^\/+/, "").normalize("NFC");
}

const hasNonAscii = (s: string) => /[^\x00-\x7f]/.test(s);

function dosDateTime(d: Date): { time: number; date: number } {
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  const time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f);
  const date = (((year - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
  return { time, date };
}

/** 표준 ZIP 버퍼 생성 (UTF-8 EFS 플래그 + NFC 경로 + OS 잡파일 제외) */
export function createZip(entries: ZipEntry[], now = new Date()): Buffer {
  const { time, date } = dosDateTime(now);
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = normalizeZipPath(entry.name);
    if (name === "" || name.endsWith("/") || isOsJunkPath(name)) continue;

    const nameBuf = Buffer.from(name, "utf8");
    const flags = hasNonAscii(name) ? 0x0800 : 0;
    const raw = entry.data;
    const deflated = deflateRawSync(raw);
    const useDeflate = deflated.length < raw.length;
    const body = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const sum = crc32(raw) >>> 0;

    // Local File Header (30 bytes)
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4); // version needed 2.0
    lh.writeUInt16LE(flags, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(time, 10);
    lh.writeUInt16LE(date, 12);
    lh.writeUInt32LE(sum, 14);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28); // extra len

    locals.push(lh, nameBuf, body);

    // Central Directory Header (46 bytes)
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(0x0314, 4); // version made by: Unix (3), 2.0
    ch.writeUInt16LE(20, 6); // version needed 2.0
    ch.writeUInt16LE(flags, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(time, 12);
    ch.writeUInt16LE(date, 14);
    ch.writeUInt32LE(sum, 16);
    ch.writeUInt32LE(body.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30); // extra len
    ch.writeUInt16LE(0, 32); // comment len
    ch.writeUInt16LE(0, 34); // disk start
    ch.writeUInt16LE(0, 36); // internal attrs
    ch.writeUInt32LE(0, 38); // external attrs
    ch.writeUInt32LE(offset, 42);

    centrals.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + body.length;
  }

  const cdBuf = Buffer.concat(centrals);
  const count = centrals.length / 2;

  // End of Central Directory (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(count, 8);
  eocd.writeUInt16LE(count, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, cdBuf, eocd]);
}

/** Info-ZIP Unicode Path Extra Field (0x7075) 파싱. CRC가 메인 이름과 맞으면 UTF-8 경로 반환 */
function unicodePathFromExtra(extra: Buffer, mainNameBuf: Buffer): string | null {
  let pos = 0;
  while (pos + 4 <= extra.length) {
    const id = extra.readUInt16LE(pos);
    const len = extra.readUInt16LE(pos + 2);
    pos += 4;
    if (pos + len > extra.length) break;
    if (id === 0x7075 && len >= 5) {
      const version = extra.readUInt8(pos);
      const nameCrc = extra.readUInt32LE(pos + 1);
      if (version === 1 && nameCrc === (crc32(mainNameBuf) >>> 0)) {
        return extra.subarray(pos + 5, pos + len).toString("utf8");
      }
    }
    pos += len;
  }
  return null;
}

export class ZipError extends Error {}

export type ReadZipOptions = {
  maxEntries?: number;
  maxTotalBytes?: number;
};

/** 표준 ZIP 버퍼 해제 (0x7075 지원 + NFC 정규화 + OS 잡파일 제외 + zip bomb 방어) */
export function readZip(buf: Buffer, opts: ReadZipOptions = {}): ZipEntry[] {
  const maxEntries = opts.maxEntries ?? 5000;
  const maxTotalBytes = opts.maxTotalBytes ?? 100 * 1024 * 1024;
  if (buf.length < 22) throw new ZipError("ZIP 파일이 너무 작거나 손상되었습니다");

  // EOCD 탐색 (끝에서 최대 65557바이트 이내)
  const minPos = Math.max(0, buf.length - 22 - 65535);
  let eocdPos = -1;
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) throw new ZipError("유효한 ZIP 파일이 아닙니다");

  const entryCount = buf.readUInt16LE(eocdPos + 10);
  const cdSize = buf.readUInt32LE(eocdPos + 12);
  const cdOffset = buf.readUInt32LE(eocdPos + 16);
  if (entryCount > maxEntries) throw new ZipError(`ZIP 항목이 너무 많습니다(상한 ${maxEntries}개)`);
  if (cdOffset + cdSize > buf.length) throw new ZipError("ZIP 중앙 디렉터리가 손상되었습니다");

  const out: ZipEntry[] = [];
  let pos = cdOffset;
  let totalBytes = 0;

  for (let i = 0; i < entryCount; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new ZipError("ZIP 중앙 디렉터리 헤더가 손상되었습니다");
    }
    const method = buf.readUInt16LE(pos + 10);
    const expectedCrc = buf.readUInt32LE(pos + 16);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    pos += 46;

    if (pos + nameLen + extraLen + commentLen > buf.length) throw new ZipError("ZIP 항목 메타가 범위를 벗어났습니다");
    const nameBuf = buf.subarray(pos, pos + nameLen);
    const extraBuf = buf.subarray(pos + nameLen, pos + nameLen + extraLen);
    pos += nameLen + extraLen + commentLen;

    const rawName = unicodePathFromExtra(extraBuf, nameBuf) ?? nameBuf.toString("utf8");
    const name = normalizeZipPath(rawName);
    if (name === "" || name.endsWith("/") || isOsJunkPath(name)) continue;

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new ZipError(`ZIP 로컬 헤더가 손상되었습니다: ${name}`);
    }
    const lhNameLen = buf.readUInt16LE(localOffset + 26);
    const lhExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lhNameLen + lhExtraLen;
    if (dataStart + compSize > buf.length) throw new ZipError(`ZIP 데이터가 잘렸습니다: ${name}`);

    totalBytes += uncompSize;
    if (totalBytes > maxTotalBytes) throw new ZipError("ZIP 압축 해제 크기가 상한을 넘습니다");

    const compSlice = buf.subarray(dataStart, dataStart + compSize);
    let data: Buffer;
    if (method === 0) {
      data = Buffer.from(compSlice);
    } else if (method === 8) {
      try {
        data = inflateRawSync(compSlice);
      } catch {
        throw new ZipError(`ZIP 압축 해제 실패: ${name}`);
      }
    } else {
      throw new ZipError(`지원하지 않는 압축 방식(${method}): ${name}`);
    }

    if ((crc32(data) >>> 0) !== expectedCrc) throw new ZipError(`ZIP 체크섬 불일치: ${name}`);
    out.push({ name, data });
  }
  return out;
}
