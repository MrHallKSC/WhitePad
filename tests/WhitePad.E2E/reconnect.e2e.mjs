// Reconnect / resync scenarios: students and the teacher losing their network,
// refreshing their pages, staying away longer than the grace period, and the
// server restarting.
//
// Each browser (teacher, Alice, Bob) talks to the server through its own TCP
// proxy so one client's network can be cut and restored at a time. Cutting
// destroys live sockets (the server sees a real disconnect) and refuses new
// ones until restored, like Wi-Fi dropping. Chromium's own offline emulation
// is not used because it does not reliably close open WebSockets.
import net from 'node:net';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const QUESTION = 'What is 7 x 8?';

// ---------- controllable proxy ----------
function startProxy(targetPort) {
  const sockets = new Set();
  let down = false;
  const server = net.createServer(client => {
    if (down) { client.destroy(); return; }
    const upstream = net.connect(targetPort, '127.0.0.1');
    sockets.add(client);
    sockets.add(upstream);
    const drop = () => {
      client.destroy();
      upstream.destroy();
      sockets.delete(client);
      sockets.delete(upstream);
    };
    client.on('error', drop);
    upstream.on('error', drop);
    client.on('close', drop);
    upstream.on('close', drop);
    client.pipe(upstream);
    upstream.pipe(client);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
    origin: `http://127.0.0.1:${server.address().port}`,
    cut() {
      down = true;
      for (const socket of sockets) socket.destroy();
      sockets.clear();
    },
    restore() { down = false; },
    close() {
      this.cut();
      server.close();
    },
  })));
}

// ---------- helpers ----------
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function waitFor(description, check, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      last = await check();
      if (last) return last;
    } catch (err) {
      last = err;
    }
    await sleep(250);
  }
  throw new Error(`Timed out waiting for: ${description} (last: ${last})`);
}

const tile = (teacher, name) =>
  teacher.locator('.td-tile', { has: teacher.locator('.td-tile-name', { hasText: name }) });

// Counts opaque, clearly non-paper pixels on a student's tile in the teacher
// view. (Opaque matters: a wiped canvas is transparent black, not ink.)
function inkOnTile(teacher, name) {
  return tile(teacher, name).locator('canvas').evaluate(canvas => {
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    let ink = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 128 && data[i] + data[i + 1] + data[i + 2] < 600) ink++;
    }
    return ink;
  }, undefined, { timeout: 2000 });
}

// The ink on a tile once it stops changing. A stroke reaches the teacher in
// batches (every 50 ms) and tiles redraw on the next frame, so a count taken
// as soon as some ink shows can be part of a stroke.
async function settledInk(teacher, name) {
  let last = await inkOnTile(teacher, name);
  for (let i = 0; i < 20; i++) {
    await sleep(300);
    const now = await inkOnTile(teacher, name);
    if (now === last) return now;
    last = now;
  }
  throw new Error(`the ink on ${name}'s tile never settled (last: ${last})`);
}

// Each stroke goes on its own line (32 before one repeats), as a fraction of
// the board's height. A stroke drawn exactly over an old one adds only a few
// edge pixels to a tile, too few for "more ink than before" checks to rely on.
let strokeRow = 0;
const strokeLine = row => 0.25 + 0.08 * (row % 8) + 0.02 * (Math.floor(row / 8) % 4);
async function drawStroke(student) {
  const box = await student.locator('canvas.drawing-canvas').boundingBox();
  const y = box.y + box.height * strokeLine(strokeRow++);
  await student.mouse.move(box.x + box.width * 0.3, y);
  await student.mouse.down();
  for (let i = 1; i <= 20; i++) {
    await student.mouse.move(box.x + box.width * (0.3 + i * 0.02), y + (i % 2) * 6);
  }
  await student.mouse.up();
}

const bannerText = page =>
  page.locator('.connection-banner').textContent({ timeout: 500 }).catch(() => null);
const isLockedOnTeacher = async (teacher, name) =>
  (await tile(teacher, name).getAttribute('class')).split(/\s+/).includes('is-locked');

async function tileMenu(teacher, name, item) {
  await tile(teacher, name).click({ button: 'right' });
  await teacher.locator('.td-menu').getByRole('menuitem', { name: item, exact: true }).click();
}

const isOffline = async (teacher, name) =>
  (await tile(teacher, name).locator('.td-badge-offline').count()) > 0;

// File names in a zip, from its central directory.
function zipEntryNames(zip) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('not a zip file');
  const count = zip.readUInt16LE(end + 10);
  const names = [];
  let at = zip.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error('broken zip directory');
    const nameLength = zip.readUInt16LE(at + 28);
    const extra = zip.readUInt16LE(at + 30);
    const comment = zip.readUInt16LE(at + 32);
    names.push(zip.subarray(at + 46, at + 46 + nameLength).toString('utf8'));
    at += 46 + nameLength + extra + comment;
  }
  return names;
}

// ---------- suite ----------
export async function runReconnectSuite({ serverPort, graceSeconds, restartServer, headed = false }) {
  const results = [];
  let failed = false;

  // `cleanUp` runs whether the step passes or fails, so a failure doesn't leave
  // a page in a state that fails later steps too.
  async function step(name, fn, cleanUp) {
    const started = Date.now();
    try {
      await fn();
      console.log(`  PASS  ${name} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
      results.push({ name, ok: true });
    } catch (err) {
      failed = true;
      console.log(`  FAIL  ${name}\n        ${String(err?.message ?? err).split('\n').slice(0, 6).join('\n        ')}`);
      results.push({ name, ok: false });
    } finally {
      if (cleanUp) await cleanUp().catch(err => console.log(`        (clean-up failed: ${err?.message ?? err})`));
    }
  }

  const proxies = {
    teacher: await startProxy(serverPort),
    alice: await startProxy(serverPort),
    bob: await startProxy(serverPort),
    carol: await startProxy(serverPort),
  };
  const browser = await chromium.launch({ headless: !headed });
  const newPage = async () =>
    (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  const teacher = await newPage();
  // Count canvas pixel reads and clears on the teacher page, to check an idle
  // dashboard is not doing work in the background.
  await teacher.addInitScript(() => {
    const ops = { getImageData: 0, clearRect: 0 };
    window.__canvasOps = ops;
    const proto = CanvasRenderingContext2D.prototype;
    for (const name of Object.keys(ops)) {
      const original = proto[name];
      proto[name] = function (...args) {
        ops[name]++;
        return original.apply(this, args);
      };
    }
  });
  const alice = await newPage();
  const bob = await newPage();
  const carol = await newPage();
  const pageErrors = [];
  for (const [who, page] of Object.entries({ teacher, alice, bob, carol })) {
    page.on('pageerror', err => pageErrors.push(`${who}: ${err.message}`));
  }

  console.log('Reconnect / resync suite');

  try {
    let joinPath;

    await step('Teacher creates a room (staff code needed; a wrong one is refused) and opens the boards', async () => {
      await teacher.goto(`${proxies.teacher.origin}/teacher`);
      await teacher.locator('#roomName').fill('E2E reconnect');
      if (await teacher.getByLabel('Remember on this computer').isChecked()) throw new Error('staff code storage should be opt-in');
      await teacher.locator('#staffCode').fill('wrong-code');
      await teacher.getByRole('button', { name: 'Create room' }).click();
      await teacher.locator('.error-message', { hasText: "isn't right" }).waitFor({ timeout: 5000 });
      await teacher.locator('#staffCode').fill('E2E-STAFF-CODE'); // case doesn't matter
      await teacher.getByRole('button', { name: 'Create room' }).click();
      const joinUrl = new URL(await teacher.locator('.td-join-url').textContent());
      joinPath = `${joinUrl.pathname}${joinUrl.search}`;
      await teacher.getByRole('button', { name: 'Boards', exact: true }).click();
      await teacher.locator('.td-boards').waitFor();
    });

    await step('Alice and Bob join and their strokes reach the teacher', async () => {
      for (const [page, name, proxy] of [[alice, 'Alice', proxies.alice], [bob, 'Bob', proxies.bob]]) {
        await page.goto(`${proxy.origin}${joinPath}`);
        await page.locator('.name-input').fill(name);
        await page.getByRole('button', { name: 'Join Session' }).click();
        await page.locator('canvas.drawing-canvas').waitFor();
        await drawStroke(page);
      }
      await waitFor('ink on both tiles', async () =>
        (await inkOnTile(teacher, 'Alice')) > 0 && (await inkOnTile(teacher, 'Bob')) > 0);
    });

    await step('Idle dashboard does no canvas work (no pixel polling, no redraws)', async () => {
      await sleep(500); // let the last strokes settle
      const before = await teacher.evaluate(() => ({ ...window.__canvasOps }));
      await sleep(2000);
      const after = await teacher.evaluate(() => ({ ...window.__canvasOps }));
      const reads = after.getImageData - before.getImageData;
      const clears = after.clearRect - before.clearRect;
      if (reads !== 0 || clears !== 0) {
        throw new Error(`idle teacher page did ${reads} pixel reads and ${clears} canvas clears in 2s`);
      }
    });

    await step('A tile redraws itself after the browser discards and restores its canvas', async () => {
      const canvas = tile(teacher, 'Alice').locator('canvas');
      // Resetting the size wipes the backing store, as a discarded canvas would.
      await canvas.evaluate(c => { c.width = c.width; });
      const wiped = await inkOnTile(teacher, 'Alice');
      if (wiped !== 0) throw new Error(`expected a blank tile after the wipe, found ${wiped} ink pixels`);
      await canvas.evaluate(c => c.dispatchEvent(new Event('contextrestored')));
      await waitFor('Alice tile redrawn', async () => (await inkOnTile(teacher, 'Alice')) > 0, 3000);
    });

    await step('Teacher asks a question and students see it', async () => {
      await teacher.getByRole('button', { name: 'Ask a question' }).click();
      await teacher.locator('#question').fill(QUESTION);
      await teacher.getByRole('button', { name: 'Ask the class' }).click();
      await teacher.locator('.td-question-text', { hasText: QUESTION }).waitFor({ timeout: 5000 });
      await alice.locator('.question-banner-text', { hasText: QUESTION }).waitFor({ timeout: 5000 });
      await bob.locator('.question-banner-text', { hasText: QUESTION }).waitFor({ timeout: 5000 });
    });

    // ---- short student drop ----
    let aliceInkBefore;
    await step('Short drop: Alice tile goes Offline but keeps her drawing', async () => {
      aliceInkBefore = await inkOnTile(teacher, 'Alice');
      proxies.alice.cut();
      await waitFor('Alice tile marked Offline', () => isOffline(teacher, 'Alice'));
      const ink = await inkOnTile(teacher, 'Alice');
      if (ink < aliceInkBefore * 0.9) throw new Error(`tile ink dropped from ${aliceInkBefore} to ${ink}`);
      await waitFor('Alice sees reconnecting banner', async () => /Reconnecting/.test((await bannerText(alice)) ?? ''));
    });

    await step('Short drop: stroke drawn while offline appears after reconnect', async () => {
      await drawStroke(alice); // only stored locally right now
      await sleep(2000);
      proxies.alice.restore();
      await waitFor('Alice banner cleared', async () => (await bannerText(alice)) === null, 20000);
      await waitFor('Alice tile back online', async () => !(await isOffline(teacher, 'Alice')));
      await waitFor('offline stroke replayed to teacher', async () =>
        (await inkOnTile(teacher, 'Alice')) > aliceInkBefore * 1.3);
    });

    await step('Short drop: Alice keeps drawing live after reconnect', async () => {
      const before = await inkOnTile(teacher, 'Alice');
      await drawStroke(alice);
      await waitFor('live stroke arrives', async () => (await inkOnTile(teacher, 'Alice')) > before * 1.15);
    });

    // ---- teacher drop ----
    await step('Teacher drop: banner shows, and strokes missed meanwhile are resynced', async () => {
      const bobBefore = await inkOnTile(teacher, 'Bob');
      proxies.teacher.cut();
      await waitFor('teacher reconnecting banner', async () => /Reconnecting/.test((await bannerText(teacher)) ?? ''));
      await drawStroke(bob); // the teacher misses this live
      await sleep(2000);
      proxies.teacher.restore();
      await waitFor('teacher banner cleared', async () => (await bannerText(teacher)) === null, 20000);
      await waitFor('Bob stroke from the outage shows up', async () =>
        (await inkOnTile(teacher, 'Bob')) > bobBefore * 1.3);
      if ((await tile(teacher, 'Alice').count()) !== 1) throw new Error('Alice tile missing after teacher reconnect');
    });

    await step('Teacher drop: teacher controls work again (lock and unlock Bob)', async () => {
      await tileMenu(teacher, 'Bob', 'Lock');
      await bob.locator('.locked-overlay').waitFor({ timeout: 5000 });
      await tileMenu(teacher, 'Bob', 'Unlock');
      await bob.locator('.locked-overlay').waitFor({ state: 'detached', timeout: 5000 });
    });

    // ---- lock state survives reconnects and refreshes ----
    await step('Locked Bob stays locked through a teacher drop, a teacher refresh and his own drop', async () => {
      const expectBobLocked = async when => {
        await waitFor(`Bob shown locked on teacher ${when}`, () => isLockedOnTeacher(teacher, 'Bob'));
        await bob.locator('.locked-overlay').waitFor({ timeout: 5000 });
      };

      await tileMenu(teacher, 'Bob', 'Lock');
      await expectBobLocked('after locking');

      proxies.teacher.cut();
      await waitFor('teacher reconnecting banner', async () => /Reconnecting/.test((await bannerText(teacher)) ?? ''));
      proxies.teacher.restore();
      await waitFor('teacher banner cleared', async () => (await bannerText(teacher)) === null, 20000);
      await sleep(1000); // let any stray StudentLocked arrive
      await expectBobLocked('after teacher reconnect');

      await teacher.reload();
      await teacher.locator('.td-boards').waitFor({ timeout: 10000 });
      await sleep(1000);
      await expectBobLocked('after teacher refresh');

      proxies.bob.cut();
      await waitFor('Bob tile Offline', () => isOffline(teacher, 'Bob'));
      proxies.bob.restore();
      await waitFor('Bob back online', async () => !(await isOffline(teacher, 'Bob')), 20000);
      await sleep(1000);
      await expectBobLocked('after his own reconnect');

      await tileMenu(teacher, 'Bob', 'Unlock');
      await bob.locator('.locked-overlay').waitFor({ state: 'detached', timeout: 5000 });
      await waitFor('Bob shown unlocked on teacher', async () => !(await isLockedOnTeacher(teacher, 'Bob')));
    });

    // ---- teacher refresh ----
    await step('Teacher refresh: same room, viewer mode, boards and question restored', async () => {
      const aliceInk = await inkOnTile(teacher, 'Alice');
      const bobInk = await inkOnTile(teacher, 'Bob');
      await teacher.reload();
      await teacher.locator('.td-boards').waitFor({ timeout: 10000 });
      await waitFor('both tiles redrawn', async () =>
        (await inkOnTile(teacher, 'Alice')) >= aliceInk * 0.9 && (await inkOnTile(teacher, 'Bob')) >= bobInk * 0.9);
      const tiles = await teacher.locator('.td-tile').count();
      if (tiles !== 2) throw new Error(`expected 2 tiles, found ${tiles}`);
      await teacher.locator('.td-question-text', { hasText: QUESTION }).waitFor({ timeout: 5000 });
    });

    // ---- student refresh ----
    await step('Student refresh: Alice resumes the same tile with her drawing (kept in her browser)', async () => {
      // A stroke drawn just before the refresh survives too: the board is saved
      // as the page goes, not only on the timer after each change.
      const before = await inkOnTile(teacher, 'Alice');
      await drawStroke(alice);
      await waitFor('last stroke reaches teacher', async () => (await inkOnTile(teacher, 'Alice')) > before);
      const aliceInk = await inkOnTile(teacher, 'Alice');
      await alice.reload();
      await alice.locator('canvas.drawing-canvas').waitFor();
      // Her own canvas shows the drawing again...
      await waitFor('Alice sees her drawing after refresh', async () =>
        (await alice.locator('canvas.drawing-canvas').evaluate(c => {
          const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
          for (let i = 3; i < data.length; i += 4) if (data[i] > 128) return true;
          return false;
        })));
      // ...and her replay gives the teacher the same board, not a blank tile.
      await waitFor('Alice tile still has her drawing', async () =>
        (await inkOnTile(teacher, 'Alice')) >= aliceInk * 0.9);
      const tiles = await teacher.locator('.td-tile').count();
      if (tiles !== 2) throw new Error(`expected 2 tiles, found ${tiles}`);
      await alice.locator('.question-banner-text', { hasText: QUESTION }).waitFor({ timeout: 5000 });
      await drawStroke(alice);
      await waitFor('Alice draws after refresh', async () => (await inkOnTile(teacher, 'Alice')) > aliceInk);
    });

    // ---- long drop beyond the grace period ----
    await step(`Long drop (> ${graceSeconds}s grace): Bob is removed, then rejoins with his drawing`, async () => {
      const bobInk = await inkOnTile(teacher, 'Bob');
      proxies.bob.cut();
      await waitFor('Bob tile Offline', () => isOffline(teacher, 'Bob'));
      await waitFor('Bob removed after grace period', async () =>
        (await tile(teacher, 'Bob').count()) === 0, (graceSeconds + 15) * 1000);
      proxies.bob.restore();
      await waitFor('Bob rejoined under the same name', async () =>
        (await tile(teacher, 'Bob').count()) === 1, 30000);
      await waitFor('Bob drawing replayed', async () => (await inkOnTile(teacher, 'Bob')) >= bobInk * 0.9);
      if (await bob.locator('.name-input').count()) throw new Error('Bob was sent back to the join page');
    });

    // ---- class-wide lock applies to late joiners ----
    await step('Lock all: a student who joins afterwards starts locked; Unlock all frees everyone', async () => {
      await teacher.getByRole('button', { name: 'Lock all' }).click();
      await alice.locator('.locked-overlay').waitFor({ timeout: 5000 });
      await bob.locator('.locked-overlay').waitFor({ timeout: 5000 });

      await carol.goto(`${proxies.carol.origin}${joinPath}`);
      await carol.locator('.name-input').fill('Carol');
      await carol.getByRole('button', { name: 'Join Session' }).click();
      await carol.locator('.locked-overlay').waitFor({ timeout: 5000 });
      await waitFor('Carol shown locked on teacher', async () =>
        (await tile(teacher, 'Carol').count()) === 1 && (await isLockedOnTeacher(teacher, 'Carol')));

      await teacher.getByRole('button', { name: 'Unlock all' }).click();
      for (const page of [alice, bob, carol]) {
        await page.locator('.locked-overlay').waitFor({ state: 'detached', timeout: 5000 });
      }
      await waitFor('Carol shown unlocked on teacher', async () => !(await isLockedOnTeacher(teacher, 'Carol')));
    });

    // ---- typed answers (Stage 5) ----
    await step('Type mode: Carol types an answer; the teacher sees it through a teacher refresh and her refresh', async () => {
      const typedOnTeacher = async text =>
        ((await tile(teacher, 'Carol').locator('.td-tile-open').getAttribute('aria-label')) ?? '').includes(text);
      await carol.getByRole('button', { name: 'Type your answer' }).click();
      await waitFor('Carol shown typing on teacher', async () =>
        (await tile(teacher, 'Carol').getAttribute('data-input-mode')) === 'type');
      await carol.locator('textarea.type-area').fill('x = 4 because 2x = 8');
      await waitFor('typed answer reaches teacher', () => typedOnTeacher('x = 4 because 2x = 8'));

      await teacher.reload();
      await teacher.locator('.td-boards').waitFor({ timeout: 10000 });
      await waitFor('typed answer back after teacher refresh', () => typedOnTeacher('x = 4 because 2x = 8'));

      await carol.reload();
      await waitFor('Carol still typing after her refresh', async () =>
        (await carol.locator('textarea.type-area').inputValue()) === 'x = 4 because 2x = 8');
      await waitFor('typed answer kept on teacher after her refresh', () => typedOnTeacher('x = 4 because 2x = 8'));
    });

    await step('Pens down: every student sees it and cannot type; Pens up lets them carry on', async () => {
      await teacher.getByRole('button', { name: 'Pens down', exact: true }).click();
      for (const page of [alice, bob, carol]) {
        await page.locator('.frozen-overlay').waitFor({ timeout: 5000 });
      }
      if (!(await carol.locator('textarea.type-area').evaluate(el => el.readOnly))) {
        throw new Error('Carol can still type while pens are down');
      }
      await teacher.locator('.td-frozen-banner').waitFor({ timeout: 5000 });

      // A teacher refresh keeps it on.
      await teacher.reload();
      await teacher.locator('.td-frozen-banner').waitFor({ timeout: 10000 });

      await teacher.locator('.td-frozen-banner').getByRole('button', { name: 'Pens up' }).click();
      for (const page of [alice, bob, carol]) {
        await page.locator('.frozen-overlay').waitFor({ state: 'detached', timeout: 5000 });
      }
      await carol.locator('textarea.type-area').fill('x = 4');
      await waitFor('Carol types again', async () =>
        ((await tile(teacher, 'Carol').locator('.td-tile-open').getAttribute('aria-label')) ?? '').endsWith(': x = 4'));
    });

    await step('Pens down with the countdown: students see it and keep typing, then pens go down', async () => {
      // Picking a time from the menu beside Pens down starts it (and is remembered).
      await teacher.getByRole('button', { name: 'Pens down after…' }).click();
      await teacher.getByRole('menuitemcheckbox', { name: /^10 seconds/ }).click();
      for (const page of [alice, bob, carol]) {
        await page.locator('.freeze-countdown').waitFor({ timeout: 5000 });
      }
      await teacher.locator('.td-frozen-banner', { hasText: 'Pens down in' }).waitFor({ timeout: 5000 });
      // Still writing during the countdown.
      if (await carol.locator('textarea.type-area').evaluate(el => el.readOnly)) {
        throw new Error('Carol could not type during the countdown');
      }
      if (await carol.locator('.frozen-overlay').count()) throw new Error('Pens went down before the countdown ended');

      // A student who refreshes mid-countdown picks up the time left.
      await bob.reload();
      await bob.locator('.freeze-countdown').waitFor({ timeout: 10000 });

      // The countdown ends by itself.
      for (const page of [alice, bob, carol]) {
        await page.locator('.frozen-overlay').waitFor({ timeout: 15000 });
      }
      await teacher.locator('.td-frozen-banner', { hasText: 'Pens down:' }).waitFor({ timeout: 5000 });
      await teacher.locator('.td-frozen-banner').getByRole('button', { name: 'Pens up' }).click();
      for (const page of [alice, bob, carol]) {
        await page.locator('.frozen-overlay').waitFor({ state: 'detached', timeout: 5000 });
      }

      // Cancelling a countdown, and "Pens down now". The button now gives 10 seconds.
      await teacher.getByRole('button', { name: /^Pens down in 10$/ }).click();
      await carol.locator('.freeze-countdown').waitFor({ timeout: 5000 });
      await teacher.locator('.td-frozen-banner').getByRole('button', { name: 'Cancel' }).click();
      await carol.locator('.freeze-countdown').waitFor({ state: 'detached', timeout: 5000 });
      if (await carol.locator('.frozen-overlay').count()) throw new Error('Pens went down after the countdown was cancelled');

      await teacher.getByRole('button', { name: /^Pens down in 10$/ }).click();
      await carol.locator('.freeze-countdown').waitFor({ timeout: 5000 });
      await teacher.locator('.td-frozen-banner').getByRole('button', { name: 'Pens down now' }).click();
      await carol.locator('.frozen-overlay').waitFor({ timeout: 5000 });
      await teacher.locator('.td-frozen-banner').getByRole('button', { name: 'Pens up' }).click();
      await carol.locator('.frozen-overlay').waitFor({ state: 'detached', timeout: 5000 });

      // Back to "straight away" for the rest of the run (that puts pens down at once).
      await teacher.getByRole('button', { name: 'Pens down after…' }).click();
      await teacher.getByRole('menuitemcheckbox', { name: /^Straight away/ }).click();
      await carol.locator('.frozen-overlay').waitFor({ timeout: 5000 });
      await teacher.locator('.td-frozen-banner').getByRole('button', { name: 'Pens up' }).click();
      await carol.locator('.frozen-overlay').waitFor({ state: 'detached', timeout: 5000 });
      await teacher.getByRole('button', { name: 'Pens down', exact: true }).waitFor({ timeout: 5000 });
    });

    await step('Spotlight: the teacher shows Alice\'s board to the class, live, through a refresh; then stops', async () => {
      await tile(teacher, 'Alice').click({ button: 'right' });
      await teacher.locator('.td-menu').getByRole('menuitem', { name: /^Show to class/ }).click();

      // Everyone else sees it, without her name; Alice is told hers is on screen.
      for (const page of [bob, carol]) {
        await page.locator('.spotlight-overlay').waitFor({ timeout: 5000 });
        const title = await page.locator('.spotlight-title').textContent();
        if (!title.includes('Look at this answer')) throw new Error(`Unexpected spotlight title: ${title}`);
      }
      await alice.locator('.spotlight-own').waitFor({ timeout: 5000 });
      if (await alice.locator('.spotlight-overlay').count()) throw new Error('Alice is shown her own board as a spotlight');
      await teacher.locator('.td-spotlight-banner').waitFor({ timeout: 5000 });

      const spotlightInk = page => page.locator('.spotlight-board canvas').evaluate(canvas => {
        const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        let ink = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] > 128 && data[i] + data[i + 1] + data[i + 2] < 600) ink++;
        }
        return ink;
      });

      // Her existing drawing arrives (she replays it), then new strokes appear live.
      await waitFor('Alice\'s board on Bob\'s screen', async () => (await spotlightInk(bob)) > 0);
      const before = await spotlightInk(bob);
      await drawStroke(alice);
      await waitFor('Alice\'s new stroke on Bob\'s screen', async () => (await spotlightInk(bob)) > before);

      // Watching blocks Carol's own typing.
      if (!(await carol.locator('textarea.type-area').evaluate(el => el.readOnly))) {
        throw new Error('Carol can type while watching the spotlight');
      }

      // Show the name.
      await teacher.locator('.td-spotlight-banner').getByRole('button', { name: 'Show name' }).click();
      await waitFor('name shown to students', async () =>
        ((await bob.locator('.spotlight-title').textContent()) ?? '').includes('Alice\'s answer'));

      // A refresh brings the spotlight back, with the whole board.
      await bob.reload();
      await bob.locator('.spotlight-overlay').waitFor({ timeout: 10000 });
      await waitFor('Alice\'s board on Bob\'s screen after his refresh', async () => (await spotlightInk(bob)) > 0);

      await teacher.locator('.td-spotlight-banner').getByRole('button', { name: 'Stop showing' }).click();
      for (const page of [bob, carol]) {
        await page.locator('.spotlight-overlay').waitFor({ state: 'detached', timeout: 5000 });
      }
      await alice.locator('.spotlight-own').waitFor({ state: 'detached', timeout: 5000 });
      await carol.locator('textarea.type-area').fill('x = 4');
    });

    await step('Next question with a picture: boards clear, the picture is behind everyone\'s ink, students carry on', async () => {
      // A pale blue picture (light enough not to count as ink on the tiles).
      const dataUrl = await teacher.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 400;
        canvas.height = 300;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#b8dcff';
        ctx.fillRect(0, 0, 400, 300);
        return canvas.toDataURL('image/png');
      });
      const png = Buffer.from(dataUrl.split(',')[1], 'base64');

      await teacher.getByRole('button', { name: 'Next question' }).click();
      await teacher.locator('.td-dialog input[type="file"]').setInputFiles({ name: 'diagram.png', mimeType: 'image/png', buffer: png });
      await teacher.locator('.td-picture-preview').waitFor({ timeout: 10000 });
      await teacher.locator('#question').fill('Label the diagram');
      if (!(await teacher.getByRole('checkbox', { name: /Start fresh/ }).isChecked())) throw new Error('Start fresh should be on');
      await teacher.locator('.td-dialog').getByRole('button', { name: 'Next question' }).click();

      await teacher.locator('.td-question-text', { hasText: 'Label the diagram' }).waitFor({ timeout: 5000 });
      await teacher.locator('.td-question-picture').waitFor({ timeout: 5000 });
      for (const page of [alice, bob]) {
        await page.locator('.question-banner-text', { hasText: 'Label the diagram' }).waitFor({ timeout: 5000 });
      }

      // Boards cleared (Carol's typed answer too).
      await waitFor('Alice\'s board cleared', async () => (await inkOnTile(teacher, 'Alice')) === 0);
      await waitFor('Carol\'s typed answer cleared', async () =>
        (await carol.locator('textarea.type-area').inputValue()) === '');

      // The picture is behind the ink: on Alice's own board and on her tile.
      const isBlue = ([r, g, b]) => b > 200 && b - r > 40;
      const centre = canvas => {
        const { data } = canvas.getContext('2d').getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1);
        return [data[0], data[1], data[2]];
      };
      await waitFor('picture on Alice\'s board', async () =>
        isBlue(await alice.locator('canvas.background-canvas').evaluate(centre)));
      await waitFor('picture on Alice\'s tile', async () =>
        isBlue(await tile(teacher, 'Alice').locator('canvas').evaluate(centre)));

      // Students write on top of it; the eraser doesn't rub the picture out.
      await drawStroke(alice);
      await waitFor('Alice draws on the picture', async () => (await inkOnTile(teacher, 'Alice')) > 0);
      await carol.locator('textarea.type-area').fill('x = 4');
    });

    await step('Board shape: tiles show each board at its own shape; rotating keeps a drawn board\'s shape, an empty one follows the screen', async () => {
      // The board margin colour (shared/boardShape.ts), at a point on Bob's tile.
      const tilePixel = (fx, fy) => tile(teacher, 'Bob').locator('canvas').evaluate((canvas, [x, y]) => {
        const { data } = canvas.getContext('2d').getImageData(
          Math.floor(canvas.width * x), Math.floor(canvas.height * y), 1, 1);
        return [data[0], data[1], data[2]];
      }, [fx, fy]);
      const isMargin = ([r, g, b]) => r === 0xe3 && g === 0xe6 && b === 0xeb;
      const boardShape = async () => {
        const box = await bob.locator('canvas.drawing-canvas').boundingBox();
        return box.width / box.height;
      };

      // Bob's window is wider than 4:3: his tile has margins above and below.
      await waitFor('Bob\'s tile shows a wide board', async () =>
        isMargin(await tilePixel(0.5, 0.01)) && !isMargin(await tilePixel(0.01, 0.5)));

      // He draws, then turns his iPad round: the board keeps its shape.
      await drawStroke(bob);
      await waitFor('Bob\'s stroke reaches the teacher', async () => (await inkOnTile(teacher, 'Bob')) > 0);
      const landscape = await boardShape();
      await bob.setViewportSize({ width: 700, height: 1000 });
      await waitFor('Bob\'s board keeps its shape on the portrait screen', async () => {
        const box = await bob.locator('canvas.drawing-canvas').boundingBox();
        return box.width <= 700 && Math.abs(box.width / box.height - landscape) < 0.02;
      });
      if (!isMargin(await tilePixel(0.5, 0.01))) throw new Error('Bob\'s tile should still show a wide board');

      // Cleared, the board takes the portrait shape, on his screen and the tile.
      teacher.once('dialog', dialog => dialog.accept());
      await tileMenu(teacher, 'Bob', 'Clear board');
      await waitFor('Bob\'s empty board takes the portrait shape', async () => Math.abs((await boardShape()) - 0.7) < 0.05);
      await waitFor('Bob\'s tile shows a portrait board', async () =>
        isMargin(await tilePixel(0.02, 0.5)) && !isMargin(await tilePixel(0.5, 0.5)));

      await bob.setViewportSize({ width: 1280, height: 860 });
      await waitFor('Bob\'s board is wide again', async () => (await boardShape()) > 1.3);
      await waitFor('Bob\'s tile shows a wide board again', async () => isMargin(await tilePixel(0.5, 0.01)));
    });

    await step('Eraser takes off whole strokes (undo puts them back); pen size is on the pen button', async () => {
      const ink = () => inkOnTile(teacher, 'Bob');
      const near = (value, target) => Math.abs(value - target) <= target * 0.25;
      await waitFor('Bob\'s board starts empty', async () => (await ink()) === 0);

      await drawStroke(bob);
      await waitFor('Bob\'s first stroke', async () => (await ink()) > 0);
      const one = await settledInk(teacher, 'Bob');
      await drawStroke(bob);
      await waitFor('Bob\'s second stroke', async () => (await ink()) > one * 1.5);
      const two = await settledInk(teacher, 'Bob');

      // A short rub across the second stroke, between its points, takes all of it off.
      await bob.getByRole('button', { name: 'Eraser', exact: true }).click();
      const box = await bob.locator('canvas.drawing-canvas').boundingBox();
      const y = box.y + box.height * strokeLine(strokeRow - 1);
      await bob.mouse.move(box.x + box.width * 0.51, y - 20);
      await bob.mouse.down();
      await bob.mouse.move(box.x + box.width * 0.51, y + 20, { steps: 4 });
      await bob.mouse.up();
      await waitFor('the second stroke comes off Bob\'s tile', async () => near(await ink(), one));

      await bob.getByRole('button', { name: 'Undo', exact: true }).click();
      await waitFor('undo puts it back', async () => near(await ink(), two));
      await bob.getByRole('button', { name: 'Redo', exact: true }).click();
      await waitFor('redo takes it off again', async () => near(await ink(), one));

      // Tapping the pen in use opens its sizes; the colour button has colours only.
      await bob.getByRole('button', { name: 'Pen', exact: true }).click();
      await bob.getByRole('button', { name: 'Pen size', exact: true }).click();
      await bob.getByRole('dialog', { name: 'Pen size' }).getByRole('button', { name: 'Extra thick' }).click();
      await bob.keyboard.press('Escape');
      await bob.getByRole('button', { name: /^Colour: / }).click();
      if (await bob.getByRole('dialog', { name: 'Colour' }).getByRole('group', { name: 'Size' }).count() !== 0) {
        throw new Error('The colour panel should not have sizes');
      }
      await bob.keyboard.press('Escape');
      await drawStroke(bob);
      await waitFor('an extra thick stroke', async () => (await ink()) > one * 3);

      teacher.once('dialog', dialog => dialog.accept());
      await tileMenu(teacher, 'Bob', 'Clear board');
      await waitFor('Bob\'s board cleared', async () => (await ink()) === 0);
    }, async () => {
      // Whatever happened, Bob gets the pen back, so later steps draw ink.
      await bob.keyboard.press('Escape').catch(() => {});
      const pen = bob.getByRole('button', { name: 'Pen', exact: true });
      if (await pen.count()) await pen.click().catch(() => {});
    });

    await step('Student downloads an image of the board; the bin on the tool rail clears it after asking', async () => {
      const ink = () => inkOnTile(teacher, 'Bob');
      await drawStroke(bob);
      await waitFor('Bob draws', async () => (await ink()) > 0);

      await bob.getByRole('button', { name: 'More', exact: true }).click();
      const [download] = await Promise.all([
        bob.waitForEvent('download'),
        bob.getByRole('button', { name: 'Download image' }).click(),
      ]);
      if (!/^Bob \d{4}-\d{2}-\d{2} \d{2}-\d{2}\.png$/.test(download.suggestedFilename())) {
        throw new Error(`Unexpected file name ${download.suggestedFilename()}`);
      }
      const bytes = await readFile(await download.path());
      if (bytes.length < 1000 || bytes.readUInt32BE(0) !== 0x89504e47) throw new Error('The download is not a PNG image');

      // Cancel keeps the board; Clear wipes it here and on the tile.
      await bob.getByRole('button', { name: 'Clear board', exact: true }).click();
      await bob.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
      if ((await ink()) === 0) throw new Error('Cancel should keep the board');
      await bob.getByRole('button', { name: 'Clear board', exact: true }).click();
      await bob.getByRole('alertdialog').getByRole('button', { name: 'Clear', exact: true }).click();
      await waitFor('Bob\'s board cleared from the rail', async () => (await ink()) === 0);
    });

    // ---- server restart (e.g. a container update) keeps the lesson going ----
    // (Skipped on Windows, where a process can't be asked to stop gracefully.)
    if (restartServer) await step('Server restart: rooms come back, students resume with their boards and lock state', async () => {
      await tileMenu(teacher, 'Alice', 'Lock');
      await alice.locator('.locked-overlay').waitFor({ timeout: 5000 });
      await waitFor('ink on Alice tile', async () => (await inkOnTile(teacher, 'Alice')) > 0);
      const aliceInk = await inkOnTile(teacher, 'Alice');

      await restartServer();

      // Every page reconnects on its own (the restart dropped all of them).
      for (const [page, who] of [[teacher, 'teacher'], [alice, 'Alice'], [bob, 'Bob'], [carol, 'Carol']]) {
        await waitFor(`${who} reconnected after restart`, async () => (await bannerText(page)) === null, 45000);
      }
      for (const [page, name] of [[alice, 'Alice'], [bob, 'Bob'], [carol, 'Carol']]) {
        if (await page.locator('.name-input').count()) throw new Error(`${name} was sent back to the join page`);
      }

      // A teacher page that survived the restart still shows its old tiles, so
      // reload it: now the room, students, lock state and drawings can only
      // come from the restored server and the students replaying their boards.
      await teacher.reload();
      await teacher.locator('.td-boards').waitFor({ timeout: 10000 });
      for (const name of ['Alice', 'Bob', 'Carol']) {
        await waitFor(`${name} online on the reloaded dashboard`, async () =>
          (await tile(teacher, name).count()) === 1 && !(await isOffline(teacher, name)), 20000);
      }
      await waitFor('Alice drawing replayed after restart', async () =>
        (await inkOnTile(teacher, 'Alice')) >= aliceInk * 0.9);
      await waitFor('Alice still shown locked on teacher', () => isLockedOnTeacher(teacher, 'Alice'));
      await teacher.locator('.td-question-picture').waitFor({ timeout: 5000 });
      await waitFor('picture still loads after restart', () =>
        teacher.locator('.td-question-picture').evaluate(img => img.complete && img.naturalWidth > 0));
      await waitFor("Carol's typed answer replayed after restart", async () =>
        ((await tile(teacher, 'Carol').locator('.td-tile-open').getAttribute('aria-label')) ?? '').endsWith(': x = 4'));
      await alice.locator('.locked-overlay').waitFor({ timeout: 5000 });

      // The teacher is still in charge of the room after the restart.
      await tileMenu(teacher, 'Alice', 'Unlock');
      await alice.locator('.locked-overlay').waitFor({ state: 'detached', timeout: 5000 });
      await drawStroke(alice);
      await waitFor('new stroke after restart reaches teacher', async () =>
        (await inkOnTile(teacher, 'Alice')) > aliceInk);
    });

    // ---- new join code (a photo of the QR code got shared) ----
    await step('New join code: the old link stops working, the new one works, students already in stay', async () => {
      await teacher.getByRole('button', { name: 'Join', exact: true }).click();
      teacher.once('dialog', dialog => dialog.accept());
      await teacher.getByRole('button', { name: 'New join code' }).click();
      await teacher.locator('.td-note').waitFor({ timeout: 5000 });
      const newUrl = new URL(await teacher.locator('.td-join-url').textContent());
      const newPath = `${newUrl.pathname}${newUrl.search}`;
      if (newPath === joinPath) throw new Error('join link did not change');

      // Someone with the old link can't get in.
      const outsider = await newPage();
      await outsider.goto(`${proxies.carol.origin}${joinPath}`);
      await outsider.locator('.name-input').fill('Mallory');
      await outsider.getByRole('button', { name: 'Join Session' }).click();
      await outsider.locator('.error-message', { hasText: 'no longer works' }).waitFor({ timeout: 5000 });
      await outsider.context().close();

      // Bob, already in the room with the old link in his address bar, refreshes:
      // he resumes as himself, and his address bar now holds the new code.
      await bob.reload();
      await bob.locator('canvas.drawing-canvas').waitFor({ timeout: 10000 });
      if (await bob.locator('.name-input').count()) throw new Error('Bob was sent back to the join page');
      await waitFor("Bob's address bar has the new code", async () =>
        new URL(bob.url()).searchParams.get('token') === newUrl.searchParams.get('token'));

      // The new link works for a newcomer, and the teacher sees everyone.
      const dave = await newPage();
      await dave.goto(`${proxies.carol.origin}${newPath}`);
      await dave.locator('.name-input').fill('Dave');
      await dave.getByRole('button', { name: 'Join Session' }).click();
      await dave.locator('canvas.drawing-canvas').waitFor({ timeout: 10000 });

      await teacher.getByRole('button', { name: 'Boards', exact: true }).click();
      await teacher.locator('.td-grid').waitFor();
      for (const name of ['Alice', 'Bob', 'Carol', 'Dave']) {
        await waitFor(`${name} online`, async () =>
          (await tile(teacher, name).count()) === 1 && !(await isOffline(teacher, name)));
      }
      if ((await tile(teacher, 'Mallory').count()) !== 0) throw new Error('Mallory got in with the old link');
      await drawStroke(bob);
      await waitFor("Bob's new stroke reaches the teacher", async () => (await inkOnTile(teacher, 'Bob')) > 0);
    });

    // ---- large view and downloads ----
    await step('Large view: open a board, step to the next student and back, Escape closes it', async () => {
      await tile(teacher, 'Alice').getByRole('button', { name: /board large/ }).click();
      const focus = teacher.locator('.td-focus');
      await focus.locator('h2', { hasText: 'Alice' }).waitFor({ timeout: 5000 });
      await teacher.keyboard.press('ArrowRight');
      await waitFor('the next student shown', async () =>
        !(await focus.locator('h2').textContent()).includes('Alice'), 5000);
      await teacher.keyboard.press('ArrowLeft');
      await focus.locator('h2', { hasText: 'Alice' }).waitFor({ timeout: 5000 });
      await teacher.keyboard.press('Escape');
      await focus.waitFor({ state: 'detached', timeout: 5000 });
    });

    await step('Download all boards: a zip with one image per student, named after them and the time', async () => {
      await teacher.getByRole('button', { name: 'More', exact: true }).click();
      const [download] = await Promise.all([
        teacher.waitForEvent('download', { timeout: 15000 }),
        teacher.getByRole('menuitem', { name: /Download all boards/ }).click(),
      ]);
      if (!/^E2E reconnect \d{4}-\d{2}-\d{2} \d{2}-\d{2}\.zip$/.test(download.suggestedFilename())) {
        throw new Error(`unexpected zip name: ${download.suggestedFilename()}`);
      }
      const names = zipEntryNames(await readFile(await download.path()));
      for (const name of ['Alice', 'Bob', 'Carol', 'Dave']) {
        if (!names.some(n => new RegExp(`^${name} \\d{4}-\\d{2}-\\d{2} \\d{2}-\\d{2}\\.png$`).test(n))) {
          throw new Error(`no image for ${name} in ${names.join(', ')}`);
        }
      }
    });

    // ---- closed tab (last: it replaces the teacher page) ----
    await step('Teacher closes the tab and reopens the room from "Your rooms"; a second tab takes over; Leave room forgets it', async () => {
      const context = teacher.context();
      await teacher.close();
      const reopened = await context.newPage();
      reopened.on('pageerror', err => pageErrors.push(`teacher (reopened): ${err.message}`));
      await reopened.goto(`${proxies.teacher.origin}/teacher`);
      const entry = reopened.locator('.td-my-room', { hasText: 'E2E reconnect' });
      await entry.waitFor({ timeout: 10000 });
      await entry.getByRole('button', { name: 'Reopen' }).click();
      await reopened.locator('.td-boards').waitFor({ timeout: 10000 });
      for (const name of ['Alice', 'Bob', 'Carol']) {
        await waitFor(`${name} back on the reopened dashboard`, async () => (await tile(reopened, name).count()) === 1, 15000);
      }
      await waitFor('Alice drawing replayed to the reopened dashboard', async () => (await inkOnTile(reopened, 'Alice')) > 0, 15000);

      // The same room in a second tab: the first one steps aside, then takes it back.
      const second = await context.newPage();
      second.on('pageerror', err => pageErrors.push(`teacher (second tab): ${err.message}`));
      await second.goto(reopened.url());
      await second.locator('.td-boards').waitFor({ timeout: 10000 });
      await reopened.getByRole('heading', { name: 'Open in another tab' }).waitFor({ timeout: 5000 });
      await reopened.getByRole('button', { name: 'Use it here' }).click();
      await second.getByRole('heading', { name: 'Open in another tab' }).waitFor({ timeout: 5000 });
      await reopened.locator('.td-boards').waitFor({ timeout: 10000 });
      await waitFor('Alice drawing on the dashboard taken back', async () => (await inkOnTile(reopened, 'Alice')) > 0, 15000);
      const before = await inkOnTile(reopened, 'Alice');
      await drawStroke(alice);
      await waitFor('live strokes reach the tab that took the room back', async () => (await inkOnTile(reopened, 'Alice')) > before, 10000);
      await second.close();

      // Leaving takes the room off this browser's list.
      await reopened.getByRole('button', { name: 'More', exact: true }).click();
      reopened.once('dialog', dialog => dialog.accept());
      await reopened.getByRole('menuitem', { name: /Leave room/ }).click();
      await reopened.locator('#roomName').waitFor({ timeout: 5000 });
      if (await reopened.locator('.td-my-room', { hasText: 'E2E reconnect' }).count()) {
        throw new Error('the room is still listed after Leave room');
      }
    });
  } finally {
    await browser.close();
    Object.values(proxies).forEach(proxy => proxy.close());
  }

  if (pageErrors.length) {
    failed = true;
    console.log(`\nUncaught page errors:\n  ${pageErrors.join('\n  ')}`);
  }
  const passedCount = results.filter(r => r.ok).length;
  console.log(`\n${passedCount}/${results.length} scenarios passed`);
  return !failed;
}
