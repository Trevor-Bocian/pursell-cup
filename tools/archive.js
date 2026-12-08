// Turn a finished event into a permanent, self-contained record.
//
//   node tools/archive.js <source.json> [--team-a=Name] [--team-b=Name]
//
// `source.json` may be a raw Firebase export (with a `meta` block) or a state
// file this tool wrote earlier - tools/engine.js normalises both, so the
// archive can be regenerated from itself.
//
// Writes archive/<year>-<event-slug>.json (state, ordering restored) and
// archive/<year>-<event-slug>.md (human-readable results).
//
// Results are recomputed with the ACTUAL engine lifted out of pursell-cup.html
// rather than a reimplementation, so the archived scoreboard is the one the app
// showed - half strokes, shotgun rotation, per-session stroke-index pins and
// all. If the app's math changes, this re-runs against the new math instead of
// silently preserving the old.
const fs = require("fs");
const path = require("path");
const { loadEngine, loadState } = require("./engine");

const args = process.argv.slice(2);
const src = args.find(a => !a.startsWith("--"));
if (!src) { console.error("usage: node tools/archive.js <source.json> [--team-a=Name]"); process.exit(1); }
const opt = k => { const a = args.find(x => x.startsWith("--" + k + "=")); return a ? a.slice(k.length + 3) : null; };

let S;
try { S = loadState(src, { teamA: opt("team-a"), teamB: opt("team-b") }); }
catch (e) { console.error(e.message); process.exit(1); }
const E = loadEngine(S);

/* ---- compute ---------------------------------------------------------- */
let A = 0, B = 0, decided = 0;
const unplayed = [];
const sessions = S.sessions.map(s => {
  let sa = 0, sb = 0;
  const matches = s.matches.map((m, i) => {
    const e = E.evalMatch(m, s);
    sa += e.pts.a; sb += e.pts.b;
    if (e.done) decided++; else if (e.played === 0) unplayed.push(E.sessName(s) + " match " + (i + 1));
    return { n: i + 1, a: E.sideNames(m.aIds), b: E.sideNames(m.bIds),
             label: e.label, done: e.done, pa: e.pts.a, pb: e.pts.b, start: m.start || null };
  });
  A += sa; B += sb;
  return { name: E.sessName(s), format: s.format, nine: s.nine, a: sa, b: sb, matches };
});
const total = S.sessions.reduce((n, s) => n + s.matches.length, 0);
const target = total / 2 + 0.5;

/* per-player record across every completed match they appeared in */
const rec = {};
S.players.forEach(p => rec[p.id] = { name: p.name, ch: p.ch, team: p.team, w: 0, l: 0, h: 0, pts: 0 });
S.sessions.forEach(s => s.matches.forEach(m => {
  const e = E.evalMatch(m, s);
  if (!e.done) return;
  ["a", "b"].forEach(k => ((k === "a" ? m.aIds : m.bIds) || []).forEach(id => {
    if (!rec[id]) return;
    const mine = e.pts[k], theirs = e.pts[k === "a" ? "b" : "a"];
    rec[id].pts += mine;
    if (mine > theirs) rec[id].w++; else if (mine < theirs) rec[id].l++; else rec[id].h++;
  }));
}));

/* ---- write ------------------------------------------------------------ */
const slug = (S.event || "event").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const year = new Date(S.cfgAt || Date.now()).getFullYear();
const base = path.join(__dirname, "..", "archive");
fs.mkdirSync(base, { recursive: true });
const stem = year + "-" + slug;

fs.writeFileSync(path.join(base, stem + ".json"), JSON.stringify(S, null, 2));

const winner = A > B ? S.teams.a.name : B > A ? S.teams.b.name : null;
const L = [];
const P = (...x) => L.push(x.join(""));

P("# " + S.event + " " + year);
P("");
P(S.course);
P("");
P("## Final");
P("");
P("| | |");
P("|---|---|");
P("| **" + S.teams.a.name + "** | **" + E.pts(A) + "** |");
P("| **" + S.teams.b.name + "** | **" + E.pts(B) + "** |");
P("");
P(winner
  ? "**" + winner + "** wins, " + E.pts(Math.max(A, B)) + " to " + E.pts(Math.min(A, B)) +
    " (" + E.pts(target) + " needed of " + total + ")."
  : "**Tied** at " + E.pts(A) + " apiece — neither side reaching the " + E.pts(target) + " needed.");
P("");
P(decided + " of " + total + " matches decided.");
if (unplayed.length) P("Never started: " + unplayed.join(", ") + ".");
P("");
sessions.forEach(s => {
  P("## " + s.name + " — " + s.format);
  P("");
  P("**" + S.teams.a.name + " " + E.pts(s.a) + " – " + E.pts(s.b) + " " + S.teams.b.name + "**");
  P("");
  P("| # | " + S.teams.a.name + " | " + S.teams.b.name + " | Result |");
  P("|---|---|---|---|");
  s.matches.forEach(m => {
    const res = m.done && m.pa === m.pb ? "Halved"
      : m.pa > m.pb ? m.label + " " + S.teams.a.name
      : m.pb > m.pa ? m.label + " " + S.teams.b.name
      : m.label;
    P("| " + m.n + " | " + m.a + " | " + m.b + " | " + res + " |");
  });
  P("");
});
P("## Player records");
P("");
P("| Player | Team | CH | W | L | H | Pts |");
P("|---|---|---|---|---|---|---|");
Object.values(rec)
  .sort((x, y) => y.pts - x.pts || x.name.localeCompare(y.name))
  .forEach(r => P("| " + r.name + " | " + S.teams[r.team].name + " | " + r.ch +
    " | " + r.w + " | " + r.l + " | " + r.h + " | " + E.pts(r.pts) + " |"));
P("");
P("---");
P("");
P("Recomputed from `" + path.basename(src) + "` with the engine in `pursell-cup.html`.");
P("Raw state: `" + stem + ".json`. Analysis: `" + stem + "-analysis.md`.");
P("");
fs.writeFileSync(path.join(base, stem + ".md"), L.join("\n"));

console.log("");
console.log("  " + S.teams.a.name + " " + E.pts(A) + " – " + E.pts(B) + " " + S.teams.b.name +
            (winner ? "   (" + winner + " wins)" : "   (tied)"));
console.log("  " + decided + "/" + total + " matches decided" +
            (unplayed.length ? ", " + unplayed.length + " never started" : ""));
console.log("");
sessions.forEach(s => console.log("  " + s.name.padEnd(13) + s.format.padEnd(12) +
  E.pts(s.a) + " - " + E.pts(s.b)));
console.log("");
console.log("  wrote archive/" + stem + ".json");
console.log("  wrote archive/" + stem + ".md");
console.log("");
