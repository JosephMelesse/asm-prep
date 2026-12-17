# x86 Final Drill

Practice for the CIS 231 final (Irvine32, 32-bit MASM), organized by the 36 lines of the final outline. The page is styled like an LMS quiz. Plain HTML, CSS, and JS with no build step, plus a small Node server that saves stats to a file.

Three kinds of questions, all in the midterm format (no code writing):

- **Trace**: generated code snippets. For marked lines, give registers, flags, the FPU stack, whether a jump is taken, or what Irvine32 prints. After checking, reveal the registers, flags, stack, and FPU stack after every line.
- **Calculations**: generated number conversions, BCD and IEEE encodings, EFLAGS bits, interrupt vectors, and the MS-DOS memory map.
- **Concepts**: a fixed bank of about 470 multiple choice, true/false, and fill-in questions keyed to textbook sections.

Modes:

- **Practice**: endless questions. Outline lines you miss come up more often. Filter by kind (All, Problems, Concepts), uncheck lines, or focus on chosen lines.
- **Mock exam**: one question for each outline line, in random order, with a breakdown at the end and a button to drill the lines you missed. It is timed: a 50-minute countdown sits in the top bar (and in the cheat-sheet panel while that is open), turns red in the last 5 minutes, and ends the exam at 0:00 with unanswered questions counted as missed.

The **Course** tab holds the quiz. The **Grades** tab is a separate page (`#grades`) with your score for each outline line, where you uncheck or focus lines. Stats per outline line, unchecked lines, and the focus are saved to `stats.json` (gitignored).

The floating **CS** button on the right edge slides in the final cheat sheet (`../cheetsheets/final.pdf`, served at `/cheatsheet.pdf`); click it again, the ×, or press Esc to close. Recompiling `final.tex` updates it.

The **Night mode** button at the top right switches to a dark theme. The choice is kept in browser storage; until you pick one, the page follows the system setting.

## Layout

- `js/x86.js`: emulator for the instruction subset (MASM syntax, known bits and undefined flags, the stack and procedures, BCD adjustment, the x87 FPU, Irvine32 output procedures)
- `js/outline.js`: the final outline; every question is tagged with one of its ids
- `js/generators.js`: trace question generators
- `js/calc.js`: calculation question generators
- `js/concepts.js`, `js/concepts-final.js`: concept bank (chapters 4, 6, 7, then the rest)
- `js/app.js`, `css/style.css`, `index.html`: UI
- `server.js`: serves the app on 127.0.0.1 and reads/writes `stats.json`

## Commands

Start the server, then open http://localhost:8231:

```
node server.js
```

`PORT=8232 node server.js` uses another port. Opening `index.html` directly also works, but stats then live only in browser storage.

Unit tests:

```
node --test test/*.test.js
```

Differential test against the real CPU. It needs the `irvine` script (JWasm, JWlink, Irvine32, Wine) on `PATH`:

```
node test/difftest.js 60
```

It assembles 60 random questions per trace topic and runs them with `DumpRegs` (and `ShowFPUStack` for FPU questions) after every instruction. It compares each register and flag the emulator considers defined, and every FPU stack entry. Add topic ids after the count to test only those.

Browser check (needs Google Chrome; `CHROME=path` overrides). It uses its own server and a throwaway stats file:

```
node test/ui-check.js 200
```

It answers 200 questions correctly and checks that each is marked correct, answers 200 wrong, opens the Grades page, flips night mode, runs a mock exam, and fails on any page error.
