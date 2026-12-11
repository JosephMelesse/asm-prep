#!/usr/bin/env node
/*
 * Browser check: serves the app with a throwaway stats file, drives it in
 * headless Chrome over the DevTools protocol, and fails on any page error.
 *   1. Answers N questions correctly; every one must be marked correct.
 *   2. Answers N questions wrong; every one must show a verdict.
 *   3. Opens the Grades page, flips night mode, returns to Course.
 *   4. Runs a full mock exam and checks the summary.
 *
 * Usage: node test/ui-check.js [questions]   (CHROME=path overrides google-chrome)
 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createServer } = require('../server.js');

const N = Number(process.argv[2] || 200);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'x86drill-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Answers the question on screen correctly, using the generator's own data.
const RIGHT = `(() => {
  const cur = DrillDebug.current();
  const card = document.querySelector('#card');
  const inputs = [...card.querySelectorAll('input')];
  let k = 0;
  const set = (v) => { inputs[k++].value = v; };
  const clickBit = (node, v) => node.querySelectorAll('.bit')[v].click();
  const check = () => [...card.querySelectorAll('button.primary')].find((b) => b.textContent === 'Check').click();
  if (cur.kind === 'trace') {
    const flagNodes = [...card.querySelectorAll('.flag:not(.na)')];
    const jumpNodes = [...card.querySelectorAll('.jump')];
    let fi = 0;
    let ji = 0;
    for (const a of cur.q.asks) {
      const snap = cur.res.steps[a.line];
      for (const r of a.regs || []) {
        const v = X86.regValue(snap, r);
        set(Math.random() < 0.3 ? v.value.toString() + 'd' : v.text);
      }
      for (const i of a.fpu || []) set(i < snap.fpu.length ? String(snap.fpu[i]) : 'empty');
      if (a.output) set(cur.res.output.replace(/\\n/g, ' '));
      if (a.flags) for (const f of (a.flags === true ? ['CF', 'ZF', 'SF', 'OF'] : a.flags)) if (snap.flags[f] !== null) clickBit(flagNodes[fi++], snap.flags[f]);
      if (a.jump) jumpNodes[ji++].querySelectorAll('.pill')[snap.jumped ? 0 : 1].click();
    }
    check();
  } else if (cur.kind === 'calc') {
    const bitNodes = [...card.querySelectorAll('.calcfields > .flags .flag')];
    const choiceNodes = [...card.querySelectorAll('.calcchoice')];
    let ci = 0;
    for (const f of cur.q.fields.filter((x) => x.kind !== 'bit')) {
      if (f.kind === 'num') set(f.base === 16 ? f.value.toString(16) + 'h' : f.value.toString(f.base));
      else if (f.kind === 'real') set(String(f.value));
      else if (f.kind === 'text') set(f.answers[0]);
      else choiceNodes[ci++].querySelectorAll('.pill')[f.answer].click();
    }
    cur.q.fields.filter((x) => x.kind === 'bit').forEach((f, i) => clickBit(bitNodes[i], f.value));
    check();
  } else {
    const q = cur.item;
    if (q.type === 'fill') {
      set(q.answer[0]);
      card.querySelector('.fill button').click();
    } else {
      const want = q.type === 'tf' ? (q.answer ? 'True' : 'False') : q.choices[0].replace(/\`([^\`]+)\`/g, '$1');
      [...card.querySelectorAll('.choice')].find((b) => b.textContent === want).click();
    }
  }
  const v = card.querySelector('.verdict').textContent;
  return { ok: /^(All correct|Correct)$/.test(v), what: cur.kind + ' ' + (cur.topic ? cur.topic.id : cur.item.q) + ': ' + v };
})()`;

// Answers with 0 everywhere and the first option of everything.
const WRONG = `(() => {
  const card = document.querySelector('#card');
  card.querySelectorAll('input:not([disabled])').forEach((i) => { i.value = '0'; });
  card.querySelectorAll('.flag').forEach((f) => { const b = f.querySelector('.bit'); if (b) b.click(); });
  card.querySelectorAll('.jump').forEach((j) => j.querySelector('.pill').click());
  const choice = card.querySelector('.choice');
  if (choice) choice.click();
  const chk = [...card.querySelectorAll('button.primary')].find((b) => b.textContent === 'Check');
  if (chk) chk.click();
  const fill = card.querySelector('.fill button');
  if (fill) fill.click();
  return (card.querySelector('.verdict') || {}).textContent || '';
})()`;

const NEXT = `[...document.querySelectorAll('#card button.ghost')].find((b) => b.textContent === 'Next').click()`;

async function main() {
  const server = createServer({ root: path.join(__dirname, '..'), statsFile: path.join(tmp, 'stats.json') });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const port = 9300 + Math.floor(Math.random() * 600);
  const chrome = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--disable-gpu', '--no-sandbox',
    `--user-data-dir=${path.join(tmp, 'chrome')}`, `--remote-debugging-port=${port}`, 'about:blank'], { stdio: 'ignore' });
  const problems = [];
  try {
    let list = [];
    for (let i = 0; i < 60 && !list.length; i++) {
      try { list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter((t) => t.type === 'page'); } catch (e) { /* not up yet */ }
      if (!list.length) await sleep(250);
    }
    if (!list.length) throw new Error('Chrome did not start');
    const ws = new WebSocket(list[0].webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r));
    let id = 0;
    const pending = {};
    ws.addEventListener('message', (m) => {
      const d = JSON.parse(m.data);
      if (d.id && pending[d.id]) { pending[d.id](d); delete pending[d.id]; }
      if (d.method === 'Runtime.exceptionThrown') problems.push('page error: ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text));
    });
    const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
    const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.result?.value;
    await send('Runtime.enable');
    await send('Page.navigate', { url });
    for (let i = 0; i < 40 && !(await ev('!!(window.DrillDebug && DrillDebug.current())')); i++) await sleep(100);

    let right = 0;
    for (let i = 0; i < N; i++) {
      const r = await ev(RIGHT);
      if (r && r.ok) right++;
      else problems.push('correct answer rejected: ' + (r ? r.what : 'no result'));
      await ev(NEXT);
    }
    for (let i = 0; i < N; i++) {
      if (!(await ev(WRONG))) problems.push('no verdict after answering');
      await ev(NEXT);
    }
    await ev(`document.querySelector('.gn-item[data-view=grades]').click()`);
    await sleep(100);
    if (!(await ev(`document.querySelector('#courseView').hidden && !document.querySelector('#gradesView').hidden`))) problems.push('Grades tab did not switch pages');
    if (await ev(`document.querySelector('#stats').textContent.includes('[object')`)) problems.push('outline panel renders objects as text');
    if (!(await ev(`document.querySelectorAll('#stats tbody tr').length > 36`))) problems.push('Grades page is missing outline rows');
    const before = await ev('document.documentElement.dataset.theme');
    await ev(`document.querySelector('#themeBtn').click()`);
    if ((await ev('document.documentElement.dataset.theme')) === before) problems.push('night mode toggle did nothing');
    await ev(`document.querySelector('.gn-item[data-view=course]').click()`);
    await sleep(100);
    if (await ev(`document.querySelector('#courseView').hidden`)) problems.push('Course tab did not switch back');
    await ev(`document.querySelector('#mode button[data-mode=exam]').click()`);
    await ev(`[...document.querySelectorAll('#card button.primary')].find((b) => /Take/.test(b.textContent)).click()`);
    const total = await ev('Outline.ITEMS.length');
    for (let i = 0; i < total; i++) {
      await ev(i % 2 ? WRONG : RIGHT);
      await ev(NEXT);
    }
    const summary = await ev(`(document.querySelector('.bigscore') || {}).textContent`);
    if (!summary || !summary.includes('/ ' + total)) problems.push('mock exam summary missing: ' + summary);
    console.log(`correct answers accepted: ${right}/${N}; mock exam: ${summary}`);
    ws.close();
  } finally {
    chrome.kill();
    server.close();
    await sleep(300);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  if (problems.length) {
    console.log(`${problems.length} problem(s):`);
    problems.slice(0, 20).forEach((p) => console.log('- ' + p));
    process.exit(1);
  }
  console.log('ui ok');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
