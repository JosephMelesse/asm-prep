#!/usr/bin/env node
/*
 * Differential test: assembles generated questions with JWasm + Irvine32,
 * runs them under Wine with DumpRegs (and ShowFPUStack for FPU questions)
 * after every instruction, and compares every known register bit, every
 * defined flag, and every FPU stack entry against the emulator.
 *
 * Usage: node test/difftest.js [questionsPerTopic] [topicId ...]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const X86 = require('../js/x86.js');
const { TOPICS } = require('../js/generators.js');

const perTopic = Number(process.argv[2] || 25);
const only = process.argv.slice(3);
const topics = only.length ? TOPICS.filter((t) => only.includes(t.id)) : TOPICS;
const dir = path.join(__dirname, '..', '.difftest');
fs.mkdirSync(dir, { recursive: true });

// Instructions after which no dump is placed: control leaves the line.
const NO_DUMP = (op) => op === 'call' || op === 'ret' || (op && /^j/.test(op));

// 1. Generate questions and run them through the emulator.
const cases = [];
const rejected = {};
for (const t of topics) {
  rejected[t.id] = 0;
  for (let i = 0; i < perTopic; i++) {
    for (let tries = 0; tries < 20; tries++) {
      const q = t.gen();
      try {
        const res = X86.run({ data: q.data || [], code: q.code });
        cases.push({ topic: t.id, q, res, fpu: res.fpuUsed });
        break;
      } catch (e) {
        if (!(e instanceof X86.AsmError)) throw e;
        rejected[t.id]++;
      }
    }
  }
}

// 2. Emit one program. Symbols get a per-question prefix so they can't collide.
const dataLines = [];
const codeLines = [];
const procLines = [];
let tramp = 0;
cases.forEach((c, n) => {
  const parsed = c.q.code.map((l) => X86.parseLine(l));
  const labels = parsed.map((p) => p.label).filter(Boolean);
  const names = Object.keys(c.res.vars).concat(Object.keys(c.res.consts), labels);
  const rename = (s) => names.reduce((acc, name) => acc.replace(new RegExp('(?<![\\w@$])' + name.replace(/\$/g, '\\$') + '(?![\\w@$])', 'g'), `q${n}_${name}`), s);
  (c.q.data || []).forEach((l) => dataLines.push('  ' + rename(l)));
  const dump = c.fpu ? ['  call DumpRegs', '  pushfd', '  call ShowFPUStack', '  popfd'] : ['  call DumpRegs'];
  codeLines.push(`  ; question ${n} (${c.topic})`, '  finit', '  mov diffEsp,esp', '  mov diffEbp,ebp', '  call DumpRegs');
  let out = codeLines;
  c.q.code.forEach((l, i) => {
    const p = parsed[i];
    if (p.op === 'exit') {
      codeLines.push(`  jmp q${n}_end`);
      out = procLines;
      return;
    }
    if (p.op === 'loop') {
      // A taken LOOP skips the next line, so dump on both paths.
      const k = tramp++;
      if (p.label) out.push(`${rename(p.label)}:`);
      out.push(`  loop diffT${k}`, ...dump, `  jmp diffA${k}`, `diffT${k}:`, ...dump, `  jmp ${rename(p.args[0])}`, `diffA${k}:`);
      return;
    }
    // A taken jump would skip a dump placed after it. Jcc changes no state, so dump first.
    if (p.op && /^j/.test(p.op)) out.push(...dump);
    out.push('  ' + rename(l));
    if (p.op && !NO_DUMP(p.op) && p.op !== 'endp') out.push(...dump);
  });
  codeLines.push(`q${n}_end:`, '  mov esp,diffEsp', '  mov ebp,diffEbp');
});
// A one-byte marker at the start of .data tells us the real data address.
const asm = ['INCLUDE Irvine32.inc', '.data', '  diffEsp DWORD ?', '  diffEbp DWORD ?', '  diffBase BYTE 0', ...dataLines,
  '.code', 'main PROC', '  mov eax,OFFSET diffBase', '  call DumpRegs', ...codeLines, '  exit', 'main ENDP', ...procLines, 'END main', ''].join('\n');
const src = path.join(dir, 'diff.asm');
fs.writeFileSync(src, asm);

// 3. Build and run on the real CPU.
execFileSync('irvine', ['-c', 'diff.asm'], { cwd: dir, stdio: 'inherit' });
const raw = execFileSync('script', ['-qc', 'WINEDEBUG=-all wine diff.exe', '/dev/null'], {
  cwd: dir, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024,
});
// eslint-disable-next-line no-control-regex
const out = raw.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r/g, '');
const recRe = /EAX=([0-9A-F]{8})\s+EBX=([0-9A-F]{8})\s+ECX=([0-9A-F]{8})\s+EDX=([0-9A-F]{8})\s+ESI=([0-9A-F]{8})\s+EDI=([0-9A-F]{8})\s+EBP=([0-9A-F]{8})\s+ESP=([0-9A-F]{8})[\s\S]*?CF=(\d)\s+SF=(\d)\s+ZF=(\d)\s+OF=(\d)\s+AF=(\d)\s+PF=(\d)|------ FPU Stack ------((?:\s*ST\(\d\):\s*[-+][0-9.E+-]+)*)/g;
const records = [...out.matchAll(recRe)].map((m) => {
  if (m[1] === undefined) {
    return { fpu: [...m[15].matchAll(/ST\(\d\):\s*([-+][0-9.E+-]+)/g)].map((x) => Number(x[1])) };
  }
  const h = (i) => BigInt('0x' + m[i]);
  return {
    regs: { A: h(1), B: h(2), C: h(3), D: h(4), SI: h(5), DI: h(6), BP: h(7), SP: h(8) },
    flags: { CF: +m[9], SF: +m[10], ZF: +m[11], OF: +m[12], AF: +m[13], PF: +m[14] },
  };
});

// 4. Rerun the emulator with the real addresses, then compare.
const problems = [];
let pos = 0;
const nextRec = (kind) => {
  const r = records[pos++];
  if (!r || (kind === 'fpu') !== !!r.fpu) throw new Error(`record ${pos - 1}: expected ${kind}`);
  return r;
};
let base = nextRec('regs').regs.A + 1n;
let checkedRegs = 0;
let checkedFlags = 0;
let checkedFpu = 0;
try {
  for (const c of cases) {
    const start = nextRec('regs');
    c.res = X86.run({ data: c.q.data || [], code: c.q.code }, { base, esp: start.regs.SP, ebp: start.regs.BP, history: true });
    base = c.res.dataEnd;
    for (const { line, snap } of c.res.history) {
      const op = X86.parseLine(c.q.code[line]).op;
      if (NO_DUMP(op) && !/^j/.test(op)) continue;
      const cpu = nextRec('regs');
      if (snap) {
        for (const fam of ['A', 'B', 'C', 'D', 'SI', 'DI', 'BP', 'SP']) {
          const k = snap.known[fam];
          if (!k) continue;
          checkedRegs++;
          if ((snap.regs[fam] & k) !== (cpu.regs[fam] & k)) {
            problems.push(fmt(c, line, `${fam} emu=${hex(snap.regs[fam], k)} cpu=${hex(cpu.regs[fam], k)}`));
          }
        }
        for (const f of X86.FLAGS) {
          if (snap.flags[f] === null) continue;
          checkedFlags++;
          if (snap.flags[f] !== cpu.flags[f]) problems.push(fmt(c, line, `${f} emu=${snap.flags[f]} cpu=${cpu.flags[f]}`));
        }
      }
      if (c.fpu) {
        const fr = nextRec('fpu');
        if (snap) {
          checkedFpu++;
          const same = fr.fpu.length === snap.fpu.length && fr.fpu.every((x, i) => Math.abs(x - snap.fpu[i]) <= 1e-6 * Math.max(1, Math.abs(x)));
          if (!same) problems.push(fmt(c, line, `FPU emu=[${snap.fpu.join(', ')}] cpu=[${fr.fpu.join(', ')}]`));
        }
      }
    }
  }
} catch (e) {
  problems.push('record stream out of step: ' + e.message);
}
if (pos !== records.length) problems.push(`records: used ${pos}, CPU printed ${records.length}`);

function hex(v, k) {
  return X86.regValue({ regs: { A: v }, known: { A: k } }, 'EAX').text;
}

function fmt(c, line, what) {
  const code = c.q.code.map((l, i) => (i === line ? '> ' : '  ') + l).join('\n      ');
  return `[${c.topic}] ${what}\n      ${(c.q.data || []).join('\n      ')}\n      ${code}`;
}

console.log(`questions: ${cases.length}, records: ${records.length}`);
console.log(`checked: ${checkedRegs} register values, ${checkedFlags} flags, ${checkedFpu} FPU stacks`);
const rej = Object.entries(rejected).filter(([, n]) => n);
if (rej.length) console.log('regenerated after emulator errors:', rej.map(([t, n]) => `${t}=${n}`).join(' '));
if (problems.length) {
  console.log(`\n${problems.length} mismatch(es):`);
  problems.slice(0, 25).forEach((p) => console.log('- ' + p));
  process.exit(1);
}
console.log('all match');
