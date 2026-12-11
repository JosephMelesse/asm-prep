/*
 * A small 32-bit x86 emulator for exam-style trace questions.
 * Covers the Irvine textbook instructions on the CIS 231 final outline:
 * data movement, arithmetic, logic, shifts, jumps and loops, the stack and
 * procedures, BCD adjustment, the x87 FPU, and the Irvine32 output procedures.
 * Loads as a classic script (window.X86) or as a Node module.
 */
(function (root) {
  'use strict';

  const MASK = { 8: 0xFFn, 16: 0xFFFFn, 32: 0xFFFFFFFFn, 64: 0xFFFFFFFFFFFFFFFFn };
  const TYPE_SIZE = { BYTE: 1, SBYTE: 1, WORD: 2, SWORD: 2, DWORD: 4, SDWORD: 4, QWORD: 8, REAL4: 4, REAL8: 8 };
  const REAL_TYPES = new Set(['REAL4', 'REAL8']);
  const DATA_BASE = 0x00404000n;
  const STACK_TOP = 0x00001000n;
  const FRAME_TOP = 0x00001010n;
  const CODE_BASE = 0x00401000n;
  const FAMILIES = ['A', 'B', 'C', 'D', 'SI', 'DI', 'BP', 'SP'];
  const FLAGS = ['CF', 'ZF', 'SF', 'OF', 'AF', 'PF'];
  const IRVINE = new Set(['WriteDec', 'WriteInt', 'WriteHex', 'WriteBin', 'WriteChar', 'WriteString', 'Crlf']);

  const REG = {};
  [['A', 'EAX', 'AX', 'AL', 'AH'], ['B', 'EBX', 'BX', 'BL', 'BH'],
    ['C', 'ECX', 'CX', 'CL', 'CH'], ['D', 'EDX', 'DX', 'DL', 'DH']].forEach(([f, e, x, l, h]) => {
    REG[e] = { fam: f, shift: 0n, size: 32 };
    REG[x] = { fam: f, shift: 0n, size: 16 };
    REG[l] = { fam: f, shift: 0n, size: 8 };
    REG[h] = { fam: f, shift: 8n, size: 8 };
  });
  [['SI', 'ESI', 'SI'], ['DI', 'EDI', 'DI'], ['BP', 'EBP', 'BP'], ['SP', 'ESP', 'SP']].forEach(([f, e, x]) => {
    REG[e] = { fam: f, shift: 0n, size: 32 };
    REG[x] = { fam: f, shift: 0n, size: 16 };
  });

  const FAMILY_NAMES = {
    A: { 8: 'AL', 16: 'AX', 32: 'EAX' }, B: { 8: 'BL', 16: 'BX', 32: 'EBX' },
    C: { 8: 'CL', 16: 'CX', 32: 'ECX' }, D: { 8: 'DL', 16: 'DX', 32: 'EDX' },
    SI: { 16: 'SI', 32: 'ESI' }, DI: { 16: 'DI', 32: 'EDI' },
    BP: { 16: 'BP', 32: 'EBP' }, SP: { 16: 'SP', 32: 'ESP' },
  };

  class AsmError extends Error {}

  const msb = (v, w) => Number((v >> BigInt(w - 1)) & 1n);
  const toSigned = (v, w) => (msb(v, w) ? v - (1n << BigInt(w)) : v);

  function parity(v) {
    let b = Number(v & 0xFFn);
    let c = 0;
    while (b) { c += b & 1; b >>= 1; }
    return c % 2 === 0 ? 1 : 0;
  }

  // IEEE bit patterns <-> JS numbers.
  function realToBits(x, bytes) {
    const dv = new DataView(new ArrayBuffer(8));
    if (bytes === 4) {
      dv.setFloat32(0, x);
      return BigInt(dv.getUint32(0));
    }
    dv.setFloat64(0, x);
    return dv.getBigUint64(0);
  }

  function bitsToReal(v, bytes) {
    const dv = new DataView(new ArrayBuffer(8));
    if (bytes === 4) {
      dv.setUint32(0, Number(v));
      return dv.getFloat32(0);
    }
    dv.setBigUint64(0, v);
    return dv.getFloat64(0);
  }

  // FIST rounding: the FPU default is round to nearest, ties to even.
  function roundEven(x) {
    const f = Math.floor(x);
    const d = x - f;
    if (d > 0.5) return f + 1;
    if (d < 0.5) return f;
    return f % 2 === 0 ? f : f + 1;
  }

  // ---------------------------------------------------------------- parsing

  function parseNumber(tok) {
    const t = tok.toUpperCase();
    if (/^[0-9][0-9A-F]*H$/.test(t)) return BigInt('0x' + t.slice(0, -1));
    if (/^[01]+B$/.test(t)) return BigInt('0b' + t.slice(0, -1));
    if (/^[0-7]+[QO]$/.test(t)) return BigInt('0o' + t.slice(0, -1));
    if (/^[0-9]+D?$/.test(t)) return BigInt(t.replace(/D$/, ''));
    return null;
  }

  function tokenize(s) {
    const out = [];
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (/\s/.test(ch)) { i++; continue; }
      if ('[]+-*/(),'.includes(ch)) { out.push(ch); i++; continue; }
      if (ch === '"' || ch === "'") {
        const j = s.indexOf(ch, i + 1);
        if (j < 0) throw new AsmError('Unterminated string');
        out.push({ str: s.slice(i + 1, j) });
        i = j + 1;
        continue;
      }
      const real = /^[0-9]+\.[0-9]*(?:E[+-]?[0-9]+)?/i.exec(s.slice(i));
      if (real) {
        out.push({ real: Number(real[0]) });
        i += real[0].length;
        continue;
      }
      const m = /^[A-Za-z0-9_?@$]+/.exec(s.slice(i));
      if (!m) throw new AsmError('Unexpected character: ' + ch);
      out.push(m[0]);
      i += m[0].length;
    }
    return out;
  }

  // Linear expression: c + sum(reg * scale) + addresses of vars.
  // opts.consts: symbolic constants; opts.here: value of $; opts.constMode:
  // variables evaluate to their plain addresses (data initializers, = and EQU).
  class ExprParser {
    constructor(tokens, vars, opts = {}) {
      this.t = tokens;
      this.pos = 0;
      this.vars = vars;
      this.consts = opts.consts || {};
      this.here = opts.here;
      this.constMode = !!opts.constMode;
    }

    peek() { return this.t[this.pos]; }
    next() { return this.t[this.pos++]; }
    done() { return this.pos >= this.t.length; }

    expect(tok) {
      if (this.next() !== tok) throw new AsmError('Expected ' + tok);
    }

    variable(name) {
      const v = this.vars[name];
      if (!v) throw new AsmError('Unknown symbol: ' + name);
      return v;
    }

    sum() {
      let left = this.term();
      while (this.peek() === '+' || this.peek() === '-') {
        const sign = this.next() === '+' ? 1n : -1n;
        const right = this.term();
        if (sign < 0n && (right.vars.length || right.regs.length)) {
          throw new AsmError('Cannot subtract a register or variable');
        }
        left = combine(left, right, sign);
      }
      return left;
    }

    term() {
      let left = this.factor();
      for (;;) {
        const p = this.peek();
        if (p === '*') {
          this.next();
          left = multiply(left, this.factor());
        } else if (p === '/' || (typeof p === 'string' && p.toUpperCase() === 'MOD')) {
          this.next();
          const right = this.factor();
          if (!isConst(left) || !isConst(right)) throw new AsmError('/ and MOD need constants');
          if (right.c === 0n) throw new AsmError('Division by zero in an expression');
          left = lin(p === '/' ? left.c / right.c : left.c % right.c);
        } else {
          return left;
        }
      }
    }

    factor() {
      const tok = this.next();
      if (tok === undefined) throw new AsmError('Unexpected end of operand');
      if (tok === '-') {
        const f = this.factor();
        if (f.regs.length || f.vars.length) throw new AsmError('Cannot negate a register or variable');
        return { ...f, c: -f.c };
      }
      if (tok === '+') return this.factor();
      if (tok === '(') {
        const e = this.sum();
        this.expect(')');
        return e;
      }
      if (tok === '[') {
        const e = this.sum();
        this.expect(']');
        return { ...e, mem: true };
      }
      if (typeof tok === 'object') {
        if (tok.real !== undefined) throw new AsmError('Real number not allowed here');
        if (tok.str.length !== 1) throw new AsmError('Only single-character literals allowed here');
        return lin(BigInt(tok.str.charCodeAt(0)));
      }
      if (tok === '$') {
        if (this.here === undefined) throw new AsmError('$ is only supported in the data section');
        return lin(this.here);
      }
      const n = parseNumber(tok);
      if (n !== null) return lin(n);
      if (Object.prototype.hasOwnProperty.call(this.consts, tok)) return lin(this.consts[tok]);
      const up = tok.toUpperCase();
      if (up === 'OFFSET') {
        const name = this.next();
        const v = this.variable(name);
        return lin(v.addr);
      }
      if (up === 'TYPE' || up === 'LENGTHOF' || up === 'SIZEOF') {
        const name = this.next();
        if (up === 'TYPE' && TYPE_SIZE[String(name).toUpperCase()]) return lin(BigInt(TYPE_SIZE[name.toUpperCase()]));
        const v = this.variable(name);
        return lin(BigInt(up === 'TYPE' ? v.type : up === 'LENGTHOF' ? v.length : v.length * v.type));
      }
      if (REG[up]) {
        if (REG[up].size !== 32) throw new AsmError('Only 32-bit registers can address memory');
        return { ...lin(0n), regs: [{ reg: up, scale: 1n }] };
      }
      const v = this.variable(tok);
      if (this.constMode) return lin(v.addr);
      let e = { ...lin(v.addr), vars: [tok], mem: true };
      if (this.peek() === '[') {
        this.next();
        const inner = this.sum();
        this.expect(']');
        e = combine(e, inner, 1n);
      }
      return e;
    }
  }

  function lin(c) {
    return { c, regs: [], vars: [], mem: false };
  }

  const isConst = (e) => !e.regs.length && !e.vars.length;

  function combine(a, b, sign) {
    return {
      c: a.c + sign * b.c,
      regs: a.regs.concat(b.regs),
      vars: a.vars.concat(b.vars),
      mem: a.mem || b.mem,
    };
  }

  function multiply(a, b) {
    const constA = isConst(a);
    const constB = isConst(b);
    if (!constA && !constB) throw new AsmError('Cannot multiply two registers');
    const [k, e] = constA ? [a.c, b] : [b.c, a];
    if (e.vars.length) throw new AsmError('Cannot scale a variable');
    return { ...e, c: e.c * k, regs: e.regs.map((r) => ({ reg: r.reg, scale: r.scale * k })) };
  }

  function parseOperand(text, vars, consts = {}) {
    let t = text.trim();
    const st = /^ST(?:\(([0-7])\))?$/i.exec(t);
    if (st) return { kind: 'st', i: st[1] === undefined ? 0 : Number(st[1]) };
    let ptr = null;
    let ptrName = null;
    const pm = /^(BYTE|SBYTE|WORD|SWORD|DWORD|SDWORD|QWORD|REAL4|REAL8)\s+PTR\s+(.+)$/i.exec(t);
    if (pm) {
      ptrName = pm[1].toUpperCase();
      ptr = TYPE_SIZE[ptrName] * 8;
      t = pm[2];
    }
    const up = t.toUpperCase();
    if (REG[up]) {
      if (ptr) throw new AsmError('PTR cannot be applied to a register');
      return { kind: 'reg', name: up, size: REG[up].size };
    }
    const p = new ExprParser(tokenize(t), vars, { consts });
    const e = p.sum();
    if (!p.done()) throw new AsmError('Unexpected token: ' + p.peek());
    if (!e.mem && !e.vars.length) {
      if (e.regs.length) throw new AsmError('Register in an immediate expression');
      return { kind: 'imm', value: e.c };
    }
    let base = null;
    let index = null;
    let scale = 1n;
    for (const r of e.regs) {
      if (r.scale === 1n && !base) base = r.reg;
      else if (!index) { index = r.reg; scale = r.scale; }
      else throw new AsmError('Too many registers in address');
    }
    if (![1n, 2n, 4n, 8n].includes(scale)) throw new AsmError('Scale factor must be 1, 2, 4, or 8');
    const varName = e.vars[0] || null;
    const size = ptr || (varName ? vars[varName].type * 8 : null);
    const typeName = ptrName || (varName ? vars[varName].typeName : null);
    return { kind: 'mem', base, index, scale, disp: e.c, size, varName, typeName };
  }

  function splitArgs(s) {
    const out = [];
    let depth = 0;
    let quote = null;
    let cur = '';
    for (const ch of s) {
      if (quote) {
        cur += ch;
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") quote = ch;
      if (ch === '[' || ch === '(') depth++;
      if (ch === ']' || ch === ')') depth--;
      if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  function stripComment(s) {
    let quote = null;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (quote) { if (ch === quote) quote = null; continue; }
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === ';') return s.slice(0, i);
    }
    return s;
  }

  // One code line. Procedure headers give { label: name, proc: true, uses },
  // and op 'proc' only when USES makes the header push registers.
  function parseLine(text) {
    let s = stripComment(text).trim();
    const pm = /^([A-Za-z_@$][\w@$]*)\s+(PROC|ENDP)\b\s*(.*)$/i.exec(s);
    if (pm) {
      if (pm[2].toUpperCase() === 'ENDP') return { label: null, op: 'endp', args: [], endp: pm[1] };
      const um = /^USES\s+(.+)$/i.exec(pm[3].trim());
      const uses = um ? um[1].trim().split(/[\s,]+/).map((r) => r.toUpperCase()) : [];
      uses.forEach((r) => { if (!REG[r] || REG[r].size !== 32) throw new AsmError('USES needs 32-bit registers'); });
      return { label: pm[1], op: uses.length ? 'proc' : null, args: [], proc: true, uses };
    }
    let label = null;
    const lm = /^([A-Za-z_@$][\w@$]*):\s*(.*)$/.exec(s);
    if (lm) { label = lm[1]; s = lm[2]; }
    if (!s) return { label, op: null, args: [] };
    const sp = s.search(/\s/);
    const op = (sp < 0 ? s : s.slice(0, sp)).toLowerCase();
    const rest = sp < 0 ? '' : s.slice(sp + 1).trim();
    return { label, op, args: rest ? splitArgs(rest) : [] };
  }

  // Initializer list: items separated by commas; an item is a string, '?',
  // a constant expression (a real literal for REAL types), or "n DUP(list)".
  function parseInits(tokens, typeName, vars, consts, here) {
    const type = TYPE_SIZE[typeName];
    const real = REAL_TYPES.has(typeName);
    const p = new ExprParser(tokens, vars, { consts, here, constMode: true });
    const list = () => {
      const out = [];
      for (;;) {
        out.push(...item());
        if (p.peek() !== ',') return out;
        p.next();
      }
    };
    const realItem = () => {
      let sign = 1;
      if (p.peek() === '-' || p.peek() === '+') sign = p.next() === '-' ? -1 : 1;
      const tok = p.next();
      if (!tok || typeof tok !== 'object' || tok.real === undefined) throw new AsmError(typeName + ' needs a real literal such as 2.0');
      return [realToBits(sign * tok.real, type)];
    };
    const item = () => {
      const tok = p.peek();
      if (typeof tok === 'object' && tok.str !== undefined) {
        p.next();
        if (type !== 1) throw new AsmError('Strings need BYTE');
        return [...tok.str].map((c) => BigInt(c.charCodeAt(0)));
      }
      if (tok === '?') { p.next(); return [null]; }
      const next = p.t[p.pos + 1];
      const dup = typeof next === 'string' && next.toUpperCase() === 'DUP';
      if (real && !dup) return realItem();
      const e = p.sum();
      if (e.regs.length) throw new AsmError('Register in data');
      if (typeof p.peek() === 'string' && p.peek().toUpperCase() === 'DUP') {
        p.next();
        p.expect('(');
        const inner = list();
        p.expect(')');
        const out = [];
        for (let i = 0n; i < e.c; i++) out.push(...inner);
        return out;
      }
      return [e.c];
    };
    const out = list();
    if (!p.done()) throw new AsmError('Unexpected token in data: ' + p.peek());
    return out;
  }

  const DATA_TYPES = 'BYTE|SBYTE|WORD|SWORD|DWORD|SDWORD|QWORD|REAL4|REAL8';

  function parseData(lines, base) {
    const vars = {};
    const consts = {};
    const bytes = new Map();
    let addr = base;
    for (const raw of lines) {
      const line = stripComment(raw).trim();
      if (!line) continue;
      const cm = /^([A-Za-z_@$][\w@$]*)\s*(=|\s+EQU\s+)\s*(.+)$/i.exec(line);
      if (cm) {
        const p = new ExprParser(tokenize(cm[3]), vars, { consts, here: addr, constMode: true });
        const e = p.sum();
        if (!p.done() || !isConst(e)) throw new AsmError('Bad constant: ' + raw);
        consts[cm[1]] = e.c;
        continue;
      }
      const m = new RegExp('^(?:([A-Za-z_@$][\\w@$]*)\\s+)?(' + DATA_TYPES + ')\\s+(.+)$', 'i').exec(line);
      if (!m) throw new AsmError('Bad data line: ' + raw);
      const typeName = m[2].toUpperCase();
      const type = TYPE_SIZE[typeName];
      const elems = parseInits(tokenize(m[3]), typeName, vars, consts, addr);
      if (m[1]) vars[m[1]] = { addr, type, length: elems.length, typeName };
      elems.forEach((v, i) => {
        const val = v === null ? 0n : v;
        const w = type * 8;
        if (val < -(1n << BigInt(w - 1)) || val > MASK[w]) throw new AsmError('Value too large for ' + typeName);
        writeLE(bytes, addr + BigInt(i * type), val & MASK[w], type);
      });
      addr += BigInt(elems.length * type);
    }
    return { vars, consts, bytes, end: addr };
  }

  function writeLE(bytes, addr, v, n) {
    for (let i = 0; i < n; i++) bytes.set(addr + BigInt(i), (v >> BigInt(8 * i)) & 0xFFn);
  }

  // ---------------------------------------------------------------- machine

  const JUMPS = {
    je: (f) => f.ZF, jz: (f) => f.ZF, jne: (f) => !f.ZF, jnz: (f) => !f.ZF,
    ja: (f) => !f.CF && !f.ZF, jnbe: (f) => !f.CF && !f.ZF,
    jae: (f) => !f.CF, jnb: (f) => !f.CF, jnc: (f) => !f.CF,
    jb: (f) => f.CF, jnae: (f) => f.CF, jc: (f) => f.CF,
    jbe: (f) => f.CF || f.ZF, jna: (f) => f.CF || f.ZF,
    jg: (f) => !f.ZF && f.SF === f.OF, jnle: (f) => !f.ZF && f.SF === f.OF,
    jge: (f) => f.SF === f.OF, jnl: (f) => f.SF === f.OF,
    jl: (f) => f.SF !== f.OF, jnge: (f) => f.SF !== f.OF,
    jle: (f) => f.ZF || f.SF !== f.OF, jng: (f) => f.ZF || f.SF !== f.OF,
    js: (f) => f.SF, jns: (f) => !f.SF, jo: (f) => f.OF, jno: (f) => !f.OF,
    jp: (f) => f.PF, jpe: (f) => f.PF, jnp: (f) => !f.PF, jpo: (f) => !f.PF,
  };

  const FPU_ARITH = {
    fadd: (d, s) => d + s, fsub: (d, s) => d - s, fsubr: (d, s) => s - d,
    fmul: (d, s) => d * s, fdiv: (d, s) => d / s, fdivr: (d, s) => s / d,
  };

  class Machine {
    constructor(data, opts) {
      this.vars = data.vars;
      this.consts = data.consts;
      this.bytes = new Map(data.bytes);
      this.unknown = new Set();
      this.regs = {};
      this.known = {};
      this.width = {};
      FAMILIES.forEach((f) => {
        this.regs[f] = 0n;
        this.known[f] = 0n;
        this.width[f] = 0;
      });
      this.regs.SP = opts.esp;
      this.known.SP = MASK[32];
      this.regs.BP = opts.ebp;
      this.known.BP = MASK[32];
      this.stackHi = opts.esp;
      this.stackLo = opts.esp - 0x1000n;
      this.flags = {};
      FLAGS.forEach((f) => { this.flags[f] = null; });
      this.written = new Set();
      this.retTokens = new Map();
      this.procOf = opts.procOf || [];
      this.fpu = [];
      this.fpuUsed = false;
      this.cc = null;
      this.output = '';
      this.usedOutput = false;
    }

    touch(name) {
      const r = REG[name];
      const w = r.shift ? 16 : r.size;
      if (w > this.width[r.fam]) this.width[r.fam] = w;
    }

    readReg(name) {
      const r = REG[name];
      this.touch(name);
      return (this.regs[r.fam] >> r.shift) & MASK[r.size];
    }

    writeReg(name, v) {
      const r = REG[name];
      this.touch(name);
      const m = MASK[r.size] << r.shift;
      this.regs[r.fam] = (this.regs[r.fam] & ~m) | ((v & MASK[r.size]) << r.shift);
      this.known[r.fam] |= m;
    }

    regKnownMask(name) {
      const r = REG[name];
      return (this.known[r.fam] >> r.shift) & MASK[r.size];
    }

    needKnown(name, why) {
      if (this.regKnownMask(name) !== MASK[REG[name].size]) throw new AsmError(name + ' is not fully known before ' + why);
    }

    address(op) {
      let a = op.disp;
      if (op.base) a += this.readReg(op.base);
      if (op.index) a += this.readReg(op.index) * op.scale;
      return a & MASK[32];
    }

    inStack(a) {
      return a >= this.stackLo && a < this.stackHi;
    }

    readMem(addr, n) {
      let v = 0n;
      for (let i = 0; i < n; i++) {
        const a = addr + BigInt(i);
        const b = this.bytes.get(a);
        if (b === undefined) {
          throw new AsmError(this.inStack(a) ? 'Reading stack memory that was never written' : 'Memory access outside the declared data');
        }
        if (this.unknown.has(a)) throw new AsmError('Reading a stack value that is not known');
        v |= b << BigInt(8 * i);
      }
      return v;
    }

    writeMem(addr, v, n, unknownMask = 0n) {
      for (let i = 0; i < n; i++) {
        const a = addr + BigInt(i);
        if (!this.bytes.has(a) && !this.inStack(a)) throw new AsmError('Memory write outside the declared data');
        this.bytes.set(a, (v >> BigInt(8 * i)) & 0xFFn);
        if ((unknownMask >> BigInt(8 * i)) & 0xFFn) this.unknown.add(a);
        else this.unknown.delete(a);
        for (const [name, d] of Object.entries(this.vars)) {
          if (a >= d.addr && a < d.addr + BigInt(d.length * d.type)) this.written.add(name);
        }
      }
    }

    get(op, w) {
      if (op.kind === 'reg') return this.readReg(op.name);
      if (op.kind === 'imm') {
        checkImm(op.value, w);
        return op.value & MASK[w];
      }
      if (op.kind === 'st') throw new AsmError('FPU registers only work with FPU instructions');
      return this.readMem(this.address(op), w / 8);
    }

    set(op, w, v) {
      if (op.kind === 'reg') this.writeReg(op.name, v);
      else if (op.kind === 'mem') this.writeMem(this.address(op), v & MASK[w], w / 8);
      else throw new AsmError('Destination cannot be an immediate');
    }

    szp(r, w) {
      this.flags.SF = msb(r, w);
      this.flags.ZF = r === 0n ? 1 : 0;
      this.flags.PF = parity(r);
    }

    arith(kind, a, b, cin, w) {
      const M = MASK[w];
      let r;
      if (kind === 'add') {
        const full = a + b + cin;
        r = full & M;
        this.flags.CF = full > M ? 1 : 0;
        this.flags.OF = msb((a ^ r) & (b ^ r), w);
      } else {
        r = (a - b - cin) & M;
        this.flags.CF = a < b + cin ? 1 : 0;
        this.flags.OF = msb((a ^ b) & (a ^ r), w);
      }
      this.flags.AF = Number(((a ^ b ^ r) >> 4n) & 1n);
      this.szp(r, w);
      return r;
    }

    needFlag(k, op) {
      if (this.flags[k] === null) throw new AsmError(k + ' is unknown before ' + op);
      return this.flags[k];
    }

    needCF(op) {
      return BigInt(this.needFlag('CF', op));
    }

    // ------------------------------------------------------------ stack

    esp() { return this.readReg('ESP'); }

    pushValue(v, n, unknownMask = 0n) {
      const sp = (this.esp() - BigInt(n)) & MASK[32];
      if (!this.inStack(sp)) throw new AsmError('Stack overflow');
      this.writeReg('ESP', sp);
      this.writeMem(sp, v, n, unknownMask);
    }

    pushReg(name) {
      const size = REG[name].size;
      this.pushValue(this.readReg(name), size / 8, ~this.regKnownMask(name) & MASK[size]);
    }

    popReg(name) {
      const size = REG[name].size;
      const sp = this.esp();
      let unk = 0n;
      for (let i = 0; i < size / 8; i++) {
        const a = sp + BigInt(i);
        if (!this.bytes.has(a) || !this.inStack(a)) throw new AsmError('POP past the top of the stack');
        if (this.unknown.has(a)) unk |= 0xFFn << BigInt(8 * i);
      }
      let v = 0n;
      for (let i = 0; i < size / 8; i++) v |= this.bytes.get(sp + BigInt(i)) << BigInt(8 * i);
      this.writeReg('ESP', sp + BigInt(size / 8));
      this.writeReg(name, v);
      this.known[REG[name].fam] &= ~(unk << REG[name].shift);
    }

    push(op) {
      if (op.kind === 'reg') {
        if (op.size === 8) throw new AsmError('PUSH needs a 16- or 32-bit operand');
        this.pushReg(op.name);
      } else if (op.kind === 'imm') {
        checkImm(op.value, 32);
        this.pushValue(op.value & MASK[32], 4);
      } else if (op.kind === 'mem') {
        const w = size1(op);
        if (w === 8) throw new AsmError('PUSH needs a 16- or 32-bit operand');
        this.pushValue(this.readMem(this.address(op), w / 8), w / 8);
      } else {
        throw new AsmError('Bad PUSH operand');
      }
    }

    pop(op) {
      if (op.kind === 'reg') {
        if (op.size === 8) throw new AsmError('POP needs a 16- or 32-bit operand');
        this.popReg(op.name);
      } else if (op.kind === 'mem') {
        const w = size1(op);
        if (w === 8) throw new AsmError('POP needs a 16- or 32-bit operand');
        const sp = this.esp();
        const v = this.readMem(sp, w / 8);
        this.writeReg('ESP', sp + BigInt(w / 8));
        this.writeMem(this.address(op), v, w / 8);
      } else {
        throw new AsmError('POP needs a register or memory operand');
      }
    }

    // ------------------------------------------------------------ execution

    exec(op, args, labels, pc) {
      if (op === 'jmp' || op === 'loop' || op === 'jecxz' || op === 'jcxz' || JUMPS[op]) {
        return this.jump(op, args, labels);
      }
      if (op === 'call') return this.call(args, labels, pc);
      if (op === 'ret') return this.ret(args, pc);
      if (op === 'proc') {
        this.procOf[pc].uses.forEach((r) => this.pushReg(r));
        return null;
      }
      if (op === 'endp') throw new AsmError('Execution ran into ENDP (missing RET?)');
      if (op[0] === 'f') {
        this.fpuExec(op, args.map((s) => parseOperand(s, this.vars, this.consts)));
        return null;
      }
      const a = args.map((s) => parseOperand(s, this.vars, this.consts));
      const f = this.flags;
      const nargs = (n) => {
        if (a.length !== n) throw new AsmError(op + ' takes ' + n + ' operand' + (n === 1 ? '' : 's'));
      };
      switch (op) {
        case 'mov': {
          nargs(2);
          const w = size2(a[0], a[1]);
          this.set(a[0], w, this.get(a[1], w));
          return null;
        }
        case 'movzx':
        case 'movsx': {
          nargs(2);
          if (a[0].kind !== 'reg') throw new AsmError(op + ' destination must be a register');
          const sw = a[1].size;
          if (a[1].kind === 'imm' || !sw) throw new AsmError(op + ' source must be a sized register or memory');
          if (sw >= a[0].size) throw new AsmError(op + ' destination must be larger than the source');
          let v = this.get(a[1], sw);
          if (op === 'movsx') v = toSigned(v, sw) & MASK[a[0].size];
          this.set(a[0], a[0].size, v);
          return null;
        }
        case 'xchg': {
          nargs(2);
          if (a[0].kind === 'imm' || a[1].kind === 'imm') throw new AsmError('XCHG does not take immediates');
          const w = size2(a[0], a[1]);
          const x = this.get(a[0], w);
          const y = this.get(a[1], w);
          this.set(a[0], w, y);
          this.set(a[1], w, x);
          return null;
        }
        case 'lea': {
          nargs(2);
          if (a[0].kind !== 'reg' || a[0].size !== 32) throw new AsmError('LEA needs a 32-bit register destination');
          if (a[1].kind !== 'mem') throw new AsmError('LEA needs a memory operand');
          this.writeReg(a[0].name, this.address(a[1]));
          return null;
        }
        case 'push': nargs(1); this.push(a[0]); return null;
        case 'pop': nargs(1); this.pop(a[0]); return null;
        case 'pushad': {
          nargs(0);
          const sp = this.esp();
          ['EAX', 'ECX', 'EDX', 'EBX'].forEach((r) => this.pushReg(r));
          this.pushValue(sp, 4);
          ['EBP', 'ESI', 'EDI'].forEach((r) => this.pushReg(r));
          return null;
        }
        case 'popad': {
          nargs(0);
          ['EDI', 'ESI', 'EBP'].forEach((r) => this.popReg(r));
          this.writeReg('ESP', this.esp() + 4n);
          ['EBX', 'EDX', 'ECX', 'EAX'].forEach((r) => this.popReg(r));
          return null;
        }
        case 'leave': {
          nargs(0);
          this.writeReg('ESP', this.readReg('EBP'));
          this.popReg('EBP');
          return null;
        }
        case 'enter': {
          nargs(2);
          if (a[0].kind !== 'imm' || a[1].kind !== 'imm' || a[1].value !== 0n) throw new AsmError('Use ENTER n,0');
          this.pushReg('EBP');
          this.writeReg('EBP', this.esp());
          this.writeReg('ESP', this.esp() - a[0].value);
          return null;
        }
        case 'add': case 'sub': case 'adc': case 'sbb': case 'cmp': {
          nargs(2);
          const w = size2(a[0], a[1]);
          const x = this.get(a[0], w);
          const y = this.get(a[1], w);
          const cin = op === 'adc' || op === 'sbb' ? this.needCF(op) : 0n;
          const r = this.arith(op === 'add' || op === 'adc' ? 'add' : 'sub', x, y, cin, w);
          if (op !== 'cmp') this.set(a[0], w, r);
          return null;
        }
        case 'inc': case 'dec': {
          nargs(1);
          const w = size1(a[0]);
          const cf = f.CF;
          const r = this.arith(op === 'inc' ? 'add' : 'sub', this.get(a[0], w), 1n, 0n, w);
          f.CF = cf;
          this.set(a[0], w, r);
          return null;
        }
        case 'neg': {
          nargs(1);
          const w = size1(a[0]);
          const x = this.get(a[0], w);
          this.set(a[0], w, this.arith('sub', 0n, x, 0n, w));
          return null;
        }
        case 'and': case 'or': case 'xor': case 'test': {
          nargs(2);
          const w = size2(a[0], a[1]);
          const x = this.get(a[0], w);
          const y = this.get(a[1], w);
          const r = op === 'or' ? x | y : op === 'xor' ? x ^ y : x & y;
          f.CF = 0;
          f.OF = 0;
          f.AF = null;
          this.szp(r, w);
          if (op !== 'test') this.set(a[0], w, r);
          return null;
        }
        case 'not': {
          nargs(1);
          const w = size1(a[0]);
          this.set(a[0], w, ~this.get(a[0], w) & MASK[w]);
          return null;
        }
        case 'shl': case 'sal': case 'shr': case 'sar':
        case 'rol': case 'ror': case 'rcl': case 'rcr':
          nargs(2);
          this.shift(op, a[0], a[1]);
          return null;
        case 'shld': case 'shrd':
          nargs(3);
          this.doubleShift(op, a);
          return null;
        case 'mul': case 'div': case 'idiv':
          nargs(1);
          if (op === 'mul') this.mul(a[0], false);
          else this.div(a[0], op === 'idiv');
          return null;
        case 'imul':
          if (a.length === 1) this.mul(a[0], true);
          else this.imulN(a);
          return null;
        case 'cbw':
          this.writeReg('AX', toSigned(this.readReg('AL'), 8));
          return null;
        case 'cwd':
          this.writeReg('DX', msb(this.readReg('AX'), 16) ? 0xFFFFn : 0n);
          return null;
        case 'cdq':
          this.writeReg('EDX', msb(this.readReg('EAX'), 32) ? MASK[32] : 0n);
          return null;
        case 'stc': f.CF = 1; return null;
        case 'clc': f.CF = 0; return null;
        case 'cmc': f.CF = Number(this.needCF(op)) ^ 1; return null;
        case 'lahf': {
          for (const k of ['SF', 'ZF', 'AF', 'PF', 'CF']) this.needFlag(k, 'LAHF');
          const ah = (f.SF << 7) | (f.ZF << 6) | (f.AF << 4) | (f.PF << 2) | 2 | f.CF;
          this.writeReg('AH', BigInt(ah));
          return null;
        }
        case 'sahf': {
          this.needKnown('AH', 'SAHF');
          const ah = Number(this.readReg('AH'));
          f.SF = (ah >> 7) & 1;
          f.ZF = (ah >> 6) & 1;
          f.AF = (ah >> 4) & 1;
          f.PF = (ah >> 2) & 1;
          f.CF = ah & 1;
          return null;
        }
        case 'daa': case 'das': case 'aaa': case 'aas': case 'aam': case 'aad':
          this.decimal(op, a);
          return null;
        default:
          throw new AsmError('Unsupported instruction: ' + op);
      }
    }

    jump(op, args, labels) {
      const target = args[0];
      if (!(target in labels)) throw new AsmError('Unknown label: ' + target);
      if (op === 'jmp') return labels[target];
      if (op === 'loop') {
        const c = (this.readReg('ECX') - 1n) & MASK[32];
        this.writeReg('ECX', c);
        return c !== 0n ? labels[target] : null;
      }
      if (op === 'jecxz') return this.readReg('ECX') === 0n ? labels[target] : null;
      if (op === 'jcxz') return this.readReg('CX') === 0n ? labels[target] : null;
      const f = this.flags;
      const guard = new Proxy(f, {
        get(t, k) {
          if (t[k] === null) throw new AsmError(k + ' is unknown before ' + op);
          return t[k];
        },
      });
      return JUMPS[op](guard) ? labels[target] : null;
    }

    call(args, labels, pc) {
      const target = args[0];
      if (IRVINE.has(target)) {
        this.irvine(target);
        return null;
      }
      if (!(target in labels)) throw new AsmError('Unknown procedure: ' + target);
      if (!this.procOf[labels[target]] || this.procOf[labels[target]].name !== target) throw new AsmError(target + ' is not a procedure');
      const token = CODE_BASE + BigInt(pc + 1);
      this.retTokens.set(token, pc + 1);
      this.pushValue(token, 4);
      return labels[target];
    }

    ret(args, pc) {
      const proc = this.procOf[pc];
      if (!proc) throw new AsmError('RET outside a procedure');
      proc.uses.slice().reverse().forEach((r) => this.popReg(r));
      const sp = this.esp();
      const v = this.readMem(sp, 4);
      if (!this.retTokens.has(v)) throw new AsmError('RET would jump to ' + v.toString(16).toUpperCase() + 'h, which is not a return address');
      this.writeReg('ESP', sp + 4n);
      if (args.length) {
        const n = parseOperand(args[0], this.vars, this.consts);
        if (n.kind !== 'imm') throw new AsmError('RET n needs a constant');
        this.writeReg('ESP', this.esp() + n.value);
      }
      return this.retTokens.get(v);
    }

    // Irvine32 output procedures. They preserve the registers; the flags are
    // not documented, so they become unknown.
    irvine(name) {
      this.usedOutput = true;
      const eax = () => {
        this.needKnown('EAX', name);
        return this.readReg('EAX');
      };
      switch (name) {
        case 'WriteDec': this.output += eax().toString(); break;
        case 'WriteInt': {
          const v = toSigned(eax(), 32);
          this.output += (v < 0n ? '-' : '+') + (v < 0n ? -v : v).toString();
          break;
        }
        case 'WriteHex': this.output += eax().toString(16).toUpperCase().padStart(8, '0'); break;
        case 'WriteBin': this.output += eax().toString(2).padStart(32, '0').match(/.{4}/g).join(' '); break;
        case 'WriteChar':
          this.needKnown('AL', name);
          this.output += String.fromCharCode(Number(this.readReg('AL')));
          break;
        case 'WriteString': {
          this.needKnown('EDX', name);
          let a = this.readReg('EDX');
          for (let i = 0; i < 256; i++, a++) {
            const b = this.readMem(a, 1);
            if (b === 0n) break;
            this.output += String.fromCharCode(Number(b));
          }
          break;
        }
        default: this.output += '\n';
      }
      FLAGS.forEach((k) => { this.flags[k] = null; });
    }

    // ------------------------------------------------------------ BCD

    decimal(op, a) {
      const f = this.flags;
      if (op === 'aam' || op === 'aad') {
        if (a.length > 1 || (a.length && a[0].kind !== 'imm')) throw new AsmError(op + ' takes no operand');
        const base = a.length ? a[0].value : 10n;
        this.needKnown(op === 'aam' ? 'AL' : 'AX', op);
        let al;
        if (op === 'aam') {
          const v = this.readReg('AL');
          al = v % base;
          this.writeReg('AH', v / base);
          this.writeReg('AL', al);
        } else {
          al = (this.readReg('AL') + this.readReg('AH') * base) & 0xFFn;
          this.writeReg('AX', al);
        }
        this.szp(al, 8);
        f.OF = f.AF = f.CF = null;
        return;
      }
      if (a.length) throw new AsmError(op + ' takes no operand');
      const af = this.needFlag('AF', op);
      if (op === 'aaa' || op === 'aas') {
        this.needKnown('AX', op);
        const ax = this.readReg('AX');
        const adjust = (ax & 0xFn) > 9n || af;
        let r = ax;
        if (adjust) r = op === 'aaa' ? ax + 0x106n : (((ax - 6n) & 0xFFFFn) - 0x100n);
        r &= 0xFFFFn;
        this.writeReg('AX', r & 0xFF0Fn);
        f.AF = f.CF = adjust ? 1 : 0;
        f.OF = f.SF = f.ZF = f.PF = null;
        return;
      }
      // DAA / DAS
      const cf = this.needFlag('CF', op);
      this.needKnown('AL', op);
      const old = this.readReg('AL');
      let al = old;
      f.CF = 0;
      if ((old & 0xFn) > 9n || af) {
        const r = op === 'daa' ? al + 6n : al - 6n;
        f.CF = cf || (op === 'daa' ? r > 0xFFn : r < 0n) ? 1 : 0;
        al = r & 0xFFn;
        f.AF = 1;
      } else {
        f.AF = 0;
      }
      if (old > 0x99n || cf) {
        al = (op === 'daa' ? al + 0x60n : al - 0x60n) & 0xFFn;
        f.CF = 1;
      } else if (op === 'daa') {
        f.CF = 0;
      }
      this.writeReg('AL', al);
      this.szp(al, 8);
      f.OF = null;
    }

    // ------------------------------------------------------------ FPU

    st(i) {
      if (i >= this.fpu.length) throw new AsmError('ST(' + i + ') is empty');
      return this.fpu[i];
    }

    fpush(x) {
      if (this.fpu.length >= 8) throw new AsmError('FPU stack overflow');
      this.fpu.unshift(x);
    }

    fpop() {
      if (!this.fpu.length) throw new AsmError('FPU stack underflow');
      return this.fpu.shift();
    }

    readReal(op) {
      if (op.kind !== 'mem') throw new AsmError('Expected a memory operand');
      const w = size1(op);
      if (w !== 32 && w !== 64) throw new AsmError('Real operands are REAL4 or REAL8');
      return bitsToReal(this.readMem(this.address(op), w / 8), w / 8);
    }

    readInt(op) {
      if (op.kind !== 'mem') throw new AsmError('Integer FPU operands must be in memory');
      const w = size1(op);
      if (w !== 16 && w !== 32) throw new AsmError('Integer FPU operands are 16 or 32 bits');
      return Number(toSigned(this.readMem(this.address(op), w / 8), w));
    }

    fpuExec(op, a) {
      this.fpuUsed = true;
      const f = this.flags;
      const nargs = (...ns) => {
        if (!ns.includes(a.length)) throw new AsmError(op + ': wrong number of operands');
      };
      const check = (x) => {
        if (!Number.isFinite(x)) throw new AsmError('FPU result is not a finite number');
        return x;
      };
      if (FPU_ARITH[op]) {
        const fn = FPU_ARITH[op];
        if (a.length === 0) {
          this.fpu[1] = check(fn(this.st(1), this.st(0)));
          this.fpop();
        } else if (a.length === 1) {
          if (a[0].kind !== 'mem') throw new AsmError(op + ' with one operand needs memory');
          this.fpu[0] = check(fn(this.st(0), this.readReal(a[0])));
        } else {
          if (a[0].kind !== 'st' || a[1].kind !== 'st' || (a[0].i !== 0 && a[1].i !== 0)) throw new AsmError(op + ' needs ST(0) as one operand');
          this.fpu[a[0].i] = check(fn(this.st(a[0].i), this.st(a[1].i)));
        }
        return;
      }
      const popForm = /^(fadd|fsub|fsubr|fmul|fdiv|fdivr)p$/.exec(op);
      if (popForm) {
        nargs(0, 2);
        const i = a.length ? a[0].i : 1;
        if (a.length && (a[0].kind !== 'st' || a[1].kind !== 'st' || a[1].i !== 0)) throw new AsmError(op + ' needs ST(i),ST(0)');
        this.fpu[i] = check(FPU_ARITH[popForm[1]](this.st(i), this.st(0)));
        this.fpop();
        return;
      }
      const intForm = /^fi(add|sub|subr|mul|div|divr)$/.exec(op);
      if (intForm) {
        nargs(1);
        this.fpu[0] = check(FPU_ARITH['f' + intForm[1]](this.st(0), this.readInt(a[0])));
        return;
      }
      switch (op) {
        case 'finit': nargs(0); this.fpu = []; this.cc = null; return;
        case 'fld':
          nargs(1);
          this.fpush(a[0].kind === 'st' ? this.st(a[0].i) : this.readReal(a[0]));
          return;
        case 'fild': nargs(1); this.fpush(this.readInt(a[0])); return;
        case 'fld1': nargs(0); this.fpush(1); return;
        case 'fldz': nargs(0); this.fpush(0); return;
        case 'fst': case 'fstp': {
          nargs(1);
          const x = this.st(0);
          if (a[0].kind === 'st') {
            this.st(a[0].i);
            this.fpu[a[0].i] = x;
          } else {
            const w = size1(a[0]);
            if (w !== 32 && w !== 64) throw new AsmError(op + ' stores REAL4 or REAL8');
            this.writeMem(this.address(a[0]), realToBits(x, w / 8), w / 8);
          }
          if (op === 'fstp') this.fpop();
          return;
        }
        case 'fist': case 'fistp': {
          nargs(1);
          if (a[0].kind !== 'mem') throw new AsmError(op + ' stores to memory');
          const w = size1(a[0]);
          if (w !== 16 && w !== 32) throw new AsmError(op + ' stores a WORD or DWORD');
          const v = roundEven(this.st(0));
          if (v < -(2 ** (w - 1)) || v >= 2 ** (w - 1)) throw new AsmError(op + ' result does not fit');
          this.writeMem(this.address(a[0]), BigInt(v) & MASK[w], w / 8);
          if (op === 'fistp') this.fpop();
          return;
        }
        case 'fchs': nargs(0); this.fpu[0] = -this.st(0); return;
        case 'fabs': nargs(0); this.fpu[0] = Math.abs(this.st(0)); return;
        case 'fsqrt': nargs(0); this.fpu[0] = check(Math.sqrt(this.st(0))); return;
        case 'fxch': {
          nargs(0, 1);
          const i = a.length ? a[0].i : 1;
          const t = this.st(i);
          this.fpu[i] = this.st(0);
          this.fpu[0] = t;
          return;
        }
        case 'fcomi': case 'fcomip': {
          nargs(2);
          if (a[0].kind !== 'st' || a[0].i !== 0 || a[1].kind !== 'st') throw new AsmError(op + ' needs ST(0),ST(i)');
          const x = this.st(0);
          const y = this.st(a[1].i);
          f.ZF = x === y ? 1 : 0;
          f.CF = x < y ? 1 : 0;
          f.PF = 0;
          f.OF = f.SF = f.AF = 0;
          if (op === 'fcomip') this.fpop();
          return;
        }
        case 'fcom': case 'fcomp': case 'fcompp': {
          if (op === 'fcompp') nargs(0);
          else nargs(0, 1);
          const x = this.st(0);
          let y;
          if (!a.length) y = this.st(1);
          else y = a[0].kind === 'st' ? this.st(a[0].i) : this.readReal(a[0]);
          this.cc = { C3: x === y ? 1 : 0, C2: 0, C0: x < y ? 1 : 0 };
          if (op !== 'fcom') this.fpop();
          if (op === 'fcompp') this.fpop();
          return;
        }
        case 'fnstsw': case 'fstsw': {
          nargs(1);
          if (a[0].kind !== 'reg' || a[0].name !== 'AX') throw new AsmError(op + ' AX is the only register form');
          if (!this.cc) throw new AsmError('Condition codes are unknown before ' + op);
          const top = (8 - this.fpu.length) & 7;
          const ah = (this.cc.C3 << 6) | (top << 3) | (this.cc.C2 << 2) | this.cc.C0;
          this.writeReg('AH', BigInt(ah));
          this.known.A &= ~0xFFn; // the low byte holds exception bits we do not model
          return;
        }
        default:
          throw new AsmError('Unsupported instruction: ' + op);
      }
    }

    // ------------------------------------------------------------ shifts, mul, div

    shift(op, d, cntOp) {
      const w = size1(d);
      if (cntOp.kind === 'reg' && cntOp.name !== 'CL') throw new AsmError('Shift count must be an immediate or CL');
      if (cntOp.kind === 'mem') throw new AsmError('Shift count must be an immediate or CL');
      const c = Number(this.get(cntOp, 8) & 31n);
      if (c === 0) return;
      const f = this.flags;
      const v = this.get(d, w);
      const M = MASK[w];
      const W = BigInt(w);
      const C = BigInt(c);
      let r;
      switch (op) {
        case 'shl': case 'sal':
          r = (v << C) & M;
          f.CF = c < w ? Number((v >> (W - C)) & 1n) : null;
          f.OF = c === 1 ? msb(r, w) ^ f.CF : null;
          f.AF = null;
          this.szp(r, w);
          break;
        case 'shr':
          r = v >> C;
          f.CF = c < w ? Number((v >> (C - 1n)) & 1n) : null;
          f.OF = c === 1 ? msb(v, w) : null;
          f.AF = null;
          this.szp(r, w);
          break;
        case 'sar': {
          const s = toSigned(v, w);
          r = (s >> C) & M;
          f.CF = Number((s >> (C - 1n)) & 1n);
          f.OF = c === 1 ? 0 : null;
          f.AF = null;
          this.szp(r, w);
          break;
        }
        case 'rol': case 'ror': {
          const t = BigInt(c % w);
          if (op === 'rol') {
            r = t ? ((v << t) | (v >> (W - t))) & M : v;
            f.CF = Number(r & 1n);
            f.OF = c === 1 ? msb(r, w) ^ f.CF : null;
          } else {
            r = t ? ((v >> t) | (v << (W - t))) & M : v;
            f.CF = msb(r, w);
            f.OF = c === 1 ? msb(r, w) ^ msb(r, w - 1) : null;
          }
          break;
        }
        default: { // rcl, rcr
          let cf = this.needCF(op);
          const t = w === 32 ? c : c % (w + 1);
          r = v;
          for (let i = 0; i < t; i++) {
            if (op === 'rcl') {
              const out = (r >> (W - 1n)) & 1n;
              r = ((r << 1n) | cf) & M;
              cf = out;
            } else {
              const out = r & 1n;
              r = (r >> 1n) | (cf << (W - 1n));
              cf = out;
            }
          }
          f.CF = Number(cf);
          f.OF = c === 1 ? msb(r, w) ^ (op === 'rcl' ? f.CF : msb(r, w - 1)) : null;
        }
      }
      this.set(d, w, r);
    }

    doubleShift(op, a) {
      const [d, s, cntOp] = a;
      const w = size1(d);
      if (w === 8) throw new AsmError(op + ' needs 16- or 32-bit operands');
      if (s.kind !== 'reg' || s.size !== w) throw new AsmError(op + ' source must be a register of the same size');
      if (cntOp.kind === 'mem' || (cntOp.kind === 'reg' && cntOp.name !== 'CL')) {
        throw new AsmError('Shift count must be an immediate or CL');
      }
      const c = Number(this.get(cntOp, 8) & 31n);
      if (c === 0) return;
      if (c > w) throw new AsmError('Count larger than the operand size gives an undefined result');
      const v = this.get(d, w);
      const src = this.get(s, w);
      const M = MASK[w];
      const W = BigInt(w);
      const C = BigInt(c);
      const f = this.flags;
      let r;
      if (op === 'shld') {
        r = ((v << C) | (src >> (W - C))) & M;
        f.CF = Number((v >> (W - C)) & 1n);
      } else {
        r = ((v >> C) | (src << (W - C))) & M;
        f.CF = Number((v >> (C - 1n)) & 1n);
      }
      f.OF = c === 1 ? msb(r, w) ^ msb(v, w) : null;
      f.AF = null;
      this.szp(r, w);
      this.set(d, w, r);
    }

    accumulator(w) {
      return w === 8 ? ['AL', 'AH', 'AX'] : w === 16 ? ['AX', 'DX'] : ['EAX', 'EDX'];
    }

    mul(src, signed) {
      if (src.kind === 'imm') throw new AsmError('MUL/IMUL with one operand cannot take an immediate');
      const w = size1(src);
      const W = BigInt(w);
      const x = this.readReg(this.accumulator(w)[0]);
      const y = this.get(src, w);
      const p = signed ? toSigned(x, w) * toSigned(y, w) : x * y;
      const lo = p & MASK[w];
      const hi = (p >> W) & MASK[w];
      if (w === 8) this.writeReg('AX', p & 0xFFFFn);
      else {
        const [l, h] = this.accumulator(w);
        this.writeReg(l, lo);
        this.writeReg(h, hi);
      }
      const over = signed ? p !== toSigned(lo, w) : hi !== 0n;
      this.flags.CF = this.flags.OF = over ? 1 : 0;
      this.flags.SF = this.flags.ZF = this.flags.AF = this.flags.PF = null;
    }

    imulN(a) {
      if (a.length > 3) throw new AsmError('IMUL takes at most three operands');
      const d = a[0];
      if (d.kind !== 'reg' || d.size === 8) throw new AsmError('IMUL destination must be a 16- or 32-bit register');
      const w = d.size;
      let x;
      let y;
      if (a.length === 2) {
        size2(d, a[1]);
        x = this.get(d, w);
        y = this.get(a[1], w);
      } else {
        if (a[2].kind !== 'imm') throw new AsmError('Third IMUL operand must be an immediate');
        if (a[1].kind === 'imm') throw new AsmError('Second IMUL operand must be a register or memory');
        size2(d, a[1]);
        x = this.get(a[1], w);
        y = this.get(a[2], w);
      }
      const p = toSigned(x, w) * toSigned(y, w);
      const r = p & MASK[w];
      this.set(d, w, r);
      this.flags.CF = this.flags.OF = p !== toSigned(r, w) ? 1 : 0;
      this.flags.SF = this.flags.ZF = this.flags.AF = this.flags.PF = null;
    }

    div(src, signed) {
      if (src.kind === 'imm') throw new AsmError('DIV/IDIV cannot take an immediate');
      const w = size1(src);
      const W = BigInt(w);
      const d = this.get(src, w);
      if (d === 0n) throw new AsmError('Divide error: division by zero');
      let n;
      if (w === 8) n = this.readReg('AX');
      else {
        const [l, h] = this.accumulator(w);
        n = (this.readReg(h) << W) | this.readReg(l);
      }
      let q;
      let r;
      if (signed) {
        const sn = toSigned(n, w * 2);
        const sd = toSigned(d, w);
        q = sn / sd;
        r = sn % sd;
        if (q < -(1n << (W - 1n)) || q > (1n << (W - 1n)) - 1n) throw new AsmError('Divide error: quotient too large');
      } else {
        q = n / d;
        r = n % d;
        if (q > MASK[w]) throw new AsmError('Divide error: quotient too large');
      }
      if (w === 8) {
        this.writeReg('AL', q & 0xFFn);
        this.writeReg('AH', r & 0xFFn);
      } else {
        const [l, h] = this.accumulator(w);
        this.writeReg(l, q & MASK[w]);
        this.writeReg(h, r & MASK[w]);
      }
      FLAGS.forEach((k) => { this.flags[k] = null; });
    }

    // Doublewords from ESP up to the starting ESP: { addr, value, ret }.
    stackView() {
      const out = [];
      // Read ESP directly: touching it here would mark it as used by every program.
      for (let a = this.regs.SP; a + 3n < this.stackHi && out.length < 16; a += 4n) {
        let value = 0n;
        let ok = true;
        for (let i = 0; i < 4; i++) {
          const b = this.bytes.get(a + BigInt(i));
          if (b === undefined || this.unknown.has(a + BigInt(i))) { ok = false; break; }
          value |= b << BigInt(8 * i);
        }
        out.push({ addr: a, value: ok ? value : null, ret: ok && this.retTokens.has(value) });
      }
      return out;
    }

    snapshot() {
      const mem = {};
      for (const name of Object.keys(this.vars)) {
        const v = this.vars[name];
        const elems = [];
        for (let i = 0; i < v.length; i++) elems.push(this.readMem(v.addr + BigInt(i * v.type), v.type));
        mem[name] = elems;
      }
      return {
        regs: { ...this.regs },
        known: { ...this.known },
        flags: { ...this.flags },
        mem,
        stack: this.stackView(),
        fpu: this.fpu.slice(),
        output: this.output,
      };
    }
  }

  function checkImm(v, w) {
    if (v < -(1n << BigInt(w - 1)) || v > MASK[w]) throw new AsmError('Constant too large for a ' + w + '-bit operand');
  }

  function size1(op) {
    if (op.kind === 'imm') throw new AsmError('Operand cannot be an immediate');
    if (!op.size) throw new AsmError('Operand size is unknown (use PTR)');
    return op.size;
  }

  function size2(d, s) {
    if (d.kind === 'imm') throw new AsmError('Destination cannot be an immediate');
    if (d.kind === 'mem' && s.kind === 'mem') throw new AsmError('Memory-to-memory operands are not allowed');
    const sd = d.size || null;
    const ss = s.kind === 'imm' ? null : s.size || null;
    if (sd && ss && sd !== ss) throw new AsmError('Operand sizes do not match');
    const w = sd || ss;
    if (!w) throw new AsmError('Operand size is unknown (use PTR)');
    return w;
  }

  // ---------------------------------------------------------------- public

  // Runs a program { data: [lines], code: [lines] }. Returns one snapshot per
  // code line (null for lines that were never executed) plus layout info.
  // Execution stops at the end of the code or at an `exit` line.
  // opts.base sets the address of the first variable; opts.esp / opts.ebp
  // set the starting stack and frame pointers.
  function run(program, opts = {}) {
    const base = opts.base === undefined ? DATA_BASE : opts.base;
    const data = parseData(program.data || [], base);
    const lines = program.code.map(parseLine);
    const labels = {};
    const procOf = [];
    let proc = null;
    lines.forEach((l, i) => {
      if (l.label) {
        if (l.label in labels) throw new AsmError('Duplicate label: ' + l.label);
        labels[l.label] = i;
      }
      if (l.proc) proc = { name: l.label, uses: l.uses };
      procOf[i] = proc;
      if (l.op === 'endp') {
        if (!proc || proc.name !== l.endp) throw new AsmError('ENDP does not match PROC');
        proc = null;
      }
    });
    const m = new Machine(data, {
      esp: opts.esp === undefined ? STACK_TOP : opts.esp,
      ebp: opts.ebp === undefined ? FRAME_TOP : opts.ebp,
      procOf,
    });
    const steps = lines.map(() => null);
    const order = [];
    const history = [];
    let pc = 0;
    let count = 0;
    let jumpedHere = false;
    while (pc < lines.length) {
      if (++count > 5000) throw new AsmError('Too many steps (infinite loop?)');
      const l = lines[pc];
      if (l.op === 'exit') break;
      if (l.proc && !jumpedHere) throw new AsmError('Execution fell into procedure ' + l.label + ' (missing exit?)');
      let target = null;
      if (l.op) {
        try {
          target = m.exec(l.op, l.args, labels, pc);
        } catch (e) {
          if (e instanceof AsmError) e.line = pc;
          throw e;
        }
        order.push(pc);
      }
      steps[pc] = { ...m.snapshot(), jumped: target !== null };
      if (opts.history && l.op) history.push({ line: pc, snap: steps[pc] });
      jumpedHere = target !== null;
      pc = target !== null ? target : pc + 1;
    }
    const families = FAMILIES.filter((f) => m.width[f]).map((f) => ({ fam: f, width: m.width[f], name: FAMILY_NAMES[f][m.width[f]] }));
    return {
      steps, order, history, families, vars: data.vars, consts: data.consts, dataEnd: data.end,
      written: [...m.written], output: m.output, usedOutput: m.usedOutput, fpuUsed: m.fpuUsed,
      stackUsed: m.width.SP > 0, start: { esp: m.stackHi, ebp: opts.ebp === undefined ? FRAME_TOP : opts.ebp },
    };
  }

  function hexDigits(v, known, digits) {
    let s = '';
    for (let i = digits - 1; i >= 0; i--) {
      const sh = BigInt(i * 4);
      s += ((known >> sh) & 0xFn) === 0xFn ? Number((v >> sh) & 0xFn).toString(16).toUpperCase() : '?';
    }
    return s;
  }

  // Value of a named register in a snapshot: { value, known, text }.
  function regValue(snap, name) {
    const r = REG[name.toUpperCase()];
    const value = (snap.regs[r.fam] >> r.shift) & MASK[r.size];
    const k = (snap.known[r.fam] >> r.shift) & MASK[r.size];
    return { value, known: k === MASK[r.size], text: hexDigits(value, k, r.size / 4), size: r.size };
  }

  // Name of the variable a 32-bit value points into, as "OFFSET var+k", or null.
  function pointerText(value, vars) {
    for (const [name, v] of Object.entries(vars)) {
      const off = value - v.addr;
      if (off >= 0n && off < BigInt(v.length * v.type)) return 'OFFSET ' + name + (off ? '+' + off : '');
    }
    return null;
  }

  // Display text for a register family at a width; addresses show symbolically.
  function familyText(snap, fam, width, vars) {
    const r = regValue(snap, FAMILY_NAMES[fam][width]);
    if (width === 32 && r.known && fam !== 'SP' && fam !== 'BP') {
      const p = pointerText(r.value, vars);
      return p ? r.text + ' (' + p + ')' : r.text;
    }
    return r.text;
  }

  // Short decimal text for an FPU value.
  function realText(x) {
    if (Object.is(x, -0)) return '-0.0';
    const s = Number.isInteger(x) ? x.toFixed(1) : String(Number(x.toPrecision(12)));
    return s;
  }

  const api = {
    run, parseLine, parseOperand, parseData, regValue, familyText, pointerText, toSigned, realToBits, bitsToReal, realText, roundEven,
    REG, FLAGS, MASK, FAMILY_NAMES, DATA_BASE, STACK_TOP, FRAME_TOP, IRVINE, AsmError,
  };
  root.X86 = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
