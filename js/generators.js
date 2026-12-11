/*
 * Random trace-question generators. Each returns
 *   { data: [lines], code: [lines], asks: [{ line, mark, regs, flags, jump, fpu, output }] }
 * Answers come from running the code through X86.run, never from here.
 * flags is true for CF/ZF/SF/OF or a list of flag names.
 * Every topic is tagged with an outline id (o).
 */
(function (root) {
  'use strict';

  const rnd = (n) => Math.floor(Math.random() * n);
  const int = (lo, hi) => lo + rnd(hi - lo + 1);
  const pick = (a) => a[rnd(a.length)];
  const chance = (p) => Math.random() < p;
  const shuffled = (a) => a.map((x) => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map((p) => p[1]);

  function hex(n) {
    const s = n.toString(16).toUpperCase();
    return (/^[A-F]/.test(s) ? '0' + s : s) + 'h';
  }
  const bin = (n, w) => n.toString(2).padStart(w, '0') + 'b';

  // Values that tend to expose carry, overflow, and sign mistakes.
  function edge(w) {
    const max = 2 ** w - 1;
    const smin = 2 ** (w - 1);
    switch (rnd(14)) {
      case 0: return 0;
      case 1: return 1;
      case 2: return max;
      case 3: return smin;
      case 4: return smin - 1;
      case 5: return smin + 1;
      case 6: return max - 1;
      case 7: return int(2, 20);
      default: return rnd(max + 1);
    }
  }

  // Immediate text: usually hex, sometimes decimal or negative decimal.
  function imm(v, w) {
    const smin = 2 ** (w - 1);
    if (v >= smin && chance(0.2)) return String(v - 2 ** w);
    if (v < 100 && chance(0.4)) return String(v);
    return hex(v);
  }

  const signed = (w) => {
    const smin = 2 ** (w - 1);
    return pick([-1, -2, smin - 1, -smin, int(-smin, smin - 1), int(-20, 20), int(-200, 200)].filter((v) => v >= -smin && v < smin));
  };

  const ACC = { 8: 'al', 16: 'ax', 32: 'eax' };
  const SECOND = { 8: 'bl', 16: 'bx', 32: 'ebx' };
  const THIRD = { 8: 'cl', 16: 'cx', 32: 'ecx' };
  const width = () => pick([8, 8, 16, 32]);
  const isArith = (s) => /^(inc|dec|neg|add|sub|adc|sbb)\b/.test(s);
  const bcdByte = () => int(0, 9) * 16 + int(0, 9);
  const PROC_NAMES = ['MySub', 'Calc', 'Compute', 'DoWork', 'Helper', 'Process'];

  // ----------------------------------------------------------- registers, mov, memory

  function partial() {
    const lo = edge(16);
    const e = rnd(0x10000) * 0x10000 + lo;
    const ops = [
      () => `mov ax,${hex(edge(16))}`, () => `mov al,${hex(edge(8))}`, () => `mov ah,${hex(edge(8))}`,
      () => 'inc ax', () => 'dec ax', () => 'neg ax', () => 'inc al', () => 'dec ah', () => 'neg al',
      () => `add al,${imm(edge(8), 8)}`, () => `sub ax,${imm(edge(16), 16)}`, () => `add ah,${imm(edge(8), 8)}`,
    ];
    const a = pick(ops)();
    const b = pick(ops)();
    return {
      code: [`mov eax,${hex(e)}`, a, b],
      asks: [
        { line: 1, mark: 'a', regs: ['EAX'], flags: isArith(a) },
        { line: 2, mark: 'b', regs: ['EAX'], flags: isArith(b) },
      ],
    };
  }

  function movx() {
    if (chance(0.5)) {
      const ops = ['movsx edx,val1', 'movzx edx,val1', 'movsx edx,val2', 'movzx edx,val2', 'movsx dx,val2', 'movzx dx,val2'];
      const a = pick(ops);
      const b = pick(ops.filter((o) => o !== a));
      return {
        data: [`val1 WORD ${hex(edge(16))}`, `val2 BYTE ${hex(edge(8))}`],
        code: [`mov edx,${hex(rnd(2 ** 32))}`, a, b],
        asks: [{ line: 1, mark: 'a', regs: ['EDX'] }, { line: 2, mark: 'b', regs: ['EDX'] }],
      };
    }
    const src = pick(['bl', 'bh', 'bx']);
    const dst = src === 'bx' ? ['eax', 'ecx'] : pick([['eax', 'ecx'], ['ax', 'cx'], ['eax', 'cx']]);
    const [o1, o2] = chance(0.5) ? ['movsx', 'movzx'] : ['movzx', 'movsx'];
    return {
      code: [`mov ebx,${hex(rnd(2 ** 32))}`, `mov eax,${hex(rnd(2 ** 32))}`, `mov ecx,${hex(rnd(2 ** 32))}`,
        `${o1} ${dst[0]},${src}`, `${o2} ${dst[1]},${src}`],
      asks: [{ line: 3, mark: 'a', regs: ['EAX'] }, { line: 4, mark: 'b', regs: ['ECX'] }],
    };
  }

  function movmem() {
    const v1 = hex(rnd(2 ** 16));
    const v2 = hex(rnd(2 ** 16));
    return {
      data: [`var1 WORD ${v1}`, `var2 WORD ${v2}`],
      code: [`mov ax,${pick(['var1', 'var2'])}`, `mov ${pick(['var1', 'var2'])},${hex(rnd(2 ** 16))}`, 'mov bx,var1', 'mov cx,var2'],
      asks: [{ line: 0, mark: 'a', regs: ['AX'] }, { line: 3, mark: 'b', regs: ['BX', 'CX'] }],
    };
  }

  function xchg() {
    const ops = ['xchg ah,al', 'xchg al,bl', 'xchg ax,bx', 'xchg bh,al', 'xchg ax,wVal', 'xchg bl,bh'];
    const a = pick(ops);
    const b = pick(ops.filter((o) => o !== a));
    return {
      data: [`wVal WORD ${hex(edge(16))}`],
      code: [`mov ax,${hex(rnd(0x10000))}`, `mov bx,${hex(rnd(0x10000))}`, a, b],
      asks: [{ line: 2, mark: 'a', regs: ['AX', 'BX'] }, { line: 3, mark: 'b', regs: ['AX', 'BX'] }],
    };
  }

  // Variable layout: offsets of consecutive variables and little-endian reads.
  function layout() {
    const decls = [
      ['b1', 'BYTE', 1, () => `${hex(rnd(256))},${hex(rnd(256))}`, 2],
      ['w1', 'WORD', 2, () => hex(rnd(0x10000)), 1],
      ['d1', 'DWORD', 4, () => hex(rnd(2 ** 32)), 1],
      ['s1', 'BYTE', 1, () => `"${pick(['AB', 'Hi', 'XYZ', 'abc'])}",0`, null],
      ['w2', 'WORD', 2, () => `${int(2, 3)} DUP(${hex(rnd(0x10000))})`, null],
    ];
    const chosen = shuffled(decls).slice(0, 3);
    const data = chosen.map(([n, t, , init]) => `${n} ${t} ${init()}`);
    const target = chosen[int(1, 2)][0];
    const first = chosen[0][0];
    const reads = [
      `mov eax,DWORD PTR ${first}`, `mov eax,DWORD PTR ${first}+1`,
      `mov ax,WORD PTR ${target}`, `mov al,BYTE PTR ${target}+1`,
    ];
    const r = pick(reads);
    return {
      data,
      code: [`mov esi,OFFSET ${target}`, r],
      asks: [{ line: 0, mark: 'a', regs: ['ESI'] }, { line: 1, mark: 'b', regs: [r.includes(' eax') ? 'EAX' : r.includes(' ax') ? 'AX' : 'AL'] }],
      note: 'The first variable is at 00404000h.',
    };
  }

  function ptr() {
    const d32 = hex(rnd(2 ** 32));
    switch (rnd(4)) {
      case 0:
        return {
          data: [`dVal DWORD ${d32}`],
          code: [`mov ax,WORD PTR dVal${pick(['', '+2', '+1'])}`, `mov bl,BYTE PTR dVal+${int(0, 3)}`],
          asks: [{ line: 0, mark: 'a', regs: ['AX'] }, { line: 1, mark: 'b', regs: ['BL'] }],
        };
      case 1: {
        const v = pick([`mov ax,${hex(rnd(0x10000))}`, `mov al,${hex(rnd(0x100))}`]);
        const target = v.startsWith('mov ax') ? pick(['WORD PTR dVal', 'WORD PTR dVal+2', 'WORD PTR dVal+1']) : `BYTE PTR dVal+${int(0, 3)}`;
        return {
          data: [`dVal DWORD ${d32}`],
          code: [v, `mov ${target},${v.split(' ')[1].split(',')[0]}`, 'mov eax,dVal'],
          asks: [{ line: 2, mark: 'a', regs: ['EAX'] }],
        };
      }
      case 2: {
        const bytes = Array.from({ length: 4 }, () => hex(rnd(256)));
        return {
          data: [`bArr BYTE ${bytes.join(',')}`],
          code: ['mov eax,DWORD PTR bArr', `mov dx,WORD PTR bArr+${int(0, 2)}`],
          asks: [{ line: 0, mark: 'a', regs: ['EAX'] }, { line: 1, mark: 'b', regs: ['DX'] }],
        };
      }
      default: {
        const words = Array.from({ length: 3 }, () => hex(rnd(0x10000)));
        return {
          data: [`wArr WORD ${words.join(',')}`],
          code: [`mov ax,wArr+${pick([2, 4])}`, `mov ebx,DWORD PTR wArr+${pick([0, 2])}`],
          asks: [{ line: 0, mark: 'a', regs: ['AX'] }, { line: 1, mark: 'b', regs: ['EBX'] }],
        };
      }
    }
  }

  function declaration(name) {
    const words = ['ABCDE', 'HELLO', 'x86', 'CIS231', 'ASM', 'Irvine'];
    switch (rnd(10)) {
      case 0: return `${name} BYTE ${Array.from({ length: int(2, 6) }, () => hex(rnd(256))).join(',')}`;
      case 1: return `${name} WORD ${int(2, 5)} DUP(?),${hex(rnd(0x10000))}`;
      case 2: return `${name} DWORD ${int(2, 10)} DUP(0)`;
      case 3: return `${name} BYTE "${pick(words)}",0`;
      case 4: return `${name} BYTE "${pick(words)}"`;
      case 5: return `${name} WORD ${int(2, 4)} DUP(${int(2, 4)} DUP(?))`;
      case 6: return `${name} SDWORD ${Array.from({ length: int(2, 5) }, () => int(-50, -1)).join(',')}`;
      case 7: return `${name} SWORD ${Array.from({ length: int(2, 5) }, () => int(-300, 300)).join(',')}`;
      case 8: return `${name} REAL8 ${Array.from({ length: int(1, 4) }, () => pick(['1.5', '2.0', '-0.25', '10.0'])).join(',')}`;
      default: return `${name} DWORD ${Array.from({ length: int(2, 5) }, () => hex(rnd(2 ** 32))).join(',')}`;
    }
  }

  function operators() {
    const names = ['myBytes', 'myWords', 'list', 'arrayD', 'myString', 'table', 'vals'];
    const n1 = pick(names);
    const n2 = pick(names.filter((n) => n !== n1));
    const ops = ['TYPE', 'LENGTHOF', 'SIZEOF'];
    const o1 = pick(ops);
    const o2 = pick(ops.filter((o) => o !== o1));
    return {
      data: [declaration(n1), declaration(n2)],
      code: [`mov eax,${o1} ${n1}`, `mov ebx,${o2} ${chance(0.5) ? n1 : n2}`],
      asks: [{ line: 0, mark: 'a', regs: ['EAX'] }, { line: 1, mark: 'b', regs: ['EBX'] }],
    };
  }

  function indirect() {
    const t = pick([['BYTE', 1, 8], ['WORD', 2, 16], ['DWORD', 4, 32]]);
    const [type, size, w] = t;
    const name = { 1: 'arrB', 2: 'arrW', 4: 'arrD' }[size];
    const vals = Array.from({ length: 4 }, () => hex(rnd(2 ** w)));
    const data = [`${name} ${type} ${vals.join(',')}`];
    const r1 = ACC[w];
    const r2 = SECOND[w];
    switch (rnd(3)) {
      case 0: {
        const step = chance(0.5) ? `add esi,TYPE ${name}` : `add esi,${size * int(1, 2)}`;
        return {
          data,
          code: [`mov esi,OFFSET ${name}`, step, `mov ${r1},[esi]`, `mov ${r2},[esi+${size}]`],
          asks: [{ line: 2, mark: 'a', regs: [r1.toUpperCase()] }, { line: 3, mark: 'b', regs: [r2.toUpperCase()] }],
        };
      }
      case 1: {
        const k = int(0, size === 1 ? 3 : 2);
        return {
          data,
          code: [`mov esi,${k}`, `mov ${r1},${name}[esi*TYPE ${name}]`, `mov ${r2},${name}[esi]`],
          asks: [{ line: 1, mark: 'a', regs: [r1.toUpperCase()] }, { line: 2, mark: 'b', regs: [r2.toUpperCase()] }],
        };
      }
      default:
        return {
          data: data.concat([`ptr1 DWORD ${name}`]),
          code: ['mov esi,ptr1', `mov ${r1},[esi+${size * int(1, 3)}]`],
          asks: [{ line: 1, mark: 'a', regs: [r1.toUpperCase()] }],
        };
    }
  }

  // ----------------------------------------------------------- data, directives

  function literals() {
    const lits = [
      () => `${int(10, 99)}d`, () => bin(rnd(256), 8), () => `${rnd(64).toString(8)}q`, () => `${rnd(64).toString(8)}o`,
      () => hex(rnd(256)), () => `'${pick(['A', 'a', 'Z', '0', '7', ' '])}'`, () => `'${pick(['A', 'a', '0'])}'+${int(1, 5)}`,
      () => `-${int(1, 128)}`, () => `${int(2, 9)}*${int(2, 9)}+${int(1, 9)}`, () => `${int(20, 60)} MOD ${int(3, 9)}`,
      () => `${int(20, 60)}/${int(3, 9)}`,
    ];
    const a = pick(lits)();
    let b = pick(lits)();
    if (b === a) b = pick(lits)();
    return {
      code: [`mov al,${a}`, `mov bl,${b}`],
      asks: [{ line: 0, mark: 'a', regs: ['AL'] }, { line: 1, mark: 'b', regs: ['BL'] }],
    };
  }

  function directives() {
    switch (rnd(3)) {
      case 0: {
        const t = pick([['BYTE', 1], ['WORD', 2], ['DWORD', 4]]);
        const n = int(3, 6);
        const vals = Array.from({ length: n }, () => int(1, 99)).join(',');
        const div = chance(0.6) && t[1] > 1;
        const extra = chance(0.35) ? [`pad BYTE ${int(2, 9)} DUP(?)`] : [];
        return {
          data: [`list ${t[0]} ${vals}`, ...extra, `ListSize = ($ - list)${div ? ' / ' + t[1] : ''}`],
          code: ['mov eax,ListSize', 'mov ebx,SIZEOF list'],
          asks: [{ line: 0, mark: 'a', regs: ['EAX'] }, { line: 1, mark: 'b', regs: ['EBX'] }],
        };
      }
      case 1: {
        const s = pick(['Hello', 'CIS 231', 'Final', 'x86 asm']);
        return {
          data: [`msg BYTE "${s}"${chance(0.5) ? ',0' : ''}`, 'msgLen = ($ - msg)', `ROWS EQU ${int(2, 9)}`, `COLS = ${int(2, 9)}`, 'CELLS EQU ROWS * COLS'],
          code: ['mov ecx,msgLen', 'mov eax,CELLS'],
          asks: [{ line: 0, mark: 'a', regs: ['ECX'] }, { line: 1, mark: 'b', regs: ['EAX'] }],
        };
      }
      default: {
        const a = int(2, 20);
        const b = int(2, 20);
        return {
          data: [`COUNT = ${a}`, `LIMIT EQU ${b}`, `val DWORD COUNT + LIMIT`, `COUNT = ${a + int(1, 9)}`],
          code: ['mov eax,COUNT', 'mov ebx,val'],
          asks: [{ line: 0, mark: 'a', regs: ['EAX'] }, { line: 1, mark: 'b', regs: ['EBX'] }],
          note: 'Symbols defined with = can be redefined; the assembler uses the latest definition above each use.',
        };
      }
    }
  }

  // ----------------------------------------------------------- arithmetic

  function addsub() {
    const w = width();
    const r = pick({ 8: ['al', 'bl', 'dl', 'ah'], 16: ['ax', 'bx', 'dx'], 32: ['eax', 'ebx', 'edx'] }[w]);
    const op1 = pick(['add', 'sub']);
    const op2 = pick(['add', 'sub']);
    return {
      code: [`mov ${r},${hex(edge(w))}`, `${op1} ${r},${imm(edge(w), w)}`, `${op2} ${r},${imm(edge(w), w)}`],
      asks: [
        { line: 1, mark: 'a', regs: [r.toUpperCase()], flags: true },
        { line: 2, mark: 'b', regs: [r.toUpperCase()], flags: true },
      ],
    };
  }

  function incneg() {
    const w = width();
    const r = ACC[w];
    const ops = ['inc', 'dec', 'neg'];
    const a = pick(ops);
    const b = pick(ops);
    const code = [`mov ${r},${hex(edge(w))}`];
    if (chance(0.7)) code.push(pick(['stc', 'clc']));
    code.push(`${a} ${r}`, `${b} ${r}`);
    const n = code.length;
    return {
      code,
      asks: [
        { line: n - 2, mark: 'a', regs: [r.toUpperCase()], flags: true },
        { line: n - 1, mark: 'b', regs: [r.toUpperCase()], flags: true },
      ],
    };
  }

  function mul() {
    const w = pick([8, 16, 32]);
    const val = () => pick([edge(w), int(2, 50), 2 ** int(1, w - 1), rnd(2 ** w)]);
    const r = THIRD[w];
    const code = [`mov ${ACC[w]},${hex(val())}`, `mov ${r},${hex(val())}`];
    if (w === 16 && chance(0.5)) code.unshift('mov dx,0');
    code.push(`mul ${r}`);
    const regs = w === 8 ? ['AX'] : w === 16 ? ['AX', 'DX'] : ['EAX', 'EDX'];
    return { code, asks: [{ line: code.length - 1, mark: 'a', regs, flags: true }] };
  }

  function imul() {
    switch (rnd(4)) {
      case 0: {
        const w = pick([8, 16]);
        const regs = w === 8 ? ['AX'] : ['AX', 'DX'];
        return {
          code: [`mov ${ACC[w]},${signed(w)}`, `mov ${SECOND[w]},${signed(w)}`, `imul ${SECOND[w]}`],
          asks: [{ line: 2, mark: 'a', regs, flags: true }],
        };
      }
      case 1:
        return {
          code: [`mov bx,${signed(16)}`, `mov cx,${signed(16)}`, 'imul bx,cx'],
          asks: [{ line: 2, mark: 'a', regs: ['BX'], flags: true }],
        };
      case 2:
        return {
          code: [`mov bx,${signed(16)}`, `imul bx,${int(-20, 20)}`],
          asks: [{ line: 1, mark: 'a', regs: ['BX'], flags: true }],
        };
      default:
        return {
          code: [`mov ebx,${signed(32)}`, `imul eax,ebx,${int(-100, 100)}`],
          asks: [{ line: 1, mark: 'a', regs: ['EAX'], flags: true }],
        };
    }
  }

  function div() {
    const w = pick([8, 16, 32]);
    const max = 2 ** w - 1;
    const d = pick([int(2, 16), 10, 16, int(2, max), 2 ** int(1, w - 1)]);
    const q = pick([int(0, max), int(0, 100)]);
    const r = rnd(d);
    const n = BigInt(q) * BigInt(d) + BigInt(r);
    if (w === 8) {
      return {
        code: [`mov ax,${hex(Number(n))}`, `mov bl,${hex(d)}`, 'div bl'],
        asks: [{ line: 2, mark: 'a', regs: ['AL', 'AH'] }],
      };
    }
    if (w === 16) {
      return {
        code: [`mov dx,${hex(Number(n >> 16n))}`, `mov ax,${hex(Number(n & 0xFFFFn))}`, `mov bx,${hex(d)}`, 'div bx'],
        asks: [{ line: 3, mark: 'a', regs: ['AX', 'DX'] }],
      };
    }
    return {
      code: [`mov edx,${hex(Number(n >> 32n))}`, `mov eax,${hex(Number(n & 0xFFFFFFFFn))}`, `mov ecx,${hex(d)}`, 'div ecx'],
      asks: [{ line: 3, mark: 'a', regs: ['EAX', 'EDX'] }],
    };
  }

  function idiv() {
    const w = pick([8, 16, 32]);
    const ext = { 8: 'cbw', 16: 'cwd', 32: 'cdq' }[w];
    const extReg = { 8: 'AX', 16: 'DX', 32: 'EDX' }[w];
    const x = signed(w);
    let y = 0;
    while (Math.abs(y) < 2) y = pick([int(-12, 12), signed(w)]);
    const out = { 8: ['AL', 'AH'], 16: ['AX', 'DX'], 32: ['EAX', 'EDX'] }[w];
    return {
      code: [`mov ${ACC[w]},${x}`, ext, `mov ${SECOND[w]},${y}`, `idiv ${SECOND[w]}`],
      asks: [{ line: 1, mark: 'a', regs: [extReg] }, { line: 3, mark: 'b', regs: out }],
    };
  }

  function adcsbb() {
    switch (rnd(3)) {
      case 0:
        return {
          code: [`mov bx,${hex(edge(16))}`, pick(['stc', 'clc']), `mov ax,${hex(edge(16))}`, 'adc bx,ax'],
          asks: [{ line: 3, mark: 'a', regs: ['BX'], flags: true }],
        };
      case 1:
        return {
          code: [`mov ax,${hex(rnd(0x10000))}`, `sub al,${imm(edge(8), 8)}`, `sbb ah,${imm(chance(0.6) ? 0 : edge(8), 8)}`],
          asks: [{ line: 1, mark: 'a', regs: ['AX'], flags: true }, { line: 2, mark: 'b', regs: ['AX'], flags: true }],
        };
      default:
        return {
          code: [`mov ax,${hex(rnd(0x10000))}`, `add al,${imm(edge(8), 8)}`, `adc ah,${imm(chance(0.6) ? 0 : edge(8), 8)}`],
          asks: [{ line: 1, mark: 'a', regs: ['AX'], flags: true }, { line: 2, mark: 'b', regs: ['AX'], flags: true }],
        };
    }
  }

  // ----------------------------------------------------------- BCD

  function bcdAdjust() {
    switch (rnd(4)) {
      case 0: {
        const op = chance(0.6) ? 'add' : 'sub';
        return {
          code: [`mov al,${hex(bcdByte())}`, `${op} al,${hex(bcdByte())}`, op === 'add' ? 'daa' : 'das'],
          asks: [{ line: 1, mark: 'a', regs: ['AL'], flags: ['CF', 'AF'] }, { line: 2, mark: 'b', regs: ['AL'], flags: ['CF', 'AF'] }],
        };
      }
      case 1: {
        const op = chance(0.6) ? 'add' : 'sub';
        const x = int(0, 9);
        const y = int(0, 9);
        return {
          code: ['mov ah,0', `mov al,'${x}'`, `${op} al,'${y}'`, op === 'add' ? 'aaa' : 'aas', 'or ax,3030h'],
          asks: [{ line: 3, mark: 'a', regs: ['AX'], flags: ['CF'] }, { line: 4, mark: 'b', regs: ['AX'] }],
        };
      }
      case 2: {
        const x = int(1, 9);
        const y = int(1, 9);
        return {
          code: [`mov bl,0${y}h`, `mov al,0${x}h`, 'mul bl', 'aam'],
          asks: [{ line: 2, mark: 'a', regs: ['AX'] }, { line: 3, mark: 'b', regs: ['AX'] }],
        };
      }
      default: {
        const hi = int(1, 9);
        const lo = int(0, 9);
        const d = int(2, 9);
        return {
          code: [`mov ax,0${hi}0${lo}h`, 'aad', `mov bl,${d}`, 'div bl'],
          asks: [{ line: 1, mark: 'a', regs: ['AX'] }, { line: 3, mark: 'b', regs: ['AL', 'AH'] }],
        };
      }
    }
  }

  // Multi-byte packed BCD addition: low byte first, then ADC and DAA.
  function bcdExtended() {
    const x = bcdByte() * 256 + bcdByte();
    const y = bcdByte() * 256 + bcdByte();
    if (chance(0.5)) {
      return {
        code: [`mov dx,${hex(x)}`, `mov bx,${hex(y)}`, 'mov al,dl', 'add al,bl', 'daa', 'mov cl,al',
          'mov al,dh', 'adc al,bh', 'daa', 'mov ch,al'],
        asks: [{ line: 4, mark: 'a', regs: ['AL'], flags: ['CF'] }, { line: 9, mark: 'b', regs: ['CX'], flags: ['CF'] }],
      };
    }
    const le = (v) => `${hex(v & 0xFF)},${hex(v >> 8)}`;
    return {
      data: [`num1 BYTE ${le(x)},0`, `num2 BYTE ${le(y)},0`, 'sum BYTE 4 DUP(0)'],
      code: ['mov esi,0', 'mov ecx,3', 'clc', 'L1: mov al,num1[esi]', 'adc al,num2[esi]', 'daa',
        'mov sum[esi],al', 'inc esi', 'loop L1', 'mov eax,DWORD PTR sum'],
      asks: [{ line: 9, mark: 'a', regs: ['EAX'] }],
      note: 'num1 and num2 hold packed BCD numbers, least significant byte first. The fourth byte of sum stays 0.',
    };
  }

  // ----------------------------------------------------------- logic and branching

  function bitwise() {
    const w = width();
    const r = { 8: 'al', 16: 'bx', 32: 'ebx' }[w];
    const fmt = (v) => (w === 8 && chance(0.5) ? bin(v, 8) : hex(v));
    const val = () => (chance(0.3) ? edge(w) : rnd(2 ** w));
    const op1 = pick(['and', 'or', 'xor']);
    const op2 = pick(['and', 'or', 'xor', 'not']);
    const code = [`mov ${r},${fmt(val())}`, `${op1} ${r},${fmt(val())}`];
    if (chance(0.5)) code.push(`mov ${r},${fmt(val())}`);
    code.push(op2 === 'not' ? `not ${r}` : `${op2} ${r},${fmt(val())}`);
    return {
      code,
      asks: [
        { line: 1, mark: 'a', regs: [r.toUpperCase()], flags: true },
        { line: code.length - 1, mark: 'b', regs: [r.toUpperCase()], flags: true },
      ],
    };
  }

  function testOp() {
    const w = pick([8, 8, 16, 32]);
    const r = ACC[w];
    const x = chance(0.3) ? edge(w) : rnd(2 ** w);
    const mask = () => (w === 8 ? bin(chance(0.5) ? 1 << rnd(8) : rnd(256), 8) : hex(chance(0.5) ? 2 ** rnd(w) : rnd(2 ** w)));
    const code = [`mov ${r},${w === 8 ? bin(x, 8) : hex(x)}`, `test ${r},${mask()}`, `test ${r},${mask()}`];
    return {
      code,
      asks: [{ line: 1, mark: 'a', regs: [], flags: true }, { line: 2, mark: 'b', regs: [r.toUpperCase()], flags: true }],
    };
  }

  function cmpOp() {
    const w = pick([8, 8, 16, 32]);
    const r = ACC[w];
    const fmt = (v) => (w === 8 && chance(0.4) ? bin(v, 8) : imm(v, w));
    const x = edge(w);
    const code = [`mov ${r},${fmt(x)}`, `cmp ${r},${chance(0.2) ? fmt(x) : fmt(edge(w))}`, `cmp ${r},${fmt(edge(w))}`];
    return {
      code,
      asks: [{ line: 1, mark: 'a', regs: [], flags: true }, { line: 2, mark: 'b', regs: [], flags: true }],
    };
  }

  const JCC = ['je', 'jne', 'ja', 'jae', 'jb', 'jbe', 'jg', 'jge', 'jl', 'jle'];
  const JCC_RARE = ['jz', 'jnz', 'jc', 'jnc', 'js', 'jns', 'jo', 'jno', 'jnbe', 'jnae', 'jnle', 'jnge', 'jna', 'jng'];

  function jumps() {
    if (chance(0.12)) {
      const c = pick([0, 0, 1, int(2, 9)]);
      return {
        code: ['mov edx,1', `mov ecx,${c}`, 'jecxz L1', 'mov edx,0', 'L1:'],
        asks: [{ line: 2, mark: 'a', jump: true }, { line: 4, mark: 'b', regs: ['EDX'] }],
      };
    }
    const pool = [0, 1, -1, 2, 26, -30, -42, -50, 100, -100, 0x7FFF, 0x8000, 0xFFFF8000, 0x7FFFFFFF, 0x80000000];
    const val = () => (chance(0.6) ? pick(pool) : int(-300, 300));
    const fmt = (v) => (v < 0 ? (chance(0.7) ? String(v) : hex(v + 2 ** 32)) : (v < 1000 && chance(0.5) ? String(v) : hex(v)));
    const x = val();
    const y = chance(0.2) ? x : val();
    const jcc = chance(0.8) ? pick(JCC) : pick(JCC_RARE);
    return {
      code: ['mov edx,1', `mov eax,${fmt(x)}`, `cmp eax,${fmt(y)}`, `${jcc} L1`, 'mov edx,0', 'L1:'],
      asks: [{ line: 2, mark: 'a', flags: true }, { line: 3, mark: 'b', jump: true }],
    };
  }

  // IF/ELSE built from CMP and Jcond.
  function ifElse() {
    const x = int(-20, 20);
    const y = int(-20, 20);
    const jcc = pick(['jl', 'jg', 'jle', 'jge', 'ja', 'jb', 'je', 'jne']);
    return {
      code: [`mov eax,${x}`, `mov ebx,${y}`, `cmp eax,ebx`, `${jcc} L1`, 'mov ecx,1', 'jmp L2', 'L1: mov ecx,2', 'L2: mov edx,ecx'],
      asks: [{ line: 3, mark: 'a', jump: true }, { line: 7, mark: 'b', regs: ['EDX'] }],
    };
  }

  function jmpTrace() {
    const v = int(1, 50);
    const a = int(1, 9);
    const b = int(1, 9);
    const c = int(1, 9);
    switch (rnd(3)) {
      case 0:
        return {
          code: [`mov eax,${v}`, 'jmp L2', `L1: add eax,${a}`, 'jmp L3', `L2: sub eax,${b}`, 'jmp L1', `L3: mov ebx,eax`],
          asks: [{ line: 4, mark: 'a', regs: ['EAX'] }, { line: 6, mark: 'b', regs: ['EBX'] }],
        };
      case 1:
        return {
          code: [`mov eax,${v}`, 'jmp L1', `add eax,${a}`, `L1: shl eax,1`, 'jmp L2', `mov eax,${c}`, 'L2: mov ebx,eax'],
          asks: [{ line: 3, mark: 'a', regs: ['EAX'] }, { line: 6, mark: 'b', regs: ['EBX'] }],
        };
      default:
        return {
          code: ['mov ecx,0', `mov eax,${v}`, `L1: add eax,${a}`, 'inc ecx', `cmp ecx,${int(2, 4)}`, 'jb L1', 'jmp L2', 'mov eax,0', 'L2: mov ebx,eax'],
          asks: [{ line: 8, mark: 'a', regs: ['EBX', 'ECX'] }],
        };
    }
  }

  // ----------------------------------------------------------- shifts

  function shift() {
    const ops = ['shl', 'shr', 'sal', 'sar', 'rol', 'ror'];
    const count = () => pick([1, 1, 1, 2, 3, 4, 5, 7]);
    if (chance(0.25)) {
      const r = pick(['ax', 'bx']);
      const c = int(1, 15);
      return {
        code: [`mov ${r},${hex(rnd(0x10000))}`, `mov cl,${c}`, `${pick(ops)} ${r},cl`],
        asks: [{ line: 2, mark: 'a', regs: [r.toUpperCase()], flags: true }],
      };
    }
    const x = chance(0.5) ? rnd(256) : edge(8);
    const a = pick(ops);
    const b = pick(ops.filter((o) => o !== a));
    const reload = chance(0.7);
    const code = [`mov al,${hex(x)}`, `${a} al,${count()}`];
    if (reload) code.push(`mov al,${hex(x)}`);
    code.push(`${b} al,${count()}`);
    return {
      code,
      asks: [{ line: 1, mark: 'a', regs: ['AL'], flags: true }, { line: code.length - 1, mark: 'b', regs: ['AL'], flags: true }],
    };
  }

  function rcx() {
    const x = chance(0.5) ? rnd(256) : edge(8);
    const part = () => [pick(['stc', 'clc']), `mov al,${hex(x)}`, `${pick(['rcl', 'rcr'])} al,${pick([1, 1, 2, 3, 4])}`];
    const code = part().concat(part());
    return {
      code,
      asks: [{ line: 2, mark: 'a', regs: ['AL'], flags: true }, { line: 5, mark: 'b', regs: ['AL'], flags: true }],
    };
  }

  function shxd() {
    const w = chance(0.7) ? 16 : 32;
    const [r1, r2] = w === 16 ? ['ax', 'dx'] : ['eax', 'edx'];
    const c = () => pick([1, 1, 4, 8, int(1, w - 1)]);
    const first = chance(0.5) ? `shld ${r2},${r1},${c()}` : `shrd ${r2},${r1},${c()}`;
    const second = chance(0.5) ? `shld ${r1},${r2},${c()}` : `shrd ${r1},${r2},${c()}`;
    return {
      code: [`mov ${r1},${hex(rnd(2 ** w))}`, `mov ${r2},${hex(rnd(2 ** w))}`, first, second],
      asks: [
        { line: 2, mark: 'a', regs: [r2.toUpperCase()], flags: true },
        { line: 3, mark: 'b', regs: [r1.toUpperCase()], flags: true },
      ],
    };
  }

  // ----------------------------------------------------------- loops and arrays

  function loops() {
    const n = int(1, 7);
    const k = int(2, 9);
    switch (rnd(4)) {
      case 0:
        return {
          code: ['mov eax,0', `mov ecx,${n}`, `L1: add eax,${k}`, 'loop L1'],
          asks: [{ line: 3, mark: 'a', regs: ['EAX', 'ECX'] }],
        };
      case 1:
        return {
          code: ['mov eax,1', `mov ecx,${int(1, 6)}`, 'L1: shl eax,1', 'loop L1'],
          asks: [{ line: 3, mark: 'a', regs: ['EAX', 'ECX'] }],
        };
      case 2:
        return {
          code: ['mov eax,0', `mov ebx,${n + 2}`, 'L1: add eax,ebx', 'dec ebx', `cmp ebx,${int(0, 2)}`, 'ja L1'],
          asks: [{ line: 5, mark: 'a', regs: ['EAX', 'EBX'] }],
        };
      default:
        return {
          code: ['mov eax,0', 'mov ebx,0', `L1: cmp eax,${int(10, 40)}`, 'jge L2', `add eax,${k}`, 'inc ebx', 'jmp L1', 'L2: mov ecx,ebx'],
          asks: [{ line: 7, mark: 'a', regs: ['EAX', 'ECX'] }],
        };
    }
  }

  function nested() {
    const a = int(2, 5);
    const b = int(2, 5);
    if (chance(0.5)) {
      return {
        code: ['mov eax,0', `mov ecx,${a}`, 'L1: push ecx', `mov ecx,${b}`, 'L2: inc eax', 'loop L2', 'pop ecx', 'add eax,ecx', 'loop L1', 'mov ebx,eax'],
        asks: [{ line: 9, mark: 'a', regs: ['EBX', 'ECX'] }],
      };
    }
    return {
      data: ['count DWORD ?'],
      code: ['mov eax,0', `mov ecx,${a}`, 'L1: mov count,ecx', `mov ecx,${b}`, `L2: add eax,${int(1, 3)}`, 'loop L2', 'mov ecx,count', 'loop L1', 'mov ebx,eax'],
      asks: [{ line: 8, mark: 'a', regs: ['EBX', 'ECX'] }],
    };
  }

  function arrays() {
    const n = int(3, 5);
    const t = pick([['BYTE', 'al', 'AL', 1], ['WORD', 'ax', 'AX', 2], ['DWORD', 'eax', 'EAX', 4]]);
    const vals = Array.from({ length: n }, () => int(1, 60));
    switch (rnd(3)) {
      case 0:
        return {
          data: [`arr ${t[0]} ${vals.join(',')}`],
          code: ['mov esi,OFFSET arr', 'mov ecx,LENGTHOF arr', `mov ${t[1]},0`, `L1: add ${t[1]},[esi]`, `add esi,TYPE arr`, 'loop L1'],
          asks: [{ line: 5, mark: 'a', regs: [t[2], 'ESI'] }],
        };
      case 1:
        return {
          data: [`arr ${t[0]} ${vals.join(',')}`],
          code: ['mov esi,0', 'mov ecx,LENGTHOF arr', `mov ${t[1]},0`, `L1: add ${t[1]},arr[esi*TYPE arr]`, 'inc esi', 'loop L1'],
          asks: [{ line: 5, mark: 'a', regs: [t[2], 'ESI'] }],
        };
      default: {
        const lim = int(15, 45);
        return {
          data: [`arr DWORD ${vals.join(',')}`],
          code: ['mov esi,OFFSET arr', 'mov ecx,LENGTHOF arr', 'mov eax,0', `L1: cmp DWORD PTR [esi],${lim}`, 'jbe L2', 'inc eax', 'L2: add esi,4', 'loop L1'],
          asks: [{ line: 7, mark: 'a', regs: ['EAX', 'ESI'] }],
        };
      }
    }
  }

  // ----------------------------------------------------------- stack and procedures

  function stackOps() {
    const v1 = hex(rnd(2 ** 32));
    const v2 = hex(rnd(2 ** 32));
    switch (rnd(4)) {
      case 0:
        return {
          code: [`mov eax,${v1}`, `mov ebx,${v2}`, 'push eax', 'push ebx', `push ${int(1, 99)}`, 'pop eax', 'pop ecx'],
          asks: [{ line: 4, mark: 'a', regs: ['ESP'] }, { line: 6, mark: 'b', regs: ['EAX', 'ECX', 'ESP'] }],
        };
      case 1:
        return {
          code: [`mov eax,${v1}`, `mov ebx,${v2}`, 'push eax', 'push ebx', 'pop eax', 'pop ebx'],
          asks: [{ line: 3, mark: 'a', regs: ['ESP'] }, { line: 5, mark: 'b', regs: ['EAX', 'EBX'] }],
        };
      case 2:
        return {
          code: [`mov eax,${v1}`, `mov ebx,${int(1, 9)}`, 'mov ecx,0', 'mov edx,0', 'mov esi,0', 'mov edi,0', 'pushad',
            `mov edx,[esp+${pick([0, 16, 20, 28])}]`, `mov eax,${int(10, 99)}`, 'popad'],
          asks: [{ line: 6, mark: 'a', regs: ['ESP'] }, { line: 7, mark: 'b', regs: ['EDX'] }, { line: 9, mark: 'c', regs: ['EAX', 'EDX', 'ESP'] }],
        };
      default:
        return {
          code: [`mov eax,${v1}`, 'push ax', 'push eax', 'pop bx', 'pop ecx'],
          asks: [{ line: 2, mark: 'a', regs: ['ESP'] }, { line: 4, mark: 'b', regs: ['BX', 'ECX', 'ESP'] }],
        };
    }
  }

  function procDef() {
    const name = pick(PROC_NAMES);
    const k = int(2, 20);
    if (chance(0.5)) {
      return {
        code: [`mov eax,${int(1, 50)}`, `call ${name}`, 'mov ebx,eax', 'exit',
          `${name} PROC`, `add eax,${k}`, 'ret', `${name} ENDP`],
        asks: [{ line: 5, mark: 'a', regs: ['EAX', 'ESP'] }, { line: 2, mark: 'b', regs: ['EBX', 'ESP'] }],
      };
    }
    const inner = pick(PROC_NAMES.filter((n) => n !== name));
    return {
      code: ['mov eax,1', `call ${name}`, 'mov ebx,eax', 'exit',
        `${name} PROC`, `add eax,${k}`, `call ${inner}`, 'ret', `${name} ENDP`,
        `${inner} PROC`, 'shl eax,1', 'ret', `${inner} ENDP`],
      asks: [{ line: 10, mark: 'a', regs: ['EAX', 'ESP'] }, { line: 2, mark: 'b', regs: ['EBX', 'ESP'] }],
    };
  }

  function params() {
    const name = pick(['AddTwo', 'Diff', 'Combine']);
    const x = int(1, 99);
    const y = int(1, 99);
    const stdcall = chance(0.6);
    const op = pick(['add', 'sub']);
    const three = chance(0.3);
    const z = int(1, 9);
    const pushes = three ? [`push ${z}`, `push ${y}`, `push ${x}`] : [`push ${y}`, `push ${x}`];
    const bytes = pushes.length * 4;
    const first = pick(three ? [8, 12, 16] : [8, 12]);
    const second = pick((three ? [8, 12, 16] : [8, 12]).filter((o) => o !== first));
    const main = [...pushes, `call ${name}`];
    if (!stdcall) main.push(`add esp,${bytes}`);
    main.push('mov ebx,eax', 'exit');
    const n = main.length;
    const body = [`${name} PROC`, 'push ebp', 'mov ebp,esp', `mov eax,[ebp+${first}]`, `${op} eax,[ebp+${second}]`, 'pop ebp', stdcall ? `ret ${bytes}` : 'ret', `${name} ENDP`];
    return {
      code: main.concat(body),
      asks: [{ line: n + 2, mark: 'a', regs: ['EBP'] }, { line: n + 4, mark: 'b', regs: ['EAX'] }, { line: n - 2, mark: 'c', regs: ['EBX', 'ESP'] }],
    };
  }

  function refParams() {
    const v = int(2, 50);
    switch (rnd(3)) {
      case 0: {
        const op = pick(['add DWORD PTR [esi],5', 'shl DWORD PTR [esi],1', 'neg DWORD PTR [esi]', 'inc DWORD PTR [esi]']);
        return {
          data: [`val DWORD ${v}`],
          code: ['push OFFSET val', 'call Update', 'mov eax,val', 'exit',
            'Update PROC', 'push ebp', 'mov ebp,esp', 'mov esi,[ebp+8]', op, 'pop ebp', 'ret 4', 'Update ENDP'],
          asks: [{ line: 7, mark: 'a', regs: ['ESI'] }, { line: 2, mark: 'b', regs: ['EAX', 'ESP'] }],
          note: 'val is at 00404000h.',
        };
      }
      case 1: {
        const w = int(2, 50);
        return {
          data: [`a1 DWORD ${v}`, `b1 DWORD ${w}`],
          code: ['push OFFSET b1', 'push OFFSET a1', 'call Swap', 'mov eax,a1', 'mov ebx,b1', 'exit',
            'Swap PROC USES esi edi', 'mov esi,[esp+12]', 'mov edi,[esp+16]', 'mov eax,[esi]', 'xchg eax,[edi]', 'mov [esi],eax', 'ret 8', 'Swap ENDP'],
          asks: [{ line: 7, mark: 'a', regs: ['ESI'] }, { line: 4, mark: 'b', regs: ['EAX', 'EBX'] }],
          note: 'a1 is at 00404000h. USES pushes ESI and EDI before the first line of Swap.',
        };
      }
      default:
        return {
          code: ['call MySub', 'exit', 'MySub PROC', 'push ebp', 'mov ebp,esp', 'sub esp,8', `mov DWORD PTR [ebp-4],${v}`,
            'lea esi,[ebp-4]', 'mov eax,[esi]', 'add DWORD PTR [esi],1', 'mov ebx,[ebp-4]', 'mov esp,ebp', 'pop ebp', 'ret', 'MySub ENDP'],
          asks: [{ line: 7, mark: 'a', regs: ['ESI'] }, { line: 10, mark: 'b', regs: ['EAX', 'EBX'] }],
        };
    }
  }

  function retVal() {
    const vals = Array.from({ length: int(3, 5) }, () => int(1, 40));
    if (chance(0.5)) {
      return {
        data: [`array DWORD ${vals.join(',')}`, 'total DWORD ?'],
        code: ['mov esi,OFFSET array', 'mov ecx,LENGTHOF array', 'call ArraySum', 'mov total,eax', 'exit',
          'ArraySum PROC', 'push esi', 'push ecx', 'mov eax,0', 'L1: add eax,[esi]', 'add esi,TYPE DWORD', 'loop L1', 'pop ecx', 'pop esi', 'ret', 'ArraySum ENDP'],
        asks: [{ line: 3, mark: 'a', regs: ['EAX', 'ECX', 'ESI'] }],
        note: 'array is at 00404000h.',
      };
    }
    const x = int(-30, 30);
    const y = int(-30, 30);
    const [jcc, what] = pick([['jge', 'larger'], ['jle', 'smaller'], ['jae', 'unsigned larger']]);
    return {
      code: [`mov eax,${x}`, `mov ebx,${y}`, 'call Pick', 'mov edx,eax', 'exit',
        'Pick PROC', 'cmp eax,ebx', `${jcc} L1`, 'mov eax,ebx', 'L1: ret', 'Pick ENDP'],
      asks: [{ line: 7, mark: 'a', jump: true }, { line: 3, mark: 'b', regs: ['EDX'] }],
      note: 'Pick returns the ' + what + ' value in EAX.',
    };
  }

  function saveRegs() {
    const vals = Array.from({ length: int(3, 4) }, () => int(1, 30));
    switch (rnd(3)) {
      case 0: {
        const uses = chance(0.5);
        return {
          data: [`array DWORD ${vals.join(',')}`],
          code: ['mov esi,OFFSET array', 'mov ecx,LENGTHOF array', 'call ArraySum', 'mov ebx,eax', 'exit',
            uses ? 'ArraySum PROC USES esi ecx' : 'ArraySum PROC', 'mov eax,0', 'L1: add eax,[esi]', 'add esi,4', 'loop L1', 'ret', 'ArraySum ENDP'],
          asks: [{ line: 6, mark: 'a', regs: ['ESP'] }, { line: 3, mark: 'b', regs: ['EBX', 'ECX', 'ESI'] }],
          note: 'array is at 00404000h.',
        };
      }
      case 1: {
        const x = int(1, 50);
        const y = int(1, 50);
        return {
          code: [`mov ebx,${int(100, 200)}`, `push ${y}`, `push ${x}`, 'call Sub2', 'mov edx,eax', 'exit',
            'Sub2 PROC USES ebx', 'push ebp', 'mov ebp,esp', 'mov eax,[ebp+12]', 'sub eax,[ebp+16]', 'mov ebx,eax', 'pop ebp', 'ret 8', 'Sub2 ENDP'],
          asks: [{ line: 8, mark: 'a', regs: ['EBP'] }, { line: 9, mark: 'b', regs: ['EAX'] }, { line: 4, mark: 'c', regs: ['EBX', 'EDX', 'ESP'] }],
          note: 'USES ebx pushes EBX before PUSH EBP runs, so the parameters start at [ebp+12].',
        };
      }
      default:
        return {
          code: [`mov eax,${int(1, 9)}`, `mov ecx,${int(10, 20)}`, 'call Work', 'add eax,ecx', 'exit',
            'Work PROC', 'push ecx', 'mov ecx,3', 'L1: add eax,eax', 'loop L1', 'pop ecx', 'ret', 'Work ENDP'],
          asks: [{ line: 6, mark: 'a', regs: ['ESP'] }, { line: 3, mark: 'b', regs: ['EAX', 'ECX'] }],
        };
    }
  }

  function locals() {
    const x = int(1, 50);
    const y = int(1, 50);
    switch (rnd(3)) {
      case 0:
        return {
          code: ['call MySub', 'mov ebx,eax', 'exit', 'MySub PROC', 'push ebp', 'mov ebp,esp', 'sub esp,8',
            `mov DWORD PTR [ebp-4],${x}`, `mov DWORD PTR [ebp-8],${y}`, 'mov eax,[ebp-4]', 'sub eax,[ebp-8]', 'mov esp,ebp', 'pop ebp', 'ret', 'MySub ENDP'],
          asks: [{ line: 6, mark: 'a', regs: ['EBP', 'ESP'] }, { line: 10, mark: 'b', regs: ['EAX'] }, { line: 1, mark: 'c', regs: ['EBX', 'ESP', 'EBP'] }],
        };
      case 1:
        return {
          code: [`push ${x}`, 'call MySub', 'mov ebx,eax', 'exit', 'MySub PROC', 'enter 4,0',
            'mov eax,[ebp+8]', 'mov [ebp-4],eax', `add DWORD PTR [ebp-4],${y}`, 'mov eax,[ebp-4]', 'leave', 'ret 4', 'MySub ENDP'],
          asks: [{ line: 5, mark: 'a', regs: ['EBP', 'ESP'] }, { line: 10, mark: 'b', regs: ['ESP', 'EBP'] }, { line: 2, mark: 'c', regs: ['EBX', 'ESP'] }],
        };
      default:
        return {
          data: [`count DWORD ${x}`],
          code: ['call Bump', 'call Bump', 'mov eax,count', 'exit', 'Bump PROC', 'push ebp', 'mov ebp,esp', 'sub esp,4',
            'mov DWORD PTR [ebp-4],0', `add DWORD PTR [ebp-4],${y}`, 'mov ebx,[ebp-4]', 'add count,ebx', 'mov esp,ebp', 'pop ebp', 'ret', 'Bump ENDP'],
          asks: [{ line: 10, mark: 'a', regs: ['EBX'] }, { line: 2, mark: 'b', regs: ['EAX'] }],
          note: 'count is a global variable in .data; [ebp-4] is a local variable that is created fresh on each call.',
        };
    }
  }

  // ----------------------------------------------------------- Irvine output

  function output() {
    const v = pick([int(-500, 500), int(0, 99), -1, 0, int(1000, 70000)]);
    const procs = shuffled(['WriteInt', 'WriteDec', 'WriteHex', 'WriteBin']).slice(0, chance(0.5) ? 1 : 2);
    const code = [`mov eax,${v}`];
    procs.forEach((p, i) => {
      if (i) code.push('call Crlf');
      code.push(`call ${p}`);
    });
    if (chance(0.5)) {
      const c = pick(['A', 'x', '#', '7']);
      code.push('call Crlf', `mov al,'${c}'`, `${pick(['add', 'sub'])} al,${int(1, 3)}`, 'call WriteChar');
    }
    let data = [];
    if (chance(0.4)) {
      const s = pick(['Sum: ', 'Hello', 'x86', 'Bye']);
      data = [`msg BYTE "${s}",0,"!",0`];
      code.unshift('mov edx,OFFSET msg', 'call WriteString');
    }
    return {
      data,
      code,
      asks: [{ line: code.length - 1, mark: 'a', output: true }],
    };
  }

  // ----------------------------------------------------------- FPU

  const REALS = ['0.5', '1.0', '1.5', '2.0', '2.5', '3.0', '4.0', '6.0', '8.0', '10.0', '-2.0', '-0.5', '0.25', '12.0'];

  function fpuStack() {
    const vals = shuffled(REALS).slice(0, 3);
    const data = [`v1 REAL8 ${vals[0]}`, `v2 REAL8 ${vals[1]}`, `v3 REAL4 ${vals[2]}`, `n1 SDWORD ${int(-9, 20)}`, 'res REAL8 ?'];
    const ops = [
      ['finit', 'fld v1', 'fld v2', 'fild n1', 'fxch st(2)', 'fstp res', 'fld v3'],
      ['finit', 'fld1', 'fld v1', 'fld st(1)', 'fstp res', 'fldz', 'fxch'],
      ['finit', 'fild n1', 'fld v3', 'fst res', 'fld res', 'fstp st(1)'],
      ['finit', 'fld v2', 'fld v1', 'fxch', 'fstp res', 'fld res', 'fld v3'],
    ];
    const code = pick(ops);
    const m1 = int(2, 3);
    return {
      data,
      code,
      asks: [{ line: m1, mark: 'a', fpu: [0, 1] }, { line: code.length - 1, mark: 'b', fpu: [0, 1, 2] }],
    };
  }

  function fpuArith() {
    // Divisors that give terminating decimals.
    const vals = shuffled(['1.0', '2.0', '4.0', '8.0', '0.5', '10.0', '-2.0', '5.0', '2.5', '-4.0']).slice(0, 2);
    const n = int(2, 6);
    const data = [`x REAL8 ${vals[0]}`, `y REAL8 ${vals[1]}`, `n SDWORD ${n}`, 'z REAL8 ?', 'iz SDWORD ?'];
    switch (rnd(5)) {
      case 0: {
        const op = pick(['fadd', 'fsub', 'fmul', 'fdiv', 'fsubr', 'fdivr']);
        return { data, code: ['finit', 'fld x', 'fld y', op], asks: [{ line: 3, mark: 'a', fpu: [0, 1] }] };
      }
      case 1: {
        const op = pick(['fadd', 'fsub', 'fmul', 'fdiv']);
        const form = pick([`${op} st(0),st(1)`, `${op} st(1),st(0)`, `${op}p st(1),st(0)`]);
        return { data, code: ['finit', 'fld x', 'fld y', form], asks: [{ line: 3, mark: 'a', fpu: [0, 1] }] };
      }
      case 2: {
        const op1 = pick(['fadd', 'fsub', 'fmul', 'fdiv']);
        const op2 = pick(['fiadd', 'fisub', 'fimul']);
        return {
          data,
          code: ['finit', 'fld x', `${op1} y`, `${op2} n`, pick(['fchs', 'fabs']), 'fstp z'],
          asks: [{ line: 2, mark: 'a', fpu: [0] }, { line: 4, mark: 'b', fpu: [0] }],
        };
      }
      case 3: {
        const h = pick(['0.5', '1.5', '2.5', '3.5', '-2.5', '2.25', '2.75', '-1.5', '4.5']);
        return {
          data: [`h REAL8 ${h}`, 'iz SDWORD ?'],
          code: ['finit', 'fld h', 'fistp iz', 'mov eax,iz'],
          asks: [{ line: 3, mark: 'a', regs: ['EAX'] }],
          note: 'The FPU is in its default rounding mode (round to nearest even).',
        };
      }
      default: {
        const jcc = pick(['ja', 'jb', 'jae', 'jbe', 'je', 'jne']);
        return {
          data,
          code: ['mov edx,0', 'finit', 'fld y', 'fld x', 'fcomi st(0),st(1)', `${jcc} L1`, 'mov edx,1', 'L1: mov eax,edx'],
          asks: [{ line: 4, mark: 'a', flags: ['ZF', 'CF'] }, { line: 5, mark: 'b', jump: true }],
        };
      }
    }
  }

  function ieeeTrace() {
    const v = pick(['1.0', '-1.0', '0.5', '2.0', '-12.375', '5.75', '0.15625', '100.25', '-0.625', '3.5', '1.5', '-7.0']);
    if (chance(0.5)) {
      return { data: [`val REAL4 ${v}`], code: ['mov eax,val'], asks: [{ line: 0, mark: 'a', regs: ['EAX'] }] };
    }
    return {
      data: [`d REAL8 ${v}`, 's REAL4 ?'],
      code: ['finit', 'fld d', 'fstp s', 'mov eax,s'],
      asks: [{ line: 3, mark: 'a', regs: ['EAX'] }],
    };
  }

  const TOPICS = [
    { id: 'partial', o: 'registers', sec: '2.2.2, 4.1', name: 'Partial registers', gen: partial },
    { id: 'movx', o: 'mov', sec: '4.1.5', name: 'MOVZX / MOVSX', gen: movx },
    { id: 'movmem', o: 'mov', sec: '4.1.4', name: 'MOV with variables', gen: movmem },
    { id: 'xchg', o: 'memory', sec: '4.1.7', name: 'XCHG', gen: xchg },
    { id: 'layout', o: 'memory', sec: '3.4.11, 4.1.8', name: 'Variable layout and little-endian', gen: layout },
    { id: 'ptr', o: 'operators', sec: '4.1.8, 4.3.3', name: 'PTR and direct-offset', gen: ptr },
    { id: 'operators', o: 'operators', sec: '4.3', name: 'TYPE / LENGTHOF / SIZEOF', gen: operators },
    { id: 'indirect', o: 'operands', sec: '4.4', name: 'Indirect and indexed operands', gen: indirect },
    { id: 'literals', o: 'data', sec: '3.1.2-3.1.5', name: 'Integer and character literals', gen: literals },
    { id: 'directives', o: 'directives', sec: '3.5', name: '=, EQU, and $', gen: directives },
    { id: 'addsub', o: 'arith', sec: '4.2', name: 'ADD / SUB flags', gen: addsub },
    { id: 'incneg', o: 'arith', sec: '4.2', name: 'INC / DEC / NEG', gen: incneg },
    { id: 'mul', o: 'arith', sec: '7.3.1', name: 'MUL', gen: mul },
    { id: 'imul', o: 'arith', sec: '7.3.2', name: 'IMUL', gen: imul },
    { id: 'div', o: 'arith', sec: '7.3.4', name: 'DIV', gen: div },
    { id: 'idiv', o: 'arith', sec: '7.3.5', name: 'IDIV and sign extension', gen: idiv },
    { id: 'adcsbb', o: 'arith', sec: '7.4', name: 'ADC / SBB', gen: adcsbb },
    { id: 'bcdadj', o: 'bcd', sec: '7.5-7.6', name: 'DAA, DAS, AAA, AAS, AAM, AAD', gen: bcdAdjust },
    { id: 'bcdext', o: 'bcdadd', sec: '7.4, 7.6', name: 'Multi-byte BCD addition', gen: bcdExtended },
    { id: 'bitwise', o: 'logic', sec: '6.1', name: 'AND / OR / XOR / NOT', gen: bitwise },
    { id: 'test', o: 'test', sec: '6.1.7', name: 'TEST flags', gen: testOp },
    { id: 'cmp', o: 'cmp', sec: '6.1.8', name: 'CMP flags', gen: cmpOp },
    { id: 'jumps', o: 'jcond', sec: '6.2', name: 'Conditional jumps', gen: jumps },
    { id: 'ifelse', o: 'jcond', sec: '6.4', name: 'IF/ELSE with CMP and Jcond', gen: ifElse },
    { id: 'jmp', o: 'jmp', sec: '4.5.1', name: 'JMP', gen: jmpTrace },
    { id: 'shift', o: 'shift', sec: '7.1', name: 'Shifts and rotates', gen: shift },
    { id: 'rcx', o: 'shift', sec: '7.1.7', name: 'RCL / RCR', gen: rcx },
    { id: 'shxd', o: 'shift', sec: '7.1.9', name: 'SHLD / SHRD', gen: shxd },
    { id: 'loops', o: 'loops', sec: '4.5, 6.5', name: 'LOOP and counted loops', gen: loops },
    { id: 'nested', o: 'nested', sec: '4.5.2', name: 'Nested loops', gen: nested },
    { id: 'arrays', o: 'arrays', sec: '4.4-4.5', name: 'Array loops', gen: arrays },
    { id: 'stack', o: 'stack', sec: '5.1', name: 'PUSH / POP / PUSHAD', gen: stackOps },
    { id: 'procdef', o: 'procdef', sec: '5.2', name: 'CALL and RET', gen: procDef },
    { id: 'params', o: 'params', sec: '8.2.1-8.2.4', name: 'Stack parameters', gen: params },
    { id: 'refparams', o: 'refparams', sec: '8.2.6-8.2.7', name: 'Reference parameters and LEA', gen: refParams },
    { id: 'retval', o: 'retval', sec: '5.2.5', name: 'Return value in EAX', gen: retVal },
    { id: 'saveregs', o: 'saveregs', sec: '5.2.6, 8.6.1', name: 'Saving registers, USES', gen: saveRegs },
    { id: 'locals', o: 'locals', sec: '8.2.5, 8.2.8', name: 'Local variables, ENTER/LEAVE', gen: locals },
    { id: 'output', o: 'irvine', sec: '5.4.3', name: 'Irvine output procedures', gen: output },
    { id: 'fpustack', o: 'fpu', sec: '12.2.1-12.2.4', name: 'FPU register stack', gen: fpuStack },
    { id: 'fpuarith', o: 'fpuops', sec: '12.2.5-12.2.6', name: 'FPU arithmetic and compare', gen: fpuArith },
    { id: 'ieeetrace', o: 'ieee', sec: '12.1', name: 'REAL4 bit patterns', gen: ieeeTrace },
  ];

  const api = { TOPICS };
  root.Generators = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
