// Invisible Dongles as a library: instruments from other apps (glass harp, Frisky, Orbitakt) played in a jam.
// Serves a checkout of samuelling/invisibledongles as the library, as the gear wall would load it from GitHub.
//   node server/dev.js &  (8787)        node tests/dongles.test.cjs [base] [path to an invisibledongles checkout]
//   node tests/dongles.test.cjs [base] featured     uses the copy pinned in FEATURED (from jsDelivr), as players get it
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const BASE = process.argv[2] || 'http://localhost:8787/';
const PINNED = process.argv[3] === 'featured';
const ID_DIR = (!PINNED && process.argv[3]) || path.join(__dirname, '..', '..', 'InvisibleDongles');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) failures++; };

(async () => {
  const srv = spawn('python3', ['-I', path.join(__dirname, '..', 'tools', 'serve-library.py'), ID_DIR, '--port', '8794']);
  await sleep(800);
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns'] });
  const errors = [];
  const mk = async (q, name) => { const c = await browser.newContext(); const p = await c.newPage(); p.on('pageerror', (e) => errors.push(name + ': ' + e.message)); await p.goto(BASE + q); await p.fill('#nameIn', name); return p; };
  // loudness of the whole room's mix in one browser, over a while
  const listen = (p, ms) => p.evaluate(async (ms) => {
    const ctx = JJ.engine.ctx, an = ctx.createAnalyser(); an.fftSize = 2048; ctx.resume(); JJ.engine.songOut.connect(an);
    const b = new Float32Array(2048); let pk = 0;
    for (let t = 0; t < ms; t += 40) { await new Promise((r) => setTimeout(r, 40)); an.getFloatTimeDomainData(b); let s = 0; for (const x of b) s += x * x; pk = Math.max(pk, Math.sqrt(s / b.length)); }
    JJ.engine.songOut.disconnect(an); return pk;
  }, ms);
  const play = (p, notes) => p.evaluate(async (notes) => { const s = (ms) => new Promise((r) => setTimeout(r, ms)); for (const n of notes) { JJ.input.press(n, 100); await s(220); JJ.input.release(n); await s(80); } }, notes);
  try {
    const A = await mk('?lag=30', 'Sam');
    await A.click('#startBtn'); await A.waitForSelector('#studio:not(.hide)');
    const code = await A.textContent('#roomCode');
    const B = await mk(`?room=${code}&lag=30`, 'Matt');
    await B.click('#joinBtn'); await B.waitForSelector('#studio:not(.hide)');
    for (let i = 0; i < 60; i++) { const ok = await Promise.all([A, B].map((p) => p.evaluate(() => JJ.clock.locked && JJ.S.players.size === 1))); if (ok.every(Boolean)) break; await sleep(300); }
    await sleep(2000);

    let libId;
    if (PINNED) {   // the gear wall loads its featured libraries when it opens
      await A.click('#addSlot');
      for (let i = 0; i < 50 && !libId; i++) { await sleep(300); libId = await A.evaluate(() => (JJ.engine.libs.has('dongles') ? 'dongles' : null)); }
      const tiles = await A.$$eval('#libCards .tile .ptag b', (n) => n.map((x) => x.textContent));
      check(tiles.includes('Glass harp') && tiles.includes('Orbitakt kit') && tiles.filter((t) => t === 'Acoustic').length === 1, `the gear wall hangs them, one Acoustic (${tiles.filter((t) => /Glass|Frisky|Orbitakt|Acoustic/.test(t)).join(', ')})`);
      await A.keyboard.press('Escape');
    } else libId = await A.evaluate(() => JJ.addLibrary('http://localhost:8794/megajam/'));
    check(libId === 'dongles', 'the Invisible Dongles library loads' + (PINNED ? ' from the pinned commit' : ''));
    const names = await A.evaluate(() => JJ.engine.libs.get('dongles').entries.map((k) => JJ.engine.catalog.get(k).name));
    check(names.length === 3 && !names.includes('Acoustic'), `it offers three instrument dongles, not a second Acoustic (${names.join(', ')})`);

    for (const [inst, patch, notes] of [['dongles/glass', 'armonica', [72, 76, 79]], ['dongles/frisky', null, [72, 74, 76]], ['dongles/orbitakt', null, [60, 66, 72, 61]]]) {
      const r = await A.evaluate(([i, p]) => JJ.addFromLibrary(i, p || undefined), [inst, patch]);
      await sleep(2500);
      const def = await A.evaluate((r) => JJ.engine.ch.get(JJ.S.me + ':' + r).insts[0].def.id, r);
      const bDef = await B.evaluate((r) => { const k = [...JJ.engine.ch.keys()].find((x) => x.endsWith(':' + r) && !x.startsWith(JJ.S.me)); return k && JJ.engine.ch.get(k).insts[0].def.id; }, r);
      check(def === inst && bDef === inst, `${inst}: the real instrument on both sides (${def}, ${bDef})`);
      const [, la, lb] = await Promise.all([play(A, notes), listen(A, 1600), listen(B, 1600)]);
      check(la > 0.005 && lb > 0.005, `${inst}: heard in both browsers (rms ${la.toFixed(3)}, ${lb.toFixed(3)})`);
      const heard = await Promise.all([A, B].map((p) => p.evaluate((r) => JJ.engine.log.filter((e) => e.pid.endsWith(':' + r) && e.type === 'on').map((e) => e.note + '@' + Math.round(e.at)).join(','), r)));
      check(heard[0] && heard[0] === heard[1], `${inst}: the same notes at the same times in both browsers`);
      await A.evaluate((r) => JJ.removeEntry ? JJ.removeEntry(r) : null, r);
    }
    const fp = await Promise.all([A, B].map((p) => p.evaluate(() => document.querySelector('#corners').textContent)));
    check(!/out of sync/.test(fp.join(' ')), `fingerprints agree (${fp.map((x) => x.slice(0, 60)).join(' | ')})`);
    check(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' / ') : ''));
  } catch (e) { console.log('FAIL ' + e.stack); failures++; }
  await browser.close(); srv.kill();
  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
})();
