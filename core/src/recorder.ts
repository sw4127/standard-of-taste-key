/**
 * T1.9 A record with the panel closed (FR-T1.9, Amendment of 2026-11-14). The extension's background
 * part hears the content script's messages while no side panel is open, and keeps each play in D1, the
 * store the panel reads, marked `recorded_with: "panel closed"`. It makes no network call, matches
 * nothing and draws nothing: matching waits until the panel is opened. Nothing here leaves the browser.
 *
 * One rule decides whether any play may be stored, by the background part or by the open panel
 * (mayStore): never while recording is paused, and never a play that began before recording was last
 * switched back on or before the last erase.
 */
import { withEvidence } from "./evidence";
import { localIso } from "./localtime";
import type { LivePage, PageFacts, PlayRow } from "./model";
import { getPlay, loadSettings, updatePlay, updatePlays, type Settings } from "./storage";
import { zoneTid } from "./zones";

export { localIso };

/** The play's ID, the same one the open panel uses for the same viewing (NowPlaying). */
export const playIdOf = (token: string) => `play-${token}`;

export type StoreRule = Pick<Settings, "recording_paused" | "recording_resumed_at" | "last_erased_at">;

/** FR-T1.9 point 4 and point 5: may a new play that began at `started_at` (local time) be stored now? */
export function mayStore(started_at: string, s: StoreRule | null | undefined): boolean {
  if (s?.recording_paused) return false;
  const erased = s?.last_erased_at ? localIso(new Date(s.last_erased_at)) : "";
  const since = [s?.recording_resumed_at ?? "", erased].sort().at(-1)!;
  return !since || started_at >= since;
}

const pageFields = (f: PageFacts) => ({
  video_id: f.video_id, part_number: f.part_number, page_title: f.page_title, uploader_name: f.uploader_name, uploader_id: f.uploader_id,
  list_title: f.list_title, list_position: f.list_position, page_tags: f.page_tags,
});

/**
 * FR-T1.10: the new fields of a play, from one message and the row already stored. Never given to a row
 * stored before T1.10 (it has no began_how): that row stays exactly as it was. How it began and which play
 * it repeats are kept from when the row was first stored; seconds only grow and never pass seconds heard;
 * how it ended is the latest known, except that a play that reached its end has "played to its end".
 */
export function t110Fields(msg: LivePage, earlier: PlayRow | null, heard: number, reached_end: PlayRow["reached_end"]): Partial<PlayRow> {
  if (earlier ? earlier.began_how === undefined : msg.began_how === undefined) return {};
  const most = (a: number | undefined, b: number | undefined) => Math.min(heard, Math.max(a ?? 0, b ?? 0));
  const back = (msg.went_back?.length ?? 0) >= (earlier?.went_back?.length ?? 0) ? msg.went_back : earlier?.went_back;
  const ended_how = reached_end === "yes" ? "played to its end" : (msg.ended_how ?? earlier?.ended_how ?? "unknown");
  const replay_of = earlier ? earlier.replay_of : msg.replay_of;
  return {
    ended_how,
    went_back: back ?? [],
    ...(msg.went_back_more || earlier?.went_back_more ? { went_back_more: true as const } : {}),
    ...(replay_of ? { replay_of } : {}),
    sounding_seconds: most(earlier?.sounding_seconds, msg.sounding_seconds),
    in_view_seconds: most(earlier?.in_view_seconds, msg.in_view_seconds),
  };
}

/**
 * FR-T1.11: what the page said about the video, from one message and the row already stored. A row stored
 * before T1.11 (it has no `title_says`) gets nothing and stays exactly as it was. Each addition is kept from
 * the first message that carried it and never changed after: the page is read only once it shows this video,
 * so the first value read is this video's, and a later one could already be the next video's.
 * `title_says` and `is_music` are made from the row itself (core/src/evidence.ts, withEvidence).
 */
export function t111Fields(msg: LivePage, earlier: PlayRow | null): Partial<PlayRow> {
  if (earlier && earlier.title_says === undefined) return {};
  const music = earlier?.page_music ?? msg.page_music;
  // A zone from a message counts only in the form the content script sends: digits, no name.
  const zone = earlier?.page_zone ?? (zoneTid(msg.page_zone) !== undefined ? msg.page_zone : undefined);
  const chapters = earlier?.page_chapters ?? msg.page_chapters;
  const more = earlier?.page_chapters ? earlier.page_chapters_more : msg.page_chapters_more;
  return {
    title_says: earlier?.title_says ?? [],
    ...(music ? { page_music: music } : {}),
    ...(zone ? { page_zone: zone } : {}),
    ...(chapters ? { page_chapters: chapters, ...(more ? { page_chapters_more: true as const } : {}) } : {}),
  };
}

/**
 * The row to store for one message, or null when there is nothing to store: a page that is not a
 * video page, or a video not yet heard for a second (T1.9 defect fix: a row is never begun at 0 seconds,
 * so a video that never played leaves none). An earlier row for the same play is added to, never
 * replaced: its start, how it was recorded, its length and anything the panel matched are kept, and it
 * never takes another video's page.
 */
export function rowFor(msg: LivePage, earlier: PlayRow | null, at: string): PlayRow | null {
  const f = msg.facts;
  if (!f) return null;
  if (!earlier && msg.heard_seconds < 1) return null;
  if (earlier && (earlier.video_id !== f.video_id || earlier.part_number !== f.part_number)) return null;
  const heard = Math.max(earlier?.heard_seconds ?? 0, msg.heard_seconds);
  const reached_end: PlayRow["reached_end"] = msg.ended || earlier?.reached_end === "yes" ? "yes" : "no";
  // The first length read for a play is its own; a later different one would be the next video's.
  const length = earlier?.duration_seconds ?? msg.duration_seconds;
  const extra = length ? { duration_seconds: length } : {};
  const t10 = t110Fields(msg, earlier, heard, reached_end);
  const t11 = t111Fields(msg, earlier);
  if (earlier && earlier.match_rule_version) return withEvidence({ ...earlier, ...extra, heard_seconds: heard, reached_end, ...t10, ...t11 });
  // Not matched yet: the page's latest facts are taken, since Bilibili can redraw a title late.
  if (earlier) return withEvidence({ ...earlier, ...pageFields(f), ...extra, heard_seconds: heard, reached_end, ...t10, ...t11 });
  return withEvidence({
    play_id: playIdOf(msg.play_token), source: "live page", ...pageFields(f),
    started_at: msg.began_at ?? at, heard_seconds: heard, reached_end,
    // Not matched yet: the empty rule version says the rule has not been tried on this play.
    recording_id: "", match_state: "unsure", match_rule_version: "",
    recorded_with: "panel closed", ...extra,
    // FR-T1.10: set once, here, when the play is first stored; the branches above never change it.
    ...(msg.began_how ? { began_how: msg.began_how } : {}),
    ...t10,
    // FR-T1.11
    ...t11,
  });
}

/** FR-T1.10: is another play (the one a replay repeats) on the record? A read of that play only, never of the play being stored. */
const onRecord = async (db: IDBDatabase, play_id: string) => !!(await getPlay(db, play_id));

/**
 * Store one message's play while the panel is closed. Returns the row stored, or null. The row is read
 * and written in one transaction, so a mark the opening panel writes meanwhile (counted_at_opening) is
 * never lost.
 */
export async function recordClosed(db: IDBDatabase, msg: LivePage, at: string = localIso()): Promise<PlayRow | null> {
  if (!msg.facts) return null;
  const settings = await loadSettings(db);
  if (settings?.recording_paused) return null;
  // FR-T1.10: a replay names the play it repeats only if that play is on the record (one begun while paused is not).
  const named = msg.replay_of && !(await onRecord(db, msg.replay_of)) ? { ...msg, replay_of: undefined } : msg;
  let kept: PlayRow | null = null;
  await updatePlay(db, playIdOf(msg.play_token), (earlier) => {
    const row = rowFor(named, earlier, at);
    // A play already on the record is added to (paused was refused above); a new one must pass the whole rule.
    if (!row || (!earlier && !mayStore(row.started_at, settings))) return null;
    kept = row;
    return earlier && JSON.stringify(earlier) === JSON.stringify(row) ? null : row;
  });
  return kept;
}

/** A play the rule has not yet been tried on, and the person has not fixed: kept with the panel closed, matching waits for the panel. */
export const needsRule = (p: PlayRow) => !p.match_rule_version && p.match_state !== "fixed by me" && p.match_state !== "not a song";

/**
 * A lookup that could not reach MusicBrainz (it refuses some calls with "busy", HTTP 503) has not tried
 * the rule: the play is kept as not yet tried, so the panel tries it again later (FR-T1.9, point 3).
 */
export const lookupFailed = (p: PlayRow): PlayRow => ({ ...p, match_rule_version: "" });

/** FR-T1.9 point 3: a play stored with the panel closed that no opening of the panel has counted yet. */
export const uncounted = (p: PlayRow) => p.recorded_with === "panel closed" && !p.counted_at_opening;

/**
 * FR-T1.9 point 3 (defect fix of 2026-11-15): when the panel opens, count the plays stored with the panel
 * closed that no earlier opening counted, and mark each as counted by this one. One transaction, so two
 * panels opening at once never both count a play. Naming a song never touches the mark: a lookup
 * MusicBrainz refused never makes a play count again, and a play named early is still counted once.
 */
export async function countClosedAtOpening(db: IDBDatabase, at: string = localIso()): Promise<number> {
  const marked = await updatePlays(db, (p) => (uncounted(p) ? { ...p, counted_at_opening: at } : null));
  return marked.length;
}
