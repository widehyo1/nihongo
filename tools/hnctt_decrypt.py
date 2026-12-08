#!/usr/bin/env python3
"""한컴 타자연습 8.0(HncTT80) Data/*.dat 복호화 도구.

근거: docs/01-hancom-taja-long-text-analysis.md §4.2
  CryptHashData(SHA1, L"HncTT80", 7바이트) -> CryptDeriveKey(RC4, 128bit)
  즉 key = SHA1(b"H\\x00n\\x00c\\x00T")[:16], 알고리즘은 RC4.

사용법:
  python3 -I tools/hnctt_decrypt.py <in.dat> [<in.dat> ...] -o <out_dir>
출력 파일은 <out_dir>/<이름>.txt 이며 원래 바이트(CP949 또는 BOM 있는 UTF-16LE)를 그대로 쓴다.
복호화한 본문은 저작권 자료이므로 저장소에 커밋하지 않는다.
"""
import argparse
import hashlib
import os

KEY = hashlib.sha1("HncTT80".encode("utf-16le")[:7]).digest()[:16]


def rc4(key: bytes, data: bytes) -> bytes:
    s = list(range(256))
    j = 0
    for i in range(256):
        j = (j + s[i] + key[i % len(key)]) & 255
        s[i], s[j] = s[j], s[i]
    i = j = 0
    out = bytearray()
    for b in data:
        i = (i + 1) & 255
        j = (j + s[i]) & 255
        s[i], s[j] = s[j], s[i]
        out.append(b ^ s[(s[i] + s[j]) & 255])
    return bytes(out)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("inputs", nargs="+")
    ap.add_argument("-o", "--out-dir", required=True)
    args = ap.parse_args()
    os.makedirs(args.out_dir, exist_ok=True)
    for path in args.inputs:
        with open(path, "rb") as f:
            plain = rc4(KEY, f.read())
        name = os.path.splitext(os.path.basename(path))[0] + ".txt"
        with open(os.path.join(args.out_dir, name), "wb") as f:
            f.write(plain)
        print(name)


if __name__ == "__main__":
    main()
