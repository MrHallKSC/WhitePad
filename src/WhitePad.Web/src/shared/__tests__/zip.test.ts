import { describe, expect, it } from 'vitest';
import { createZip, crc32, dosDateTime } from '../zip';

const bytes = (s: string) => new TextEncoder().encode(s);

describe('zip writer', () => {
  it('computes CRC-32 like zip tools do', () => {
    expect(crc32(bytes('hello'))).toBe(0x3610a686);
    expect(crc32(new Uint8Array())).toBe(0);
  });

  it('stores dates in MS-DOS form', () => {
    const { time, date } = dosDateTime(new Date(2026, 11, 13, 10, 42, 30));
    expect(date).toBe(((2026 - 1980) << 9) | (12 << 5) | 13);
    expect(time).toBe((10 << 11) | (42 << 5) | 15);
  });

  it('writes local headers, a central directory and the end record', () => {
    const zip = createZip([
      { name: 'Ada 2026-12-13 10-42.png', data: bytes('one') },
      { name: 'Zoë.png', data: bytes('second file') },
    ]);
    const view = new DataView(zip.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);

    const end = zip.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
    const centralSize = view.getUint32(end + 12, true);
    const centralOffset = view.getUint32(end + 16, true);
    expect(centralOffset + centralSize).toBe(end);

    // Each central entry points back at its local header and names the file.
    const names: string[] = [];
    let at = centralOffset;
    for (let i = 0; i < 2; i++) {
      expect(view.getUint32(at, true)).toBe(0x02014b50);
      const nameLength = view.getUint16(at + 28, true);
      const local = view.getUint32(at + 42, true);
      expect(view.getUint32(local, true)).toBe(0x04034b50);
      names.push(new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLength)));
      at += 46 + nameLength;
    }
    expect(names).toEqual(['Ada 2026-12-13 10-42.png', 'Zoë.png']);

    // The first file's data follows its header unchanged.
    const firstName = view.getUint16(26, true);
    expect(new TextDecoder().decode(zip.subarray(30 + firstName, 30 + firstName + 3))).toBe('one');
  });
});
