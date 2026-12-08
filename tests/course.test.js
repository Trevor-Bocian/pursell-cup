// Course-data migration. The stroke index that drives allocation is S.si —
// stored per phone and mirrored into Firebase — not the SI constant. Editing
// the constant alone changes nothing for anyone who has already loaded the
// board, which is exactly how a corrected card failed to reach live phones.
// Pulls the real functions and the real card out of pursell-cup.html.
const fs = require("fs");
const path = require("path");
const src = fs.readFileSync(path.join(__dirname, "..", "pursell-cup.html"), "utf8");
const ENG = require("../tools/engine");  // one comment-aware extractor, shared

const extract = (n) => ENG.extractFn(n, src);
const constArray = (n) => ENG.constArray(n, src);
const constNum = (n) => ENG.constNum(n, src);

const constStrings = (n) => ENG.constStrings(n, src);

const SI = constArray("SI"), PAR = constArray("PAR"), COURSE_V = constNum("COURSE_V");
const SI_PLAYED = constArray("SI_PLAYED");
const SI_PLAYED_SESSIONS = constStrings("SI_PLAYED_SESSIONS");
const SI_PLAYED_EVENT = ENG.constString("SI_PLAYED_EVENT", src);

// The six sessions as buildSchedule() lays them out.
const SESSIONS = ["s1","s2","s3","s4","s5","s6"];
const DAY  = { s1:"Thursday", s2:"Thursday", s3:"Friday", s4:"Friday", s5:"Saturday", s6:"Saturday" };
const NINE = { s1:"front", s2:"back", s3:"front", s4:"back", s5:"front", s6:"back" };

// migrateCourse closes over S/SI/PAR/COURSE_V/saveLocal/toast as free variables.
const runMigrate = new Function(
  "S", "SI", "PAR", "COURSE_V", "SI_PLAYED", "SI_PLAYED_SESSIONS", "SI_PLAYED_EVENT", `
  var saved = false; function saveLocal(){ saved = true; }
  var toasted = null; function toast(m){ toasted = m; }
  var setTimeout = function(fn){ fn(); };
  ${extract("migrateCourse")}
  migrateCourse();
  return { S: S, saved: saved, toasted: toasted };
`);
const migrate = S =>
  runMigrate(S, SI, PAR, COURSE_V, SI_PLAYED, SI_PLAYED_SESSIONS, SI_PLAYED_EVENT);

const merge = new Function(
  [extract("stamp"), extract("byId"), extract("newer"),
   extract("mergeResults"), extract("mergeState")].join("\n") +
  "\nreturn mergeState;")();

// ranksOf now routes through siOf, which consults SI_PLAYED_SESSIONS.
const engine = body => new Function(
  "S", "SI_PLAYED", "SI_PLAYED_SESSIONS", "SI_PLAYED_EVENT", "sess",
  extract("siOf") + "\n" + extract("holesOf") + "\n" + extract("ranksOf") + "\n" + body);
const ranksOf = (S, sess) =>
  engine("return ranksOf(sess);")(S, SI_PLAYED, SI_PLAYED_SESSIONS, SI_PLAYED_EVENT, sess);
const siOf = (S, sess) =>
  engine("return siOf(sess);")(S, SI_PLAYED, SI_PLAYED_SESSIONS, SI_PLAYED_EVENT, sess);

let pass = 0, fail = 0;
const eq = (l, g, w) => {
  const a = JSON.stringify(g), b = JSON.stringify(w);
  if (a === b) { pass++; console.log(`  ok   ${l}`); }
  else { fail++; console.log(`  FAIL ${l}\n       got  ${a}\n       want ${b}`); }
};

// The card as it shipped before the correction: 17 and 18 transposed.
const OLD_SI = [15,9,13,1,7,17,11,5,3, 14,6,2,18,4,10,12,8,16];
const base = extra => Object.assign(
  { cfgAt: 1000, players: [], sessions: [], results: {}, removed: {} }, extra);

console.log("=== a phone carrying the old card ===");
{
  const r = migrate(base({ si: OLD_SI.slice(), par: PAR.slice() }));
  eq("stored stroke index is replaced from the card", r.S.si, SI);
  eq("courseV is stamped", r.S.courseV, COURSE_V);
  eq("cfgAt advances so the correction propagates", r.S.cfgAt > 1000, true);
  eq("state is persisted", r.saved, true);
  eq("scorer is told", typeof r.toasted, "string");
}

console.log("\n=== a phone already on the current card ===");
{
  const hand = SI.slice(); hand[0] = 3; hand[2] = 15;   // a manual Setup edit
  const r = migrate(base({ si: hand, par: PAR.slice(), courseV: COURSE_V, cfgAt: 5000 }));
  eq("manual SI edits are left alone", r.S.si, hand);
  eq("no needless cfgAt bump", r.S.cfgAt, 5000);
  eq("no toast", r.toasted, null);
}

console.log("\n=== merge: a stale phone must not push the old card back ===");
{
  const stale = base({ si: OLD_SI.slice(), par: PAR.slice(), cfgAt: 9000 });  // newer!
  const fixed = base({ si: SI.slice(), par: PAR.slice(), courseV: COURSE_V, cfgAt: 2000 });
  eq("corrected card wins despite older cfgAt", merge(stale, fixed).si, SI);
  eq("and in the other direction", merge(fixed, stale).si, SI);
  eq("courseV carries through", merge(stale, fixed).courseV, COURSE_V);
}

console.log("\n=== merge: same course version falls back to recency ===");
{
  const a = base({ si: SI.slice(), par: PAR.slice(), courseV: COURSE_V, cfgAt: 2000 });
  const edited = SI.slice(); edited[0] = 3;
  const b = base({ si: edited, par: PAR.slice(), courseV: COURSE_V, cfgAt: 9000 });
  eq("newer manual edit wins", merge(a, b).si, edited);
}

console.log("\n=== what the scorer actually sees on the back nine ===");
{
  const S = migrate(base({ si: OLD_SI.slice(), par: PAR.slice() })).S;
  const rb = ranksOf(S, { nine: "back" });
  eq("hole 17 ranks #8", rb[17], 8);
  eq("hole 18 ranks #4", rb[18], 4);
  // 5 strokes reaches ranks 1-5: that is 18, never 17. The reported symptom.
  const shot = (n, hole) => Math.floor(n / 9) + (rb[hole] <= n % 9 ? 1 : 0);
  eq("5 strokes: 18 gets one", shot(5, 18), 1);
  eq("5 strokes: 17 gets none", shot(5, 17), 0);
  eq("4..7 strokes all favour 18 over 17",
     [4,5,6,7].map(n => [shot(n,18), shot(n,17)]),
     [[1,0],[1,0],[1,0],[1,0]]);
  eq("8 strokes reaches both", [shot(8,18), shot(8,17)], [1,1]);
}

/* migrateCourse pins on "this session has a recorded hole", not on a list of
   session ids. Ids are regenerated identically for every event, so a list
   carried one event's pin into the next - see the regression block at the end
   of this file. Fixtures therefore have to give the played sessions actual
   results, which is also closer to what a real board looks like. */
const played = id => ({ id, day: DAY[id], nine: NINE[id], matches: [{ id: id + "m1" }] });
const fresh  = id => ({ id, day: DAY[id], nine: NINE[id], matches: [{ id: id + "m1" }] });
const resultsFor = ids => {
  const r = {};
  ids.forEach(id => r[id + "m1"] = { scores: { 10: { a: 4, b: 5 } }, updatedAt: 1 });
  return r;
};

console.log("\n=== played sessions keep the card they were played under ===");
{
  /* Thursday has been scored; Friday and Saturday have not. */
  const S = migrate(base({ si: OLD_SI.slice(), par: PAR.slice(),
    sessions: SESSIONS.map(id => (id === "s1" || id === "s2") ? played(id) : fresh(id)),
    results: resultsFor(["s1", "s2"]) })).S;
  const by = id => S.sessions.find(s => s.id === id);

  eq("Thu back is pinned", by("s2").si, OLD_SI);
  eq("Thu front is pinned too", by("s1").si, OLD_SI);
  eq("Fri back is not pinned", by("s4").si, undefined);
  eq("Sat back is not pinned", by("s6").si, undefined);
  eq("Fri back follows the corrected card", siOf(S, by("s4")), SI);
  eq("Sat back follows the corrected card", siOf(S, by("s6")), SI);

  const rank = sess => ranksOf(S, sess);
  eq("Thu back keeps 17 at #4 (as played)", rank(by("s2"))[17], 4);
  eq("Thu back keeps 18 at #8 (as played)", rank(by("s2"))[18], 8);
  eq("Fri back moves 17 to #8", rank(by("s4"))[17], 8);
  eq("Fri back moves 18 to #4", rank(by("s4"))[18], 4);
  eq("Sat back moves 17 to #8", rank(by("s6"))[17], 8);
  eq("Sat back moves 18 to #4", rank(by("s6"))[18], 4);

  const shot = (rb, n, hole) => Math.floor(n / 9) + (rb[hole] <= n % 9 ? 1 : 0);
  const thu = rank(by("s2")), fri = rank(by("s4")), sat = rank(by("s6"));
  eq("a 5-stroke player on Thu back still gets 17, not 18",
     [shot(thu,5,17), shot(thu,5,18)], [1,0]);
  eq("the same player on Fri back gets 18, not 17",
     [shot(fri,5,17), shot(fri,5,18)], [0,1]);
  eq("and on Sat back gets 18, not 17",
     [shot(sat,5,17), shot(sat,5,18)], [0,1]);
}

console.log("\n=== the pin survives a stale phone stripping it ===");
{
  const S = migrate(base({ si: OLD_SI.slice(), par: PAR.slice(),
    sessions: SESSIONS.map(id => (id === "s1" || id === "s2") ? played(id) : fresh(id)),
    results: resultsFor(["s1", "s2"]) })).S;
  // an old-build phone republishes s2 with no si on it
  const stripped = { id: "s2", day: DAY.s2, nine: NINE.s2, matches: [] };
  eq("still resolves as played", ranksOf(S, stripped)[17], 4);
  eq("an unpinned session is untouched by the fallback",
     ranksOf(S, { id: "s4", day: DAY.s4, nine: NINE.s4, matches: [] })[17], 8);
  eq("and so is Saturday",
     ranksOf(S, { id: "s6", day: DAY.s6, nine: NINE.s6, matches: [] })[17], 8);
}

console.log("\n=== pinning keys off scores, not session ids ===");
{
  /* Saturday scored, Thursday untouched: the pin must follow the scores. */
  const S = migrate(base({ si: OLD_SI.slice(), par: PAR.slice(),
    sessions: SESSIONS.map(id => fresh(id)),
    results: resultsFor(["s5", "s6"]) })).S;
  const by = id => S.sessions.find(s => s.id === id);
  eq("Sat front is pinned because it has scores", by("s5").si, OLD_SI);
  eq("Sat back is pinned because it has scores", by("s6").si, OLD_SI);
  eq("Thu front is NOT pinned - nothing recorded", by("s1").si, undefined);
  eq("Thu back is NOT pinned - nothing recorded", by("s2").si, undefined);
}
{
  /* A hole tapped rather than scored still counts as played. */
  const S = migrate(base({ si: OLD_SI.slice(), par: PAR.slice(),
    sessions: [fresh("s3")],
    results: { s3m1: { holes: { 12: "A" }, updatedAt: 1 } } })).S;
  eq("a tapped hole pins the session", S.sessions[0].si, OLD_SI);
}
{
  /* An empty result record is not a played session. */
  const S = migrate(base({ si: OLD_SI.slice(), par: PAR.slice(),
    sessions: [fresh("s3")],
    results: { s3m1: { holes: {}, scores: {}, updatedAt: 1 } } })).S;
  eq("an empty record does not pin", S.sessions[0].si, undefined);
}

console.log("\n=== regression: the 2026 pin must not leak into a future event ===");
{
  /* buildSchedule emits s1..s6 every event, so matching the constant pin on a
     bare id handed the 2026 pre-correction card to the NEXT event's Thursday,
     swapping holes 17 and 18 with nothing to signal it. The fallback is gated
     on the event id; state predating eventId is 2026 by definition. */
  const legacy = base({ si: SI.slice(), par: PAR.slice(), courseV: COURSE_V });
  const next   = base({ si: SI.slice(), par: PAR.slice(), courseV: COURSE_V,
                        eventId: "barn-burner-2027" });
  const thu = { id: "s1", day: DAY.s1, nine: NINE.s1, matches: [] };

  eq("legacy state (no eventId) still gets the 2026 pin", siOf(legacy, thu), SI_PLAYED);
  eq("a different event does NOT", siOf(next, thu), SI);
  eq("and its holes 17/18 follow the corrected card",
     [siOf(next, thu)[16], siOf(next, thu)[17]], [SI[16], SI[17]]);
  eq("the two cards really do differ at 17/18",
     [SI[16] !== SI_PLAYED[16], SI[17] !== SI_PLAYED[17]], [true, true]);
  eq("the gate is the only difference - same session id both times",
     siOf(legacy, thu) === siOf(next, thu), false);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
