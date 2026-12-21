// T1.10, the page Bob judges from (handover §6). Never shipped.
//
//   node checks/t1-10-page.mjs <path to an export file>
//
// Reads one "Export my record" file and writes `t1-10-check.html` beside it: the last 20 plays, newest
// first, one line each in plain words, and one line at the top counting how many say "unknown" for how
// they began. Nothing is sent anywhere; the page stays beside the export, on Bob's computer, and never
// enters this repository.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** FR-T1.10's nine values of `began_how`, each said in plain words to the person whose record it is. */
export const BEGAN_WORDS = {
  "his search": "You opened it from a Bilibili search.",
  "his click on the side list": "You clicked it in the list beside the player.",
  "his click in a list": "You clicked it in the list it belongs to.",
  "his click elsewhere": "You chose it yourself: from another page, a link on the page, or the player's own buttons.",
  "his replay": "You started it again after it ended.",
  "next in a list, by the player": "The player brought it on by itself: the next item of the list.",
  "autoplay, by the player": "The player brought it on by itself (autoplay).",
  "repeated by the player": "The player played it again by itself after it ended (loop).",
  unknown: "Not known how it began.",
};
export const BEFORE = "Recorded before this build, so how it began was not kept.";
/** A play stored by T1.10's first step (commit e755666), which kept how a play began and nothing else new. */
export const STEP_ONE = "Recorded by the first step of this build, which kept only how a play began.";
export const isStepOne = (p) => p.began_how !== undefined && p.ended_how === undefined;

/** FR-T1.10's four values of `ended_how`, in plain words. */
export const ENDED_WORDS = {
  "played to its end": "It played to its end.",
  "he moved to another video": "You moved to another video before its end.",
  "he left or closed the page": "You left or closed the page before its end.",
  unknown: "Not known: still playing, or it stopped another way.",
};

/** Seconds of the video as minutes and seconds: 75 is 1:15. */
const mmss = (n) => `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, "0")}`;
/** What he went back to, in plain words. */
export function wentBackWords(p) {
  if (p.began_how === undefined || isStepOne(p)) return "";
  const list = p.went_back ?? [];
  if (!list.length) return "Nothing.";
  const parts = list.map((w) => `${mmss(w.start)} to ${mmss(w.end)}`).join("; ");
  return `${parts}${p.went_back_more ? "; and more than 20 in all" : ""}.`;
}
/** Seconds heard, sounding and in view, in one line. */
export function secondsWords(p) {
  if (p.began_how === undefined || isStepOne(p)) return `${p.heard_seconds} heard.`;
  return `${p.heard_seconds} heard, ${p.sounding_seconds ?? "?"} with sound on, ${p.in_view_seconds ?? "?"} in view.`;
}

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const when = (iso) => (iso ? iso.replace("T", " ").slice(0, 16) : "");
/**
 * A time shown in this computer's local time. The export's own time is written in UTC (it ends in "Z"); a
 * time with no zone, as the play times are, is read as local already and comes out as it went in.
 */
export function local(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return when(iso);
  const two = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** The page, from an export's parsed JSON. */
export function renderCheckPage(exported, shown = 20) {
  const plays = [...(exported?.D1_plays ?? [])].sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)) || String(b.play_id).localeCompare(String(a.play_id)));
  const last = plays.slice(0, shown);
  const unknown = last.filter((p) => p.began_how === "unknown").length;
  const before = last.filter((p) => p.began_how === undefined).length;
  const stepOne = last.filter(isStepOne).length;
  const rows = last
    .map((p) => {
      const how = p.began_how === undefined ? BEFORE : (BEGAN_WORDS[p.began_how] ?? `Stored as "${p.began_how}", which is not one of the nine values.`);
      const chose = p.began_how === undefined || p.began_how === "unknown" ? "" : Object.keys(BEGAN_WORDS).indexOf(p.began_how) < 5 ? "you" : "player";
      const ended = p.began_how === undefined ? "" : isStepOne(p) ? STEP_ONE : (ENDED_WORDS[p.ended_how] ?? (p.ended_how === undefined ? "" : `Stored as "${p.ended_how}", which is not one of the four values.`));
      return `<tr><td class="t">${esc(when(p.started_at))}</td><td>${esc(p.page_title)}</td><td class="${chose}">${esc(how)}</td><td>${esc(ended)}</td><td>${esc(wentBackWords(p))}</td><td>${esc(secondsWords(p))}</td></tr>`;
    })
    .join("\n");
  const allUnknown = plays.filter((p) => p.began_how === "unknown").length;
  const allBefore = plays.filter((p) => p.began_how === undefined).length;
  const allStepOne = plays.filter(isStepOne).length;
  const n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
  /** "3 were recorded before this build and 2 by its first step, which kept only how a play began" */
  const older = (b, f) =>
    [b ? `${n(b, "was", "were")} recorded before this build` : "", f ? `${n(f, "was", "were")} recorded by this build's first step, which kept only how a play began` : ""]
      .filter(Boolean)
      .join(" and ")
      .replace(/^(\d+) (was|were) recorded before this build and (\d+) (was|were) recorded by this build's/, "$1 $2 recorded before this build and $3 by its");
  const count =
    (last.length === 1
      ? `This one play ${unknown ? "says" : "does not say"} "unknown" for how it began.`
      : `Of these ${last.length} plays, ${n(unknown, "says", "say")} "unknown" for how ${unknown === 1 ? "it" : "they"} began.`) +
    (before || stepOne ? ` ${older(before, stepOne)}.` : "") +
    (plays.length > last.length
      ? ` In the whole export, ${allUnknown} of ${plays.length} plays ${allUnknown === 1 ? "says" : "say"} "unknown"${allBefore || allStepOne ? `; ${older(allBefore, allStepOne)}` : ""}.`
      : "");
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>T1.10 check: your last plays</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; margin: 2rem auto; max-width: 70rem; padding: 0 1rem; color: #1b2220; }
  h1 { font-size: 1.4rem; } p.count { font-size: 1.1rem; font-weight: 600; }
  table { border-collapse: collapse; width: 100%; } th, td { text-align: left; padding: .45rem .6rem; border-bottom: 1px solid #d5ddd8; vertical-align: top; }
  td.t, td.n { white-space: nowrap; } td.n { text-align: right; } td.you { color: #1d5c3a; } td.player { color: #7a3d12; }
</style></head><body>
<h1>Your last ${last.length} plays, newest first</h1>
<p class="count">${esc(count)}</p>
<p>From the export made ${esc(local(exported?.exported_at))} (local time on the computer that made this page; the plays are in the browser's local time). Green: a play you chose. Brown: a play the player brought on. This page was made on your computer and goes nowhere.</p>
<table><thead><tr><th>Began at</th><th>Video</th><th>How it began</th><th>How it ended</th><th>What you went back to (minute:second)</th><th>Seconds</th></tr></thead>
<tbody>
${rows}
</tbody></table>
</body></html>
`;
}

// Run as a script: read the export named on the command line, write the page beside it.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const path = process.argv[2];
  if (!path) {
    console.error("Give the path of an export file: node checks/t1-10-page.mjs <export.json>");
    process.exit(1);
  }
  const out = join(dirname(resolve(path)), "t1-10-check.html");
  writeFileSync(out, renderCheckPage(JSON.parse(readFileSync(path, "utf8"))), "utf8");
  console.log(`Written: ${out}`);
}
