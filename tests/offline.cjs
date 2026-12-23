const { chromium } = require('playwright');
const assert = require('node:assert/strict');
// Run against a local production build with Playwright and Chromium installed.
// npm run build && npm start  (in another terminal: node tests/offline.cjs)
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const origin = process.env.TEST_ORIGIN || 'http://127.0.0.1:3000';
const profile = mkdtempSync(join(tmpdir(), 'mixer-offline-'));

function silentWav() {
  const data = Buffer.alloc(44 + 8000 * 2 * 4);
  data.write('RIFF');
  data.writeUInt32LE(data.length - 8, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(8000, 24);
  data.writeUInt32LE(16000, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(data.length - 44, 40);
  return data;
}

(async () => {
  let page, context;
  try {
    let wp = 0,
      audio = 0,
      fail = true;
    const songs = ['Grace', 'Goodness', 'Joy', 'Mercy', 'Hope', 'Peace'].map(
      (name, i) => ({
        id: i + 1,
        slug: 'song' + i,
        title: { rendered: name },
        track_data: {
          song_name: name,
          total_size_mb: 1,
          tracks: ['Piano', 'Bass'].map((display_name, k) => ({
            converted_filename: k + '.wav',
            display_name,
            size_mb: 0.5,
            url: origin + '/mock/' + i + '/' + k + '.wav',
          })),
        },
      }),
    );
    async function launch(offline) {
      const context = await chromium.launchPersistentContext(profile, {
        offline,
        executablePath: process.env.CHROMIUM_PATH,
        viewport: { width: 1024, height: 768 },
        hasTouch: true,
      });
      context.setDefaultTimeout(10500);
      context.on('page', (p) => {
        p.on('pageerror', (e) => console.log('error', e.message));
        p.on('dialog', (d) => {
          console.log('dialog', d.message());
          d.accept();
        });
        p.on('console', (m) => {
          if (m.type() === 'error')
            console.log('console', m.text().slice(0, 210));
        });
      });
      context.on('response', (r) => {
        if (r.status() >= 400) console.log(r.status(), r.url());
      });
      await context.route('**/rehearsal_materials**', (r) => {
        wp++;
        return r.fulfill({
          json: songs,
          headers: { 'Access-Control-Allow-Origin': '*' },
        });
      });
      await context.route('**/mock/**/*.wav', (r) => {
        audio++;
        return r.fulfill({
          body:
            fail && r.request().url().includes('/2/1.wav')
              ? Buffer.from('bad audio')
              : silentWav(),
          contentType: 'audio/wav',
        });
      });
      return context;
    }
    context = await launch(false);
    page = await context.newPage();
    await page.goto(origin + '/');
    await page.getByText(/Open Mixer/).click();
    await page.getByText(/Add Songs/).click();
    for (const song of songs)
      await page
        .getByRole('button', {
          name: 'Add ' + song.track_data.song_name,
          exact: true,
        })
        .click();
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByText('Peace', { exact: true }).waitFor();
    console.log(
      'added',
      wp,
      audio,
      await page.evaluate(async () => [
        !!navigator.serviceWorker.controller,
        await caches.keys(),
      ]),
    );
    await page.getByText('Download Setlist').click();
    await page.getByText('Failed', { exact: true }).waitFor();
    await page.getByText('✓ Downloaded', { exact: true }).nth(4).waitFor();
    console.log('partial', wp, audio);
    assert.equal(audio, 13);
    fail = false;
    await page.getByText('Download Setlist').click();
    await page.getByText(/Ready offline/).waitFor();
    assert.equal(audio, 14);
    console.log('complete', wp, audio);
    await page.evaluate(() => {
      localStorage.removeItem('natural_mixer_songs_cache');
      localStorage.removeItem('natural_mixer_songs_cache_timestamp');
    });
    await context.close();
    context = await launch(true);
    page = await context.newPage();
    await page.goto(origin + '/');
    await page.getByText(/Open Mixer/).click();
    await page.getByText(/Ready offline/).waitFor();
    for (const song of songs) {
      const title = song.track_data.song_name;
      await page.locator('button').filter({ hasText: title }).tap();
      await page.locator('h1').getByText(title).waitFor();
      await page.getByRole('button', { name: 'Play', exact: true }).click();
      await page.getByText('0:01', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Stop', exact: true }).click();
      console.log('offline playback', title);
    }
    await page.goto(
      origin + '/mixer?setlist=__GLOBAL_QUEUE__&song=song4&index=4',
    );
    await page.locator('h1').getByText('Hope').waitFor();
    await page.getByText(/Ready offline/).waitFor();
    console.log('deep link ok');
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          const req = indexedDB.open('NaturalMixerDB');
          req.onsuccess = () => {
            const tx = req.result.transaction('cachedTracks', 'readwrite');
            const row = tx
              .objectStore('cachedTracks')
              .index('[songId+trackFilename]')
              .openCursor(IDBKeyRange.only([1, '1.wav']));
            row.onsuccess = () => row.result.delete();
            tx.oncomplete = () => resolve(true);
          };
        }),
    );
    await context.setOffline(false);
    await page.goto(origin + '/mixer');
    await page.locator('h1').getByText('Goodness').waitFor();
    await page.getByText('Download Setlist').waitFor();
    console.log('missing track detected, selected second song', wp, audio);
    assert.equal(wp, 1);
    assert.equal(audio, 14);
    await page.getByText('Download Setlist').click();
    await page.getByText(/Ready offline/).waitFor();
    assert.equal(audio, 15);
    console.log('PASS repaired only one stem');

    // A named setlist saved in reverse order should be restored from the app icon.
    await page.evaluate(
      (slugs) =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open('NaturalMixerDB');
          req.onsuccess = () => {
            const tx = req.result.transaction('setlists', 'readwrite');
            tx.objectStore('setlists').put({
              id: 'sunday',
              name: 'Sunday Morning',
              songSlugs: slugs,
            });
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => reject(tx.error);
          };
        }),
      songs.map((s) => s.slug).reverse(),
    );
    await page.goto(origin + '/setlist/sunday');
    await page.getByText('Ready offline', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('preparedSetlist')), 'sunday');
    await context.close();
    context = await launch(true);
    page = await context.newPage();
    await page.goto(origin + '/');
    await page.getByText(/Open Mixer/).click();
    await page.getByText('Sunday Morning', { exact: true }).waitFor();
    await page.locator('h1').getByText('Peace').waitFor();
    await page.getByText(/Ready offline/).waitFor();
    await page.getByText('Next', { exact: true }).tap();
    await page.locator('h1').getByText('Hope').waitFor();
    await page.getByRole('button', { name: 'Play', exact: true }).tap();
    await page.getByText('0:01', { exact: true }).waitFor();
    assert.equal(wp, 1);
    assert.equal(audio, 15);
    console.log('PASS named setlist across offline restart');
  } catch (e) {
    console.log(
      e.message,
      await page
        ?.locator('body')
        .innerText({ timeout: 1200 })
        .catch(() => ''),
    );
    process.exitCode = 1;
  } finally {
    await context?.close();
    rmSync(profile, { recursive: true, force: true });
  }
})();
