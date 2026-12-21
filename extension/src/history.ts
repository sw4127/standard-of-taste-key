/**
 * T1.5 as ruled by M68 (2026-12-20): his own Bilibili history page, read at his tap. The page is
 * www.bilibili.com/history; the content script reads the cards it already shows, when the panel asks
 * because he tapped, and never scrolls it, fetches from Bilibili or calls its interfaces (user agreement
 * 5.6(3)). How far back the record goes is how far he scrolled. Pure functions over a Document.
 */

import type { SeenDevice, SeenRow } from "@sot/core/src/model";

// The same list as SEEN_DEVICES in the model; written out because the content script imports nothing from core but types.
const DEVICES: readonly string[] = ["phone", "computer", "pad", "tv", "unknown"];

const BV = /\/video\/(BV[0-9A-Za-z]{10})/;
const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

/** Is this the history page? Only www.bilibili.com/history; the old /account/history shows nothing now. */
export function isHistoryPage(url: string): boolean {
  try {
    const u = new URL(url);
    return u.hostname === "www.bilibili.com" && /^\/history\/?$/.test(u.pathname);
  } catch {
    return false;
  }
}

const pad = (n: number) => String(n).padStart(2, "0");
const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localMinute = (d: Date) => `${localDay(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const daysBefore = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - n);
/** 刚刚, N分钟前, N小时前: no fixed minute. */
export const isRecent = (w: string) => /^(?:刚刚|\d+ ?(?:分钟|小时)前)$/.test(w.replace(/\s+/g, " ").trim());
const WEEKDAY: Record<string, number> = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };

/**
 * The page's words for when, as a local date-time, against `tapped` (the moment of his tap). Undefined when
 * the words are none of the forms below, and for words that give no fixed minute (刚刚, N分钟前, N小时前: the
 * page's own grain is coarser than a minute, and the words change between reads). When the page was loaded on
 * another day than the tap (a tab left open over midnight), words that count days from "today" are not resolved,
 * since the page may have written them on either day. The words are kept on the row in every case.
 */
export function seenAt(words: string, tapped: Date, loaded: Date = tapped): string | undefined {
  const w = words.replace(/\s+/g, " ").trim();
  const hm = (s: string) => /(\d{1,2}):(\d{2})$/.exec(s);
  const at = (day: Date, m: RegExpExecArray | null) => {
    if (!m) return localDay(day) + "T00:00";
    const h = Number(m[1]);
    const mi = Number(m[2]);
    if (h > 23 || mi > 59) return undefined;
    return `${localDay(day)}T${pad(h)}:${pad(mi)}`;
  };
  const full = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?: (\d{1,2}:\d{2}))?$/.exec(w);
  if (full) {
    const d = new Date(Number(full[1]), Number(full[2]) - 1, Number(full[3]));
    if (d.getMonth() !== Number(full[2]) - 1) return undefined;
    return at(d, full[4] ? hm(full[4]) : null);
  }
  // Everything below counts from "today", which is the tap's day only if the page was loaded that day.
  if (localDay(loaded) !== localDay(tapped)) return undefined;
  if (/^今天 ?\d{1,2}:\d{2}$/.test(w)) return at(tapped, hm(w));
  if (/^昨天 ?\d{1,2}:\d{2}$/.test(w)) return at(daysBefore(tapped, 1), hm(w));
  if (/^前天 ?\d{1,2}:\d{2}$/.test(w)) return at(daysBefore(tapped, 2), hm(w));
  let m = /^(?:星期|周)([日天一二三四五六]) ?(\d{1,2}:\d{2})?$/.exec(w);
  if (m) {
    const back = (tapped.getDay() - WEEKDAY[m[1]!]! + 7) % 7 || 7; // the most recent such day before today
    return at(daysBefore(tapped, back), hm(w));
  }
  m = /^(\d{1,2})[-/.月](\d{1,2})日?(?: ?(\d{1,2}:\d{2}))?$/.exec(w);
  if (m) {
    // No year shown: this year, unless that day is still ahead of the tap, then last year.
    let d = new Date(tapped.getFullYear(), Number(m[1]) - 1, Number(m[2]));
    if (d.getMonth() !== Number(m[1]) - 1) return undefined;
    if (d > tapped) d = new Date(tapped.getFullYear() - 1, Number(m[1]) - 1, Number(m[2]));
    return at(d, m[3] ? hm(m[3]) : null);
  }
  return undefined;
}

const seconds = (t: string) => t.split(":").reduce((s, p) => s * 60 + Number(p), 0);

/** "01:01/43:36" → where he stopped and the length; "已看完" → finished. Anything else (a live stream's category) → nothing. */
export function progressOf(words: string): { watched_s?: number; length_s?: number; finished: boolean } | null {
  const w = words.replace(/\s+/g, "");
  if (w === "已看完") return { finished: true };
  const m = /^((?:\d{1,2}:)?\d{1,2}:\d{2})\/((?:\d{1,2}:)?\d{1,2}:\d{2})$/.exec(w);
  if (!m) return null;
  return { watched_s: seconds(m[1]!), length_s: seconds(m[2]!), finished: false };
}

export function deviceOf(iconClass: string): SeenDevice {
  const m = /sic-BDC-(\w+?)_line/.exec(iconClass)?.[1];
  return DEVICES.includes(m ?? "") ? (m as SeenDevice) : "unknown";
}

export interface HistoryRead {
  rows: SeenRow[];
  /** Cards left out: live streams, shows (番剧) and anything else that is not a video, by kind. */
  skipped: { live: number; show: number; other: number };
}

/** Every card the history page shows now, as rows; `at` is the moment of his tap, `loaded` when the page loaded. */
export function readHistory(doc: Document, loaded: Date, at: string): HistoryRead {
  const tapped = new Date(at);
  const out: HistoryRead = { rows: [], skipped: { live: 0, show: 0, other: 0 } };
  const seen = new Set<string>();
  for (const card of doc.querySelectorAll(".history-card")) {
    const link = card.querySelector(".bili-video-card__title a") ?? card.querySelector("a[href]");
    const href = link?.getAttribute("href") ?? "";
    const video_id = BV.exec(href)?.[1];
    if (!video_id) {
      if (/live\.bilibili\.com/.test(href)) out.skipped.live++;
      else if (/\/bangumi\//.test(href)) out.skipped.show++;
      else out.skipped.other++;
      continue;
    }
    const corner = card.querySelector(".bili-video-card__corner");
    const seen_text = text(corner?.querySelector("span"));
    const seen_at = seenAt(seen_text, tapped, loaded);
    // Words that change between reads ("3分钟前" then "1小时前") would make a new row each time: one name for them.
    const seen_id = `${video_id}@${seen_at ?? (isRecent(seen_text) ? "recent" : seen_text)}`;
    if (seen.has(seen_id)) continue;
    seen.add(seen_id);
    const authorSpans = card.querySelector(".bili-video-card__author")?.querySelectorAll("span") ?? [];
    const progress = progressOf(text(card.querySelector(".bili-cover-card__stat span"))) ?? { finished: false };
    out.rows.push({
      seen_id,
      video_id,
      title: text(link),
      uploader_name: text(authorSpans[authorSpans.length - 1]),
      seen_text,
      ...(seen_at ? { seen_at } : {}),
      ...progress,
      device: deviceOf(corner?.querySelector("i")?.getAttribute("class") ?? ""),
      first_kept_at: at,
      last_kept_at: at,
    });
  }
  return out;
}
