// The offline tooling: tools/engine.js, and the invariants the archive relies
// on. Every failure asserted here actually happened during development, and
// each one was silent at the time.
const fs = require("fs");
const path = require("path");
const ENG = require("../tools/engine");

let pass = 0, fail = 0;
const eq = (l, g, w) => {
  const a = JSON.stringify(g), b = JSON.stringify(w);
  if (a === b) { pass++; console.log(`  ok   ${l}`); }
  else { fail++; console.log(`  FAIL ${l}\n       got  ${a}\n       want ${b}`); }
};
const ok = (l, cond) => eq(l, !!cond, true);

console.log("=== the extractor must skip comments, not parse them ===");
{
  /* This is the bug that broke three suites at once: an ordinary apostrophe in
     prose opened a phantom string, and the scanner swallowed code until the
     next quote. It surfaced as "unbalanced function", but a differently placed
     quote yields a function that still RUNS and quietly returns wrong answers,
     which is far worse. */
  const src = [
    "function target(x){",
    "  /* the event's pin belongs to the event it was measured for */",
    "  return x + 1;",
    "}",
    "function after(){ return 99; }"
  ].join("\n");
  const got = ENG.extractFn("target", src);
  ok("apostrophe in a block comment does not swallow the function", /return x \+ 1;/.test(got));
  ok("and does not run past the closing brace", !/after/.test(got));
  eq("the extracted function actually works", new Function("return (" + got + ")")()(1), 2);
}
{
  const src = [
    "function target(x){",
    "  // a line comment with an apostrophe: don't break",
    "  return x * 2;",
    "}"
  ].join("\n");
  ok("apostrophe in a line comment is fine", /return x \* 2;/.test(ENG.extractFn("target", src)));
}
{
  const src = 'function target(){ var s = "a } brace in a string"; return s.length; }';
  const got = ENG.extractFn("target", src);
  eq("a brace inside a string does not end the function early",
     new Function("return (" + got + ")")()(), "a } brace in a string".length);
}
{
  const src = "function target(){ /* } */ return 7; }";
  eq("a brace inside a comment does not end it either",
     new Function("return (" + ENG.extractFn("target", src) + ")")()(), 7);
}
{
  let threw = null;
  try { ENG.extractFn("nopeNotHere", "function other(){}"); } catch (e) { threw = e.message; }
  ok("a missing function throws rather than returning junk", /not found/.test(threw || ""));
}

console.log("\n=== the extractor reads the real app ===");
{
  const src = ENG.appSource();
  ["siOf", "allocation", "evalMatch", "migrateCourse"].forEach(n =>
    ok(n + " extracts and parses", (() => {
      try { new Function("return (" + ENG.extractFn(n, src) + ")"); return true; }
      catch (e) { return false; }
    })()));
  eq("SI reads as 18 numbers", ENG.constArray("SI", src).length, 18);
  eq("PAR sums to 72", ENG.constArray("PAR", src).reduce((a, b) => a + b, 0), 72);
  eq("COURSE_V is a number", typeof ENG.constNum("COURSE_V", src), "number");
  eq("SI_PLAYED_SESSIONS is Thursday", ENG.constStrings("SI_PLAYED_SESSIONS", src), ["s1", "s2"]);
  ok("SI_PLAYED_EVENT names an event", /\S/.test(ENG.constString("SI_PLAYED_EVENT", src)));
}

console.log("\n=== the shared engine reproduces the archived result ===");
const ARCHIVE = path.join(__dirname, "..", "archive", "2026-barn-burner.json");
if (!fs.existsSync(ARCHIVE)) {
  console.log("  (archive missing - skipping)");
} else {
  const S = ENG.loadState(ARCHIVE);
  const E = ENG.loadEngine(S);
  let A = 0, B = 0, n = 0, decided = 0;
  S.sessions.forEach(s => s.matches.forEach(m => {
    const e = E.evalMatch(m, s); A += e.pts.a; B += e.pts.b; n++; if (e.done) decided++;
  }));
  eq("40 matches", n, 40);
  eq("all decided", decided, 40);
  eq("final score is 20-20", [A, B], [20, 20]);
  eq("points account for every match", A + B, n);

  console.log("\n=== the archive must carry its own stroke-index pins ===");
  /* Thursday was played under the pre-correction card. That pin lives in the
     archived state, NOT in a constant keyed on session id - a constant keyed
     that way leaked into future events. Regenerating the archive from the raw
     Firebase export drops the pin (the export stores si:false), so this guards
     against someone doing that and silently re-scoring Thursday. */
  const by = id => S.sessions.find(s => s.id === id);
  const SI = ENG.constArray("SI");
  const SI_PLAYED = ENG.constArray("SI_PLAYED");
  ok("Thu front carries a stored pin", Array.isArray(by("s1").si));
  ok("Thu back carries a stored pin", Array.isArray(by("s2").si));
  eq("the pin is the card Thursday was played under", by("s1").si, SI_PLAYED);
  eq("Friday is not pinned", by("s3").si, undefined);
  eq("Saturday is not pinned", by("s6").si, undefined);
  eq("Thursday resolves to the played card", E.siOf(by("s1")), SI_PLAYED);
  eq("Friday resolves to the live card", E.siOf(by("s3")), SI);
  ok("the two cards genuinely differ", SI[16] !== SI_PLAYED[16]);
}

console.log("\n=== normalise accepts both input shapes ===");
{
  /* A raw Firebase export nests config under `meta` and stores collections as
     {id: value} maps with an explicit `ord`, because RTDB returns keys
     unordered. A state file this tooling wrote is already flat and ordered.
     Both have to load, or the archive cannot be regenerated from itself. */
  const exportShape = {
    meta: { event: "E", course: "C", si: new Array(18).fill(1), par: new Array(18).fill(4),
            teams: { a: { name: "A" }, b: { name: "B" } }, cfgAt: 1 },
    players: { p2: { id: "p2", name: "Second", ord: 1, team: "a", ch: 5 },
               p1: { id: "p1", name: "First",  ord: 0, team: "a", ch: 5 } },
    sessions: { s2: { id: "s2", day: "Thursday", nine: "back", format: "fourball", ord: 1, matches: {} },
                s1: { id: "s1", day: "Thursday", nine: "front", format: "scramble", ord: 0,
                      matches: { mb: { id: "mb", ord: 1, aIds: [], bIds: [] },
                                 ma: { id: "ma", ord: 0, aIds: ["p1"], bIds: ["p2"] } } } },
    results: { ma: { holes: [null, "A"], scores: [null, { a: 4, b: 5 }], updatedAt: 1 } }
  };
  const S = ENG.normalise(exportShape);
  eq("players come back in ord order", S.players.map(p => p.name), ["First", "Second"]);
  eq("sessions come back in ord order", S.sessions.map(s => s.id), ["s1", "s2"]);
  eq("matches come back in ord order", S.sessions[0].matches.map(m => m.id), ["ma", "mb"]);
  eq("a sparse hole array becomes a hole map", S.results.ma.holes, { 1: "A" });
  eq("and so do scores", S.results.ma.scores, { 1: { a: 4, b: 5 } });
  eq("team name overrides apply", ENG.normalise(exportShape, { teamA: "Zed" }).teams.a.name, "Zed");

  const flat = JSON.parse(JSON.stringify(S));
  const again = ENG.normalise(flat);
  eq("a flat state file round-trips", again.players.map(p => p.name), ["First", "Second"]);
  eq("and keeps its hole maps", again.results.ma.holes, { 1: "A" });
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
