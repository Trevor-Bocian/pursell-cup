// Course and event agnosticism. The app was written for one event on one
// course over six nines, and three assumptions were baked in hard:
//
//   - every session is nine holes
//   - handicaps are therefore always halved
//   - each format has exactly one allowance, forever
//
// These cover the generalised versions, and - just as important - that the
// original shorthand still resolves identically, because the 2026 record is
// stored in that shape and must never move.
const ENG = require("../tools/engine");

let pass = 0, fail = 0;
const eq = (l, g, w) => {
  const a = JSON.stringify(g), b = JSON.stringify(w);
  if (a === b) { pass++; console.log(`  ok   ${l}`); }
  else { fail++; console.log(`  FAIL ${l}\n       got  ${a}\n       want ${b}`); }
};

const SI = ENG.constArray("SI"), PAR = ENG.constArray("PAR");
const range = (a, b) => { const o = []; for (let i = a; i <= b; i++) o.push(i); return o; };

/* Two players, one a side, so singles math is easy to read. */
const P = (id, ch, team) => ({ id, name: id, ch, team });
const state = extra => Object.assign({
  event: "T", course: "C", si: SI.slice(), par: PAR.slice(),
  players: [], sessions: [], results: {}, eventId: "test-event"
}, extra);
const singles = (over, extra) => Object.assign(
  { id: "x1", day: "D", format: "singles", matches: [{ id: "m1", aIds: ["a"], bIds: ["b"] }] },
  over, extra);

console.log("=== hole sets: nine, eighteen, and a six-hole shootout ===");
{
  const S = state({ players: [P("a", 10, "a"), P("b", 20, "b")] });
  const E = ENG.loadEngine(S);
  const nine = singles({ nine: "front" });
  const full = singles({ holes: range(1, 18) });
  const six  = singles({ holes: range(1, 6) });
  S.sessions = [nine, full, six];

  eq("a nine resolves to nine holes", E.holesOf(nine).length, 9);
  eq("an explicit 18 resolves to eighteen", E.holesOf(full).length, 18);
  eq("a six-hole set resolves to six", E.holesOf(six), [1, 2, 3, 4, 5, 6]);

  /* The headline. A 10 against a 20 is five shots over a nine and TEN over a
     full round. The old code hardcoded /2, so an 18-hole session silently
     handed out half the strokes it should have. */
  eq("nine holes: half the handicap difference", E.allocation(nine.matches[0], nine).count, 5);
  eq("eighteen holes: the whole difference",    E.allocation(full.matches[0], full).count, 10);
  eq("six holes: a third of it",                E.allocation(six.matches[0], six).count, 3.5);
  eq("the receiving side is the higher handicap",
     [E.allocation(nine.matches[0], nine).side, E.allocation(full.matches[0], full).side], ["b", "b"]);
}

console.log("\n=== strokes spread across the whole set, hardest first ===");
{
  const S = state({ players: [P("a", 0, "a"), P("b", 36, "b")] });
  const E = ENG.loadEngine(S);
  const full = singles({ holes: range(1, 18) });
  S.sessions = [full];
  const ranks = E.ranksOf(full);
  eq("eighteen holes are ranked 1..18", Object.keys(ranks).length, 18);
  /* 36 off scratch over 18 holes is two a hole, everywhere. */
  const alloc = E.allocation(full.matches[0], full);
  eq("a 36 handicap gets 36 strokes over a full round", alloc.count, 36);
  eq("which is two on every hole",
     range(1, 18).map(h => E.strokesOnHole(alloc.count, h, ranks)),
     range(1, 18).map(() => 2));
}
{
  const S = state({ players: [P("a", 0, "a"), P("b", 20, "b")] });
  const E = ENG.loadEngine(S);
  const full = singles({ holes: range(1, 18) });
  S.sessions = [full];
  const ranks = E.ranksOf(full);
  const got = range(1, 18).map(h => E.strokesOnHole(20, h, ranks));
  eq("20 strokes over 18 holes totals 20", got.reduce((a, b) => a + b, 0), 20);
  eq("that is two on the hardest two, one elsewhere",
     [got[range(1, 18).findIndex(h => ranks[h] === 1)],
      got[range(1, 18).findIndex(h => ranks[h] === 2)],
      got[range(1, 18).findIndex(h => ranks[h] === 3)]], [2, 2, 1]);
}

console.log("\n=== closeout math follows the set length ===");
{
  const S = state({ players: [P("a", 0, "a"), P("b", 0, "b")] });
  const E = ENG.loadEngine(S);
  const run = (holes, winners) => {
    const sess = singles({ holes });
    const res = { holes: {} };
    winners.forEach((w, i) => { if (w) res.holes[holes[i]] = w; });
    S.sessions = [sess]; S.results = { m1: res };
    return E.evalMatch(sess.matches[0], sess);
  };
  eq("first five of nine is 5&4", run(range(1, 9), ["A","A","A","A","A"]).label, "5&4");
  eq("first ten of eighteen is 10&8", run(range(1, 18), "AAAAAAAAAA".split("")).label, "10&8");
  eq("an eighteen is not decided after five",
     run(range(1, 18), ["A","A","A","A","A"]).done, false);
  eq("and reports progress against eighteen",
     run(range(1, 18), ["A","A","A","A","A"]).label, "5 UP thru 5");
  const all = run(range(1, 18), "AB".repeat(9).split(""));
  eq("all square after eighteen is halved", [all.done, all.label], [true, "Halved"]);
}

console.log("\n=== an allowance is the event's choice, not the format's ===");
{
  const S = state({ players: [P("a", 10, "a"), P("b", 20, "b")] });
  const E = ENG.loadEngine(S);
  const house = singles({ holes: range(1, 18) });                       // default 100%
  const ninety = singles({ holes: range(1, 18), allowance: { pct: 0.90 } });
  S.sessions = [house, ninety];
  eq("house default gives the full difference", E.allocation(house.matches[0], house).count, 10);
  eq("an override to 90% gives nine", E.allocation(ninety.matches[0], ninety).count, 9);
  eq("the allocation shape is NOT overridable",
     [E.allowanceOf(house).alloc, E.allowanceOf(ninety).alloc], ["diff", "diff"]);
  eq("the label reflects what is actually in force", E.allowanceNote(ninety), "90% of the difference");
}
{
  /* Best ball is a per-player allowance, so an override moves every player. */
  const S = state({ players: [P("a", 20, "a"), P("a2", 10, "a"), P("b", 2, "b"), P("b2", 4, "b")] });
  const E = ENG.loadEngine(S);
  const mk = allowance => Object.assign(
    { id: "f1", day: "D", format: "fourball", holes: range(1, 18),
      matches: [{ id: "m1", aIds: ["a", "a2"], bIds: ["b", "b2"] }] },
    allowance ? { allowance } : {});
  const hundred = mk(null), ninety = mk({ pct: 0.90 });
  S.sessions = [hundred, ninety];
  eq("100%: low man plays scratch, the rest off him",
     E.allocation(hundred.matches[0], hundred).strokes, { a: 18, a2: 8, b: 0, b2: 2 });
  eq("90% compresses the spread",
     E.allocation(ninety.matches[0], ninety).strokes, { a: 16, a2: 7, b: 0, b2: 2 });
  eq("lowhigh labels render both percentages",
     E.allowanceNote({ format: "scramble", allowance: { lo: 0.4, hi: 0.2 } }), "40% low + 20% high");
}

console.log("\n=== more than one course in a single event ===");
{
  /* A trip that moves, or 36 holes on two layouts. The two cards here are
     reversed, so a hole that is hardest on one is easiest on the other. */
  const easySI = SI.slice().reverse();
  const S = state({
    players: [P("a", 0, "a"), P("b", 9, "b")],
    courses: {
      home: { id: "home", name: "Home", par: PAR.slice(), si: SI.slice() },
      away: { id: "away", name: "Away", par: PAR.slice().reverse(), si: easySI }
    }
  });
  const E = ENG.loadEngine(S);
  const atHome = singles({ id: "h", holes: range(1, 9), courseId: "home" });
  const atAway = singles({ id: "w", holes: range(1, 9), courseId: "away" });
  S.sessions = [atHome, atAway];

  eq("each session names its own course", [E.courseOf(atHome).name, E.courseOf(atAway).name], ["Home", "Away"]);
  eq("and reads that course's stroke index", [E.siOf(atHome)[0], E.siOf(atAway)[0]], [SI[0], easySI[0]]);
  eq("par comes from the course too",
     [E.parOf(atHome, 1), E.parOf(atAway, 1)], [PAR[0], PAR.slice().reverse()[0]]);

  /* Hole 4 is stroke index 1 at home. On the reversed card it is not. */
  eq("the hardest hole differs between the two", E.ranksOf(atHome)[4] === E.ranksOf(atAway)[4], false);

  const unknown = singles({ id: "u", holes: range(1, 9), courseId: "nope" });
  S.sessions.push(unknown);
  eq("an unknown course id falls back to the event's own card", E.siOf(unknown), S.si);
}

console.log("\n=== the original shorthand must resolve identically ===");
{
  /* The 2026 record is stored as nine:"front"|"back" with no holes, no
     courseId and no allowance. If any of this drifts, that record moves. */
  const S = state({ players: [P("a", 10, "a"), P("b", 20, "b")] });
  const E = ENG.loadEngine(S);
  const short = singles({ nine: "back" });
  const long  = singles({ holes: range(10, 18) });
  S.sessions = [short, long];
  eq("nine:back equals an explicit 10-18", E.holesOf(short), E.holesOf(long));
  eq("same stroke allocation", E.allocation(short.matches[0], short).count,
                               E.allocation(long.matches[0], long).count);
  eq("same ranking", E.ranksOf(short), E.ranksOf(long));
  eq("no courseId still reads the event card", E.siOf(short), S.si);
  eq("no allowance still reads the format default", E.allowanceOf(short).pct, 1);
}

console.log("\n=== hole sets name themselves ===");
{
  const S = state({});
  const E = ENG.loadEngine(S);
  eq("front", E.holeSetName({ nine: "front" }), "Front 9");
  eq("back", E.holeSetName({ nine: "back" }), "Back 9");
  eq("explicit front", E.holeSetName({ holes: range(1, 9) }), "Front 9");
  eq("explicit back", E.holeSetName({ holes: range(10, 18) }), "Back 9");
  eq("a full round", E.holeSetName({ holes: range(1, 18) }), "18 holes");
  eq("anything else is described", E.holeSetName({ holes: range(4, 9) }), "6 holes from 4");
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
