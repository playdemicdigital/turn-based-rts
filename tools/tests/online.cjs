// Two browsers play an online match against each other through a PeerJS server on this machine.
//   node tools/tests/online.cjs [skirmish|conquest] [shots-dir] [--max=N] [--cloud]
// Both sides are driven by the bot through the real match controller, one drops the link half
// way and comes back, and at the end both must hold the same position. With --max=N the match is
// stopped after N commands and the two positions are compared there (a whole Conquest match takes
// over 25 minutes in a headless browser, which draws the 3D boards in software).
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { open, ARGS } = require('../play.cjs');

// With --cloud the two browsers meet through the public PeerJS server instead (needs internet;
// in a cloud session the browser is sent through the session's proxy).
const cloud = process.argv.includes('--cloud');
const max = Number((process.argv.find((a) => a.startsWith('--max=')) || '').slice(6)) || 0;
const plain = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const mode = plain[0] || 'skirmish', shots = plain[1] || null;
const PORT = 9123;
(async () => {
  // a PeerJS server on this machine (IPv4 only: some sandboxes have no IPv6)
  const server = spawn(process.execPath, ['-e', `require(${JSON.stringify(path.join(__dirname, '../../node_modules/peer'))}).PeerServer({ port: ${PORT}, path: '/', host: '127.0.0.1' })`], { stdio: 'inherit' });
  await new Promise((r) => setTimeout(r, 1500));
  // the test page (a made-up host) must be allowed to reach the server on this machine
  const browser = await chromium.launch({ args: [...ARGS, '--disable-features=WebRtcHideLocalIpsWithMdns,LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests', '--allow-loopback-in-peer-connection'], proxy: cloud && process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'hexmarch.test' } : undefined });
  const q = cloud ? '?' : `?peer=127.0.0.1:${PORT}`;
  try {
    const A = await open({ browser, query: q, quiet: true });
    await A.page.evaluate(() => { const a = window.hexmarch; a.profile.name = 'Host'; a.profile.seen.help = true; a.hostRoom(); });
    await A.page.waitForFunction(() => window.hexmarch.room && window.hexmarch.room.state.status === 'open', null, { timeout: 30000 });
    const code = await A.page.evaluate(() => window.hexmarch.room.code);
    console.log('room', code, await A.page.evaluate(() => window.hexmarch.roomLink()));
    if (shots) await A.shot(path.join(shots, 'on-host-wait.png'));
    const B = await open({ browser, query: `${q}${cloud ? '' : '&'}room=${code}`, quiet: true, save: JSON.stringify({ name: 'Guest', seen: { help: true } }) });
    await A.page.waitForFunction(() => window.hexmarch.room.state.peer, null, { timeout: 45000 });
    await B.page.waitForFunction(() => window.hexmarch.room && window.hexmarch.room.state.peer, null, { timeout: 45000 });
    console.log('connected:', await A.page.evaluate(() => window.hexmarch.room.state.peer.name), '<->', await B.page.evaluate(() => window.hexmarch.room.state.peer.name));
    await A.page.evaluate((m) => window.hexmarch.setRoomMode(m), mode);
    await B.page.waitForFunction((m) => window.hexmarch.room.state.mode === m, mode, { timeout: 10000 });
    if (shots) { await A.shot(path.join(shots, 'on-host-lobby.png')); await B.shot(path.join(shots, 'on-guest-lobby.png')); }
    await A.page.evaluate(() => window.hexmarch.startOnline());
    for (const P of [A, B]) await P.page.waitForFunction(() => window.hexmarch.match && !window.hexmarch.match.busy, null, { timeout: 180000 });
    console.log('match started; hashes', await Promise.all([A, B].map((P) => P.page.evaluate(async () => { const { hashState } = await import('./js/sim/game.js'); return hashState(window.hexmarch.match.state); }))));
    const step = (P) => P.page.evaluate(async () => {
      const m = window.hexmarch.match;
      if (!m || m.ended) return 'done';
      if (m.busy || !m.myTurn()) return 'wait';
      const { nextCommand } = await import('./js/sim/ai.js');
      m.view.speed = 8;
      const cmd = nextCommand(m.state, 'normal');
      // a command that never finishes playing is a bug: report it instead of hanging the test
      const late = new Promise((r) => setTimeout(() => r('HUNG'), 45000));
      const ok = await Promise.race([m.exec(cmd), late]);
      if (ok === 'HUNG') return `HUNG on ${JSON.stringify(cmd)} busy=${m.busy} tweens=${m.view.tweens.length} hidden=${document.hidden}`;
      if (!ok && m.myTurn() && !m.busy) await Promise.race([m.exec({ t: 'endTurn' }), late]);
      m.advance();
      return cmd.t;
    });
    let dropped = false, n = 0, stopped = false;
    for (let i = 0; i < 2500; i++) {
      if (max && n >= max) { stopped = true; break; }
      // if a page stops answering, ask its debugger where it is stuck
      const guarded = async (P, name) => {
        const res = await Promise.race([step(P), new Promise((r) => setTimeout(() => r('FROZEN'), 120000))]);
        if (res !== 'FROZEN') return res;
        const cdp = await P.context.newCDPSession(P.page);
        await cdp.send('Debugger.enable');
        const paused = new Promise((r) => cdp.once('Debugger.paused', r));
        await cdp.send('Debugger.pause');
        const info = await Promise.race([paused, new Promise((r) => setTimeout(() => r(null), 8000))]);
        console.log(name, 'FROZEN at', info ? info.callFrames.slice(0, 8).map((f) => `${f.functionName || '(anon)'} ${f.url.split('/').pop()}:${f.location.lineNumber + 1}`).join(' < ') : 'the debugger got no answer (the page is idle but the call never returned)');
        return 'HUNG frozen';
      };
      const [a, b] = [await guarded(A, 'host'), await guarded(B, 'guest')];
      if (String(a).startsWith('HUNG') || String(b).startsWith('HUNG')) { console.log('A:', a, '| B:', b); break; }
      if (a === 'done' && b === 'done') break;
      if (a === 'wait' && b === 'wait') await A.page.waitForTimeout(120); else n++;
      if (i % 150 === 0) console.log('step', i, 'commands', n, JSON.stringify(await Promise.all([A, B].map((P) => P.page.evaluate(() => { const m = window.hexmarch.match; return m ? [m.state.round, m.state.current, m.state.cmds, m.busy ? 'busy' : 'idle', window.hexmarch.room?.state.status] : null; })))));
      if (!dropped && n > 25) {
        // the guest loses the link for a moment and both keep going
        dropped = true;
        await B.page.evaluate(() => { try { window.hexmarch.room.net.conn.close(); } catch (e) { console.log(e); } });
        console.log('guest link dropped at command', n);
        if (shots) { await A.page.waitForTimeout(600); await A.shot(path.join(shots, 'on-host-mid.png')); await B.shot(path.join(shots, 'on-guest-mid.png')); }
      }
    }
    if (stopped) {
      // let both sides finish playing what they have received, until they stand on the same command
      for (let i = 0; i < 300; i++) {
        const at = await Promise.all([A, B].map((P) => P.page.evaluate(() => { const m = window.hexmarch.match; return [m.state.cmds, m.busy || m.remoteQueue.length > 0]; })));
        if (at[0][0] === at[1][0] && !at[0][1] && !at[1][1]) break;
        await A.page.waitForTimeout(400);
      }
      console.log('stopped after', n, 'commands');
    }
    const end = await Promise.all([A, B].map((P) => P.page.evaluate(async () => { const { hashState } = await import('./js/sim/game.js'); const a = window.hexmarch; const m = a.match; return { hash: m ? hashState(m.state) : null, winner: m?.state.winner, round: m?.state.round, cmds: m?.state.cmds, status: a.room?.state.status, result: a.lastResult ? { won: a.lastResult.won, gold: a.lastResult.gold } : null }; })));
    console.log(JSON.stringify(end));
    await A.page.waitForTimeout(2500);
    if (shots) { await A.shot(path.join(shots, 'on-host-end.png')); await B.shot(path.join(shots, 'on-guest-end.png')); }
    const ok = end[0].hash === end[1].hash && end[0].cmds === end[1].cmds && (stopped || (end[0].winner !== null && end[0].winner === end[1].winner));
    console.log(ok ? 'ONLINE TEST PASSED' : 'ONLINE TEST FAILED', 'errors', A.errors.length, B.errors.length, [...A.errors, ...B.errors].slice(0, 6));
    process.exitCode = ok ? 0 : 1;
  } finally { await browser.close(); server.kill(); }
})().catch((e) => { console.error(e); process.exit(1); });
