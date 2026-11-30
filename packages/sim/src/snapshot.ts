/**
 * Compact world snapshots: run-length encoded cells (value byte + varint run
 * length), base64 wrapped for JSON transport. Worlds are mostly empty, so this
 * stays small without needing a compression library in the browser.
 */

export function encodeCells(cells: Uint8Array): string {
  const out: number[] = [];
  let i = 0;
  while (i < cells.length) {
    const value = cells[i]!;
    let run = 1;
    while (i + run < cells.length && cells[i + run] === value) run++;
    out.push(value);
    let n = run;
    while (n >= 0x80) {
      out.push((n & 0x7f) | 0x80);
      n >>>= 7;
    }
    out.push(n);
    i += run;
  }
  return bytesToBase64(Uint8Array.from(out));
}

export function decodeCells(encoded: string, expectedLength: number): Uint8Array {
  const bytes = base64ToBytes(encoded);
  const cells = new Uint8Array(expectedLength);
  let pos = 0;
  let i = 0;
  while (pos < bytes.length) {
    const value = bytes[pos++]!;
    let run = 0;
    let shift = 0;
    for (;;) {
      if (pos >= bytes.length || shift > 28) throw new Error('corrupt snapshot: bad run length');
      const byte = bytes[pos++]!;
      run |= (byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) break;
      shift += 7;
    }
    if (run <= 0 || i + run > expectedLength) throw new Error('corrupt snapshot: run out of range');
    cells.fill(value, i, i + run);
    i += run;
  }
  if (i !== expectedLength) throw new Error('corrupt snapshot: length mismatch');
  return cells;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(encoded: string): Uint8Array {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
