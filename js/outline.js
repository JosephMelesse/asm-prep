/*
 * The CIS 231 final outline, in its own order. Every question (trace, calc,
 * or concept) is tagged with one of these ids; stats are kept per id.
 */
(function (root) {
  'use strict';

  const GROUPS = [
    { name: 'Numeric systems', items: [
      ['conv', 'Conversion between numeric systems', '1.3'],
      ['bcd', 'BCD', '1.3.9, 7.5-7.6'],
      ['bcdadd', 'Extended BCD addition', '7.4-7.6'],
      ['ieee', 'Real numbers (IEEE single precision)', '12.1'],
      ['logic', 'Logical operations', '1.4, 6.1'],
      ['arith', 'Arithmetic operations', '1.3, 4.2, 7.3-7.4'],
    ] },
    { name: 'Data and instructions', items: [
      ['data', 'Data types & literals', '3.1, 3.4'],
      ['labels', 'Labels (data & code)', '3.1.8-3.1.10'],
      ['directives', 'Directives: .data, .code, EQU', '3.1.9, 3.5'],
      ['operands', 'Types of operands (direct, memory, indirect)', '4.1.2, 4.4'],
      ['mov', 'Move instruction', '4.1.4-4.1.5'],
      ['memory', 'Memory instructions', '3.4.11, 4.1.7-4.1.8'],
      ['shift', 'Shift and rotation', '7.1-7.2'],
    ] },
    { name: 'Loops', items: [
      ['loops', 'Loops', '4.5'],
      ['nested', 'Nested loops', '4.5.2'],
    ] },
    { name: 'Functions', items: [
      ['procdef', 'Definition', '5.2.1-5.2.3'],
      ['params', 'Parameters', '5.2.4, 8.2.1-8.2.4'],
      ['refparams', 'Reference pointers', '8.2.6-8.2.7'],
      ['retval', 'Returning value', '5.2.4, 8.2.3'],
      ['saveregs', 'Save the content of my registers (stack)', '5.2.6, 8.6.1'],
      ['stack', 'Stack operations', '5.1'],
      ['locals', 'Local & global variables', '8.2.5, 8.2.8-8.2.9'],
    ] },
    { name: 'CPU', items: [
      ['registers', 'Registers (general, segment, specialized)', '2.2.2'],
      ['arrays', 'Arrays', '4.4-4.5'],
    ] },
    { name: 'Branching instructions', items: [
      ['jmp', 'JMP (unconditional)', '4.5.1'],
      ['jcond', 'Jcond', '6.2-6.4'],
      ['cmp', 'CMP', '6.1.8'],
      ['test', 'TEST', '6.1.7'],
    ] },
    { name: 'Irvine, EIP, flags, FPU', items: [
      ['irvine', 'Irvine library (input/output)', '5.4'],
      ['eip', 'Extended Instruction Pointer (EIP)', '2.2.2, 5.2.2'],
      ['flags', 'Status flag register', '2.2.2, 4.2.6'],
      ['fpu', 'Floating point unit', '12.2.1-12.2.4'],
      ['fpuops', 'Floating point operations', '12.2.4-12.2.7'],
    ] },
    { name: 'Operators and MS-DOS', items: [
      ['operators', 'PTR, TYPE, SIZEOF, LENGTHOF', '4.3'],
      ['dosmem', 'MS-DOS memory organization', '2.2.3, 14.1.1'],
      ['interrupt', 'Interrupts', '14.1.3-14.2'],
    ] },
  ];

  const ITEMS = [];
  GROUPS.forEach((g) => {
    g.items = g.items.map(([id, name, sec]) => {
      const item = { id, name, sec, group: g.name };
      ITEMS.push(item);
      return item;
    });
  });
  const BY_ID = Object.fromEntries(ITEMS.map((i) => [i.id, i]));

  const api = { GROUPS, ITEMS, BY_ID };
  root.Outline = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
