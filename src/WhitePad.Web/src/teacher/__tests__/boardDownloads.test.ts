import { describe, expect, it } from 'vitest';
import { boardFileNames, fileStamp, safeFileName, uniqueNames } from '../boardDownloads';

describe('board download names', () => {
  const when = new Date(2026, 11, 13, 9, 5);

  it('stamps files with the date and time', () => {
    expect(fileStamp(when)).toBe('2026-12-13 09-05');
  });

  it('makes names safe for files', () => {
    expect(safeFileName('Ada')).toBe('Ada');
    expect(safeFileName('  A/B\\C:D*E?  ')).toBe('A B C D E');
    expect(safeFileName('Zoë O\'Neil')).toBe('Zoë O\'Neil');
    expect(safeFileName('...')).toBe('Student');
    expect(safeFileName('con')).toBe('con_');
    expect(safeFileName('x'.repeat(100))).toHaveLength(60);
    expect(safeFileName('<>', 'WhitePad')).toBe('WhitePad');
  });

  it('numbers repeated names, ignoring case', () => {
    expect(uniqueNames(['Ada', 'ada', 'Ben', 'Ada'])).toEqual(['Ada', 'ada (2)', 'Ben', 'Ada (3)']);
  });

  it('names each board after the student and the time', () => {
    expect(boardFileNames([{ displayName: 'Ada' }, { displayName: 'Ada' }, { displayName: 'B?n' }], when))
      .toEqual(['Ada 2026-12-13 09-05', 'Ada (2) 2026-12-13 09-05', 'B n 2026-12-13 09-05']);
  });
});
