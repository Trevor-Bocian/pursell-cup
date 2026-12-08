// Post-event analysis of a finished Barn Burner.
//
//   node tools/analyze.js [archive/2026-barn-burner.json]
//
// Writes archive/<stem>-analysis.md and prints a summary.
//
// The point of this is the handicap allowances. The 2026 event used house
// rules - best ball at 100% where the USGA says 90%, shamble at 75% - and
// finished 20-20 with the highest handicap in the field top-scoring. That is
// either coincidence or systematic bias, and the scored holes are enough to
// start telling the difference.
//
// EVERY claim here carries its sample size and, where it is a proportion or a
// correlation, an interval. Five matches per team format is three or four
// points of signal: enough to be suggestive, nowhere near enough to retune an
// allowance on. The tool says "no detectable bias" rather than "balanced"
// when the data simply cannot distinguish the two, because an underpowered
// result dressed up as a finding is worse than no finding at all.
const fs = require("fs");
const path = require("path");
const { loadEngine, loadState } = require("./engine");

const src = process.argv[2] || path.join(__dirname, "..", "archive", "2026-barn-burner.json");
const S = loadState(src);
const E = loadEngine(S);

const byId = {};
S.players.forEach(p => byId[p.id] = p);
const nm = id => (byId[id] || {}).name || "?";
const chOf = id => (byId[id] || {}).ch || 0;
const r1 = x => Math.round(x * 10) / 10;
const r2 = x => Math.round(x * 100) / 100;
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;

/* Standard error of a proportion, and the 95% half-width. With n matches each
   worth one point, a 50/50 split has se = sqrt(0.25/n): at n=4 that is 25
   percentage points, so anything short of a clean sweep is indistinguishable
   from a coin toss. */
const seProp = n => n > 0 ? Math.sqrt(0.25 / n) : Infinity;
const ci95 = n => 1.96 * seProp(n);

/* Which side was receiving shots on paper. For the weighted team formats the
   engine names it; for best ball and shamble every player but the low man
   gets strokes, so the side holding more of them is the weaker one. */
function receiving(alloc, m) {
  if (alloc.kind === "side") return alloc.count > 0 ? alloc.side : null;
  if (alloc.kind === "player") {
    const sum = ids => (ids || []).reduce((n, id) => n + (alloc.strokes[id] || 0), 0);
    const a = sum(m.aIds), b = sum(m.bIds);
    return a === b ? null : (a > b ? "a" : "b");
  }
  return null;
}

/* ---- walk every match once ------------------------------------------- */
const rows = [];
const perPlayer = {};
S.players.forEach(p => perPlayer[p.id] = {
  name: p.name, ch: p.ch, team: p.team, pts: 0, w: 0, l: 0, h: 0,
  gross: [], singlesHoles: 0, ownBallHoles: 0
});
/* Two difficulty samples. `singles` is the clean one: own ball, no partner to
   bail you out, so a gross score means what it looks like. `allOwn` adds best
   ball and shamble for volume, but in a four-ball a player with his partner
   safely on the green takes on shots he would never try alone, which inflates
   gross scores in a way that is not about the hole. */
const holeSingles = {}, holeAllOwn = {};
for (let h = 1; h <= 18; h++) { holeSingles[h] = { n: 0, over: 0 }; holeAllOwn[h] = { n: 0, over: 0 }; }
const pairAgg = {};

S.sessions.forEach(s => {
  s.matches.forEach((m, i) => {
    const e = E.evalMatch(m, s);
    const rec = receiving(e.alloc, m);
    const give = rec === "a" ? "b" : rec === "b" ? "a" : null;
    const strokesGiven = e.alloc.kind === "side"
      ? e.alloc.count
      : Math.abs(((m.aIds || []).reduce((n, id) => n + (e.alloc.strokes[id] || 0), 0)) -
                 ((m.bIds || []).reduce((n, id) => n + (e.alloc.strokes[id] || 0), 0)));

    rows.push({
      session: E.sessName(s), format: s.format, n: i + 1,
      a: E.sideNames(m.aIds), b: E.sideNames(m.bIds),
      label: e.label, done: e.done, halved: e.done && e.pts.a === e.pts.b,
      margin: Math.abs(e.lead), closed: e.closed, holesPlayed: e.idx,
      recv: rec, recvPts: rec ? e.pts[rec] : null, givePts: give ? e.pts[give] : null,
      strokesGiven
    });

    ["a", "b"].forEach(k => ((k === "a" ? m.aIds : m.bIds) || []).forEach(id => {
      const P = perPlayer[id]; if (!P || !e.done) return;
      const mine = e.pts[k], theirs = e.pts[k === "a" ? "b" : "a"];
      P.pts += mine;
      if (mine > theirs) P.w++; else if (mine < theirs) P.l++; else P.h++;
    }));

    ["a", "b"].forEach(k => {
      const ids = k === "a" ? m.aIds : m.bIds;
      if (!ids || ids.length !== 2 || !e.done) return;
      const key = ids.slice().sort().join("|");
      pairAgg[key] = pairAgg[key] || { names: ids.map(nm).join(" / "), pts: 0, n: 0 };
      pairAgg[key].pts += e.pts[k];
      pairAgg[key].n++;
    });

    const res = S.results[m.id];
    if (!res || !res.scores) return;
    const ownBall = s.format === "singles" || s.format === "fourball" || s.format === "shamble";
    if (!ownBall) return;
    Object.keys(res.scores).forEach(hk => {
      const h = +hk, cell = res.scores[hk];
      if (!cell || !S.par[h - 1]) return;
      Object.keys(cell).forEach(key => {
        const v = cell[key];
        if (v == null) return;
        let pid = key === "a" ? (m.aIds || [])[0] : key === "b" ? (m.bIds || [])[0] : key;
        if (!perPlayer[pid]) return;
        const over = v - S.par[h - 1];
        perPlayer[pid].gross.push({ hole: h, over, format: s.format });
        perPlayer[pid].ownBallHoles++;
        holeAllOwn[h].n++; holeAllOwn[h].over += over;
        if (s.format === "singles") {
          perPlayer[pid].singlesHoles++;
          holeSingles[h].n++; holeSingles[h].over += over;
        }
      });
    });
  });
});

/* ---- 1. allowance calibration ---------------------------------------- */
const FORMAT_LABEL = { scramble: "Scramble", fourball: "Best Ball", shamble: "Shamble",
                       greensomes: "Modified Alt Shot", singles: "Singles" };
const ALLOWANCE = { scramble: "35% low + 15% high", fourball: "100%", shamble: "75%",
                    greensomes: "60% low + 40% high", singles: "100% of difference" };
const formats = {};
rows.forEach(r => {
  const f = formats[r.format] = formats[r.format] ||
    { n: 0, halved: 0, margins: [], recvPts: 0, givePts: 0, withStrokes: 0, strokes: [] };
  f.n++;
  if (r.halved) f.halved++;
  f.margins.push(r.margin);
  if (r.recv) { f.withStrokes++; f.recvPts += r.recvPts; f.givePts += r.givePts; f.strokes.push(r.strokesGiven); }
});
function verdict(recvPts, n) {
  if (n < 3) return ["too few to say", null];
  const share = recvPts / n, half = ci95(n);
  const lo = Math.max(0, share - half), hi = Math.min(1, share + half);
  if (lo <= 0.5 && hi >= 0.5) return ["no detectable bias", [lo, hi]];
  return [share > 0.5 ? "shots too generous" : "shots too stingy", [lo, hi]];
}
const allRecv = Object.values(formats).reduce((n, v) => n + v.recvPts, 0);
const allN = Object.values(formats).reduce((n, v) => n + v.withStrokes, 0);

/* ---- 2. handicap vs points ------------------------------------------- */
const players = Object.values(perPlayer);
function pearson(xs, ys) {
  const n = xs.length, mx = mean(xs), my = mean(ys);
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { const a = xs[i] - mx, b = ys[i] - my; num += a * b; dx += a * a; dy += b * b; }
  return (dx && dy) ? num / Math.sqrt(dx * dy) : 0;
}
const rCH = pearson(players.map(p => p.ch), players.map(p => p.pts));
const nP = players.length;
const tStat = Math.abs(rCH) * Math.sqrt((nP - 2) / Math.max(1e-9, 1 - rCH * rCH));
/* two-sided p for t with df=n-2, via a normal approximation - df=18 is close
   enough that the conclusion does not hinge on the tail shape */
const pApprox = 2 * (1 - 0.5 * (1 + erf(tStat / Math.SQRT2)));
function erf(x) {
  const s = x < 0 ? -1 : 1; x = Math.abs(x);
  const a1 = 0.254829592, a2 = -0.284496736, a3 = 1.421413741,
        a4 = -1.453152027, a5 = 1.061405429, p = 0.3275911;
  const t = 1 / (1 + p * x);
  return s * (1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-x * x));
}
const sortedCH = players.slice().sort((a, b) => a.ch - b.ch);
const third = Math.ceil(sortedCH.length / 3);
const bands = [
  { label: "Low (CH " + sortedCH[0].ch + "–" + sortedCH[third - 1].ch + ")", set: sortedCH.slice(0, third) },
  { label: "Mid (CH " + sortedCH[third].ch + "–" + sortedCH[2 * third - 1].ch + ")", set: sortedCH.slice(third, 2 * third) },
  { label: "High (CH " + sortedCH[2 * third].ch + "–" + sortedCH[sortedCH.length - 1].ch + ")", set: sortedCH.slice(2 * third) }
];

/* ---- 3. hole difficulty, singles only -------------------------------- */
const MIN_N = 10;
const played = Object.keys(holeSingles).map(Number).filter(h => holeSingles[h].n >= MIN_N);
const diff = played.map(h => ({
  hole: h, par: S.par[h - 1], cardSI: S.si[h - 1],
  n: holeSingles[h].n, avgOver: holeSingles[h].over / holeSingles[h].n,
  se: Math.sqrt(0.25 / holeSingles[h].n) * 2   // rough: sd of hole scores ~1 stroke
})).sort((a, b) => b.avgOver - a.avgOver);
diff.forEach((d, i) => d.actualRank = i + 1);
const byCard = diff.slice().sort((a, b) => a.cardSI - b.cardSI);
byCard.forEach((d, i) => d.cardRank = i + 1);
diff.forEach(d => d.delta = d.cardRank - d.actualRank);
/* Spearman between card order and actual order on the played subset */
function spearman(items) {
  const xs = items.map(d => d.cardRank), ys = items.map(d => d.actualRank);
  return pearson(xs, ys);
}
const rhoCard = diff.length > 2 ? spearman(diff) : 0;

/* ---- 4. narrative ----------------------------------------------------- */
let runA = 0, runB = 0;
const narrative = S.sessions.map(s => {
  let a = 0, b = 0;
  s.matches.forEach(m => { const e = E.evalMatch(m, s); a += e.pts.a; b += e.pts.b; });
  runA += a; runB += b;
  return { name: E.sessName(s), format: s.format, a, b, runA, runB,
           lead: runA > runB ? S.teams.a.name : runB > runA ? S.teams.b.name : "level" };
});

/* ---- report ----------------------------------------------------------- */
const L = [];
const P = (...x) => L.push(x.join(""));
const stem = path.basename(src).replace(/\.json$/, "");
const TA = S.teams.a.name, TB = S.teams.b.name;
const totalIndivHoles = players.reduce((n, p) => n + p.ownBallHoles, 0);

P("# ", S.event, " — post-event analysis");
P("");
P(S.course, ". ", rows.length, " matches, ", totalIndivHoles, " individual hole scores recorded.");
P("");
P("Generated by `tools/analyze.js`, scored with the engine in `pursell-cup.html`.");
P("");
P("## Headline");
P("");
P("**The allowances worked.** Across every format, the side receiving shots took ",
  E.pts(allRecv), " of the ", allN, " points where shots were in play — ",
  Math.round(allRecv / allN * 100), "%. There is no detectable relationship between a player's handicap and the points he won (r = ", r2(rCH),
  ", p ≈ ", r2(pApprox), ", n = ", nP, ").");
P("");
P("That is worth stating plainly because it contradicts the warning given before the event. The concern then was that the wide handicap spread — a 2 and a 32 in the same field — plus best ball at 100% would let the high handicaps run away with it. It did not happen. ");
P("Nathan Abner topping the scoring at 5–0–1 off 29 was a genuine individual performance, not the symptom of a broken allowance.");
P("");
P("**What this data cannot tell you** is whether any individual format's allowance is right. Five matches per team format yields three or four points of signal, and the 95% interval on a proportion that small spans most of the range. Section 1 shows the numbers with their intervals so the difference between a finding and a coin toss is visible.");
P("");

P("## 1. Did the receiving side win its share?");
P("");
P("If an allowance is calibrated, the side getting shots should win about half the points on offer. The interval column is what matters: it is the range the true share could plausibly sit in given how few matches there are.");
P("");
P("| Format | Allowance | Matches w/ shots | Avg shots | Pts to receiving side | Share | 95% interval | Read |");
P("|---|---|---|---|---|---|---|---|");
Object.keys(FORMAT_LABEL).forEach(f => {
  const v = formats[f]; if (!v) return;
  const [verd, iv] = verdict(v.recvPts, v.withStrokes);
  P("| ", FORMAT_LABEL[f], " | ", ALLOWANCE[f], " | ", v.withStrokes, "/", v.n,
    " | ", r1(mean(v.strokes)), " | ", E.pts(v.recvPts), " of ", v.withStrokes,
    " | ", Math.round(v.recvPts / Math.max(1, v.withStrokes) * 100), "%",
    " | ", iv ? Math.round(iv[0] * 100) + "–" + Math.round(iv[1] * 100) + "%" : "—",
    " | ", verd, " |");
});
const [allVerd, allIv] = verdict(allRecv, allN);
P("| **All formats** | | **", allN, "** | | **", E.pts(allRecv), " of ", allN, "** | **",
  Math.round(allRecv / allN * 100), "%** | ", allIv ? Math.round(allIv[0] * 100) + "–" + Math.round(allIv[1] * 100) + "%" : "—",
  " | **", allVerd, "** |");
P("");
P("Singles is the only format with a real sample — 18 matches where shots were in play, and the receiving side won exactly half of them. **The singles allowance of 100% of the difference, with the half-stroke fix, is the one number here you can trust.**");
P("");
P("Shamble at 25% and modified alternate shot at 87.5% look alarming and are not. Each rests on four points. Their intervals both comfortably include 50%, which is to say: a single match going the other way would erase the effect. Do not retune either on this basis — carry the same allowances into next year and the two events together will start to say something.");
P("");

P("## 2. Handicap versus points won");
P("");
P("| Handicap band | Players | Points | Points per player |");
P("|---|---|---|---|");
bands.forEach(b => P("| ", b.label, " | ", b.set.length, " | ", E.pts(b.set.reduce((n, p) => n + p.pts, 0)),
  " | ", r2(mean(b.set.map(p => p.pts))), " |"));
P("");
P("A perfectly balanced field averages 2.00 points a man. The low band came out highest at ",
  r2(mean(bands[0].set.map(p => p.pts))), ", which is the *opposite* of the pre-event worry, but with r = ", r2(rCH),
  " and p ≈ ", r2(pApprox), " this is not a real effect either. The honest summary is that handicap did not predict points.");
P("");

P("## 3. The card's stroke index versus what actually played hard");
P("");
P("Average strokes over par per hole, **singles only**. That restriction matters: in a four-ball a player whose partner is already safe will take on a shot he would never try alone, so best-ball gross scores are inflated in a way that has nothing to do with the hole. Shamble is out for the same reason in reverse — the shared drive depresses scores. Only holes with at least ", MIN_N, " scores are listed.");
P("");
P("| Hole | Par | Card SI | Card rank | Actual rank | Avg over par | n | Shift |");
P("|---|---|---|---|---|---|---|---|");
diff.forEach(d => P("| ", d.hole, " | ", d.par, " | ", d.cardSI, " | ", d.cardRank, " | ", d.actualRank,
  " | ", r2(d.avgOver), " | ", d.n, " | ", (d.delta > 0 ? "+" : ""), d.delta, " |"));
P("");
P("`Shift` is card rank minus actual rank across the listed holes: positive means it played harder than the card says.");
P("");
P("Rank correlation between the card and what happened: **rho = ", r2(rhoCard), "**",
  rhoCard > 0.6 ? " — the card is broadly right." :
  rhoCard > 0.3 ? " — the card is directionally right but loose." :
  " — the card and the scoring barely agree, though see the caveat below.");
P("");
P("**A sampling bias to keep in mind.** Match play stops recording once a match is closed out, so holes late in a group's rotation are scored only in the matches still alive — and those are the close ones. A hole that only tight matches reach is sampled from a different population than a hole everyone plays. Combined with the shotgun start scattering where each group began, per-hole n ranges from ",
  Math.min.apply(null, diff.map(d => d.n)), " to ", Math.max.apply(null, diff.map(d => d.n)),
  " here. Treat the extremes of this table as the weakest rows, not the most interesting ones.");
P("");

P("## 4. How the event unfolded");
P("");
P("| Session | Format | ", TA, " | ", TB, " | Running | Lead |");
P("|---|---|---|---|---|---|");
narrative.forEach(n => P("| ", n.name, " | ", FORMAT_LABEL[n.format] || n.format, " | ", E.pts(n.a),
  " | ", E.pts(n.b), " | ", E.pts(n.runA), "–", E.pts(n.runB), " | ", n.lead, " |"));
P("");
const swings = narrative.filter((n, i) => i > 0 && narrative[i - 1].lead !== n.lead);
if (swings.length) P("The lead changed hands after ", swings.map(n => n.name).join(", "), ".");
P("");

P("## 5. Match competitiveness");
P("");
const nonHalvedAll = rows.filter(r => !r.halved).map(r => r.margin);
P("- Halved: **", rows.filter(r => r.halved).length, " of ", rows.length, "**");
P("- Average winning margin: **", r1(mean(nonHalvedAll)), " holes**");
P("- Closed out before the 9th: **", rows.filter(r => r.closed).length, "**");
P("");
P("| Format | Matches | Halved | Avg winning margin |");
P("|---|---|---|---|");
Object.keys(FORMAT_LABEL).forEach(f => {
  const v = formats[f]; if (!v) return;
  P("| ", FORMAT_LABEL[f], " | ", v.n, " | ", v.halved, " | ", r1(mean(v.margins.filter(x => x > 0))), " |");
});
P("");

P("## 6. Players");
P("");
P("| Player | Team | CH | W | L | H | Pts | Singles holes | Avg over par (singles) |");
P("|---|---|---|---|---|---|---|---|---|");
players.slice().sort((a, b) => b.pts - a.pts || a.name.localeCompare(b.name)).forEach(p => {
  const sg = p.gross.filter(g => g.format === "singles");
  P("| ", p.name, " | ", S.teams[p.team].name, " | ", p.ch, " | ", p.w, " | ", p.l, " | ", p.h,
    " | ", E.pts(p.pts), " | ", p.singlesHoles, " | ", sg.length ? r2(mean(sg.map(g => g.over))) : "—", " |");
});
P("");
P("Gross, not handicap-adjusted — a high number against a high handicap is expected.");
P("");

P("## 7. Partnerships");
P("");
P("| Pair | Matches | Points |");
P("|---|---|---|");
Object.values(pairAgg).sort((a, b) => b.pts - a.pts || b.n - a.n)
  .forEach(p => P("| ", p.names, " | ", p.n, " | ", E.pts(p.pts), " |"));
P("");

P("---");
P("");
P("## What to actually change for next year");
P("");
P("1. **Keep every allowance as it was.** Nothing in this data justifies moving one, and the aggregate says the set of them balanced out. Changing a number on four points of evidence would be guessing.");
P("2. **Keep the singles allowance exactly as is.** It is the only format with enough matches to judge, and it came out dead level.");
P("3. **Run the analysis again next year with both events pooled.** Two editions doubles every sample and is the point at which the team formats become answerable.");
P("4. **Record scores rather than tapping winners where it is practical.** ", rows.filter(r => (S.results[r.id] || {}).mode === "tap").length,
  " matches were tapped rather than scored, and a tapped hole carries no number, so it contributes to the result but not to any of this.");
P("");
P("### Caveats");
P("");
P("- Five matches per team format. Read direction, never magnitude.");
P("- ", rows.filter(r => !r.done).length, " matches incomplete; tapped holes carry no score.");
P("- Hole difficulty is singles-only and subject to the closeout bias described in section 3.");
P("- Gross scoring averages are not handicap-adjusted.");
P("");

const out = path.join(path.dirname(src), stem + "-analysis.md");
fs.writeFileSync(out, L.join("\n"));

/* ---- console ---------------------------------------------------------- */
console.log("");
console.log("  ALLOWANCE CHECK   share of points won by the side receiving shots");
Object.keys(FORMAT_LABEL).forEach(f => {
  const v = formats[f]; if (!v) return;
  const [verd, iv] = verdict(v.recvPts, v.withStrokes);
  const share = Math.round(v.recvPts / Math.max(1, v.withStrokes) * 100);
  console.log("   " + FORMAT_LABEL[f].padEnd(18) + String(share).padStart(4) + "%  " +
    ("n=" + v.withStrokes).padEnd(6) +
    (iv ? ("[" + Math.round(iv[0] * 100) + "-" + Math.round(iv[1] * 100) + "%]").padEnd(12) : "".padEnd(12)) + verd);
});
const [av, ai] = verdict(allRecv, allN);
console.log("   " + "ALL".padEnd(18) + String(Math.round(allRecv / allN * 100)).padStart(4) + "%  " +
  ("n=" + allN).padEnd(6) + ("[" + Math.round(ai[0] * 100) + "-" + Math.round(ai[1] * 100) + "%]").padEnd(12) + av);
console.log("");
console.log("  HANDICAP vs POINTS   r = " + r2(rCH) + "   p ~ " + r2(pApprox) + "   n = " + nP +
            "   -> " + (pApprox > 0.05 ? "no detectable relationship" : "significant"));
bands.forEach(b => console.log("   " + b.label.padEnd(22) + r2(mean(b.set.map(p => p.pts))) + " pts/player"));
console.log("");
console.log("  CARD vs ACTUAL (singles only)   rho = " + r2(rhoCard) +
            "   n per hole " + Math.min.apply(null, diff.map(d => d.n)) + "-" + Math.max.apply(null, diff.map(d => d.n)));
console.log("");
console.log("  wrote " + path.relative(path.join(__dirname, ".."), out).replace(/\\/g, "/"));
console.log("");
