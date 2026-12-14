import type { Student } from '../shared/types/messages';
import { createZip } from '../shared/zip';
import { BoardPictureImage, renderBoard } from './boardRender';
import { boardAspectOr } from '../shared/boardShape';
import { EMPTY_TEACHER_BOARD, TeacherBoardState, TeacherBoardStates } from './teacherBoardState';

/** Width of a downloaded board image, in pixels (height follows the board's 4:3 shape). */
export const DOWNLOAD_WIDTH = 2048;

const pad = (n: number) => String(n).padStart(2, '0');

/** "2026-12-13 10-42": sorts by date and is safe in file names on Windows, macOS and iPadOS. */
export function fileStamp(when: Date): string {
  return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())} ${pad(when.getHours())}-${pad(when.getMinutes())}`;
}

/** A name made safe for a file name: no characters Windows refuses, no control characters, not too long. */
export function safeFileName(name: string, fallback = 'Student'): string {
  const cleaned = name
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 60)
    .trim();
  // Names Windows reserves for devices.
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(cleaned)) return `${cleaned}_`;
  return cleaned || fallback;
}

/** Makes names unique without caring about case (as Windows does): "Ada", "Ada (2)", "Ada (3)". */
export function uniqueNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map(name => {
    let candidate = name;
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${name} (${n})`;
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

/** File names (without ".png") for each student's board, in the order given. */
export function boardFileNames(students: Pick<Student, 'displayName'>[], when: Date): string[] {
  const stamp = fileStamp(when);
  return uniqueNames(students.map(s => safeFileName(s.displayName))).map(name => `${name} ${stamp}`);
}

function renderBoardToCanvas(
  canvas: HTMLCanvasElement,
  board: TeacherBoardState,
  picture?: BoardPictureImage,
): void {
  // At the board's own shape, its long side DOWNLOAD_WIDTH: no margins.
  const aspect = boardAspectOr(board.aspect);
  canvas.width = aspect >= 1 ? DOWNLOAD_WIDTH : Math.round(DOWNLOAD_WIDTH * aspect);
  canvas.height = aspect >= 1 ? Math.round(DOWNLOAD_WIDTH / aspect) : DOWNLOAD_WIDTH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot draw images.');
  renderBoard(ctx, board, canvas.width, canvas.height, picture, {
    isolatedInkLayer: true,
    completeInProgress: true,
  });
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Could not make the image.'))), 'image/png');
  });
}

export async function boardToPng(
  board: TeacherBoardState,
  picture?: BoardPictureImage,
  reusableCanvas?: HTMLCanvasElement,
): Promise<Blob> {
  const canvas = reusableCanvas ?? document.createElement('canvas');
  try {
    renderBoardToCanvas(canvas, board, picture);
    return await canvasToPngBlob(canvas);
  } finally {
    if (!reusableCanvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the browser time to start the download before the address goes.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Saves one student's board as a PNG named after them and the time. */
export async function downloadBoard(
  student: Student,
  board: TeacherBoardState | undefined,
  picture?: BoardPictureImage,
  when = new Date(),
): Promise<void> {
  const [name] = boardFileNames([student], when);
  saveBlob(await boardToPng(board ?? EMPTY_TEACHER_BOARD, picture), `${name}.png`);
}

/** Saves every student's board in one zip named after the room and the time. */
export async function downloadAllBoards(
  roomName: string,
  students: Student[],
  boards: TeacherBoardStates,
  picture?: BoardPictureImage,
  when = new Date(),
): Promise<void> {
  const names = boardFileNames(students, when);
  const entries = [];
  const sharedCanvas = document.createElement('canvas');
  try {
    for (const [i, student] of students.entries()) {
      const png = await boardToPng(boards[student.studentId] ?? EMPTY_TEACHER_BOARD, picture, sharedCanvas);
      entries.push({ name: `${names[i]}.png`, data: new Uint8Array(await png.arrayBuffer()), modified: when });
    }
  } finally {
    sharedCanvas.width = 0;
    sharedCanvas.height = 0;
  }
  const zip = createZip(entries);
  saveBlob(
    new Blob([zip], { type: 'application/zip' }),
    `${safeFileName(roomName, 'WhitePad')} ${fileStamp(when)}.zip`,
  );
}
