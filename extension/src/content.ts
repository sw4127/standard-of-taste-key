/**
 * The content script (FR-T1.2), on Bilibili pages. On a video page it reads the page already open and the
 * play, pause, time and ended events of its media element; on any other Bilibili page it reads nothing
 * and only answers that the page is Bilibili, so the idle panel can say search pages are not read
 * (FR-T1.7). It tells The Key's side panel, fetches nothing from Bilibili or anywhere, and nothing it
 * reads leaves this browser.
 *
 * T1.9 defect fix (2026-11-15): when the video changes inside one page (a click in its list, Bilibili's
 * own autoplay, a tab Chrome restores), the page and its player do not change at the same moment. The
 * play under way is frozen as soon as either changes, keeping its own seconds and its own length; what
 * the player plays next is counted apart, and becomes a play only once the page has settled on a video.
 */
import type { BeganHow, EndedHow, LivePage } from "@sot/core/src/model";
import { isHistoryPage, readHistory } from "./history";
import {
  actionKind, beganOnChange, beganOnOpen, beganOnReplay, HeardClock, isNextInList, isRestart, RESTART_ACTION_MS, localIso, mediaOf, pageSays, readPage, readShown, SETTLE_MS, titleStillOld,
  videoIdOf, ZONE_ASK, zoneFor, zoneFrom, type ActionMark, type PageFacts, type Shown, type ZoneSaid,
} from "./page";

/** `history`: the page in front is his Bilibili history page, which the panel may offer to read (T1.5). */
export type LiveMessage = { type: "key:page"; history?: boolean } & LivePage;

// ---- The play under way -------------------------------------------------------------------------------

let facts: PageFacts | null = null;
let clock = new HeardClock();
const newToken = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
let token = newToken();
/** FR-T1.9: local time this viewing first played; the store rule compares it with a pause or an erase. */
let began: string | undefined;
/** The play's own video length, read from the player only while the page shows that video. */
let length: number | undefined;

/** FR-T1.10: how the play under way began; decided when it began, never changed. */
let beganHow: BeganHow = "unknown";
/** FR-T1.10: when the play under way reached its end (ms), for telling his action from the player's. */
let endedAt: number | undefined;
/** FR-T1.10: how the play under way ended, the latest known; "unknown" while it is open. */
let endedHow: EndedHow = "unknown";
/** FR-T1.10: for a play that repeats the one before it after its end, that play's ID. */
let replayOf: string | undefined;
/** FR-T1.10: whether Chrome has muted this tab, as the background part tells it (undefined: not known). */
let tabMuted: boolean | undefined;

/** FR-T1.11: what the page showed (music tag, description) while the play under way was its video, last read. */
let shownNow: Shown | undefined;
/** FR-T1.11: what the page showed for the video before, when this play's video came by a change inside the page. */
let shownBefore: Shown | undefined;
/**
 * FR-T1.11 `page_zone`: the category the page-world script (zone-main.ts) last said, kept only if its BV id
 * was the address's video when it came. Sent with a report only while it still names the play's video and
 * the address's (page.ts, zoneFor).
 */
let zoneSaid: ZoneSaid | undefined;

let media: HTMLMediaElement | null = null;
let playing = false;
let lastUrl = "";

/**
 * While the page or its player is changing video, what plays is counted here, apart from the play under
 * way, until the page has settled. `started`: when the hold began; `since`: when the page's facts last
 * changed; `mediaChanged`: whether the player itself has loaded something new.
 */
interface Hold {
  clock: HeardClock;
  began?: string;
  started: number;
  since: number;
  key: string;
  mediaChanged: boolean;
}
const newHold = (mediaChanged: boolean, key: string): Hold => ({ clock: new HeardClock(), started: Date.now(), since: Date.now(), key, mediaChanged });
/** A page just opened has not settled either: a restored tab can show one video's page while its player loads another. */
let hold: Hold | null = newHold(false, "");

const keyOf = (f: PageFacts | null) => (f ? `${f.video_id}:${f.part_number}:${f.page_title}` : "");
const sameVideo = (a: PageFacts | null, b: PageFacts | null) => !!a && !!b && a.video_id === b.video_id && a.part_number === b.part_number;
const mediaLength = () => (media && Number.isFinite(media.duration) && media.duration > 0 ? Math.round(media.duration) : undefined);

/** A new play: its own clock, its own token, and how it began (FR-T1.10). */
function newPlay(how: BeganHow, c = new HeardClock(), at?: string) {
  const before = token;
  clock = c;
  token = newToken();
  began = at;
  beganHow = how;
  endedAt = undefined;
  endedHow = "unknown";
  // FR-T1.10: a replay or the player's loop names the play it repeats.
  replayOf = how === "his replay" || how === "repeated by the player" ? `play-${before}` : undefined;
  // FR-T1.11: the same video again shows the same page, which is its own; another video must show something new.
  shownBefore = replayOf ? undefined : shownNow;
  if (!replayOf) shownNow = undefined;
}

// ---- T1.10: his own actions, as kinds -------------------------------------------------------------------

/** His last click, tap or key press on this page: when, and only the kind of place (FR-T1.10, E-R5). */
let lastAction: ActionMark | undefined;
/** The page was opened on a video's address: its first play is told by how the page was opened. */
const openedOn = videoIdOf(location.href);
let firstPlayMade = false;

const onAction = (e: Event) => {
  // "His own action" is one the browser itself reports as made by the person: a script's click is not.
  if (!e.isTrusted) return;
  lastAction = { at: Date.now(), kind: actionKind(e.target, e as MouseEvent) };
};
for (const t of ["pointerdown", "click", "auxclick", "keydown"]) addEventListener(t, onAction, true);
// The browser's own back and forward buttons are his action too, but nothing on the page says where he went.
addEventListener("popstate", (e) => e.isTrusted && (lastAction = { at: Date.now(), kind: "other" }));

/** How the page was opened, as the browser says: "navigate", "reload", "back_forward" or "prerender". */
function navigationType(): string | undefined {
  const n = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
  return n?.type;
}

const snapshot = (): LiveMessage => {
  // While held, the play under way is frozen: it is not playing, and nothing more is added to it.
  const live = playing && !hold;
  if (live && !began) began = localIso();
  const heard = Math.floor(clock.heard);
  const { went_back, more } = clock.stretches();
  // FR-T1.11: the page is read only while it has settled on this play's video; a frozen play adds nothing.
  let says = {};
  if (facts && !hold) {
    shownNow = readShown(document);
    says = { ...pageSays(shownNow, shownBefore), ...zoneFor(zoneSaid, facts, location.href) };
  }
  return {
    type: "key:page", facts, play_token: token, heard_seconds: heard, playing: live, ended: clock.ended, duration_seconds: length, ...(began ? { began_at: began } : {}),
    // FR-T1.10
    began_how: beganHow, ended_how: clock.ended ? "played to its end" : endedHow, went_back, ...(more ? { went_back_more: true as const } : {}),
    ...(replayOf ? { replay_of: replayOf } : {}),
    sounding_seconds: Math.min(heard, Math.floor(clock.sounding)), in_view_seconds: Math.min(heard, Math.floor(clock.inView)),
    ...says,
  };
};

let lastSent = 0;
/** How often the media's own time events report a playing video (FR-T1.9: seconds heard within five of the listener's count). */
export const REPORT_EVERY_MS = 2000;

/** Tell the panel and the background part about the play under way. Nothing is sent outside the extension. */
function report() {
  lastSent = Date.now();
  chrome.runtime.sendMessage(snapshot()).catch(() => undefined);
}
/** Reports wait while the page is changing video: the play under way has said its last, the next is not known yet. */
function send() {
  if (!hold) report();
}

// ---- Holding a change of video ------------------------------------------------------------------------

/** The page or its player began to change video: freeze the play under way and count what plays next apart. */
function holdOn(mediaChanged: boolean) {
  if (hold) {
    if (mediaChanged && !hold.mediaChanged) {
      // The address changed first and the old video played on a moment: those seconds were its own.
      clock.absorb(hold.clock);
      clock.pause();
      if (facts) report();
      hold.clock = new HeardClock();
      hold.began = undefined;
      hold.mediaChanged = true;
    }
    return;
  }
  clock.pause();
  hold = newHold(mediaChanged, keyOf(facts));
  if (facts) report(); // the play under way says its last, with its own seconds and length, not playing
}

/** FR-T1.10: how a play begun as the page settles began. */
function beganFor(same: boolean, next: PageFacts | null, changeAt: number): BeganHow {
  if (!next) return "unknown";
  if (same) return beganOnReplay({ endedAt, action: lastAction, at: Date.now() }); // the same video again after its end
  if (!firstPlayMade && !facts && next.video_id === openedOn) {
    firstPlayMade = true;
    return beganOnOpen(navigationType(), document.referrer, location.href);
  }
  firstPlayMade = true;
  return beganOnChange({ changeAt, endedAt, action: lastAction, nextInList: isNextInList(facts, next) });
}

/** The page has settled on what it shows: go on with the same play, or begin the next with what was counted while held. */
function settle(next: PageFacts | null) {
  const h = hold!;
  hold = null;
  lastUrl = location.href;
  const d = mediaLength();
  // The same video reloaded by its player (a change of quality, say) is the same play, unless it had
  // reached its end (a replay is a new play) or the player now holds a video of another length.
  const same = sameVideo(facts, next) && (!h.mediaChanged || !length || !d || Math.abs(d - length) <= 1);
  if (same && !(clock.ended && h.clock.heard > 0)) {
    clock.absorb(h.clock);
    began ??= h.began;
  } else {
    const how = beganFor(same, next, h.started);
    // FR-T1.10: the video changed after his own action, before its end: the play under way says so, once more.
    if (facts && !same && !clock.ended && how.startsWith("his click")) {
      endedHow = "he moved to another video";
      hold = h; // still frozen while it says so: not playing
      report();
      hold = null;
    }
    newPlay(how, h.clock, h.began);
    if (!same) length = undefined;
  }
  facts = next;
  if (facts && !length) length = d;
  askZone();
  send();
}

/** Bilibili changes video without reloading the page: watch the address, the title and the player. */
function check() {
  bind(mediaOf(document));
  const next = readPage(document, location.href);
  const now = Date.now();
  if (!hold) {
    if (sameVideo(next, facts) || (!next && !facts)) {
      // The same video: a title redrawn late is taken as it is.
      lastUrl = location.href;
      if (keyOf(next) !== keyOf(facts)) {
        facts = next;
        send();
      } else if (playing) send();
      return;
    }
    holdOn(false);
  }
  const h = hold!;
  if (keyOf(next) !== h.key) {
    h.key = keyOf(next);
    h.since = now;
  }
  if (next && !next.page_title) return; // the page has not drawn its title yet
  if (next && titleStillOld(facts, next, now - h.started)) return; // the last video's title is still drawn
  // The player has loaded something new and the page already shows another video under another title:
  // nothing is left to wait for. Otherwise (a page just opened or restored, whose address can trail its
  // player) the page must hold still for SETTLE_MS.
  const caughtUp = h.mediaChanged && !!facts && !!next && !sameVideo(facts, next) && next.page_title !== facts.page_title;
  if (!caughtUp && now - h.since < SETTLE_MS) return; // the page is still changing
  settle(next);
}

// ---- The media's events -------------------------------------------------------------------------------

/** FR-T1.10: the player not muted, its volume above zero, and, where the extension can see it, the tab not muted. */
const moment = () => ({
  sounding: !!media && !media.muted && media.volume > 0 && tabMuted !== true,
  inView: document.visibilityState === "visible",
  duration: media && Number.isFinite(media.duration) ? media.duration : undefined,
});

/**
 * The media's own time events, which keep firing in a tab that is not in front, where Chrome slows the
 * one-second timer below to about once a minute. So a video playing in a hidden tab still reports every
 * two seconds, and a change of video is noticed before its seconds are counted.
 */
const onTime = () => {
  if (!media) return;
  if (hold || location.href !== lastUrl) check();
  // The player's loop with no end reported: the play under way reached its end, and what follows is a new play.
  if (!hold && facts && !clock.ended && isRestart(clock.position, media.currentTime, moment().duration)) {
    endedAt = Date.now();
    clock.end();
    report();
    const recent = !!lastAction && endedAt - lastAction.at <= RESTART_ACTION_MS;
    newPlay(recent ? "unknown" : "repeated by the player");
  }
  (hold ? hold.clock : clock).tick(media.currentTime, !media.paused, moment());
  if (hold && !media.paused) hold.began ??= localIso();
  if (!hold && facts && !media.paused && Date.now() - lastSent >= REPORT_EVERY_MS) send();
};
const onPlay = () => {
  playing = true;
  if (hold) return; // what plays while held becomes a play when the page settles
  // FR-T1.9: playing a video again after it reached its end is a new play, with its own row.
  if (clock.ended) newPlay(beganOnReplay({ endedAt, action: lastAction, at: Date.now() }));
  send();
};
const onPause = () => {
  playing = false;
  (hold ? hold.clock : clock).pause();
  send();
};
const onEnded = () => {
  playing = false;
  if (!hold) endedAt ??= Date.now();
  (hold ? hold.clock : clock).end();
  send();
};
/** The player loads something new: Bilibili moves to another video, or reloads this one. */
const onLoad = () => holdOn(true);
/** The player reports a length: the play's own, or, if it differs from the play's, a sign the player holds another video. */
const onDuration = () => {
  const d = mediaLength();
  if (!d) return;
  if (hold) {
    if (!hold.mediaChanged && length && Math.abs(d - length) > 1) holdOn(true);
    return;
  }
  if (!length) {
    if (facts) length = d;
    send();
  } else if (Math.abs(d - length) > 1) holdOn(true);
};

const EVENTS: [string, () => void][] = [
  ["timeupdate", onTime], ["play", onPlay], ["pause", onPause], ["ended", onEnded],
  ["emptied", onLoad], ["loadstart", onLoad], ["durationchange", onDuration],
];

function bind(m: HTMLMediaElement | null) {
  if (m === media) return;
  const replaced = !!media && !!m;
  if (media) for (const [e, f] of EVENTS) media.removeEventListener(e, f);
  media = m;
  if (!m) return;
  for (const [e, f] of EVENTS) m.addEventListener(e, f);
  playing = !m.paused;
  if (replaced) holdOn(true); // Bilibili put a new player element in the page
}

chrome.runtime.onMessage.addListener((msg: { type?: string; muted?: boolean }, _sender, reply) => {
  if (msg?.type === "key:hello") reply({ ...snapshot(), history: isHistoryPage(location.href) });
  // T1.5 (M68): only when he taps in the panel, and only on his history page: the cards it shows now.
  if (msg?.type === "key:read-history") reply(isHistoryPage(location.href) ? readHistory(document, new Date(performance.timeOrigin), new Date().toISOString()) : null);
  // FR-T1.10: the background part sees this tab's mute, which the page cannot, and says when it changes.
  if (msg?.type === "key:muted") tabMuted = !!msg.muted;
});

// ---- FR-T1.11 `page_zone` -----------------------------------------------------------------------------

/** Ask the page-world script to say the zone again (it also says it once when it starts, which may be before or after this script). */
// Never allowed to throw: an error here, at the script's start, would stop every play being recorded.
const askZone = () => {
  try {
    window.postMessage({ type: ZONE_ASK }, location.origin);
  } catch {
    // No zone this time; the play is recorded without one.
  }
};
addEventListener("message", (e: MessageEvent) => {
  const z = zoneFrom(e.source, window, e.data, location.href);
  if (!z) return;
  zoneSaid = z;
  send(); // a play already under way carries it from its next report; the store keeps the first value seen
});
askZone();

setInterval(check, 1000);
// The last seconds heard before the tab closes or leaves the page. A video still held when the tab closes
// is let go: its page has not settled, so its title is not known for sure.
addEventListener("pagehide", () => {
  if (!facts) return;
  // FR-T1.10: the page went away before the end. A play still held has already said its last.
  if (!hold && !clock.ended) endedHow = "he left or closed the page";
  report();
});
// A page kept by the browser and shown again (back to it): the play goes on, so how it ended is not known yet.
addEventListener("pageshow", (e) => {
  if ((e as PageTransitionEvent).persisted && !clock.ended) endedHow = "unknown";
});
check();
