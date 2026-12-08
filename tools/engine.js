// Lift the scoring engine out of pursell-cup.html so offline tools can run the
// REAL match-play math rather than a reimplementation that drifts from it.
//
//   const { loadEngine, loadState } = require("./engine");
//   const S = loadState("archive/2026-barn-burner.json");
//   const E = loadEngine(S);
//   E.evalMatch(match, session)
//
// The app is one self-contained HTML file with no module boundary, so the
// functions are pulled out by source text and rebuilt in a closure that sees
// the state object as `S`, exactly as they do in the browser. If the app's
// math changes, these tools follow it automatically.
const fs = require("fs");
const path = require("path");

const APP = path.join(__dirname, "..", "pursell-cup.html");

/* Constants and functions the scoring path needs. Ordering does not matter -
   function declarations hoist, and the vars are all initialised before any
   call happens. */
const VARS = ["FORMATS", "PAR", "SI", "COURSES", "DEFAULT_COURSE",
              "SI_PLAYED", "SI_PLAYED_SESSIONS", "SI_PLAYED_EVENT"];
const FNS = ["round", "halfStrokes", "holesOf", "holeSetName", "courseOf", "parOf",
             "allowanceOf", "allowanceNote", "rankCount", "playOrder", "siOf", "ranksOf",
             "player", "chOf", "nameOf", "sideNames", "allocation", "strokesOnHole",
             "strokeText", "pStrokes", "sideStrokes", "holeWinner", "evalMatch",
             "pts", "nineName", "sessName"];

/* Brace matcher that skips strings AND comments. The comment handling is not
   optional polish: an ordinary apostrophe in prose ("the event's Thursday")
   opens a phantom string if comments are scanned as code, and everything after
   it is swallowed until the next quote. That failure is silent — the extractor
   just reports an unbalanced function. */
function sliceBalanced(src, from, openers, closers, stopAtSemicolon) {
  let depth = 0, quote = null, esc = false, lineComment = false, blockComment = false;
  for (let j = from; j < src.length; j++) {
    const c = src[j], next = src[j + 1];
    if (lineComment) { if (c === "\n") lineComment = false; continue; }
    if (blockComment) { if (c === "*" && next === "/") { blockComment = false; j++; } continue; }
    if (quote) {
      if (esc) { esc = false; continue; }
      if (c === "\\") esc = true;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "/" && next === "/") { lineComment = true; j++; continue; }
    if (c === "/" && next === "*") { blockComment = true; j++; continue; }
    if (c === '"' || c === "'" || c === "`") { quote = c; esc = false; continue; }
    if (openers.includes(c)) depth++;
    else if (closers.includes(c)) { depth--; if (!depth && !stopAtSemicolon) return j + 1; }
    else if (stopAtSemicolon && c === ";" && !depth) return j + 1;
  }
  return -1;
}

function buildSource(appSrc) {
  const parts = [];
  for (const name of VARS) {
    const m = new RegExp("var " + name + "\\s*=").exec(appSrc);
    if (!m) throw new Error("var not found in pursell-cup.html: " + name);
    const end = sliceBalanced(appSrc, m.index, "{[", "}]", true);
    if (end < 0) throw new Error("unterminated var: " + name);
    parts.push(appSrc.slice(m.index, end));
  }
  for (const name of FNS) {
    const start = appSrc.indexOf("function " + name + "(");
    if (start < 0) throw new Error("function not found in pursell-cup.html: " + name);
    const end = sliceBalanced(appSrc, appSrc.indexOf("{", start), "{", "}", false);
    if (end < 0) throw new Error("unbalanced function: " + name);
    parts.push(appSrc.slice(start, end));
  }
  return parts.join("\n") + "\nreturn {" + FNS.join(",") + "};";
}

let cachedFactory = null;
function loadEngine(S) {
  if (!cachedFactory) {
    const appSrc = fs.readFileSync(APP, "utf8");
    try { cachedFactory = new Function("S", buildSource(appSrc)); }
    catch (e) { throw new Error("could not build engine from pursell-cup.html: " + e.message); }
  }
  return cachedFactory(S);
}

/* Normalise a state file or a raw Firebase export into the shape the engine
   expects. RTDB stores collections as {id: value} with an explicit `ord`
   because it hands keys back unordered, and collapses a {1:..,2:..} hole map
   into a sparse array with a null at index 0. Both have to be undone or
   pairings scramble and hole numbers shift by one. */
function holeMap(v) {
  if (!v) return {};
  if (!Array.isArray(v)) return v;
  const out = {};
  v.forEach((x, i) => { if (x !== null && x !== undefined) out[i] = x; });
  return out;
}
const ordered = m => (Array.isArray(m) ? m.slice() : Object.values(m || {}))
  .sort((x, y) => (x.ord || 0) - (y.ord || 0));

function normalise(raw, overrides) {
  const o = overrides || {};
  const meta = raw.meta || raw;
  const S = {
    event: meta.event, course: meta.course,
    teams: {
      a: { name: o.teamA || meta.teams.a.name },
      b: { name: o.teamB || meta.teams.b.name }
    },
    si: meta.si, par: meta.par,
    /* The event's own course library, and the event id that scopes anything
       measured for one edition of the trip. Both are optional: an event with a
       single course stores it flat as si/par, which is what 2026 did. */
    courses: raw.courses || meta.courses || undefined,
    eventId: meta.eventId || undefined,
    courseV: meta.courseV, rosterV: meta.rosterV, cfgAt: meta.cfgAt,
    players: ordered(raw.players),
    sessions: ordered(raw.sessions).map(s => ({
      id: s.id, day: s.day, name: s.name || undefined, format: s.format,
      /* nine is the original shorthand; holes is the general form. Keep
         whichever the source had so holesOf() resolves the same way. */
      nine: s.nine, holes: Array.isArray(s.holes) && s.holes.length ? s.holes.slice() : undefined,
      courseId: s.courseId || undefined,
      allowance: s.allowance || undefined,
      si: s.si || undefined, at: s.at,
      matches: ordered(s.matches).map(m => ({
        id: m.id, aIds: m.aIds || [], bIds: m.bIds || [],
        start: m.start, at: m.at
      }))
    })),
    results: {}
  };
  Object.keys(raw.results || {}).forEach(k => {
    const r = raw.results[k];
    S.results[k] = { holes: holeMap(r.holes), scores: holeMap(r.scores),
                     mode: r.mode, updatedBy: r.updatedBy, updatedAt: r.updatedAt };
  });
  return S;
}

function loadState(file, overrides) {
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!raw || !raw.sessions) throw new Error("no sessions in " + file);
  return normalise(raw, overrides);
}

/* ---- source-reading primitives, shared with the test suites -----------
   Every test file used to carry its own copy of the extractor below, none of
   them comment-aware. One apostrophe in prose inside an extracted function
   ("one event's pin") swallowed code silently — sometimes into an error,
   sometimes into a function that still ran and quietly gave wrong answers.
   One scanner, used everywhere, is the fix. */
function appSource() { return fs.readFileSync(APP, "utf8"); }

function extractFn(name, src) {
  const s = src || appSource();
  const start = s.indexOf("function " + name + "(");
  if (start < 0) throw new Error("function not found in pursell-cup.html: " + name);
  const end = sliceBalanced(s, s.indexOf("{", start), "{", "}", false);
  if (end < 0) throw new Error("unbalanced function: " + name);
  return s.slice(start, end);
}
function extractVar(name, src) {
  const s = src || appSource();
  const m = new RegExp("var " + name + "\\s*=").exec(s);
  if (!m) throw new Error("var not found in pursell-cup.html: " + name);
  const end = sliceBalanced(s, m.index, "{[", "}]", true);
  if (end < 0) throw new Error("unterminated var: " + name);
  return s.slice(m.index, end);
}
/* Constants, read from the single source of truth rather than restated in a
   test where they could drift from the app. */
function constArray(name, src) {
  const m = (src || appSource()).match(new RegExp("var\\s+" + name + "\\s*=\\s*\\[([^\\]]+)\\]"));
  if (!m) throw new Error("could not find " + name);
  return m[1].split(",").map(x => Number(x.trim()));
}
function constNum(name, src) {
  const m = (src || appSource()).match(new RegExp("var\\s+" + name + "\\s*=\\s*(\\d+)"));
  if (!m) throw new Error("could not find " + name);
  return Number(m[1]);
}
function constStrings(name, src) {
  const m = (src || appSource()).match(new RegExp("var\\s+" + name + "\\s*=\\s*\\[([^\\]]+)\\]"));
  if (!m) throw new Error("could not find " + name);
  return m[1].split(",").map(x => x.trim().replace(/^["']|["']$/g, ""));
}
function constString(name, src) {
  const m = (src || appSource()).match(new RegExp("var\\s+" + name + "\\s*=\\s*[\"']([^\"']*)[\"']"));
  if (!m) throw new Error("could not find " + name);
  return m[1];
}

module.exports = {
  loadEngine, loadState, normalise, VARS, FNS,
  appSource, extractFn, extractVar,
  constArray, constNum, constStrings, constString
};
