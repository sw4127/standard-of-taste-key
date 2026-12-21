// T1.11, the page Bob judges from (handover §6), and one page for both builds (item D: T1.10's columns too).
// Never shipped.
//
//   node checks/t1-11-page.mjs <path to an export file>
//
// Reads one "Export my record" file and writes `t1-11-check.html` beside it: at the top, each scripted step
// with its expected line, written before he starts, and whether his newest plays meet it; then the last 20
// plays, newest first, one line each in plain words. Nothing is sent anywhere; the page stays beside the
// export, on Bob's computer, and never enters this repository.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BEFORE, BEGAN_WORDS, ENDED_WORDS, esc, isStepOne, local, secondsWords, STEP_ONE, wentBackWords, when } from "./t1-10-page.mjs";

/** FR-T1.11's kinds and values, word for word (core/src/model.ts). */
const KINDS = ["cover", "live", "remix", "instrumental", "several songs", "changed speed or pitch", "official"];
const NEW_FIELDS = ["page_zone", "page_music", "title_says", "page_chapters", "page_chapters_more", "is_music", "music_why"];
const WHY_WORDS = { zone: "the page's category", "page music card": "the page's music tag", "matched song": "a certain match", "his fix": "your fix", "his mark": "your mark" };

const isT111 = (p) => p.title_says !== undefined;
const mmss = (n) => (n >= 3600 ? `${Math.floor(n / 3600)}:${String(Math.floor((n % 3600) / 60)).padStart(2, "0")}` : `${Math.floor(n / 60)}`) + `:${String(n % 60).padStart(2, "0")}`;
const why = (p) => (p.music_why ?? []).map((w) => WHY_WORDS[w] ?? w).join(", ");

/** The page's words for one play's T1.11 fields. */
function musicWords(p) {
  if (!isT111(p)) return "Recorded before T1.11.";
  const v = p.is_music === "music" ? "Music" : p.is_music === "not music" ? "Not music" : p.is_music === "unsure" ? "Unsure" : `Stored as "${p.is_music}", which is not one of the three values.`;
  return p.music_why?.length ? `${v}, because of ${why(p)}.` : `${v}.`;
}
const tagWords = (p) => (!isT111(p) ? "" : p.page_music ? `《${p.page_music.title}》${p.page_music.artist ? ` by ${p.page_music.artist}` : ""}` : "None shown.");
const saysWords = (p) => (!isT111(p) ? "" : p.title_says.length ? `The title says: ${p.title_says.join(", ")}.` : "No version word.");
function marksWords(p) {
  if (!isT111(p)) return "";
  const c = p.page_chapters;
  if (!c?.length) return "None.";
  return `${c.length}${p.page_chapters_more ? " kept (there were more than 60)" : ""}; the first at ${mmss(c[0].second)}, "${c[0].text}".`;
}

const cover = (p) => /翻唱|(?<![A-Za-z0-9])cover(?![A-Za-z0-9])/i.test([p.page_title, ...(p.page_tags ?? [])].join(" "));

/**
 * The six scripted steps (handover §6, with step 1 as amended on 2026-12-21: the page shows no category, so
 * a music video is one that shows Bilibili's music tag). Each gives its expected line and, from the newest
 * plays recorded by T1.11, whether it is met: "Met", "Not met", or "Not done yet" when no play fits the step.
 */
export function steps(plays) {
  const t = plays.filter(isT111);
  const first = (f) => t.find(f);
  const s1 = first((p) => p.page_music);
  const s2 = first((p) => !p.page_music && p.match_state !== "certain" && p.match_state !== "fixed by me" && p.match_state !== "not a song");
  const s3 = first(cover);
  const s4 = first((p) => p.page_chapters?.length);
  const old = plays.filter((p) => !isT111(p));
  const oldClean = old.every((p) => NEW_FIELDS.every((k) => !(k in p)));
  const said = (p) => `"${p.page_title}" (${when(p.started_at)})`;
  return [
    {
      n: 1, todo: "Play any video that shows Bilibili's music tag (发现《…》 among its tags) for at least 30 seconds.",
      expected: "The tag's song title is shown; Music, because of the page's music tag.",
      met: !s1 ? null : s1.is_music === "music" && s1.music_why.includes("page music card"),
      seen: s1 ? `${said(s1)}: ${tagWords(s1)} ${musicWords(s1)}` : "",
    },
    {
      n: 2, todo: "Play any video that is plainly no music (a game, a talk, a review), with no music tag, for at least 30 seconds.",
      expected: "Unsure; never Not music.",
      met: !s2 ? null : s2.is_music === "unsure",
      seen: s2 ? `${said(s2)}: ${musicWords(s2)}` : "",
    },
    {
      n: 3, todo: "Play any video whose title holds 翻唱 or \"cover\" for at least 30 seconds.",
      expected: "The title says: cover.",
      met: !s3 ? null : s3.title_says.includes("cover"),
      seen: s3 ? `${said(s3)}: ${saysWords(s3)}` : "",
    },
    {
      n: 4, todo: "Play any video whose description lists several songs with time marks (such as 00:00 and 03:41) for at least 30 seconds.",
      expected: "The number of marks, and the first mark's time and text, as the description shows them.",
      // The page cannot see the description, so it shows what was kept and he reads it against the video's page.
      met: !s4 ? null : s4.page_chapters.length >= 2 && s4.page_chapters.every((c) => Number.isFinite(c.second)) ? "compare" : false,
      seen: s4 ? `${said(s4)}: ${marksWords(s4)} Read it against the description on the video's page.` : "",
    },
    {
      n: 5, todo: "Nothing to do. Look at Bilibili's pages, the toolbar, The Key's panel and its settings.",
      expected: "Nothing of The Key's looks different anywhere. You judge this one by eye; this page cannot.",
      met: null, seen: "", byEye: true,
    },
    {
      n: 6, todo: "Nothing to do.",
      expected: "Plays from before this build are still in your export, with none of the new fields.",
      met: old.length ? oldClean : null,
      seen: old.length ? `${old.length} plays from before this build; ${oldClean ? "none has" : "some have"} a new field.` : "No play from before this build is in this export.",
    },
  ];
}

/** What would fail T1.11 on any play of the export, whatever the steps: each line is a fault. */
export function faults(plays) {
  const out = [];
  for (const p of plays) {
    if (p.is_music === "not music" && p.match_state !== "not a song") out.push(`"${p.page_title}" reads Not music without your mark.`);
    // Amended 2026-12-21: a category number from the page's own state may be stored (digits only); anything else is a fault.
    if ("page_zone" in p && !/^[1-9][0-9]{0,4}$/.test(String(p.page_zone))) out.push(`"${p.page_title}" has a category stored that is not a Bilibili category number.`);
    for (const k of p.title_says ?? []) if (!KINDS.includes(k)) out.push(`"${p.page_title}" has "${k}" as a title word, which is not one of the seven.`);
    if (isT111(p) && !["music", "not music", "unsure"].includes(p.is_music)) out.push(`"${p.page_title}" has no music value.`);
  }
  return out;
}

/** The page, from an export's parsed JSON. */
export function renderCheckPage(exported, shown = 20) {
  const plays = [...(exported?.D1_plays ?? [])].sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)) || String(b.play_id).localeCompare(String(a.play_id)));
  const last = plays.slice(0, shown);
  const stepRows = steps(plays)
    .map((s) => {
      const verdict = s.byEye ? "By eye" : s.met === null ? "Not done yet" : s.met === "compare" ? "Read it against the page" : s.met ? "Met" : "Not met";
      const cls = s.byEye || s.met === null || s.met === "compare" ? "" : s.met ? "ok" : "bad";
      return `<tr><td class="n">${s.n}</td><td>${esc(s.todo)}</td><td>${esc(s.expected)}</td><td class="${cls}"><b>${verdict}</b>${s.seen ? `<br>${esc(s.seen)}` : ""}</td></tr>`;
    })
    .join("\n");
  const f = faults(plays);
  const rows = last
    .map((p) => {
      const how = p.began_how === undefined ? BEFORE : (BEGAN_WORDS[p.began_how] ?? `Stored as "${p.began_how}".`);
      const ended = p.began_how === undefined ? "" : isStepOne(p) ? STEP_ONE : (ENDED_WORDS[p.ended_how] ?? "");
      return `<tr><td class="t">${esc(when(p.started_at))}</td><td>${esc(p.page_title)}</td><td>${esc(musicWords(p))}</td><td>${esc(tagWords(p))}</td><td>${esc(saysWords(p))}</td><td>${esc(marksWords(p))}</td><td>${esc(how)}</td><td>${esc(ended)}</td><td>${esc(wentBackWords(p))}</td><td>${esc(secondsWords(p))}</td></tr>`;
    })
    .join("\n");
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>T1.10 and T1.11 check: your last plays</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; margin: 2rem auto; max-width: 90rem; padding: 0 1rem; color: #1b2220; }
  h1 { font-size: 1.4rem; } h2 { font-size: 1.15rem; margin-top: 2rem; }
  table { border-collapse: collapse; width: 100%; } th, td { text-align: left; padding: .45rem .6rem; border-bottom: 1px solid #d5ddd8; vertical-align: top; }
  td.t, td.n { white-space: nowrap; } td.ok { color: #1d5c3a; } td.bad { color: #a01c1c; } p.fault { color: #a01c1c; font-weight: 600; }
</style></head><body>
<h1>Your checks, and your last ${last.length} plays</h1>
<p>From the export made ${esc(local(exported?.exported_at))} (local time). This page was made on your computer and goes nowhere. Do the steps in order, then export once and make this page again.</p>
<h2>The steps</h2>
<table><thead><tr><th>Step</th><th>What to do</th><th>Expected</th><th>Your newest plays</th></tr></thead>
<tbody>
${stepRows}
</tbody></table>
${f.length ? f.map((x) => `<p class="fault">${esc(x)}</p>`).join("\n") : "<p>No play in this export breaks a rule of T1.11.</p>"}
<h2>Your last ${last.length} plays, newest first</h2>
<table><thead><tr><th>Began at</th><th>Video</th><th>Music?</th><th>Music tag</th><th>Title words</th><th>Time marks</th><th>How it began</th><th>How it ended</th><th>Went back to</th><th>Seconds</th></tr></thead>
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
    console.error("Give the path of an export file: node checks/t1-11-page.mjs <export.json>");
    process.exit(1);
  }
  const out = join(dirname(resolve(path)), "t1-11-check.html");
  writeFileSync(out, renderCheckPage(JSON.parse(readFileSync(path, "utf8"))), "utf8");
  console.log(`Written: ${out}`);
}
