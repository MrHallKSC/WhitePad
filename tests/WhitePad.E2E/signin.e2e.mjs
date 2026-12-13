// School sign-in, using the development stand-in for Microsoft sign-in
// (Auth:Mode Dev): teachers sign in to start a room, signed-in students join
// under their account name, signed-out students still type a name.
import { chromium } from 'playwright';

const tile = (teacher, name) =>
  teacher.locator('.td-tile', { has: teacher.locator('.td-tile-name', { hasText: name }) });

async function devSignIn(page, name, { teacher }) {
  await page.locator('#name').fill(name);
  await page.locator('#teacher').setChecked(teacher);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export async function runSignInSuite({ serverPort, headed = false }) {
  const origin = `http://127.0.0.1:${serverPort}`;
  let failed = false;

  async function step(name, fn) {
    const started = Date.now();
    try {
      await fn();
      console.log(`  PASS  ${name} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
    } catch (err) {
      failed = true;
      console.log(`  FAIL  ${name}\n        ${String(err?.message ?? err).split('\n')[0]}`);
    }
  }

  const browser = await chromium.launch({ headless: !headed });
  const newPage = async () =>
    (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  const teacher = await newPage();
  const ada = await newPage();
  const grace = await newPage();
  const pageErrors = [];
  for (const [who, page] of Object.entries({ teacher, ada, grace })) {
    page.on('pageerror', err => pageErrors.push(`${who}: ${err.message}`));
  }

  console.log('\nSchool sign-in suite (development sign-in)');

  try {
    let joinPath;

    await step('Teacher is asked to sign in (no staff code), signs in and starts a room', async () => {
      await teacher.goto(`${origin}/teacher`);
      // The silent attempt comes back signed out, so the page offers a button.
      await teacher.getByRole('link', { name: 'Sign in with school account' }).click();
      await teacher.waitForURL(/\/auth\/dev/);
      await devSignIn(teacher, 'Ms Teacher', { teacher: true });
      await teacher.locator('.td-account', { hasText: 'Ms Teacher' }).waitFor({ timeout: 5000 });
      if (await teacher.locator('#staffCode').count()) throw new Error('staff code asked for with sign-in on');
      await teacher.locator('#roomName').fill('E2E sign-in');
      await teacher.getByRole('button', { name: 'Create room' }).click();
      const joinUrl = new URL(await teacher.locator('.td-join-url').textContent());
      joinPath = `${joinUrl.pathname}${joinUrl.search}`;
      await teacher.getByRole('button', { name: 'Boards', exact: true }).click();
      await teacher.locator('.td-boards').waitFor();
    });

    await step('Signed-out student sees the name form with a sign-in link, signs in and joins under her account name', async () => {
      await ada.goto(`${origin}${joinPath}`);
      await ada.locator('.name-input').waitFor({ timeout: 5000 });
      await ada.getByRole('link', { name: 'Sign in with school account' }).click();
      await devSignIn(ada, 'Ada Lovelace', { teacher: false });
      await ada.locator('canvas.drawing-canvas').waitFor({ timeout: 10000 });
      await tile(teacher, 'Ada Lovelace').waitFor({ timeout: 5000 });
    });

    await step('Student who stays signed out still joins with a typed name', async () => {
      await grace.goto(`${origin}${joinPath}`);
      await grace.locator('.name-input').fill('Grace');
      await grace.getByRole('button', { name: 'Join Session' }).click();
      await grace.locator('canvas.drawing-canvas').waitFor();
      await tile(teacher, 'Grace').waitFor({ timeout: 5000 });
    });

    await step('Signed-in student refreshing comes straight back as herself', async () => {
      await ada.reload();
      await ada.locator('canvas.drawing-canvas').waitFor({ timeout: 10000 });
      if (await tile(teacher, 'Ada Lovelace').count() !== 1) throw new Error('expected exactly one Ada tile');
    });

    await step('Students cannot start rooms', async () => {
      const page = await ada.context().newPage();
      await page.goto(`${origin}/teacher`);
      await page.getByText('Only staff can start rooms.').waitFor({ timeout: 5000 });
      await page.close();
    });

    await step('Teacher refresh reopens the room (same account)', async () => {
      await teacher.reload();
      await tile(teacher, 'Ada Lovelace').waitFor({ timeout: 10000 });
      await tile(teacher, 'Grace').waitFor({ timeout: 5000 });
    });

    await step('Switching accounts in one browser keeps boards separate and signing out clears them', async () => {
      const keys = () => ada.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('whitepad.studentSession.')));
      const [first] = await keys();
      if (!first) throw new Error('missing first session');
      await ada.context().request.post(origin + '/auth/dev', { form: { name: 'Second Pupil' } });
      await ada.reload();
      await ada.locator('canvas.drawing-canvas').waitFor({ timeout: 10000 });
      await tile(teacher, 'Second Pupil').waitFor({ timeout: 5000 });
      if (!(await keys()).some(k => k !== first)) throw new Error('session key reused across accounts');
      await ada.getByRole('button', { name: 'More', exact: true }).click();
      await ada.getByRole('button', { name: 'Sign out' }).click();
      await ada.waitForURL('**/teacher*');
      if (await ada.evaluate(() => Object.keys(localStorage).some(k => /^whitepad\.(studentSession|board)\./.test(k))))
        throw new Error('student data remained after sign-out');
    });

    await step('Teacher signs out from the More menu', async () => {
      await teacher.getByRole('button', { name: 'More' }).click();
      await teacher.getByRole('menuitem', { name: /Sign out/ }).click();
      await teacher.getByRole('link', { name: 'Sign in with school account' }).waitFor({ timeout: 5000 });
      const me = await teacher.evaluate(async () => (await fetch('/api/me')).json());
      if (me.signedIn) throw new Error('still signed in after signing out');
    });

    if (pageErrors.length) {
      failed = true;
      console.log(`  FAIL  page errors:\n        ${pageErrors.join('\n        ')}`);
    }
  } finally {
    await browser.close();
  }

  return !failed;
}
