'use strict';
const test = require('node:test');
const assert = require('node:assert');
const X86 = require('../js/x86.js');
const { ITEMS } = require('../js/outline.js');
const { TOPICS } = require('../js/generators.js');
const CALCS = require('../js/calc.js').TOPICS;
const { BANK } = require('../js/concepts.js');

function trace(code, data = []) {
  const res = X86.run({ data, code });
  return {
    res,
    reg: (i, name) => X86.regValue(res.steps[i], name).text,
    flags: (i) => res.steps[i].flags,
    fpu: (i) => res.steps[i].fpu,
  };
}

test('PUSH, POP, PUSHAD, POPAD move ESP by the operand size', () => {
  const t = trace(['mov eax,11223344h', 'push eax', 'push 5', 'push ax', 'pop bx', 'pop ecx', 'pop edx',
    'mov ebx,1', 'mov ecx,2', 'mov edx,3', 'mov esi,4', 'mov edi,5', 'pushad', 'mov edx,[esp+28]', 'popad']);
  assert.strictEqual(t.reg(1, 'ESP'), '00000FFC');
  assert.strictEqual(t.reg(3, 'ESP'), '00000FF6');
  assert.strictEqual(t.reg(4, 'BX'), '3344');
  assert.strictEqual(t.reg(5, 'ECX'), '00000005');
  assert.strictEqual(t.reg(6, 'ESP'), '00001000');
  assert.strictEqual(t.reg(12, 'ESP'), '00000FE0');
  assert.strictEqual(t.reg(13, 'EDX'), '11223344', '[esp+28] is the pushed EAX');
  assert.strictEqual(t.reg(14, 'EDX'), '00000003');
  assert.strictEqual(t.reg(14, 'ESP'), '00001000');
});

test('CALL, RET n, and stack parameters', () => {
  const code = ['push 3', 'push 10', 'call Diff', 'mov ebx,eax', 'exit',
    'Diff PROC', 'push ebp', 'mov ebp,esp', 'mov eax,[ebp+8]', 'sub eax,[ebp+12]', 'pop ebp', 'ret 8', 'Diff ENDP'];
  const t = trace(code);
  assert.strictEqual(t.reg(7, 'EBP'), '00000FF0');
  assert.strictEqual(t.reg(9, 'EAX'), '00000007');
  assert.strictEqual(t.reg(3, 'EBX'), '00000007');
  assert.strictEqual(t.reg(3, 'ESP'), '00001000');
  assert.strictEqual(t.res.steps[4], null, 'exit stops the run');
});

test('USES saves registers and shifts the parameter offsets', () => {
  const t = trace(['mov ebx,99', 'push 4', 'push 9', 'call Sub2', 'mov edx,eax', 'exit',
    'Sub2 PROC USES ebx', 'push ebp', 'mov ebp,esp', 'mov eax,[ebp+12]', 'sub eax,[ebp+16]', 'mov ebx,0', 'pop ebp', 'ret 8', 'Sub2 ENDP']);
  assert.strictEqual(t.reg(6, 'ESP'), '00000FF0', 'USES ebx pushed EBX at entry');
  assert.strictEqual(t.reg(9, 'EAX'), '00000009');
  assert.strictEqual(t.reg(10, 'EAX'), '00000005');
  assert.strictEqual(t.reg(4, 'EBX'), '00000063', 'EBX restored');
  assert.strictEqual(t.reg(4, 'ESP'), '00001000');
});

test('LEA, ENTER, LEAVE, and local variables', () => {
  const t = trace(['call MySub', 'exit', 'MySub PROC', 'enter 8,0', 'mov DWORD PTR [ebp-4],7', 'lea esi,[ebp-4]',
    'mov eax,[esi]', 'leave', 'ret', 'MySub ENDP']);
  assert.strictEqual(t.reg(3, 'EBP'), '00000FF8');
  assert.strictEqual(t.reg(3, 'ESP'), '00000FF0');
  assert.strictEqual(t.reg(5, 'ESI'), '00000FF4');
  assert.strictEqual(t.reg(6, 'EAX'), '00000007');
  assert.strictEqual(t.reg(7, 'EBP'), '00001010');
});

test('stack mistakes are reported', () => {
  assert.throws(() => X86.run({ code: ['call P', 'exit', 'P PROC', 'push 1', 'ret', 'P ENDP'] }), /not a return address/);
  assert.throws(() => X86.run({ code: ['mov eax,1', 'P PROC', 'ret', 'P ENDP'] }), /fell into procedure/);
  assert.throws(() => X86.run({ code: ['call P', 'exit', 'P PROC', 'mov eax,1', 'P ENDP'] }), /ENDP/);
  assert.throws(() => X86.run({ code: ['pop eax'] }), /POP past the top/);
});

test('BCD adjustment', () => {
  let t = trace(['mov al,35h', 'add al,48h', 'daa']);
  assert.strictEqual(t.reg(2, 'AL'), '83');
  assert.deepStrictEqual([t.flags(2).CF, t.flags(2).AF], [0, 1]);
  t = trace(['mov al,85h', 'add al,48h', 'daa']);
  assert.strictEqual(t.reg(2, 'AL'), '33');
  assert.strictEqual(t.flags(2).CF, 1);
  t = trace(['mov al,48h', 'sub al,35h', 'das', 'mov bl,35h', 'sub bl,48h']);
  assert.strictEqual(t.reg(2, 'AL'), '13');
  t = trace(['mov ax,0038h', 'add al,39h', 'aaa', 'or ax,3030h']);
  assert.strictEqual(t.reg(2, 'AX'), '0107');
  assert.strictEqual(t.flags(2).CF, 1);
  assert.strictEqual(t.reg(3, 'AX'), '3137');
  t = trace(['mov al,6', 'mov bl,7', 'mul bl', 'aam', 'mov ax,0307h', 'aad']);
  assert.strictEqual(t.reg(3, 'AX'), '0402');
  assert.strictEqual(t.reg(5, 'AX'), '0025');
});

test('FPU arithmetic forms follow MASM operand order', () => {
  const data = ['a REAL8 10.0', 'b REAL8 4.0', 'h REAL8 2.5', 'i SDWORD ?', 'r REAL4 ?', 'n SDWORD 3'];
  const t = trace(['finit', 'fld a', 'fld b', 'fsub', 'fld a', 'fld b', 'fsubr', 'fld a', 'fdiv b', 'fsub st(0),st(1)',
    'fld h', 'fistp i', 'mov eax,i', 'fld h', 'fchs', 'fstp r', 'mov ebx,r', 'fiadd n', 'fxch st(1)'], data);
  assert.deepStrictEqual(t.fpu(3), [6]);
  assert.deepStrictEqual(t.fpu(6), [-6, 6]);
  assert.deepStrictEqual(t.fpu(8), [2.5, -6, 6]);
  assert.deepStrictEqual(t.fpu(9), [8.5, -6, 6]);
  assert.strictEqual(t.reg(12, 'EAX'), '00000002', 'FISTP rounds 2.5 to even');
  assert.strictEqual(t.reg(16, 'EBX'), 'C0200000', '-2.5 as REAL4');
  assert.deepStrictEqual(t.fpu(17), [11.5, -6, 6]);
  assert.deepStrictEqual(t.fpu(18), [-6, 11.5, 6]);
});

test('FCOMI sets ZF, PF, CF', () => {
  const t = trace(['finit', 'fld b', 'fld a', 'fcomi st(0),st(1)', 'ja L1', 'mov eax,0', 'L1:'], ['a REAL8 1.0', 'b REAL8 2.0']);
  assert.deepStrictEqual([t.flags(3).ZF, t.flags(3).PF, t.flags(3).CF], [0, 0, 1]);
  assert.strictEqual(t.res.steps[4].jumped, false);
});

test('Irvine output procedures', () => {
  const t = trace(['mov eax,-5', 'call WriteInt', 'call Crlf', 'call WriteDec', 'call Crlf', 'mov eax,7FFFh', 'call WriteHex',
    'mov eax,12346AF9h', 'call WriteBin', 'mov al,\'Z\'', 'call WriteChar', 'mov edx,OFFSET s', 'call WriteString', 'mov eax,0', 'call WriteInt'],
  ['s BYTE "Hi",0,"x",0']);
  assert.strictEqual(t.res.output, '-5\n4294967291\n00007FFF0001 0010 0011 0100 0110 1010 1111 1001ZHi+0');
});

test('=, EQU, $, and integer literals', () => {
  const t = trace(['mov eax,ListSize', 'mov ebx,WN', 'mov ecx,K', 'mov dl,42q', 'mov dh,17 MOD 5', 'mov al,\'a\'+2'],
    ['list BYTE 10,20,30,40', 'ListSize = ($ - list)', 'w WORD 1,2,3', 'WN = ($ - w) / 2', 'K EQU 10 * 10', 'v REAL4 -12.375']);
  assert.strictEqual(t.reg(0, 'EAX'), '00000004');
  assert.strictEqual(t.reg(1, 'EBX'), '00000003');
  assert.strictEqual(t.reg(2, 'ECX'), '00000064');
  assert.strictEqual(t.reg(3, 'DL'), '22');
  assert.strictEqual(t.reg(4, 'DH'), '02');
  assert.strictEqual(t.reg(5, 'AL'), '63');
  assert.strictEqual(X86.run({ data: ['v REAL4 -12.375'], code: ['mov eax,v'] }).steps[0].regs.A, 0xC1460000n);
});

test('every generator produces runnable questions with known answers', () => {
  for (const t of TOPICS) {
    let ok = 0;
    for (let i = 0; i < 60; i++) {
      const q = t.gen();
      let res;
      try {
        res = X86.run({ data: q.data || [], code: q.code });
      } catch (e) {
        if (e instanceof X86.AsmError) continue;
        throw e;
      }
      for (const a of q.asks) {
        const snap = res.steps[a.line];
        assert.ok(snap, `${t.id}: ask on a line that never ran`);
        for (const r of a.regs || []) assert.ok(X86.regValue(snap, r).known, `${t.id}: ${r} unknown`);
      }
      ok++;
    }
    assert.ok(ok >= 50, `${t.id}: only ${ok}/60 questions ran`);
  }
});

test('calc generators give well-formed fields', () => {
  for (const t of CALCS) {
    for (let i = 0; i < 200; i++) {
      const q = t.gen();
      assert.ok(q.prompt && q.fields.length && q.explain.length, t.id);
      for (const f of q.fields) {
        if (f.kind === 'num') assert.strictEqual(typeof f.value, 'bigint', t.id);
        if (f.kind === 'num' && f.base !== 10) assert.ok(f.value >= 0n, t.id);
        if (f.kind === 'choice') assert.ok(f.answer >= 0 && f.answer < f.options.length, t.id);
        if (f.kind === 'real') assert.ok(Number.isFinite(f.value), t.id);
      }
    }
  }
});

test('every outline item has questions, and every question has an item', () => {
  const ids = new Set(ITEMS.map((i) => i.id));
  for (const q of BANK) assert.ok(ids.has(q.o), q.q);
  for (const t of TOPICS.concat(CALCS)) assert.ok(ids.has(t.o), t.id);
  for (const it of ITEMS) {
    const n = BANK.filter((q) => q.o === it.id).length + TOPICS.concat(CALCS).filter((t) => t.o === it.id).length;
    assert.ok(n > 0, it.id);
  }
});
