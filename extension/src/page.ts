/**
 * T1.2: what the content script reads from the Bilibili page already open (FR-T1.2). It reads the page
 * in front of the user, never fetches anything from Bilibili, and never reads comments or history.
 * Pure functions over a Document, so the test can feed them a page-shaped fixture.
 */

import { isRemovedVideoTitle } from "@sot/core/src/match/removed";
import type { BeganHow, LivePage, PageFacts } from "@sot/core/src/model";
export type { PageFacts };

const BV = /\/video\/(BV[0-9A-Za-z]{10})/;
const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

export function videoIdOf(url: string): string | null {
  return BV.exec(url)?.[1] ?? null;
}

export function readPage(doc: Document, url: string): PageFacts | null {
  const video_id = videoIdOf(url);
  if (!video_id) return null;
  const u = new URL(url);
  const og = doc.querySelector('meta[property="og:title"]')?.getAttribute("content") ?? "";
  const page_title = text(doc.querySelector("h1.video-title")) || text(doc.querySelector("h1")) || og.replace(/_哔哩哔哩_bilibili$/, "").trim();

  // FR-CORE-1 v7, step 4: Bilibili's notice for a removed video is not a video; nothing is read or stored.
  if (isRemovedVideoTitle(page_title)) return null;

  // One uploader shows .up-name; a video by several shows .staff-name, the first being the uploader.
  const up = doc.querySelector<HTMLAnchorElement>("a.up-name, .up-name, .staff-name");
  const upLink = up?.closest("a") ?? up;
  const href = (upLink as HTMLAnchorElement | null)?.getAttribute?.("href") ?? "";
  const uploader_name = text(up) || doc.querySelector('meta[name="author"]')?.getAttribute("content") || "";
  const uploader_id = /space\.bilibili\.com\/(?:[^/]+\/)?(\d+)/.exec(href)?.[1] ?? "";

  const pod = doc.querySelector(".video-pod__header .title, .base-video-sections-v1 .first-line-title, .video-sections-head_first-line .first-line-title");
  const items = [...doc.querySelectorAll(".video-pod__item, .video-section-list .video-episode-card")];
  const active = items.findIndex((el) => el.classList.contains("active") || el.querySelector(".active") !== null);

  const page_tags = [...doc.querySelectorAll(".tag-link")].map((e) => text(e).replace(/^#/, "")).filter(Boolean);
  const p = Number(u.searchParams.get("p") ?? "1");

  return {
    video_id,
    part_number: Number.isFinite(p) && p > 0 ? p : 1,
    page_title,
    uploader_name: uploader_name.trim(),
    uploader_id,
    list_title: text(pod),
    list_position: active >= 0 ? active + 1 : null,
    page_tags,
  };
}

/**
 * Local time, ISO without zone, as D1's started_at is kept (FR-T1.9: a play's start). A copy of
 * core/src/localtime.ts, kept here because content.js must stand alone: a helper shared with the
 * background part would be split into a chunk the content script cannot import. t1-9.test.ts checks
 * the two agree, and scripts/check-content.mjs fails the build if content.js imports anything.
 */
export function localIso(d: Date = new Date()): string {
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
}

/** How long to wait for Bilibili to redraw the title after it has changed the address. */
export const TITLE_WAIT_MS = 4000;

/**
 * Bilibili changes the address to the next video before it redraws the title, so for a moment the page
 * shows the new video with the last one's title (Bob's five-video check). Wait for the title to change,
 * up to TITLE_WAIT_MS; two videos can share a title, so after that the title is taken as it is.
 */
export function titleStillOld(prev: PageFacts | null, next: PageFacts, waitedMs: number): boolean {
  const newVideo = !!prev && (next.video_id !== prev.video_id || next.part_number !== prev.part_number);
  return newVideo && next.page_title === prev!.page_title && waitedMs < TITLE_WAIT_MS;
}

/**
 * T1.9 defect fix (2026-11-15): a page changing video has settled once what it shows (address, part and
 * title) has stayed the same this long. A tab Chrome restored showed one video's page for a second while
 * its player had already loaded the next (Bob's check 3).
 */
export const SETTLE_MS = 3000;

/** The page's media element: a plain <video>, or Bilibili's own player element where it uses one. */
export function mediaOf(doc: Document): HTMLMediaElement | null {
  return doc.querySelector<HTMLMediaElement>("video") ?? doc.querySelector<HTMLMediaElement>("bwp-video");
}

// ---- T1.10: how a play began (FR-T1.10, `began_how`) ------------------------------------------------------
//
// Only kinds are kept: never the address he came from, his search words, or the text or name of what he
// clicked (E-R5). A value other than "unknown" is given only on the evidence FR-T1.10 names (E-R6).

/** "His own action" in the seconds before a change of video: FR-T1.10 says "the seconds before"; five, from the handover. */
export const ACTION_WINDOW_MS = 5000;
/**
 * The player's own loop restarts at once and its autoplay within a few seconds of the end. A start or change
 * later than this after the end may be his own (a headphone button, a media key, Chrome's media controls make
 * no event on the page), so it is never put down to the player: it reads "unknown".
 */
export const PLAYER_WINDOW_MS = 15000;
/** A loop with no end reported: an action of his this close before it may be his own drag back, so it reads "unknown". */
export const RESTART_ACTION_MS = 3000;

/**
 * Where on Bilibili's video page a click of his landed, as a kind. Checked on the live page on 2026-12-11:
 * the side list is `.recommend-list-v1` (it holds "接下来播放" and the recommendations, links that change video
 * inside the page); the list a video belongs to is `.video-pod` (its items are `.video-pod__item`, with no
 * link); `.base-video-sections-v1`, `.video-section-list` and `.multi-page` are the older list layouts that
 * readPage already reads. "video link": any other link to a video, or the player's own previous and next
 * buttons. "other": any other click or key. "away": a click that opens another tab or window, which does not
 * change the video in this page.
 */
export type ActionKind = "side list" | "list" | "video link" | "other" | "away";
export interface ActionMark {
  at: number;
  kind: ActionKind;
}

const SIDE_LIST = ".recommend-list-v1";
const LIST = ".video-pod, .base-video-sections-v1, .video-section-list, .multi-page";
/** A video inside the side list is a link to a video; inside a list, one of its items. A click on anything else there (a switch, a header, blank space, the scroll bar) chose no video. */
const SIDE_LIST_VIDEO = "a[href*='/video/BV']";
const LIST_ITEM = ".video-pod__item, .video-episode-card, .multi-page li";
const PLAYER_STEP = ".bpx-player-ctrl-next, .bpx-player-ctrl-prev";

/** The kind of one click, tap or key press. Nothing of the element is kept but this word. */
export function actionKind(target: EventTarget | null, e: { type: string; button?: number; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }): ActionKind {
  if (e.type === "keydown") return "other";
  const el = target instanceof Element ? target : null;
  const link = el?.closest("a");
  const newTab = e.type === "auxclick" || (e.button ?? 0) !== 0 || !!e.ctrlKey || !!e.metaKey || !!e.shiftKey || (link?.getAttribute("target") ?? "").toLowerCase() === "_blank";
  if (link && newTab) return "away";
  if (!el) return "other";
  if (el.closest(SIDE_LIST)) return el.closest(SIDE_LIST_VIDEO) ? "side list" : "other";
  if (el.closest(LIST)) return el.closest(LIST_ITEM) ? "list" : "other";
  if (el.closest(PLAYER_STEP) || /\/video\/BV/.test(link?.getAttribute("href") ?? "")) return "video link";
  return "other";
}

/**
 * The first play of a page that was opened on a video's address. `navigation` is the browser's own word for
 * how the page was opened ("navigate", "reload", "back_forward", "prerender"); `referrer` is the page the link
 * was on. Only its host is looked at, here, and nothing of it is kept. A tab the browser restores is opened as
 * "back_forward", so it reads "unknown", as does a reload, or a page opened with no page before it (an
 * address typed in, a bookmark, another program).
 */
export function beganOnOpen(navigation: string | undefined, referrer: string, url = ""): BeganHow {
  if (navigation !== "navigate" || !referrer) return "unknown";
  // Found on the live page on 2026-12-21 (T1.10 item C): Bilibili can move a video page to its own
  // /zh-Hans/video/… address a second after it opens, as a new page load whose referrer is the same video's
  // first address. Such a referrer says nothing of how he came to the video (a restored tab would read as his
  // click), so it reads "unknown".
  const here = videoIdOf(url);
  if (here && videoIdOf(referrer) === here) return "unknown";
  let host = "";
  try {
    host = new URL(referrer).hostname;
  } catch {
    return "unknown";
  }
  return host === "search.bilibili.com" ? "his search" : "his click elsewhere";
}

/**
 * The video changed inside the page (Bilibili changes video without loading a new page).
 * - His click: a click of his on a video, at most ACTION_WINDOW_MS before the change, and, if the last video
 *   had reached its end, after that end: a click made before the end never chose what came after it.
 * - By the player: the last video reached its end and he did nothing at all from the end to the change.
 * - Anything else is "unknown".
 */
export function beganOnChange(o: { changeAt: number; endedAt?: number; action?: ActionMark; nextInList: boolean }): BeganHow {
  const a = o.action;
  const sinceEnd = (x: ActionMark) => o.endedAt === undefined || x.at > o.endedAt;
  const near = !!a && a.at <= o.changeAt && o.changeAt - a.at <= ACTION_WINDOW_MS && sinceEnd(a);
  if (near && a.kind === "side list") return "his click on the side list";
  if (near && a.kind === "list") return "his click in a list";
  if (near && a.kind === "video link") return "his click elsewhere";
  const soon = o.endedAt !== undefined && o.changeAt - o.endedAt <= PLAYER_WINDOW_MS;
  if (soon && (!a || a.at <= o.endedAt!)) return o.nextInList ? "next in a list, by the player" : "autoplay, by the player";
  return "unknown";
}

/** The same video started again after its end: his replay if he acted between the end and the new start, the player's loop if he did nothing. */
export function beganOnReplay(o: { endedAt?: number; action?: ActionMark; at: number }): BeganHow {
  if (o.endedAt === undefined) return "unknown";
  const a = o.action;
  if (a && a.at > o.endedAt && a.kind !== "away") return "his replay";
  if ((!a || a.at <= o.endedAt) && o.at - o.endedAt <= PLAYER_WINDOW_MS) return "repeated by the player";
  return "unknown";
}

/** The player starting the video over from its last two seconds to its first two: its loop, which may report no end. */
export function isRestart(pos: number | null, currentTime: number, duration: number | undefined): boolean {
  return !!duration && pos !== null && pos >= duration - 2 && currentTime < 2;
}

/** Is `next` the item after `prev` in the same list: the next part of one video, or the next item of the same named list? */
export function isNextInList(prev: PageFacts | null, next: PageFacts | null): boolean {
  if (!prev || !next) return false;
  if (prev.video_id === next.video_id) return next.part_number === prev.part_number + 1;
  return !!prev.list_title && prev.list_title === next.list_title && prev.list_position !== null && next.list_position === prev.list_position + 1;
}

/** FR-T1.10: at most this many stretches gone back to are kept per play; `went_back_more` says there were more. */
export const WENT_BACK_MAX = 20;
/** A move of the player backwards by more than this many seconds is a move back; less is the player's own jitter. */
export const BACK_MIN_S = 1;

/** One stretch heard again after a move back: the second it starts and the second it ends (FR-T1.10). */
export interface Stretch {
  start: number;
  end: number;
}

/** What is true at one moment of play: could he hear it (FR-T1.10 sounding), was the tab the one in view. */
export interface Moment {
  sounding: boolean;
  inView: boolean;
  /** The video's length, when the player knows it: a jump from its last seconds to its first is the player starting over, not a move back. */
  duration?: number;
}

/**
 * Seconds heard: play time only. Pauses, seeks and buffering add nothing; a jump forward is not
 * counted as heard.
 *
 * T1.10: each second counted as heard is also counted as sounding and as in view when it was, so neither
 * can exceed seconds heard; a move backwards opens a stretch heard again, from where he landed to where
 * he stopped hearing it, never past the second he moved back from (what follows is new, not heard again).
 */
export class HeardClock {
  private last: number | null = null;
  /** The last position seen, playing or not: a move back while paused is still a move back. */
  private pos: number | null = null;
  /** The second of the video it was at when last told. */
  get position() {
    return this.pos;
  }
  /** The stretch being heard again, and the second he moved back from. */
  private open: { start: number; end: number; from: number } | null = null;
  heard = 0;
  sounding = 0;
  inView = 0;
  ended = false;
  wentBack: Stretch[] = [];
  wentBackMore = false;
  /** Call on every timeupdate. */
  tick(currentTime: number, playing: boolean, moment: Moment = { sounding: true, inView: true }) {
    const restart = isRestart(this.pos, currentTime, moment.duration);
    if (this.pos !== null && currentTime < this.pos - BACK_MIN_S && !restart) this.moveBack(this.pos, currentTime);
    else if (this.pos !== null && currentTime > this.pos + 2) this.close(); // a jump forward ends a stretch
    this.pos = currentTime;
    if (!playing) {
      this.last = null;
      return;
    }
    if (this.last !== null) {
      const d = currentTime - this.last;
      if (d > 0 && d < 2) {
        // a seek jumps more than 2 s, or backwards
        this.heard += d;
        if (moment.sounding) this.sounding += d;
        if (moment.inView) this.inView += d;
        if (this.open) {
          this.open.end = Math.min(currentTime, this.open.from); // never past the second he moved back from
        }
      }
    }
    this.last = currentTime;
  }
  private moveBack(from: number, to: number) {
    this.close();
    // A second move back inside a stretch keeps the furthest point heard before as its limit.
    this.open = { start: to, end: to, from };
    this.last = null;
  }
  private close() {
    const o = this.open;
    this.open = null;
    if (!o || o.end - o.start < 1) return; // nothing heard again
    if (this.wentBack.length >= WENT_BACK_MAX) {
      this.wentBackMore = true;
      return;
    }
    this.wentBack.push({ start: Math.floor(o.start), end: Math.round(o.end) });
  }
  /** The stretches as they stand, the one being heard included. */
  stretches(): { went_back: Stretch[]; more: boolean } {
    const list = [...this.wentBack];
    let more = this.wentBackMore;
    const o = this.open;
    if (o && o.end - o.start >= 1) {
      if (list.length < WENT_BACK_MAX) list.push({ start: Math.floor(o.start), end: Math.round(o.end) });
      else more = true;
    }
    return { went_back: list, more };
  }
  pause() {
    this.last = null;
  }
  end() {
    this.close();
    this.ended = true;
    this.last = null;
  }
  /** T1.9 defect fix: seconds counted apart while the page was changing video turn out to be this play's own. */
  absorb(other: HeardClock) {
    this.heard += other.heard;
    this.sounding += other.sounding;
    this.inView += other.inView;
    this.ended ||= other.ended;
    this.last = other.last;
    this.pos = other.pos ?? this.pos;
    for (const st of other.wentBack) {
      if (this.wentBack.length < WENT_BACK_MAX) this.wentBack.push(st);
      else this.wentBackMore = true;
    }
    this.wentBackMore ||= other.wentBackMore;
    if (other.open) this.open = other.open;
  }
}

// ---- T1.11: what the page itself says the video is (FR-T1.11) -------------------------------------------
//
// Read from the page in front of him, as a person sees it; nothing is fetched and no page data is read.
// Checked on the live page on 2026-12-21 (in Claude's own browser, not signed in, not in Bob's Chrome):
// the description is `#v_desc .basic-desc-info`, its lines separated by line breaks; Bilibili's music tag is
// `.bgm-tag .bgm-link` among the tags, reading "发现《title》", with no artist. The page shows no category.

/** FR-T1.11: at most this many time marks are kept; `page_chapters_more` says there were more (E-R11, a convention). */
export const CHAPTERS_MAX = 60;
/** Engineering's convention: the text kept for one mark's line is cut at this many characters. */
export const CHAPTER_TEXT_MAX = 200;

/** What the page shows about the video right now: its music tag's text and its description, as shown. */
export interface Shown {
  music: string;
  desc: string;
}

export function readShown(doc: Document): Shown {
  const desc = doc.querySelector("#v_desc .basic-desc-info") ?? doc.querySelector(".video-desc-container .basic-desc-info");
  return { music: text(doc.querySelector(".bgm-tag .bgm-link")), desc: (desc?.textContent ?? "").trim() };
}

/** FR-T1.11 `page_music`: the song title in Bilibili's own tag "发现《…》"; absent when the tag is not there or reads otherwise. */
export function musicOf(shown: string): { title: string } | undefined {
  const m = /^发现《(.+)》$/.exec(shown.trim());
  const title = m?.[1]?.trim();
  return title ? { title } : undefined;
}

// A time mark: h:mm:ss, or m:ss / mm:ss (minutes up to 99). Seconds and the minutes of an hour mark stay
// under 60, and a mark never touches another digit or colon, so "2024:01" or "12:345" is no mark.
const MARK = String.raw`(?<![\d:])(?:(\d{1,2}):([0-5]\d):([0-5]\d)|(\d{1,2}):([0-5]\d))(?![\d:])`;
// Engineering's convention: a mark counts only at the start of its line (after an optional number such as
// "01." and an optional bracket) or at its end, which is where song lists put them. A time inside a
// sentence ("演出 19:30 开始") is not a time mark of the video.
const AT_START = new RegExp(String.raw`^\s*(?:\d{1,3}\s*[.、)）]\s*)?[\[(【（]?\s*${MARK}\s*[\])】）]?`);
const AT_END = new RegExp(String.raw`[\[(【（]?\s*${MARK}\s*[\])】）]?\s*$`);
const seconds = (m: RegExpExecArray) => {
  const n = (i: number) => Number(m[i] ?? 0);
  return m[1] !== undefined ? n(1) * 3600 + n(2) * 60 + n(3) : n(4) * 60 + n(5);
};
const tidy = (s: string) => s.replace(/^[\s\-–—:：|｜·•.、]+|[\s\-–—:：|｜·•]+$/g, "").replace(/\s+/g, " ").slice(0, CHAPTER_TEXT_MAX);

/** FR-T1.11 `page_chapters`: two or more time marks, each its second and its line's text; at most 60. Null otherwise. */
export function readChapters(desc: string): { chapters: { second: number; text: string }[]; more: boolean } | null {
  const found: { second: number; text: string }[] = [];
  for (const line of desc.split(/\r?\n/)) {
    const m = AT_START.exec(line) ?? AT_END.exec(line);
    if (!m) continue;
    found.push({ second: seconds(m), text: tidy(line.slice(0, m.index) + " " + line.slice(m.index + m[0].length)) });
  }
  if (found.length < 2) return null;
  return { chapters: found.slice(0, CHAPTERS_MAX), more: found.length > CHAPTERS_MAX };
}

/**
 * What of the page may go into the play under way. When the video changed inside the page, the music tag
 * and the description are taken only once they differ from what the page showed for the video before: until
 * Bilibili redraws them they are the last video's, and a stored value that says what the page did not show
 * for this video is the fail line of FR-T1.11. If two videos truly share a description, this one keeps none
 * (absent is never a failure).
 */
export function pageSays(now: Shown, before: Shown | undefined): Pick<LivePage, "page_music" | "page_chapters" | "page_chapters_more"> {
  const music = now.music && now.music !== before?.music ? musicOf(now.music) : undefined;
  const ch = now.desc && now.desc !== before?.desc ? readChapters(now.desc) : null;
  return {
    ...(music ? { page_music: music } : {}),
    ...(ch ? { page_chapters: ch.chapters, ...(ch.more ? { page_chapters_more: true as const } : {}) } : {}),
  };
}

// ---- FR-T1.11 `page_zone`: the category number, from the page's own world -----------------------------

/**
 * The two message types between the page-world script (zone-main.ts) and this content script. Written out
 * in both files, because a shared module would be split into a chunk and neither script could load; a test
 * holds the two copies equal.
 */
export const ZONE_SAY = "the-key:page-zone";
export const ZONE_ASK = "the-key:page-zone-ask";

/** A zone the page-world script said: the video its state names, and that video's category number. */
export interface ZoneSaid {
  bvid: string;
  tid: number;
}

const BV_ONLY = /^BV[0-9A-Za-z]{10}$/;

/**
 * A message from the page-world script, checked strictly, or undefined. Only a message posted by this
 * window, of exactly the shape { type, bvid, tid } with a BV id and a whole category number, whose BV id is
 * the video in the address at this moment. After a change of video inside the page, the page's state still
 * names the last video, so its number is refused here.
 */
export function zoneFrom(source: unknown, self: unknown, data: unknown, url: string): ZoneSaid | undefined {
  if (source !== self || typeof data !== "object" || data === null || Array.isArray(data)) return undefined;
  const d = data as Record<string, unknown>;
  const keys = Object.keys(d).sort().join(",");
  if (keys !== "bvid,tid,type" || d.type !== ZONE_SAY) return undefined;
  if (typeof d.bvid !== "string" || !BV_ONLY.test(d.bvid)) return undefined;
  if (typeof d.tid !== "number" || !Number.isInteger(d.tid) || d.tid < 1 || d.tid > 99999) return undefined;
  if (d.bvid !== videoIdOf(url)) return undefined;
  return { bvid: d.bvid, tid: d.tid };
}

/**
 * The `page_zone` to send with a report: the number as digits, only while the zone said names both the
 * video the play is of and the video in the address now. Otherwise nothing.
 */
export function zoneFor(said: ZoneSaid | undefined, facts: PageFacts | null, url: string): Pick<LivePage, "page_zone"> {
  if (!said || !facts || said.bvid !== facts.video_id || said.bvid !== videoIdOf(url)) return {};
  return { page_zone: String(said.tid) };
}
