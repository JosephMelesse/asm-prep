/*
 * UI: drill and mock-exam modes over the final outline. Questions come from
 * the trace generators, the calculation generators, and the concept bank.
 */
(function () {
  'use strict';

  const X86 = window.X86;
  const { TOPICS } = window.Generators;
  const CALCS = window.Calc.TOPICS;
  const { BANK } = window.Concepts;
  const { GROUPS, ITEMS, BY_ID } = window.Outline;
  const ASK_FLAGS = ['CF', 'ZF', 'SF', 'OF'];

  // ------------------------------------------------------------ storage

  // Saved to stats.json when served by server.js; otherwise browser storage.
  const persist = {
    remote: false,
    async load() {
      if (location.protocol.startsWith('http')) {
        try {
          const r = await fetch('api/stats', { cache: 'no-store' });
          if (r.ok) {
            this.remote = true;
            return await r.json();
          }
        } catch (e) { /* not served by server.js */ }
      }
      try {
        return JSON.parse(localStorage.getItem('x86final') || '{}');
      } catch (e) {
        return {};
      }
    },
    save(data) {
      const body = JSON.stringify(data);
      if (!this.remote) {
        try {
          localStorage.setItem('x86final', body);
        } catch (e) { /* storage blocked: keep going without it */ }
        return;
      }
      fetch('api/stats', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body, keepalive: true })
        .then((r) => setStatus(r.ok ? 'saved' : 'failed'), () => setStatus('failed'));
    },
  };

  const state = {
    mode: 'drill',
    kind: 'all',
    disabled: new Set(),
    focus: new Set(),
    stats: {},
    session: { right: 0, total: 0 },
    queues: {},
    current: null,
    exam: null,
  };

  function save() {
    persist.save({
      version: 2,
      mode: state.mode === 'exam' ? 'drill' : state.mode,
      kind: state.kind,
      disabled: [...state.disabled],
      focus: [...state.focus],
      stats: state.stats,
    });
  }

  function restore(saved) {
    if (saved.version !== 2) return; // midterm-era settings use other ids
    if (['all', 'problems', 'concepts'].includes(saved.kind)) state.kind = saved.kind;
    if (Array.isArray(saved.disabled)) state.disabled = new Set(saved.disabled.filter((id) => BY_ID[id]));
    if (Array.isArray(saved.focus)) state.focus = new Set(saved.focus.filter((id) => BY_ID[id]));
    if (saved.stats && typeof saved.stats === 'object') {
      for (const [k, v] of Object.entries(saved.stats)) {
        if (k.startsWith('o:') && BY_ID[k.slice(2)]) state.stats[k] = v;
      }
    }
  }

  const STATUS = {
    saved: ['', 'Stats are saved to stats.json.'],
    failed: ['warn', 'Could not save stats. Is node server.js still running?'],
    local: ['warn', 'Stats are only kept in this browser. To save them to stats.json, run node server.js and open http://localhost:8231.'],
  };

  function setStatus(kind) {
    const node = $('#saveStatus');
    node.className = 'hint ' + STATUS[kind][0];
    node.textContent = STATUS[kind][1];
  }

  function record(o, ok) {
    const key = 'o:' + o;
    const s = state.stats[key] || { right: 0, total: 0 };
    s.total++;
    if (ok) s.right++;
    state.stats[key] = s;
    save();
    state.session.total++;
    if (ok) state.session.right++;
    if (state.exam && state.current && state.current.examIndex !== undefined) {
      state.exam.results[state.current.examIndex] = ok;
    }
    updateScore();
  }

  function updateScore() {
    const ex = state.exam;
    if (ex && !ex.done) {
      const answered = ex.results.filter((r) => r !== undefined);
      $('#score').textContent = 'Q ' + Math.min(ex.index + 1, ex.items.length) + '/' + ex.items.length + ' · ' + answered.filter(Boolean).length + ' right';
      return;
    }
    $('#score').textContent = state.session.right + ' / ' + state.session.total;
  }

  // ------------------------------------------------------------ dom helpers

  const $ = (sel) => document.querySelector(sel);

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v === null || v === undefined) continue;
      if (k === 'class') node.className = v;
      else if (k === 'html') node.innerHTML = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat(Infinity)) {
      if (c === null || c === undefined || c === false) continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return node;
  }

  const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rich = (s) => escapeHtml(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

  const shuffle = (a) => {
    const b = a.slice();
    for (let i = b.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [b[i], b[j]] = [b[j], b[i]];
    }
    return b;
  };

  const hexText = (v, size) => v.toString(16).toUpperCase().padStart(size / 4, '0') + 'h';
  const itemTag = (o, extra) => BY_ID[o].name + (extra ? ' · ' + extra : '');

  // ------------------------------------------------------------ choosing questions

  const tracesFor = (o) => TOPICS.filter((t) => t.o === o);
  const calcsFor = (o) => CALCS.filter((t) => t.o === o);
  const conceptsFor = (o) => BANK.filter((q) => q.o === o);

  function sourcesFor(o, kind) {
    const gens = tracesFor(o).map((t) => ({ kind: 'trace', t })).concat(calcsFor(o).map((t) => ({ kind: 'calc', t })));
    const hasConcepts = conceptsFor(o).length > 0;
    if (kind === 'problems') return { gens, concepts: false };
    if (kind === 'concepts') return { gens: [], concepts: hasConcepts };
    return { gens, concepts: hasConcepts };
  }

  function activeItems() {
    const base = state.focus.size ? ITEMS.filter((i) => state.focus.has(i.id)) : ITEMS.filter((i) => !state.disabled.has(i.id));
    return base.filter((i) => {
      const s = sourcesFor(i.id, state.kind);
      return s.gens.length || s.concepts;
    });
  }

  function missWeight(o) {
    const s = state.stats['o:' + o];
    if (!s || !s.total) return 1.5;
    return 1 + 3 * ((s.total - s.right) / s.total);
  }

  function weightedPick(items, weight) {
    const ws = items.map(weight);
    let r = Math.random() * ws.reduce((a, b) => a + b, 0);
    for (let i = 0; i < items.length; i++) {
      r -= ws[i];
      if (r <= 0) return items[i];
    }
    return items[items.length - 1];
  }

  function makeTrace(t) {
    for (let i = 0; i < 50; i++) {
      const q = t.gen();
      try {
        const res = X86.run({ data: q.data || [], code: q.code });
        return { kind: 'trace', o: t.o, topic: t, q, res };
      } catch (e) {
        if (!(e instanceof X86.AsmError)) throw e;
      }
    }
    return null;
  }

  function makeConcept(o) {
    const pool = conceptsFor(o);
    if (!pool.length) return null;
    let queue = state.queues[o];
    if (!queue || !queue.length) queue = state.queues[o] = shuffle(pool.map((q) => q.id));
    const id = queue.shift();
    return { kind: 'concept', o, item: BANK.find((q) => q.id === id) };
  }

  // A question for one outline item, honoring the kind filter.
  function questionFor(o, kind) {
    const { gens, concepts } = sourcesFor(o, kind);
    const useConcept = concepts && (!gens.length || Math.random() < 0.45);
    if (useConcept) return makeConcept(o);
    if (!gens.length) return makeConcept(o);
    const g = gens[Math.floor(Math.random() * gens.length)];
    if (g.kind === 'trace') return makeTrace(g.t) || makeConcept(o);
    return { kind: 'calc', o, topic: g.t, q: g.t.gen() };
  }

  function next() {
    if (state.exam) {
      nextExam();
      return;
    }
    const items = activeItems();
    let q = null;
    if (items.length) {
      const item = weightedPick(items, (i) => missWeight(i.id));
      q = questionFor(item.id, state.kind);
    }
    state.current = q;
    render();
  }

  // ------------------------------------------------------------ mock exam

  function startExam() {
    const items = shuffle(ITEMS.map((i) => i.id));
    state.exam = { items, index: -1, results: [], done: false, started: Date.now() };
    startClock();
    nextExam();
  }

  // 50-minute countdown, shown in the top bar and in the cheat-sheet panel's
  // header (the panel covers the top bar's right end). Time runs off the start
  // timestamp, so a throttled background tab can't make it drift.
  const EXAM_MIN = 50;
  let clockTick = null;

  function stopClock() {
    clearInterval(clockTick);
    clockTick = null;
    document.querySelectorAll('.examclock').forEach((c) => { c.hidden = true; });
  }

  function startClock() {
    stopClock();
    document.querySelectorAll('.examclock').forEach((c) => { c.hidden = false; });
    tickClock();
    clockTick = setInterval(tickClock, 1000);
  }

  function tickClock() {
    const ex = state.exam;
    if (!ex || ex.done) return stopClock();
    const left = Math.ceil((ex.started + EXAM_MIN * 60000 - Date.now()) / 1000);
    if (left <= 0) return timeUp();
    const text = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
    document.querySelectorAll('.examclock').forEach((c) => {
      c.querySelector('.t').textContent = text;
      c.classList.toggle('low', left <= 300);
    });
  }

  // Unanswered questions count as missed, like a real exam.
  function timeUp() {
    const ex = state.exam;
    ex.done = true;
    ex.timedOut = true;
    state.current = null;
    stopClock();
    updateScore();
    renderExamSummary();
  }

  function nextExam() {
    const ex = state.exam;
    if (ex.done) return;
    ex.index++;
    if (ex.index >= ex.items.length) {
      ex.done = true;
      stopClock();
      state.current = null;
      updateScore();
      renderExamSummary();
      return;
    }
    const q = questionFor(ex.items[ex.index], 'all');
    q.examIndex = ex.index;
    state.current = q;
    updateScore();
    render();
  }

  function renderExamSummary() {
    const ex = state.exam;
    const card = $('#card');
    card.innerHTML = '';
    const right = ex.results.filter(Boolean).length;
    const mins = Math.min(EXAM_MIN, Math.round((Date.now() - ex.started) / 60000));
    const missed = ex.items.filter((id, i) => !ex.results[i]);
    const rows = GROUPS.map((g) => [
      el('tr', { class: 'grouprow' }, el('td', { colspan: 3 }, g.name)),
      g.items.map((it) => {
        const i = ex.items.indexOf(it.id);
        const r = ex.results[i];
        return el('tr', {},
          el('td', { class: r ? 'res ok' : 'res bad' }, r ? '✓' : r === false ? '✗' : '–'),
          el('td', {}, it.name),
          el('td', { class: 'sec' }, it.sec));
      }),
    ]);
    const drill = el('button', { type: 'button', class: 'primary', disabled: !missed.length }, 'Drill the ' + missed.length + ' missed item' + (missed.length === 1 ? '' : 's'));
    drill.addEventListener('click', () => {
      state.focus = new Set(missed);
      setMode('drill');
    });
    card.append(el('div', { class: 'qhead' }, el('span', { class: 'qnum' }, 'Results'), el('span', { class: 'qtopic' }, 'Mock exam'), el('span', { class: 'qpts' }, right + ' / ' + ex.items.length)));
    card.append(el('div', { class: 'qbody' },
      el('p', { class: 'bigscore' }, right + ' / ' + ex.items.length, el('span', {}, ' · ' + Math.round((100 * right) / ex.items.length) + '% · ' + mins + ' min')),
      ex.timedOut ? el('p', { class: 'hint warn' }, "Time's up. " + (ex.items.length - ex.results.filter((r) => r !== undefined).length) + ' questions were left unanswered and count as missed.') : null,
      el('div', { class: 'actions' }, drill, el('button', { type: 'button', class: 'ghost', onclick: startExam }, 'New mock exam')),
      el('table', { class: 'stats summary' }, el('tbody', {}, rows)),
    ));
  }

  function renderExamIntro() {
    const card = $('#card');
    card.innerHTML = '';
    card.append(el('div', { class: 'qhead' }, el('span', { class: 'qnum' }, 'Instructions'), el('span', { class: 'qtopic' }, ''), el('span', { class: 'qpts' }, ITEMS.length + ' questions')));
    card.append(el('div', { class: 'qbody' },
      el('p', { class: 'question' }, ITEMS.length + ' questions in random order, one for every line of the final outline. You have ' + EXAM_MIN + ' minutes; the clock starts when you begin.'),
      el('p', { class: 'prompt' }, 'Each answer is checked as you go. At the end you get a breakdown by outline line and can drill the ones you missed. Results also count toward your stats.'),
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'primary', onclick: startExam }, 'Take the Quiz')),
    ));
  }

  // ------------------------------------------------------------ answer parsing

  // Possible values for a register answer. Hex is the default; a trailing d
  // means decimal, but "846d" is also valid hex, so both readings are returned.
  function parseRegAnswer(text, size) {
    let s = text.trim().replace(/[\s_]/g, '');
    if (!s) return [];
    let neg = false;
    if (s[0] === '-') { neg = true; s = s.slice(1); }
    const vals = [];
    if (/^\d+d$/i.test(s)) vals.push(BigInt(s.slice(0, -1)));
    if (/^0x[0-9a-f]+$/i.test(s)) vals.push(BigInt(s));
    else if (/^[0-9a-f]+h?$/i.test(s)) vals.push(BigInt('0x' + s.replace(/h$/i, '')));
    return vals.map((v) => (neg ? -v : v) & X86.MASK[size]);
  }

  // A number typed in a given base, or null.
  function parseBase(text, base) {
    let s = text.trim().replace(/[\s_,]/g, '');
    if (!s) return null;
    let neg = false;
    if (base === 10 && /^[+-]/.test(s)) { neg = s[0] === '-'; s = s.slice(1); }
    if (base === 16) s = s.replace(/^0x/i, '').replace(/h$/i, '');
    if (base === 2) s = s.replace(/^0b/i, '').replace(/b$/i, '');
    if (base === 10) s = s.replace(/d$/i, '');
    const ok = { 2: /^[01]+$/, 10: /^\d+$/, 16: /^[0-9a-f]+$/i }[base].test(s);
    if (!ok) return null;
    const v = BigInt((base === 16 ? '0x' : base === 2 ? '0b' : '') + s);
    return neg ? -v : v;
  }

  function showBase(v, base, digits) {
    if (base === 10) return v.toString();
    let s = (v < 0n ? -v : v).toString(base).toUpperCase();
    if (digits) s = s.padStart(digits, '0');
    if (base === 2) return s.replace(/\B(?=(\d{4})+$)/g, ' ');
    return s + 'h';
  }

  function parseReal(text) {
    const s = text.trim().replace(/\s/g, '');
    if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return null;
    return Number(s);
  }

  const sameReal = (a, b) => a !== null && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
  const squash = (s) => s.toLowerCase().replace(/\s+/g, '');
  const canonBits = (s) => squash(s).replace(/^0?\./, '').replace(/0+$/, '') || '0';

  // ------------------------------------------------------------ shared widgets

  // A 0/1 toggle. Returns { node, check(want) }.
  function bitToggle(name) {
    let chosen = null;
    const b0 = el('button', { type: 'button', class: 'bit' }, '0');
    const b1 = el('button', { type: 'button', class: 'bit' }, '1');
    const choose = (v) => {
      chosen = v;
      b0.classList.toggle('on', v === 0);
      b1.classList.toggle('on', v === 1);
    };
    b0.addEventListener('click', () => choose(0));
    b1.addEventListener('click', () => choose(1));
    const node = el('span', { class: 'flag' }, el('span', { class: 'fname' }, name), b0, b1);
    return {
      node,
      check(want) {
        const ok = chosen === want;
        node.classList.add(ok ? 'ok' : 'bad');
        (want ? b1 : b0).classList.add('right');
        b0.disabled = b1.disabled = true;
        return ok;
      },
    };
  }

  // Pills for picking one option. Returns { node, check(wantIndex) }.
  function pills(options) {
    let chosen = null;
    const bs = options.map((o, i) => {
      const b = el('button', { type: 'button', class: 'pill' }, o);
      b.addEventListener('click', () => {
        chosen = i;
        bs.forEach((x, j) => x.classList.toggle('on', j === i));
      });
      return b;
    });
    return {
      node: el('div', { class: 'jump' }, bs),
      check(want) {
        const ok = chosen === want;
        bs[want].classList.add('right');
        if (chosen !== null && !ok) bs[chosen].classList.add('wrong');
        bs.forEach((b) => { b.disabled = true; });
        return ok;
      },
    };
  }

  function textInput(label, placeholder, width) {
    const input = el('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder, 'aria-label': label });
    if (width) input.style.width = width;
    const fb = el('span', { class: 'fb' });
    return { input, fb, node: el('label', { class: 'reg' }, el('span', { class: 'rname' }, label + ' ='), input, fb) };
  }

  function mark(input, fb, ok, correction) {
    input.classList.toggle('ok', ok);
    input.classList.toggle('bad', !ok);
    input.disabled = true;
    fb.textContent = ok ? '' : correction;
  }

  // ------------------------------------------------------------ trace card

  const STACK_OPS = /^(push|pop|pushad|popad|call|ret|enter|leave)$/;

  function renderTrace(cur) {
    const { topic, q, res } = cur;
    const marks = {};
    q.asks.forEach((a) => { marks[a.line] = a.mark; });

    const code = el('div', { class: 'code' });
    if (q.data && q.data.length) {
      code.append(el('div', { class: 'dir' }, '.data'));
      q.data.forEach((l) => code.append(el('div', { class: 'line' }, el('span', { class: 'src' }, l))));
      code.append(el('div', { class: 'dir' }, '.code'));
    }
    q.code.forEach((l, i) => {
      const p = X86.parseLine(l);
      const isLabel = /^\w+:\s*$/.test(l) || p.proc || p.op === 'endp';
      code.append(el('div', { class: 'line' + (isLabel ? ' label' : '') },
        el('span', { class: 'src' }, l),
        marks[i] ? el('span', { class: 'mark' }, '; (' + marks[i] + ')') : null));
    });

    const fields = [];
    const asks = q.asks.map((a) => {
      const snap = res.steps[a.line];
      const row = el('div', { class: 'ask' }, el('span', { class: 'askmark' }, '(' + a.mark + ')'));
      const body = el('div', { class: 'askbody' });
      row.append(body);
      (a.regs || []).forEach((name) => {
        const want = X86.regValue(snap, name);
        const t = textInput(name, 'hex');
        body.append(t.node);
        fields.push({ check: () => {
          const ok = parseRegAnswer(t.input.value, want.size).includes(want.value);
          mark(t.input, t.fb, ok, hexText(want.value, want.size));
          return ok;
        } });
      });
      (a.fpu || []).forEach((i) => {
        const want = i < snap.fpu.length ? snap.fpu[i] : null;
        const t = textInput('ST(' + i + ')', 'decimal or empty', '15ch');
        body.append(t.node);
        fields.push({ check: () => {
          const v = t.input.value.trim().toLowerCase();
          const ok = want === null ? /^(empty|e|-|none)$/.test(v) : sameReal(parseReal(v), want);
          mark(t.input, t.fb, ok, want === null ? 'empty' : X86.realText(want));
          return ok;
        } });
      });
      if (a.output) {
        const t = textInput('Console', 'what is displayed', '34ch');
        body.append(t.node);
        fields.push({ check: () => {
          const ok = squash(t.input.value) === squash(res.output);
          mark(t.input, t.fb, ok, res.output.replace(/\n/g, ' ⏎ '));
          return ok;
        } });
      }
      if (a.flags) {
        const names = a.flags === true ? ASK_FLAGS : a.flags;
        const flagRow = el('div', { class: 'flags' });
        names.forEach((f) => {
          const want = snap.flags[f];
          if (want === null) {
            flagRow.append(el('span', { class: 'flag na', title: f + ' is unknown or undefined here' }, el('span', { class: 'fname' }, f), el('span', { class: 'q' }, '?')));
            return;
          }
          const b = bitToggle(f);
          flagRow.append(b.node);
          fields.push({ check: () => b.check(want) });
        });
        body.append(flagRow);
      }
      if (a.jump) {
        const p = pills(['Jumps', 'Falls through']);
        body.append(p.node);
        fields.push({ check: () => p.check(snap.jumped ? 0 : 1) });
      }
      return row;
    });

    const notes = el('div', { class: 'notes', hidden: true });
    const showNotes = () => {
      if (!notes.hidden) return;
      notes.append(buildNotes(q));
      notes.hidden = false;
    };
    const reveals = [];
    const addReveal = (label, build) => {
      const box = el('div', { class: 'reveal', hidden: true });
      const btn = el('button', { type: 'button', class: 'ghost' }, label);
      let built = false;
      btn.addEventListener('click', () => {
        if (!built) { box.append(build()); built = true; }
        box.hidden = !box.hidden;
        btn.classList.toggle('on', !box.hidden);
        showNotes();
      });
      reveals.push({ btn, box });
    };
    addReveal('Reveal registers', () => buildRegTable(q, res, marks));
    addReveal('Reveal flags', () => buildFlagTable(q, res, marks));
    if (res.stackUsed) addReveal('Reveal stack', () => buildStackTable(q, res, marks));
    if (res.fpuUsed) addReveal('Reveal FPU', () => buildFpuTable(q, res, marks));
    if (res.usedOutput) addReveal('Reveal output', () => el('pre', { class: 'out' }, res.output || '(nothing)'));

    const verdict = el('p', { class: 'verdict' });
    const checkBtn = el('button', { type: 'button', class: 'primary', onclick: () => cur.check() }, 'Check');
    cur.check = () => {
      if (cur.checked) return;
      cur.checked = true;
      const ok = fields.map((f) => f.check()).every(Boolean);
      record(cur.o, ok);
      verdict.textContent = ok ? 'All correct' : 'Not quite. Corrections are shown next to each answer.';
      verdict.className = 'verdict ' + (ok ? 'ok' : 'bad');
      checkBtn.disabled = true;
      showNotes();
    };

    const usesStack = res.stackUsed || q.code.some((l) => STACK_OPS.test(X86.parseLine(l).op || '') || X86.parseLine(l).proc);
    const prompt = [];
    const kinds = [];
    if (q.asks.some((a) => a.regs && a.regs.length)) kinds.push('the registers in hex (add a trailing d for decimal)');
    if (q.asks.some((a) => a.flags)) kinds.push('the flags');
    if (q.asks.some((a) => a.fpu)) kinds.push('the FPU stack in decimal (type "empty" for an empty register)');
    if (q.asks.some((a) => a.jump)) kinds.push('whether the jump is taken');
    if (q.asks.some((a) => a.output)) kinds.push('everything displayed (spaces and line breaks are ignored)');
    prompt.push('Trace the code. For each marked line, give ' + kinds.join(', ') + ', right after the line runs.');
    if (q.asks.some((a) => a.line !== undefined && q.code[a.line] && /^\s*(\w+:\s*)?(loop|j\w+)\b/i.test(q.code[a.line]) && !a.jump)) {
      prompt.push('A mark on a loop line means the state after the loop has finished.');
    }
    if (usesStack) prompt.push('Assume ESP = 00001000h and EBP = 00001010h before the first line.');
    if (q.data && q.data.length && !q.note && !usesStack) prompt.push('Variables start at 00404000h.');
    if (q.note) prompt.push(q.note);

    return [
      el('div', { class: 'tag' }, itemTag(cur.o, topic.name + ' · ' + topic.sec)),
      el('p', { class: 'prompt' }, prompt.join(' ')),
      code,
      el('div', { class: 'asks' }, asks),
      el('div', { class: 'actions' }, checkBtn, el('button', { type: 'button', class: 'ghost', onclick: next }, 'Next'), verdict),
      el('div', { class: 'reveals' }, reveals.map((r) => r.btn)),
      reveals.map((r) => r.box),
      notes,
    ];
  }

  function stepRows(q, res, marks, cells) {
    const rows = [];
    let prev = null;
    q.code.forEach((line, i) => {
      const op = X86.parseLine(line).op;
      if (!op || op === 'exit' || op === 'endp') return;
      const snap = res.steps[i];
      const tr = el('tr', { class: snap ? '' : 'skipped' },
        el('td', { class: 'mk' }, marks[i] ? '(' + marks[i] + ')' : ''),
        el('td', { class: 'src' }, line));
      if (!snap) {
        tr.append(el('td', { class: 'note', colspan: 99 }, 'not executed'));
      } else {
        cells(snap, prev).forEach((c) => tr.append(c));
        prev = snap;
      }
      rows.push(tr);
    });
    return rows;
  }

  const lastRun = 'Each row shows the state after the last time that line ran.';

  function buildRegTable(q, res, marks) {
    const fams = res.families;
    const mems = res.written;
    const head = el('tr', {}, el('th', {}), el('th', {}, 'after'),
      fams.map((f) => el('th', {}, f.name)), mems.map((m) => el('th', {}, m)));
    const text = (snap, f) => X86.familyText(snap, f.fam, f.width, res.vars);
    const memText = (snap, m) => snap.mem[m].map((v) => v.toString(16).toUpperCase().padStart(res.vars[m].type * 2, '0')).join(' ');
    const rows = stepRows(q, res, marks, (snap, prev) => [
      ...fams.map((f) => {
        const t = text(snap, f);
        return el('td', { class: 'val' + (prev && text(prev, f) !== t ? ' chg' : '') }, t);
      }),
      ...mems.map((m) => {
        const t = memText(snap, m);
        return el('td', { class: 'val' + (prev && memText(prev, m) !== t ? ' chg' : '') }, t);
      }),
    ]);
    return el('div', { class: 'tablewrap' },
      el('table', {}, el('thead', {}, head), el('tbody', {}, rows)),
      el('p', { class: 'legend' }, '? = never set in this snippet. Bold = changed by that line. Values are hex. ' + lastRun));
  }

  function buildFlagTable(q, res, marks) {
    const head = el('tr', {}, el('th', {}), el('th', {}, 'after'), X86.FLAGS.map((f) => el('th', {}, f)));
    const rows = stepRows(q, res, marks, (snap, prev) => X86.FLAGS.map((f) => {
      const v = snap.flags[f];
      const t = v === null ? '?' : String(v);
      const was = prev ? (prev.flags[f] === null ? '?' : String(prev.flags[f])) : null;
      return el('td', { class: 'val' + (v === null ? ' unk' : '') + (was !== null && was !== t ? ' chg' : '') }, t);
    }));
    return el('div', { class: 'tablewrap' },
      el('table', {}, el('thead', {}, head), el('tbody', {}, rows)),
      el('p', { class: 'legend' }, '? = unknown (never set) or undefined after that instruction. Bold = changed by that line. ' + lastRun));
  }

  function buildStackTable(q, res, marks) {
    const head = el('tr', {}, el('th', {}), el('th', {}, 'after'), el('th', {}, 'ESP'), el('th', {}, 'stack, from [ESP] upward'));
    const text = (snap) => snap.stack.map((s) => (s.value === null ? '????????' : s.ret ? 'ret addr' : s.value.toString(16).toUpperCase().padStart(8, '0'))).join('  ');
    const rows = stepRows(q, res, marks, (snap, prev) => {
      const sp = X86.regValue(snap, 'ESP').text;
      const t = text(snap);
      return [
        el('td', { class: 'val' + (prev && X86.regValue(prev, 'ESP').text !== sp ? ' chg' : '') }, sp),
        el('td', { class: 'val' + (prev && text(prev) !== t ? ' chg' : '') }, t || '(empty)'),
      ];
    });
    return el('div', { class: 'tablewrap' },
      el('table', {}, el('thead', {}, head), el('tbody', {}, rows)),
      el('p', { class: 'legend' }, 'Doublewords between ESP and the starting ESP (00001000h), top of stack first. "ret addr" is a return address pushed by CALL. ???????? = a saved register whose value was never set. ' + lastRun));
  }

  function buildFpuTable(q, res, marks) {
    const head = el('tr', {}, el('th', {}), el('th', {}, 'after'), [0, 1, 2, 3].map((i) => el('th', {}, 'ST(' + i + ')')));
    const rows = stepRows(q, res, marks, (snap, prev) => [0, 1, 2, 3].map((i) => {
      const t = i < snap.fpu.length ? X86.realText(snap.fpu[i]) : '';
      const was = prev ? (i < prev.fpu.length ? X86.realText(prev.fpu[i]) : '') : t;
      return el('td', { class: 'val' + (was !== t ? ' chg' : '') }, t);
    }));
    return el('div', { class: 'tablewrap' },
      el('table', {}, el('thead', {}, head), el('tbody', {}, rows)),
      el('p', { class: 'legend' }, 'Blank = empty register. Bold = changed by that line. ' + lastRun));
  }

  const FPU_RULE = 'FPU stack: loads push onto ST(0); a P suffix pops. No-operand FADD/FSUB/FMUL/FDIV compute ST(1) op ST(0), pop, and leave the result in ST(0). A memory operand works on ST(0). R versions (FSUBR, FDIVR) swap the operands.';
  const RULES = {
    mov: 'MOV changes no flags. Writing AL, AH, or AX leaves the rest of EAX unchanged.',
    movzx: 'MOVZX fills the upper bits with 0. No flags.',
    movsx: 'MOVSX copies the source sign bit into the upper bits. No flags.',
    xchg: 'XCHG swaps its operands. No flags.',
    add: 'ADD: CF = carry out of the MSB. OF = 1 when two same-sign operands give a result of the other sign.',
    sub: 'SUB: CF = borrow (destination < source as unsigned). OF = 1 when the operand signs differ and the result sign differs from the destination.',
    cmp: 'CMP sets the flags exactly like SUB but leaves the destination alone.',
    inc: 'INC and DEC never change CF.',
    dec: 'INC and DEC never change CF.',
    neg: 'NEG: CF = 1 unless the operand was 0. OF = 1 only when negating the most negative value.',
    and: 'AND, OR, XOR, TEST always clear CF and OF; SF, ZF, PF come from the result.',
    or: 'AND, OR, XOR, TEST always clear CF and OF; SF, ZF, PF come from the result.',
    xor: 'AND, OR, XOR, TEST always clear CF and OF; SF, ZF, PF come from the result.',
    test: 'TEST is an AND that only sets the flags: ZF = 1 when no tested bit is 1. CF = OF = 0.',
    not: 'NOT inverts every bit and changes no flags.',
    shl: 'SHL/SAL: 0 enters at the bottom, CF = last bit out the top. OF (count 1 only) = 1 if the sign bit changed.',
    sal: 'SHL/SAL: 0 enters at the bottom, CF = last bit out the top. OF (count 1 only) = 1 if the sign bit changed.',
    shr: 'SHR: 0 enters at the top, CF = last bit out the bottom. OF (count 1 only) = the original MSB.',
    sar: 'SAR: the sign bit is copied in at the top, CF = last bit out the bottom. OF = 0 for count 1.',
    rol: 'ROL/ROR: bits wrap around; CF gets a copy of the bit that wrapped. Only CF and OF change (OF only for count 1).',
    ror: 'ROL/ROR: bits wrap around; CF gets a copy of the bit that wrapped. Only CF and OF change (OF only for count 1).',
    rcl: 'RCL/RCR rotate through CF as if it were an extra bit. Only CF and OF change.',
    rcr: 'RCL/RCR rotate through CF as if it were an extra bit. Only CF and OF change.',
    shld: 'SHLD/SHRD shift the destination and fill the opened bits from the source. The source does not change.',
    shrd: 'SHLD/SHRD shift the destination and fill the opened bits from the source. The source does not change.',
    mul: 'MUL: AL/AX/EAX times the operand into AX, DX:AX, or EDX:EAX. CF = OF = 1 if the upper half is not 0. SF, ZF, AF, PF undefined.',
    imul: 'IMUL: CF = OF = 1 if the product does not fit (upper half is not just the sign extension of the lower). SF, ZF, AF, PF undefined.',
    div: 'DIV: quotient in AL/AX/EAX, remainder in AH/DX/EDX. All flags undefined.',
    idiv: 'IDIV truncates toward 0 and the remainder takes the sign of the dividend. All flags undefined.',
    cbw: 'CBW, CWD, CDQ copy the sign bit into the upper half (AH, DX, EDX). No flags.',
    cwd: 'CBW, CWD, CDQ copy the sign bit into the upper half (AH, DX, EDX). No flags.',
    cdq: 'CBW, CWD, CDQ copy the sign bit into the upper half (AH, DX, EDX). No flags.',
    adc: 'ADC adds the source plus CF.',
    sbb: 'SBB subtracts the source and CF.',
    stc: 'STC sets CF, CLC clears it. No other flags change.',
    clc: 'STC sets CF, CLC clears it. No other flags change.',
    jecxz: 'JECXZ jumps when ECX = 0 and ignores the flags.',
    jmp: 'JMP always jumps and changes no flags.',
    loop: 'LOOP: ECX = ECX - 1, then jump if ECX is not 0. No flags change.',
    push: 'PUSH: ESP -= 4 (2 for a 16-bit operand), then store at [ESP]. An immediate is pushed as a doubleword.',
    pop: 'POP: load from [ESP], then ESP += 4 (2 for a 16-bit operand).',
    pushad: 'PUSHAD pushes EAX, ECX, EDX, EBX, ESP (its value before PUSHAD), EBP, ESI, EDI: 32 bytes. POPAD pops them back in reverse and skips ESP.',
    popad: 'PUSHAD pushes EAX, ECX, EDX, EBX, ESP (its value before PUSHAD), EBP, ESI, EDI: 32 bytes. POPAD pops them back in reverse and skips ESP.',
    call: 'CALL pushes the return address (ESP -= 4) and jumps to the procedure.',
    ret: 'RET pops the return address into EIP. RET n then adds n to ESP to remove the arguments.',
    proc: 'PROC USES r1 r2 pushes those registers when the procedure starts and pops them in reverse just before RET.',
    lea: 'LEA puts the address of its memory operand into the register. It does not read memory.',
    leave: 'LEAVE = mov esp,ebp then pop ebp.',
    enter: 'ENTER n,0 = push ebp, mov ebp,esp, sub esp,n.',
    daa: 'DAA: if the low digit of AL > 9 or AF = 1, add 6; if AL was > 99h or CF = 1, add 60h and set CF.',
    das: 'DAS: if the low digit of AL > 9 or AF = 1, subtract 6; if AL was > 99h or CF = 1, subtract 60h and set CF.',
    aaa: 'AAA: if the low digit of AL > 9 or AF = 1, add 6 to AL, add 1 to AH, and set CF = AF = 1. Then clear the high half of AL.',
    aas: 'AAS: if the low digit of AL > 9 or AF = 1, subtract 6 from AL, subtract 1 from AH, and set CF = AF = 1. Then clear the high half of AL.',
    aam: 'AAM: AH = AL / 10, AL = AL MOD 10.',
    aad: 'AAD: AL = AH × 10 + AL, AH = 0 (so DIV can follow).',
    fistp: 'FIST/FISTP round with the current mode: round to nearest, ties to even.',
    fist: 'FIST/FISTP round with the current mode: round to nearest, ties to even.',
    fcomi: 'FCOMI compares ST(0) with ST(i): ST(0) > ST(i): ZF = CF = 0; less: CF = 1; equal: ZF = 1. Use JA/JB/JE.',
    fxch: 'FXCH swaps ST(0) with ST(i) (ST(1) with no operand).',
    fchs: 'FCHS flips the sign of ST(0); FABS clears it.',
    fabs: 'FCHS flips the sign of ST(0); FABS clears it.',
  };
  const JUMP_RULE = 'Unsigned: JA (CF=0 and ZF=0), JAE (CF=0), JB (CF=1), JBE (CF=1 or ZF=1). Signed: JG (ZF=0 and SF=OF), JGE (SF=OF), JL (SF≠OF), JLE (ZF=1 or SF≠OF).';
  const IRVINE_RULE = 'WriteInt: signed decimal with + or -. WriteDec: unsigned decimal. WriteHex: 8 hex digits. WriteBin: 32 bits in groups of 4. WriteChar: AL. WriteString: the null-terminated string at EDX. Crlf: new line.';

  function buildNotes(q) {
    const seen = new Set();
    q.code.forEach((l) => {
      const p = X86.parseLine(l);
      const op = p.op;
      if (!op) return;
      if (op === 'call' && X86.IRVINE.has(p.args[0])) seen.add(IRVINE_RULE);
      else if (RULES[op]) seen.add(RULES[op]);
      else if (/^j/.test(op)) seen.add(JUMP_RULE);
      if (/^f(add|sub|mul|div|ld|st|ild|iadd|isub|imul)/.test(op)) seen.add(FPU_RULE);
    });
    if (q.code.some((l) => /\bPTR\b|\[|OFFSET|TYPE|LENGTHOF|SIZEOF/i.test(l))) {
      seen.add('Memory is little-endian: the lowest byte sits at the lowest address. var+n means n bytes, not n elements.');
    }
    return el('div', {}, el('h3', {}, 'Rules in play'), el('ul', {}, [...seen].map((r) => el('li', {}, r))));
  }

  // ------------------------------------------------------------ calc card

  function renderCalc(cur) {
    const q = cur.q;
    const fields = q.fields.map((f) => {
      if (f.kind === 'num') {
        const ph = { 2: 'binary', 10: 'decimal', 16: 'hex' }[f.base];
        const t = textInput(f.label, ph, f.base === 2 ? '24ch' : '14ch');
        return { node: t.node, check: () => {
          const ok = parseBase(t.input.value, f.base) === f.value;
          mark(t.input, t.fb, ok, showBase(f.value, f.base, f.digits));
          return ok;
        } };
      }
      if (f.kind === 'real') {
        const t = textInput(f.label, 'decimal', '14ch');
        return { node: t.node, check: () => {
          const ok = sameReal(parseReal(t.input.value), f.value);
          mark(t.input, t.fb, ok, String(f.value));
          return ok;
        } };
      }
      if (f.kind === 'text') {
        const t = textInput(f.label, 'answer', '22ch');
        return { node: t.node, check: () => {
          const canon = f.canon === 'bits' ? canonBits : squash;
          const ok = f.answers.some((a) => canon(a) === canon(t.input.value));
          mark(t.input, t.fb, ok, f.show);
          return ok;
        } };
      }
      if (f.kind === 'bit') {
        const b = bitToggle(f.label);
        return { node: b.node, check: () => b.check(f.value), inline: true };
      }
      const p = pills(f.options);
      return { node: el('div', { class: 'calcchoice' }, el('span', { class: 'rname' }, f.label + ':'), p.node), check: () => p.check(f.answer) };
    });

    const explain = el('div', { class: 'notes', hidden: true }, el('h3', {}, 'How'), el('ul', {}, q.explain.map((e) => el('li', {}, e))));
    const verdict = el('p', { class: 'verdict' });
    const checkBtn = el('button', { type: 'button', class: 'primary', onclick: () => cur.check() }, 'Check');
    cur.check = () => {
      if (cur.checked) return;
      cur.checked = true;
      const ok = fields.map((f) => f.check()).every(Boolean);
      record(cur.o, ok);
      verdict.textContent = ok ? 'Correct' : 'Not quite. Corrections are shown next to each answer.';
      verdict.className = 'verdict ' + (ok ? 'ok' : 'bad');
      checkBtn.disabled = true;
      explain.hidden = false;
    };
    const bits = fields.filter((f) => f.inline);
    const others = fields.filter((f) => !f.inline);
    return [
      el('div', { class: 'tag' }, itemTag(cur.o, cur.topic.name + ' · ' + cur.topic.sec)),
      el('p', { class: 'question', html: rich(q.prompt) }),
      q.code ? el('div', { class: 'code' }, q.code.map((l) => el('div', { class: 'line' }, el('span', { class: 'src' }, l)))) : null,
      el('div', { class: 'calcfields' }, others.map((f) => f.node), bits.length ? el('div', { class: 'flags' }, bits.map((f) => f.node)) : null),
      el('div', { class: 'actions' }, checkBtn, el('button', { type: 'button', class: 'ghost', onclick: next }, 'Next'), verdict),
      explain,
    ];
  }

  // ------------------------------------------------------------ concept card

  const normalize = (s) => s.toLowerCase().replace(/\s+/g, '');

  function renderConcept(cur) {
    const q = cur.item;
    const why = el('p', { class: 'why', hidden: true });
    const verdict = el('p', { class: 'verdict' });
    const finish = (ok, correctText) => {
      cur.checked = true;
      record(cur.o, ok);
      if (!ok && state.queues[cur.o]) state.queues[cur.o].splice(Math.min(3, state.queues[cur.o].length), 0, q.id);
      verdict.className = 'verdict ' + (ok ? 'ok' : 'bad');
      verdict.innerHTML = ok ? 'Correct' : 'Answer: ' + rich(correctText);
      if (q.why) {
        why.innerHTML = rich(q.why);
        why.hidden = false;
      }
    };

    let body;
    if (q.type === 'mc' || q.type === 'tf') {
      const options = q.type === 'tf'
        ? [{ text: 'True', ok: q.answer === true }, { text: 'False', ok: q.answer === false }]
        : shuffle(q.choices.map((c, i) => ({ text: c, ok: i === 0 })));
      const buttons = options.map((o) => el('button', { type: 'button', class: 'choice', html: rich(o.text) }));
      buttons.forEach((b, i) => b.addEventListener('click', () => {
        if (cur.checked) return;
        buttons.forEach((x, j) => {
          x.disabled = true;
          if (options[j].ok) x.classList.add('right');
        });
        b.classList.add('picked');
        if (!options[i].ok) b.classList.add('wrong');
        finish(options[i].ok, options.find((o) => o.ok).text);
      }));
      body = el('div', { class: q.type === 'tf' ? 'choices tf' : 'choices' }, buttons);
      cur.check = () => {};
    } else {
      const input = el('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: 'your answer', 'aria-label': 'answer' });
      const go = el('button', { type: 'button', class: 'primary' }, 'Check');
      cur.check = () => {
        if (cur.checked || !input.value.trim()) return;
        const ok = q.answer.some((a) => normalize(a) === normalize(input.value));
        input.classList.add(ok ? 'ok' : 'bad');
        input.disabled = true;
        go.disabled = true;
        finish(ok, q.answer[0]);
      };
      go.addEventListener('click', () => cur.check());
      body = el('div', { class: 'fill' }, input, go);
    }

    const kind = { mc: 'Multiple choice', tf: 'True or false', fill: 'Fill in the blank' }[q.type];
    return [
      el('div', { class: 'tag' }, itemTag(cur.o, 'Sec ' + q.sec + ' · ' + kind)),
      el('p', { class: 'question', html: rich(q.q) }),
      body,
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'ghost', onclick: next }, 'Next'), verdict),
      why,
    ];
  }

  // ------------------------------------------------------------ outline panel

  function renderStats() {
    const panel = $('#stats');
    panel.innerHTML = '';
    const tot = Object.values(state.stats).reduce((a, x) => ({ right: a.right + x.right, total: a.total + x.total }), { right: 0, total: 0 });
    $('#gradesTotal').innerHTML = '<b>Overall</b> ' + (tot.total ? tot.right + ' / ' + tot.total + ' (' + Math.round((100 * tot.right) / tot.total) + '%)' : 'no answers yet');
    const pct = (s) => (s && s.total ? Math.round((100 * s.right) / s.total) + '%' : '');
    const bar = (s) => el('span', { class: 'bar' }, el('span', { style: 'width:' + (s && s.total ? (100 * s.right) / s.total : 0) + '%' }));
    const rows = GROUPS.map((g) => [
      el('tr', { class: 'grouprow' }, el('td', { colspan: 6 }, g.name)),
      g.items.map((it) => {
        const s = state.stats['o:' + it.id];
        const box = el('input', { type: 'checkbox', checked: !state.disabled.has(it.id) });
        box.addEventListener('change', () => {
          if (box.checked) state.disabled.delete(it.id);
          else state.disabled.add(it.id);
          save();
        });
        const focused = state.focus.has(it.id);
        const only = el('button', { type: 'button', class: 'ghost small' + (focused ? ' on' : ''), title: 'Drill only this item (click more to add)' }, focused ? 'focused' : 'focus');
        only.addEventListener('click', () => {
          if (state.focus.has(it.id)) state.focus.delete(it.id);
          else state.focus.add(it.id);
          save();
          syncControls();
          renderStats();
          if (!state.exam) next();
        });
        const counts = conceptsFor(it.id).length + ' concept' + (tracesFor(it.id).length + calcsFor(it.id).length ? ' + generated' : '');
        return el('tr', { class: !state.focus.size && state.disabled.has(it.id) ? 'off' : state.focus.size && !focused ? 'off' : '' },
          el('td', {}, el('label', { class: 'topic' }, box, ' ', it.name)),
          el('td', { class: 'sec', title: counts }, it.sec),
          el('td', { class: 'num' }, s ? s.right + '/' + s.total : ''),
          el('td', {}, bar(s)),
          el('td', { class: 'num' }, pct(s)),
          el('td', {}, only));
      }),
    ]);
    const reset = el('button', { type: 'button', class: 'ghost small' }, 'Reset stats');
    reset.addEventListener('click', () => {
      if (!window.confirm('Reset all stats?')) return;
      state.stats = {};
      save();
      renderStats();
    });
    const all = el('button', { type: 'button', class: 'ghost small' }, 'Check all');
    all.addEventListener('click', () => {
      state.disabled.clear();
      save();
      renderStats();
    });
    panel.append(
      el('div', { class: 'panelhead' }, el('h2', {}, 'Final outline'), el('div', { class: 'panelbtns' }, all, reset)),
      el('p', { class: 'legend' }, 'Unchecked lines are skipped. "focus" drills only the focused lines. Lines you miss more come up more often. Hover a section number to see what kind of questions it has.'),
      el('table', { class: 'stats' }, el('tbody', {}, rows)));
  }

  // ------------------------------------------------------------ main render

  function render() {
    const card = $('#card');
    card.innerHTML = '';
    const cur = state.current;
    if (!cur) {
      card.append(el('div', { class: 'qbody' }, el('p', { class: 'empty' }, 'Nothing to show. Check at least one outline line, or clear the focus.')));
      return;
    }
    const [tag, ...parts] = (cur.kind === 'trace' ? renderTrace(cur) : cur.kind === 'calc' ? renderCalc(cur) : renderConcept(cur)).flat();
    const n = state.exam ? state.exam.index + 1 : state.session.total + 1;
    card.append(
      el('div', { class: 'qhead' },
        el('span', { class: 'qnum' }, 'Question ' + n),
        el('span', { class: 'qtopic' }, tag.textContent),
        el('span', { class: 'qpts' }, (cur.kind === 'trace' ? 3 : cur.kind === 'calc' ? 2 : 1) + ' pts')),
      el('div', { class: 'qbody' }, parts));
    const first = card.querySelector('input:not([disabled])');
    if (first) first.focus({ preventScroll: true });
  }

  function syncControls() {
    document.querySelectorAll('#mode button').forEach((b) => b.classList.toggle('on', b.dataset.mode === state.mode));
    document.querySelectorAll('#kind button').forEach((b) => b.classList.toggle('on', b.dataset.kind === state.kind));
    $('#kind').hidden = state.mode === 'exam';
    if (!$('#courseView').hidden) $('#crumbLast').textContent = state.mode === 'exam' ? 'Final Mock Exam' : 'Final Drill';
    $('#pageTitle').textContent = state.mode === 'exam' ? 'Final Mock Exam' : 'Final Exam Drill';
    $('#metaCount').textContent = state.mode === 'exam' ? String(ITEMS.length) : 'unlimited';
    $('#metaTime').textContent = state.mode === 'exam' ? EXAM_MIN + ' minutes' : 'none';
    const chip = $('#focusChip');
    chip.hidden = !state.focus.size || state.mode === 'exam';
    chip.firstChild.textContent = 'Focus: ' + (state.focus.size === 1 ? BY_ID[[...state.focus][0]].name : state.focus.size + ' lines') + ' ';
    updateScore();
  }

  function setMode(mode) {
    state.mode = mode;
    state.exam = null;
    stopClock();
    save();
    syncControls();
    if (mode === 'exam') renderExamIntro();
    else next();
  }

  document.querySelectorAll('#mode button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

  document.querySelectorAll('#kind button').forEach((b) => b.addEventListener('click', () => {
    state.kind = b.dataset.kind;
    save();
    syncControls();
    next();
  }));

  $('#focusClear').addEventListener('click', () => {
    state.focus.clear();
    save();
    syncControls();
    next();
  });

  // ------------------------------------------------------------ views and theme

  // Course (the quiz) and Grades (the outline with stats) are separate pages,
  // chosen by the URL hash so links, Back, and reloads keep the page.
  const viewFromHash = () => (location.hash === '#grades' ? 'grades' : 'course');

  function showView(view) {
    const grades = view === 'grades';
    $('#courseView').hidden = grades;
    $('#gradesView').hidden = !grades;
    document.querySelectorAll('[data-view]').forEach((a) => {
      const on = a.dataset.view === view;
      if (a.classList.contains('gn-item')) {
        if (on) a.setAttribute('aria-current', 'page');
        else a.removeAttribute('aria-current');
      } else {
        a.classList.toggle('active', on);
      }
    });
    $('#crumbMid').hidden = grades;
    $('#crumbSep').hidden = grades;
    $('#crumbLast').textContent = grades ? 'Grades' : state.mode === 'exam' ? 'Final Mock Exam' : 'Final Drill';
    if (grades) renderStats();
  }

  window.addEventListener('hashchange', () => showView(viewFromHash()));

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    const dark = theme === 'dark';
    const btn = $('#themeBtn');
    btn.setAttribute('aria-pressed', String(dark));
    btn.querySelector('.ico').textContent = dark ? '\u2600' : '\u263E';
    btn.querySelector('.lbl').textContent = dark ? 'Day mode' : 'Night mode';
  }

  $('#themeBtn').addEventListener('click', () => {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(theme);
    try {
      localStorage.setItem('x86theme', theme);
    } catch (e) { /* storage blocked: the choice lasts for this page only */ }
  });

  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

  // Cheat sheet: the floating CS button slides the PDF in from the right.
  let csOpen = false;
  function showSheet(open) {
    csOpen = open;
    const panel = $('#csPanel');
    if (open && !$('#csFrame').src) $('#csFrame').src = 'cheatsheet.pdf#view=FitH&navpanes=0';
    document.body.classList.toggle('cs-open', open);
    $('#csBtn').setAttribute('aria-pressed', String(open));
    if (open) panel.removeAttribute('inert');
    else {
      panel.setAttribute('inert', '');
      $('#csBtn').focus();
    }
  }
  $('#csBtn').addEventListener('click', () => showSheet(!csOpen));
  $('#csClose').addEventListener('click', () => showSheet(false));

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && csOpen) return showSheet(false);
    if (e.target.closest && e.target.closest('#csBtn, #csPanel')) return;
    if (e.key !== 'Enter' || $('#courseView').hidden) return;
    const cur = state.current;
    if (!cur || (e.target.tagName === 'BUTTON' && !cur.checked)) return;
    e.preventDefault();
    if (cur.checked) next();
    else cur.check();
  });

  // For automated UI checks (test/ui-check.js): the question on screen.
  window.DrillDebug = { current: () => state.current };

  persist.load().then((saved) => {
    restore(saved);
    setStatus(persist.remote ? 'saved' : 'local');
    syncControls();
    next();
    showView(viewFromHash());
  });
})();
