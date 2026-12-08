// Run every suite in tests/ and summarise.
//
//   node tools/run-tests.js          all suites
//   node tools/run-tests.js course   only suites whose name matches
//   node tools/run-tests.js -v       stream each suite's output
//
// Exits non-zero if any suite fails or errors, so it is usable as a gate.
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const args = process.argv.slice(2);
const verbose = args.includes("-v");
const filter = args.filter(a => a !== "-v")[0];

const dir = path.join(__dirname, "..", "tests");
const suites = fs.readdirSync(dir)
  .filter(f => f.endsWith(".test.js"))
  .filter(f => !filter || f.includes(filter))
  .sort();

if (!suites.length) { console.error("no suites match " + filter); process.exit(1); }

let passed = 0, failed = 0, broken = 0;
const rows = [];

for (const f of suites) {
  let out = "", status = "ok";
  try {
    out = execFileSync(process.execPath, [path.join(dir, f)], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    /* a suite exits non-zero when assertions fail; it also exits non-zero when
       it throws. Those are different problems, so tell them apart: a suite
       that printed a tally failed its assertions, one that did not is broken. */
    out = (e.stdout || "") + (e.stderr || "");
    status = /\d+ passed, \d+ failed/.test(out) ? "fail" : "broken";
  }
  if (verbose) console.log(out);
  const m = out.match(/(\d+) passed, (\d+) failed/);
  const p = m ? +m[1] : 0, fl = m ? +m[2] : 0;
  passed += p; failed += fl;
  if (status === "broken") {
    broken++;
    const firstErr = (out.match(/^\s*(\w*Error:.*)$/m) || [, "threw before reporting"])[1];
    rows.push([f, "BROKEN", firstErr.slice(0, 60)]);
  } else {
    rows.push([f, p + " passed" + (fl ? ", " + fl + " FAILED" : ""), ""]);
  }
}

const w = Math.max.apply(null, rows.map(r => r[0].length));
console.log("");
rows.forEach(r => console.log("  " + r[0].padEnd(w + 2) + r[1].padEnd(22) + r[2]));
console.log("  " + "-".repeat(w + 2) + "----------------------");
console.log("  " + "total".padEnd(w + 2) + passed + " passed, " + failed + " failed" +
            (broken ? ", " + broken + " suite(s) broken" : ""));
console.log("");
process.exit(failed || broken ? 1 : 0);
