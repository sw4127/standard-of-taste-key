/**
 * T1.2: what the content script reads from the Bilibili page already open (FR-T1.2). It reads the page
 * in front of the user, never fetches anything from Bilibili, and never reads comments or history.
 * Pure functions over a Document, so the test can feed them a page-shaped fixture.
 */

import { isRemovedVideoTitle } from "@sot/core/src/match/removed";
import type { BeganHow, PageFacts } from "@sot/core/src/model";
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
const PLAYER_STEP = ".bpx-player-ctrl-next, .bpx-player-ctrl-prev";

/** The kind of one click, tap or key press. Nothing of the element is kept but this word. */
export function actionKind(target: EventTarget | null, e: { type: string; button?: number; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }): ActionKind {
  if (e.type === "keydown") return "other";
  const el = target instanceof Element ? target : null;
  const link = el?.closest("a");
  const newTab = e.type === "auxclick" || (e.button ?? 0) !== 0 || !!e.ctrlKey || !!e.metaKey || !!e.shiftKey || (link?.getAttribute("target") ?? "").toLowerCase() === "_blank";
  if (link && newTab) return "away";
  if (!el) return "other";
  if (el.closest(SIDE_LIST)) return "side list";
  if (el.closest(LIST)) return "list";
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
export function beganOnOpen(navigation: string | undefined, referrer: string): BeganHow {
  if (navigation !== "navigate" || !referrer) return "unknown";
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
  const near = !!a && a.at <= o.changeAt + 1000 && o.changeAt - a.at <= ACTION_WINDOW_MS && sinceEnd(a);
  if (near && a.kind === "side list") return "his click on the side list";
  if (near && a.kind === "list") return "his click in a list";
  if (near && a.kind === "video link") return "his click elsewhere";
  if (o.endedAt !== undefined && (!a || a.at <= o.endedAt)) return o.nextInList ? "next in a list, by the player" : "autoplay, by the player";
  return "unknown";
}

/** The same video started again after its end: his replay if he acted between the end and the new start, the player's loop if he did nothing. */
export function beganOnReplay(o: { endedAt?: number; action?: ActionMark }): BeganHow {
  if (o.endedAt === undefined) return "unknown";
  const a = o.action;
  if (a && a.at > o.endedAt && a.kind !== "away") return "his replay";
  if (!a || a.at <= o.endedAt) return "repeated by the player";
  return "unknown";
}

/** Is `next` the item after `prev` in the same list: the next part of one video, or the next item of the same named list? */
export function isNextInList(prev: PageFacts | null, next: PageFacts | null): boolean {
  if (!prev || !next) return false;
  if (prev.video_id === next.video_id) return next.part_number === prev.part_number + 1;
  return !!prev.list_title && prev.list_title === next.list_title && prev.list_position !== null && next.list_position === prev.list_position + 1;
}

/**
 * Seconds heard: play time only. Pauses, seeks and buffering add nothing; a jump forward is not
 * counted as heard.
 */
export class HeardClock {
  private last: number | null = null;
  heard = 0;
  ended = false;
  /** Call on every timeupdate while the media plays. */
  tick(currentTime: number, playing: boolean) {
    if (!playing) {
      this.last = null;
      return;
    }
    if (this.last !== null) {
      const d = currentTime - this.last;
      if (d > 0 && d < 2) this.heard += d; // a seek jumps more than 2 s, or backwards
    }
    this.last = currentTime;
  }
  pause() {
    this.last = null;
  }
  end() {
    this.ended = true;
    this.last = null;
  }
  /** T1.9 defect fix: seconds counted apart while the page was changing video turn out to be this play's own. */
  absorb(other: HeardClock) {
    this.heard += other.heard;
    this.ended ||= other.ended;
    this.last = other.last;
  }
}
