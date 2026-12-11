/*
 * Generated calculation questions (no code to trace): number conversions,
 * BCD and IEEE encodings, EFLAGS bits, interrupt vectors, and so on.
 * Each generator returns
 *   { prompt, code?, fields: [...], explain: [...] }
 * Field kinds:
 *   num:    { base: 2 | 10 | 16, value: BigInt, digits? }  (base 10 may be negative)
 *   text:   { answers: [...], show, canon? }                (spaces and case ignored;
 *           canon 'bits' also ignores trailing zeros)
 *   choice: { options: [...], answer: index }
 *   real:   { value: Number }
 *   bit:    { value: 0 | 1 }
 */
(function (root) {
  'use strict';

  const rnd = (n) => Math.floor(Math.random() * n);
  const int = (lo, hi) => lo + rnd(hi - lo + 1);
  const pick = (a) => a[rnd(a.length)];
  const chance = (p) => Math.random() < p;

  const H = (v, d) => BigInt(v).toString(16).toUpperCase().padStart(d || 1, '0');
  const B = (v, d) => BigInt(v).toString(2).padStart(d || 1, '0');
  const nib = (s) => s.match(/.{1,4}/g).join(' ');
  const num = (label, base, value, digits) => ({ label, kind: 'num', base, value: BigInt(value), digits });

  // ----------------------------------------------------------- conversions

  function conv() {
    switch (rnd(7)) {
      case 0: {
        const n = int(1, 255);
        return {
          prompt: `Convert unsigned decimal **${n}** to 8-bit binary and to hexadecimal.`,
          fields: [num('binary', 2, n, 8), num('hex', 16, n, 2)],
          explain: [`${n} = ${B(n, 8)}b. Group the bits by four: ${nib(B(n, 8))} = ${H(n, 2)}h.`],
        };
      }
      case 1: {
        const n = int(256, 65535);
        return {
          prompt: `Convert unsigned hexadecimal **${H(n, 4)}h** to decimal.`,
          fields: [num('decimal', 10, n)],
          explain: [H(n, 4).split('').map((d, i) => `${d}×16^${3 - i}`).join(' + ') + ` = ${n}.`],
        };
      }
      case 2: {
        const n = rnd(65536);
        return {
          prompt: `Convert binary **${nib(B(n, 16))}** to hexadecimal.`,
          fields: [num('hex', 16, n, 4)],
          explain: ['Each group of 4 bits is one hex digit: ' + nib(B(n, 16)).split(' ').map((g) => g + '=' + H(parseInt(g, 2))).join(', ') + '.'],
        };
      }
      case 3: {
        const w = pick([8, 16]);
        const n = int(1, w === 8 ? 128 : 2000);
        const v = (2 ** w - n);
        return {
          prompt: `Write decimal **-${n}** as a ${w}-bit two's complement integer, in binary and hexadecimal.`,
          fields: [num('binary', 2, v, w), num('hex', 16, v, w / 4)],
          explain: [`${n} = ${B(n, w)}. Invert the bits: ${B(~n & (2 ** w - 1), w)}. Add 1: ${B(v, w)} = ${H(v, w / 4)}h.`],
        };
      }
      case 4: {
        const w = pick([8, 16]);
        const v = chance(0.75) ? int(2 ** (w - 1), 2 ** w - 1) : rnd(2 ** (w - 1));
        const s = v >= 2 ** (w - 1) ? v - 2 ** w : v;
        return {
          prompt: `What is the signed decimal value of the ${w}-bit integer **${H(v, w / 4)}h**?`,
          fields: [num('signed decimal', 10, s)],
          explain: [s < 0
            ? `The high bit is 1, so it is negative. Two's complement of ${H(v, w / 4)}h is ${H(-s, w / 4)}h = ${-s}, so the value is ${s}.`
            : `The high bit is 0, so it is positive: ${s}.`],
        };
      }
      case 5: {
        const v = int(0x1000, 0xFFFF);
        const t = (0x10000 - v) & 0xFFFF;
        return {
          prompt: `Form the two's complement of hexadecimal **${H(v, 4)}h** (16 bits).`,
          fields: [num('hex', 16, t, 4)],
          explain: [`Subtract each digit from F: ${H(0xFFFF - v, 4)}h, then add 1: ${H(t, 4)}h.`],
        };
      }
      default: {
        const [name, w, sgn] = pick([['unsigned byte', 8, false], ['signed byte', 8, true], ['unsigned word', 16, false],
          ['signed word', 16, true], ['signed doubleword', 32, true], ['unsigned doubleword', 32, false]]);
        const hi = chance(0.5);
        const v = sgn ? (hi ? 2 ** (w - 1) - 1 : -(2 ** (w - 1))) : (hi ? 2 ** w - 1 : 0);
        return {
          prompt: `What is the ${hi ? 'largest' : 'smallest'} value of a(n) **${name}**, in decimal?`,
          fields: [num('decimal', 10, v)],
          explain: [sgn ? `Signed ${w}-bit range: -2^${w - 1} to 2^${w - 1} - 1, that is ${-(2 ** (w - 1))} to ${2 ** (w - 1) - 1}.`
            : `Unsigned ${w}-bit range: 0 to 2^${w} - 1 = ${2 ** w - 1}.`],
        };
      }
    }
  }

  function arithCalc() {
    switch (rnd(3)) {
      case 0: {
        const a = rnd(256);
        const b = rnd(256);
        return {
          prompt: `Add the 8-bit binary integers **${B(a, 8)}** + **${B(b, 8)}**. Give the 8-bit sum and the carry out of bit 7.`,
          fields: [num('8-bit sum', 2, (a + b) & 0xFF, 8), { label: 'carry out', kind: 'bit', value: a + b > 255 ? 1 : 0 }],
          explain: [`${a} + ${b} = ${a + b}${a + b > 255 ? ', which needs 9 bits, so the carry is 1 and 8 bits keep ' + ((a + b) & 0xFF) : ''}.`],
        };
      }
      case 1: {
        const a = int(0x100, 0xFFFF);
        const b = int(0x100, 0xFFFF - a > 0x100 ? 0xFFFF - a : 0xFFFF);
        const s = (a + b) & 0xFFFF;
        return {
          prompt: `Add the hexadecimal integers **${H(a, 4)}h** + **${H(b, 4)}h**. Give the low 16 bits of the sum.`,
          fields: [num('hex', 16, s, 4)],
          explain: [`Add digit by digit from the right; any column sum of 16 or more carries 1. ${a} + ${b} = ${a + b} = ${H(a + b)}h.`],
        };
      }
      default: {
        const a = int(16, 255);
        const b = int(1, a);
        return {
          prompt: `Subtract the unsigned binary integers **${B(a, 8)}** − **${B(b, 8)}**.`,
          fields: [num('binary', 2, a - b, 8)],
          explain: [`${a} − ${b} = ${a - b}. Or add the two's complement of ${B(b, 8)} (${B((256 - b) & 255, 8)}) and drop the carry.`],
        };
      }
    }
  }

  function logicCalc() {
    if (chance(0.5)) {
      const a = rnd(256);
      const b = rnd(256);
      const [op, f] = pick([['AND', (x, y) => x & y], ['OR', (x, y) => x | y], ['XOR', (x, y) => x ^ y], ['NOT', (x) => ~x & 0xFF]]);
      return {
        prompt: op === 'NOT' ? `Compute NOT **${B(a, 8)}**.` : `Compute **${B(a, 8)}** ${op} **${B(b, 8)}** bit by bit.`,
        fields: [num('binary', 2, f(a, b), 8)],
        explain: [{ AND: 'AND gives 1 only where both bits are 1.', OR: 'OR gives 0 only where both bits are 0.', XOR: 'XOR gives 1 where the bits differ.', NOT: 'NOT inverts every bit.' }[op]],
      };
    }
    const X = chance(0.5);
    const Y = chance(0.5);
    const Z = chance(0.5);
    const T = (v) => (v ? 'T' : 'F');
    const [expr, val, why] = pick([
      ['¬X ∨ Y', !X || Y, 'NOT first, then OR.'],
      ['¬(X ∧ Y)', !(X && Y), 'The parentheses force AND first, then NOT.'],
      ['X ∧ ¬Y', X && !Y, 'NOT first, then AND.'],
      ['¬X ∧ ¬Y', !X && !Y, 'Both NOTs first, then AND.'],
      ['X ∨ Y ∧ Z', X || (Y && Z), 'AND has higher precedence than OR: X ∨ (Y ∧ Z).'],
      ['¬(X ∨ Y)', !(X || Y), 'OR inside the parentheses first, then NOT.'],
      ['(X ∨ Y) ∧ Z', (X || Y) && Z, 'Parentheses first.'],
    ]);
    return {
      prompt: `With X = ${T(X)}, Y = ${T(Y)}, Z = ${T(Z)}, what is **${expr}**?`,
      fields: [{ label: 'value', kind: 'choice', options: ['T (true)', 'F (false)'], answer: val ? 0 : 1 }],
      explain: [why + ' Precedence: NOT, then AND, then OR.'],
    };
  }

  // ----------------------------------------------------------- BCD

  function bcdCalc() {
    switch (rnd(4)) {
      case 0: {
        const n = int(10, 99999);
        const ds = String(n).split('');
        const packed = BigInt('0x' + String(n));
        const pairs = String(n).padStart(ds.length + (ds.length % 2), '0').match(/../g);
        return {
          prompt: `Store decimal **${n}** in BCD. Give the packed BCD value in hex (big-endian, high digits first) and the unpacked BCD bytes.`,
          fields: [num('packed (hex)', 16, packed), {
            label: 'unpacked bytes', kind: 'text', answers: [ds.map((d) => '0' + d).join(' ')], show: ds.map((d) => '0' + d).join(' '),
          }],
          explain: [`Packed BCD puts two digits in each byte: ${pairs.join(' ')}. Unpacked BCD puts one digit in each byte: ${ds.map((d) => '0' + d).join(' ')}.`],
        };
      }
      case 1: {
        const v = int(0, 9) * 16 + int(0, 9);
        const w = int(0, 9) * 16 + int(0, 9);
        return {
          prompt: `The packed BCD bytes **${H(v, 2)}h ${H(w, 2)}h** (high byte first) hold what decimal value?`,
          fields: [num('decimal', 10, Number(H(v, 2) + H(w, 2)))],
          explain: ['Each hex digit of a packed BCD byte is one decimal digit, so read the hex digits as decimal.'],
        };
      }
      case 2: {
        const d = int(0, 9);
        return chance(0.5) ? {
          prompt: `What is the ASCII code (hex) of the digit whose unpacked BCD byte is **0${d}h**?`,
          fields: [num('hex', 16, 0x30 + d, 2)],
          explain: ['Add (or OR) 30h to an unpacked BCD digit to get its ASCII character.'],
        } : {
          prompt: `The ASCII character **'${d}'** is converted to unpacked BCD. What byte results (hex)?`,
          fields: [num('hex', 16, d, 2)],
          explain: [`'${d}' is ${H(0x30 + d)}h. Subtract 30h (or AND with 0Fh) to get 0${d}h.`],
        };
      }
      default: {
        const valid = chance(0.5);
        const v = valid ? int(0, 9) * 16 + int(0, 9) : (chance(0.5) ? int(10, 15) * 16 + int(0, 9) : int(0, 9) * 16 + int(10, 15));
        return {
          prompt: `Is **${H(v, 2)}h** a valid packed BCD byte?`,
          fields: [{ label: 'answer', kind: 'choice', options: ['Yes', 'No'], answer: valid ? 0 : 1 }],
          explain: ['Each 4-bit half of a packed BCD byte must be 0000 to 1001 (0 to 9). A–F is not a decimal digit.'],
        };
      }
    }
  }

  function bcdAddCalc() {
    const n = int(2, 3);
    const max = 10 ** (2 * n) - 1;
    const a = int(10 ** (2 * n - 1), max);
    const b = int(1, max);
    const s = a + b;
    const carry = s > max ? 1 : 0;
    const low = s % (max + 1);
    const pad = (v) => String(v).padStart(2 * n, '0');
    return {
      prompt: `Two ${2 * n}-digit packed BCD numbers are added one byte at a time with ADC and DAA, lowest byte first: **${pad(a).match(/../g).join(' ')}** + **${pad(b).match(/../g).join(' ')}** (high byte first). Give the ${2 * n}-digit packed result in hex and the final Carry flag.`,
      fields: [num('result (hex)', 16, BigInt('0x' + pad(low)), 2 * n), { label: 'CF', kind: 'bit', value: carry }],
      explain: [`In decimal: ${a} + ${b} = ${s}. ${carry ? 'That needs one more digit, so CF = 1 and the bytes keep ' + pad(low) + '.' : 'It fits, so CF = 0.'} DAA after each ADC keeps every byte a valid pair of decimal digits and passes the decimal carry to the next ADC.`],
    };
  }

  // ----------------------------------------------------------- IEEE

  function dyadic() {
    for (;;) {
      const m = int(1, 511);
      const k = int(0, 6);
      const v = (chance(0.4) ? -1 : 1) * m / 2 ** k;
      if (Math.abs(v) >= 0.0625 && Math.abs(v) < 1000) return v;
    }
  }

  function binReal(v) {
    const a = Math.abs(v);
    const ip = Math.floor(a);
    let f = a - ip;
    let s = '';
    while (f > 0 && s.length < 12) {
      f *= 2;
      s += f >= 1 ? '1' : '0';
      if (f >= 1) f -= 1;
    }
    return ip.toString(2) + (s ? '.' + s : '');
  }

  function ieeeParts(v) {
    const bits = Number(root.X86.realToBits(v, 4));
    const sign = bits >>> 31;
    const exp = (bits >>> 23) & 0xFF;
    const frac = bits & 0x7FFFFF;
    return { bits, sign, exp, frac };
  }

  function ieeeCalc() {
    switch (rnd(4)) {
      case 0: {
        const v = dyadic();
        const p = ieeeParts(v);
        const e = p.exp - 127;
        const fracBits = B(p.frac, 23).replace(/0+$/, '') || '0';
        return {
          prompt: `Encode **${v}** as an IEEE single-precision (REAL4) value.`,
          fields: [{ label: 'sign bit', kind: 'bit', value: p.sign }, num('biased exponent (binary)', 2, p.exp, 8), { label: 'fraction bits (trailing 0s optional)', kind: 'text', answers: [fracBits], show: fracBits, canon: 'bits' }, num('whole value (hex)', 16, p.bits, 8)],
          explain: [
            `${Math.abs(v)} = ${binReal(v)}b = 1.${fracBits === '0' ? '0' : fracBits} × 2^${e}.`,
            `Biased exponent = ${e} + 127 = ${p.exp} = ${B(p.exp, 8)}. The leading 1 is not stored.`,
            `${p.sign} ${B(p.exp, 8)} ${B(p.frac, 23)} = ${H(p.bits, 8)}h.`,
          ],
        };
      }
      case 1: {
        const v = dyadic();
        const p = ieeeParts(v);
        return {
          prompt: `What decimal value does the REAL4 bit pattern **${H(p.bits, 8)}h** hold?`,
          fields: [{ label: 'decimal', kind: 'real', value: v }],
          explain: [`${nib(B(p.bits, 32))}: sign ${p.sign}, exponent ${B(p.exp, 8)} = ${p.exp} − 127 = ${p.exp - 127}, fraction ${B(p.frac, 23).replace(/0+$/, '') || '0'}.`,
            `1.${B(p.frac, 23).replace(/0+$/, '') || '0'} × 2^${p.exp - 127} = ${binReal(v)}b = ${Math.abs(v)}${p.sign ? ', negative' : ''}.`],
        };
      }
      case 2: {
        const v = Math.abs(dyadic());
        const p = ieeeParts(v);
        const e = p.exp - 127;
        const mant = '1.' + (B(p.frac, 23).replace(/0+$/, '') || '0');
        return {
          prompt: `Normalize the binary real **${binReal(v)}**. Give the exponent n in 1.xxx × 2^n and the biased exponent.`,
          fields: [num('n (decimal)', 10, e), num('biased exponent (decimal)', 10, p.exp)],
          explain: [`Move the binary point until one 1 is left of it: ${mant} × 2^${e}. Biased: ${e} + 127 = ${p.exp}.`],
        };
      }
      default: {
        const k = int(2, 5);
        const m = int(1, 2 ** k - 1) | 1;
        const v = m / 2 ** k;
        const s = binReal(v).replace(/^0/, '');
        return {
          prompt: `Write the decimal fraction **${v}** as a binary fraction.`,
          fields: [{ label: 'binary', kind: 'text', answers: [s, '0' + s], show: s }],
          explain: [`${v} = ${m}/${2 ** k}, and ${m} = ${B(m, k)}b with ${k} places after the point: ${s}.`],
        };
      }
    }
  }

  // ----------------------------------------------------------- flags, registers, EIP

  const EFLAGS_BITS = [['CF', 0, 'Carry'], ['PF', 2, 'Parity'], ['AF', 4, 'Auxiliary Carry'], ['ZF', 6, 'Zero'],
    ['SF', 7, 'Sign'], ['TF', 8, 'Trap'], ['IF', 9, 'Interrupt enable'], ['DF', 10, 'Direction'], ['OF', 11, 'Overflow']];

  function flagsCalc() {
    switch (rnd(3)) {
      case 0: {
        const [name, bit, long] = pick(EFLAGS_BITS);
        return {
          prompt: `Which bit number of EFLAGS holds the **${long} flag (${name})**?`,
          fields: [num('bit', 10, bit)],
          explain: ['Bits 0–11: CF 0, (1), PF 2, (0), AF 4, (0), ZF 6, SF 7, TF 8, IF 9, DF 10, OF 11. Bit 1 is always 1; bits 3 and 5 are 0.'],
        };
      }
      case 1: {
        const f = pick(EFLAGS_BITS);
        const opts = EFLAGS_BITS.map((x) => `${x[0]} (${x[2]})`);
        return {
          prompt: `Which flag is **bit ${f[1]}** of EFLAGS?`,
          fields: [{ label: 'flag', kind: 'choice', options: opts, answer: EFLAGS_BITS.indexOf(f) }],
          explain: ['Bits 0–11: CF 0, (1), PF 2, (0), AF 4, (0), ZF 6, SF 7, TF 8, IF 9, DF 10, OF 11.'],
        };
      }
      default: {
        const set = { CF: rnd(2), PF: rnd(2), AF: rnd(2), ZF: rnd(2), SF: rnd(2), OF: rnd(2) };
        let v = 0x202; // bit 1 is always set; IF is normally set
        EFLAGS_BITS.forEach(([n, b]) => { if (set[n]) v |= 1 << b; });
        return {
          prompt: `DumpRegs shows **EFL=${H(v, 8)}**. What are the status flags?`,
          fields: ['CF', 'ZF', 'SF', 'OF', 'AF', 'PF'].map((n) => ({ label: n, kind: 'bit', value: set[n] })),
          explain: [`${H(v, 3)}h = ${nib(B(v, 12))} (bits 11..0). CF is bit 0, PF bit 2, AF bit 4, ZF bit 6, SF bit 7, OF bit 11. Bit 9 (IF) and bit 1 are set too.`],
        };
      }
    }
  }

  function regsCalc() {
    const v = rnd(2 ** 32);
    const [r16, h8, l8] = pick([['AX', 'AH', 'AL'], ['BX', 'BH', 'BL'], ['CX', 'CH', 'CL'], ['DX', 'DH', 'DL']]);
    return {
      prompt: `E${r16} = **${H(v, 8)}h**. What are ${r16}, ${h8}, and ${l8}?`,
      fields: [num(r16, 16, v & 0xFFFF, 4), num(h8, 16, (v >>> 8) & 0xFF, 2), num(l8, 16, v & 0xFF, 2)],
      explain: [`${r16} is the low 16 bits; ${h8} is the upper byte of ${r16}, ${l8} the lower. The top 16 bits of E${r16} have no separate name.`],
    };
  }

  function eipCalc() {
    const at = 0x00401000 + int(0x10, 0x400);
    if (chance(0.5)) {
      return {
        prompt: `\`call MySub\` is 5 bytes long and starts at **${H(at, 8)}h**. What value does CALL push on the stack?`,
        fields: [num('hex', 16, at + 5, 8)],
        explain: ['CALL pushes the return address: the offset of the instruction after the CALL, which is where EIP already points. Then it loads EIP with the address of MySub.'],
      };
    }
    const sp = 0x00001000 - 4 * int(0, 8);
    return {
      prompt: `ESP = **${H(sp, 8)}h** and the DWORD at [ESP] is **${H(at, 8)}h** when RET executes. Give EIP and ESP after RET.`,
      fields: [num('EIP', 16, at, 8), num('ESP', 16, sp + 4, 8)],
      explain: ['RET pops the return address from [ESP] into EIP, so ESP goes up by 4.'],
    };
  }

  // ----------------------------------------------------------- data

  function dataCalc() {
    if (chance(0.5)) {
      const w = pick([2, 4]);
      const v = w === 2 ? rnd(0x10000) : rnd(2 ** 32);
      const bytes = H(v, w * 2).match(/../g).reverse();
      return {
        prompt: `\`val ${w === 2 ? 'WORD' : 'DWORD'} ${/^[A-F]/.test(H(v, w * 2)) ? '0' : ''}${H(v, w * 2)}h\`. List the bytes of val in memory, lowest address first (hex).`,
        fields: [{ label: 'bytes', kind: 'text', answers: [bytes.join(' ')], show: bytes.join(' ') }],
        explain: ['x86 is little-endian: the least significant byte is stored at the lowest address.'],
      };
    }
    const n = int(1, 63);
    const forms = [[`${n.toString(8)}q`, 'octal'], [`${n.toString(8)}o`, 'octal'], [`${B(n)}b`, 'binary'], [`${n}d`, 'decimal'],
      [/^[A-F]/.test(H(n)) ? `0${H(n)}h` : `${H(n)}h`, 'hexadecimal']];
    const [lit, kind] = pick(forms);
    return {
      prompt: `What decimal value does the MASM integer literal **${lit}** represent?`,
      fields: [num('decimal', 10, n)],
      explain: [`The radix suffix makes it ${kind}: h hex, q/o octal, d decimal, b binary. A hex literal that starts with a letter needs a leading 0.`],
    };
  }

  // ----------------------------------------------------------- FPU

  function fpuCalc() {
    if (chance(0.5)) {
      const ex = pick([
        ['A + B', 'A B +'], ['(A - B) / D', 'A B - D /'], ['(A + B) * (C + D)', 'A B + C D + *'],
        ['((A + B) / C) * (E - F)', 'A B + C / E F - *'], ['A * B + C', 'A B * C +'], ['A + B * C', 'A B C * +'],
        ['(A - B) * C', 'A B - C *'], ['A / (B + C)', 'A B C + /'],
      ]);
      return {
        prompt: `Write the infix expression **${ex[0]}** in postfix, as the FPU evaluates it.`,
        fields: [{ label: 'postfix', kind: 'text', answers: [ex[1]], show: ex[1] }],
        explain: ['Postfix lists the operands, then the operator. Each FLD pushes an operand; each operator combines the top of the stack.'],
      };
    }
    const top = int(0, 7);
    const pushes = int(1, 4);
    const pops = int(0, pushes);
    const end = (((top - pushes + pops) % 8) + 8) % 8;
    return {
      prompt: `The TOP field of the FPU status word is **${top}** (R${top} is ST(0)). After ${pushes} load(s) and ${pops} store-and-pop(s), what is TOP?`,
      fields: [num('TOP', 10, end)],
      explain: ['A push (load) decrements TOP by 1, wrapping from 0 to 7. A pop adds 1, wrapping from 7 to 0.'],
    };
  }

  // ----------------------------------------------------------- MS-DOS and interrupts

  const REGIONS = [
    ['Interrupt vector table', 0x00000, 0x003FF],
    ['BIOS & MS-DOS data area', 0x00400, 0x004FF],
    ['Application program area', 0x10000, 0x9FFFF],
    ['Video graphics memory (VRAM)', 0xA0000, 0xAFFFF],
    ['Color text video memory', 0xB8000, 0xBFFFF],
    ['ROM BIOS', 0xF0000, 0xFFFFF],
  ];

  function dosmemCalc() {
    if (chance(0.25)) {
      const [q, a, why] = pick([
        ['How many bytes of memory can a real-address mode program address (decimal)?', 1048576, 'Real-address mode addresses 1 MByte: 00000 to FFFFF.'],
        ['How many bytes does the interrupt vector table occupy (decimal)?', 1024, 'It fills 00000–003FF: 256 vectors of 4 bytes.'],
        ['What is the highest address an MS-DOS application can use (hex, 5 digits)?', 0x9FFFF, 'Programs can use memory up to 9FFFF, just below video memory at A0000.'],
        ['How many KB of low memory do MS-DOS and application programs share (decimal)?', 640, 'The lowest 640K (00000–9FFFF).'],
      ]);
      const hex = /hex/.test(q);
      return { prompt: q, fields: [num(hex ? 'hex' : 'decimal', hex ? 16 : 10, a, hex ? 5 : 0)], explain: [why] };
    }
    const i = rnd(REGIONS.length);
    const [, lo, hi] = REGIONS[i];
    const a = int(lo, hi);
    return {
      prompt: `In the MS-DOS memory map (real-address mode), what occupies address **${H(a, 5)}h**?`,
      fields: [{ label: 'area', kind: 'choice', options: REGIONS.map((r) => r[0]), answer: i }],
      explain: ['00000–003FF interrupt vectors; 00400–004FF BIOS data area; then MS-DOS, the command processor, and programs up to 9FFFF; A0000 VRAM (graphics); B8000 color text video; F0000–FFFFF ROM BIOS.'],
    };
  }

  const SERVICES = [['10h', 'Video services'], ['16h', 'Keyboard services'], ['17h', 'Printer services'],
    ['1Ah', 'Time of day'], ['1Ch', 'User timer interrupt'], ['21h', 'MS-DOS services (function calls)']];
  const DOSFN = [['01h', 'Read a character from standard input, with echo (AL = character)'], ['02h', 'Write the character in DL to standard output'],
    ['09h', 'Write a $-terminated string at DS:DX'], ['0Ah', 'Read a buffered string from the keyboard'], ['4Ch', 'Terminate the process (AL = return code)']];

  function interruptCalc() {
    switch (rnd(3)) {
      case 0: {
        const n = pick([0x10, 0x16, 0x17, 0x1A, 0x1C, 0x21, int(0, 255)]);
        return {
          prompt: `At what offset in the interrupt vector table is the vector for **INT ${H(n, 2)}h** (hex)?`,
          fields: [num('hex', 16, n * 4, 4)],
          explain: [`The CPU multiplies the interrupt number by 4 (each vector is a 4-byte segment:offset address): ${H(n, 2)}h × 4 = ${H(n * 4, 4)}h.`],
        };
      }
      case 1: {
        const i = rnd(SERVICES.length);
        return {
          prompt: `Which interrupt provides **${SERVICES[i][1].toLowerCase()}**?`,
          fields: [{ label: 'interrupt', kind: 'choice', options: SERVICES.map((s) => 'INT ' + s[0]), answer: i }],
          explain: ['INT 10h video, 16h keyboard, 17h printer, 1Ah time of day, 1Ch user timer (18.2 times a second), 21h MS-DOS functions.'],
        };
      }
      default: {
        const i = rnd(DOSFN.length);
        return {
          prompt: `Which INT 21h function number (in AH) does this: **${DOSFN[i][1]}**?`,
          fields: [{ label: 'AH', kind: 'choice', options: DOSFN.map((f) => 'AH = ' + f[0]), answer: i }],
          explain: ['The function number always goes in AH before INT 21h: 01h read char, 02h write char (DL), 09h write $-string (DS:DX), 0Ah buffered input, 4Ch terminate.'],
        };
      }
    }
  }

  const TOPICS = [
    { id: 'conv', o: 'conv', sec: '1.3', name: 'Number conversions', gen: conv },
    { id: 'arithcalc', o: 'arith', sec: '1.3.2-1.3.7', name: 'Binary and hex arithmetic', gen: arithCalc },
    { id: 'logiccalc', o: 'logic', sec: '1.4', name: 'Boolean and bitwise operations', gen: logicCalc },
    { id: 'bcdcalc', o: 'bcd', sec: '1.3.9', name: 'Packed and unpacked BCD', gen: bcdCalc },
    { id: 'bcdaddcalc', o: 'bcdadd', sec: '7.6', name: 'Multi-byte BCD sums', gen: bcdAddCalc },
    { id: 'ieeecalc', o: 'ieee', sec: '12.1', name: 'IEEE single precision', gen: ieeeCalc },
    { id: 'flagscalc', o: 'flags', sec: '2.2.2', name: 'EFLAGS bits', gen: flagsCalc },
    { id: 'regscalc', o: 'registers', sec: '2.2.2', name: 'Register parts', gen: regsCalc },
    { id: 'eipcalc', o: 'eip', sec: '5.2.2', name: 'EIP with CALL and RET', gen: eipCalc },
    { id: 'datacalc', o: 'data', sec: '3.1.2, 3.4.11', name: 'Literals and byte order', gen: dataCalc },
    { id: 'fpucalc', o: 'fpu', sec: '12.2.1', name: 'Postfix and the TOP field', gen: fpuCalc },
    { id: 'dosmem', o: 'dosmem', sec: '14.1.1', name: 'MS-DOS memory map', gen: dosmemCalc },
    { id: 'intcalc', o: 'interrupt', sec: '14.1.4, 14.2', name: 'Interrupt vectors and services', gen: interruptCalc },
  ];

  const api = { TOPICS };
  root.Calc = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
