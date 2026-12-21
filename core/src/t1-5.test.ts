// @vitest-environment happy-dom
/**
 * T1.5 as ruled by M68 (2026-12-20): his own Bilibili history page at www.bilibili.com/history, read at his
 * tap, kept in D17. The fixture is page-shaped from the live page as read on 2026-12-21 (`.history-card`,
 * `.bili-video-card__title a`, `.bili-video-card__author span`, `.bili-cover-card__stat span` "01:01/43:36" or
 * "已看完", `.bili-video-card__corner` with a `sic-BDC-…_line` device icon and a span "今天11:18"). Titles,
 * IDs and uploaders are made up (rule 8); no one's real history is used.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { IDBFactory } from "fake-indexeddb";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deviceOf, isHistoryPage, progressOf, readHistory, seenAt } from "../../extension/src/history";
import { HISTORY_WORDS, HistoryKeep, keptSentence, type HistoryPageRead } from "../ui/HistoryKeep";
import { SEEN_DEVICES, type SeenRow } from "./model";
import { exportRecord } from "./numbers";
import { DB_NAME, eraseAll, loadPlays, loadSeen, openDb, putPlay, putSeen } from "./storage";

// Monday 21 December 2026, 20:00 local.
const LOADED = new Date(2026, 11, 21, 20, 0, 0);
const AT = "2026-12-21T12:05:00.000Z";

type Card = { href: string; title?: string; up?: string; stat?: string; icon?: string; when?: string };
function card(c: Card): string {
  return `<div class="history-card grid-mode"><div class="history-card__left"><div class="history-card__main"><div class="bili-video-card video-card"><div class="bili-video-card__wrap">
    <div class="bili-video-card__cover"><a class="bili-cover-card" href="${c.href}"><div class="bili-cover-card__stats"><div class="bili-cover-card__stat"><span>${c.stat ?? ""}</span></div></div></a></div>
    <div class="bili-video-card__details"><div class="bili-video-card__title"><a href="${c.href}">${c.title ?? "Made-up title"}</a></div>
    <div class="bili-video-card__subtitle"><a class="bili-video-card__author"><div class="bili-video-card__text"><i class="sic-BDC-uploader_name_square_line"></i><span></span></div><div class="bili-video-card__text"><span>${c.up ?? "Made-up uploader"}</span></div></a>
    <div class="bili-video-card__corner"><i class="${c.icon ?? "sic-BDC-phone_line"}"></i><span>${c.when ?? "今天11:18"}</span></div></div></div></div></div></div></div>`;
}
function page(cards: Card[]): Document {
  const doc = document.implementation.createHTMLDocument("历史记录");
  doc.body.innerHTML = `<div class="timeline-item__content history-section"><div class="section-title">今天</div><div class="section-cards grid-mode">${cards.map(card).join("")}</div></div>`;
  return doc;
}

describe("which page: only www.bilibili.com/history", () => {
  it.each([
    ["https://www.bilibili.com/history", true],
    ["https://www.bilibili.com/history/", true],
    ["https://www.bilibili.com/history?spm_id_from=333", true],
    ["https://www.bilibili.com/account/history", false],
    ["https://www.bilibili.com/video/BV1ex4y1Ex1A/", false],
    ["https://space.bilibili.com/history", false],
    ["not a url", false],
  ])("%s → %s", (u, yes) => expect(isHistoryPage(u)).toBe(yes));
});

describe("seen_at: the page's words for when, as a local date-time", () => {
  it.each([
    ["今天11:18", "2026-12-21T11:18"],
    ["今天 09:03", "2026-12-21T09:03"],
    ["昨天20:10", "2026-12-20T20:10"],
    ["前天 07:00", "2026-12-19T07:00"],
    ["周五 22:15", "2026-12-18T22:15"],
    ["星期日 08:00", "2026-12-20T08:00"],
    ["周一 08:00", "2026-12-14T08:00"], // today is Monday: the Monday before
    ["12-15 09:03", "2026-12-15T09:03"],
    ["12-25 09:03", "2025-12-25T09:03"], // not yet come this year: last year
    ["2025-11-03 23:59", "2025-11-03T23:59"],
    ["2025-11-03", "2025-11-03T00:00"],
  ])("%s → %s", (w, iso) => expect(seenAt(w, LOADED)).toBe(iso));
  // Red-team 2026-12-21: these name no fixed minute and change between reads, so no time is made up for them.
  it.each(["", "很久以前", "今天25:00", "02-30 10:00", "2025-13-01", "5分钟前", "2小时前", "刚刚"])("%s → undefined, the words kept as they are", (w) => expect(seenAt(w, LOADED)).toBeUndefined());
});

describe("a page loaded on another day than the tap (a tab left open over midnight)", () => {
  const loaded = new Date(2026, 11, 21, 23, 50);
  const tapped = new Date(2026, 11, 22, 0, 10);
  it("words counting from today are left unread; a full date still reads", () => {
    for (const w of ["今天23:40", "昨天 22:00", "前天 07:00", "周五 22:15", "12-15 09:03"]) expect(seenAt(w, tapped, loaded)).toBeUndefined();
    expect(seenAt("2026-12-20 22:00", tapped, loaded)).toBe("2026-12-20T22:00");
  });
  it("the same day resolves against the tap", () => expect(seenAt("昨天 22:00", new Date(2026, 11, 22, 9, 0), new Date(2026, 11, 22, 8, 0))).toBe("2026-12-21T22:00"));
});

describe("the same viewing read twice is one row", () => {
  it("a card saying 3分钟前, then 1小时前, keeps one name", async () => {
    const one = readHistory(page([{ href: "//www.bilibili.com/video/BV1ex4y1Ex1A", when: "3分钟前" }]), LOADED, "2026-12-21T12:00:00.000Z").rows;
    const two = readHistory(page([{ href: "//www.bilibili.com/video/BV1ex4y1Ex1A", when: "1小时前" }]), LOADED, "2026-12-21T12:58:00.000Z").rows;
    expect(one[0]!.seen_id).toBe("BV1ex4y1Ex1A@recent");
    expect(two[0]!.seen_id).toBe(one[0]!.seen_id);
    const db = await openDb(new IDBFactory());
    await putSeen(db, one);
    expect(await putSeen(db, two)).toEqual({ added: 0, refreshed: 1 });
    expect(await loadSeen(db)).toHaveLength(1);
  });
});

describe("how far he got, and on which device", () => {
  it("reads 01:01/43:36, 1:02:03/2:00:00 and 已看完; anything else is nothing", () => {
    expect(progressOf("01:01/43:36")).toEqual({ watched_s: 61, length_s: 2616, finished: false });
    expect(progressOf("1:02:03/2:00:00")).toEqual({ watched_s: 3723, length_s: 7200, finished: false });
    expect(progressOf("已看完")).toEqual({ finished: true });
    expect(progressOf("生活杂谈")).toBeNull();
  });
  it("reads the device icon; an icon it does not know is unknown", () => {
    expect(deviceOf("sic-BDC-phone_line")).toBe("phone");
    expect(deviceOf("sic-BDC-computer_line")).toBe("computer");
    expect(deviceOf("sic-BDC-pad_line")).toBe("pad");
    expect(deviceOf("sic-BDC-car_line")).toBe("unknown");
    expect(deviceOf("")).toBe("unknown");
  });
  it("the content script's list of devices is the model's", () => {
    const src = readFileSync(join(import.meta.dirname, "../../extension/src/history.ts"), "utf8");
    expect(src).toContain(`[${SEEN_DEVICES.map((d) => `"${d}"`).join(", ")}]`);
  });
});

describe("readHistory: every card the page shows now", () => {
  const doc = page([
    { href: "//www.bilibili.com/video/BV1ex4y1Ex1A?spm=x", title: "Glass Harbour, live at the pier", up: "Juniper Varga", stat: "01:01/43:36", icon: "sic-BDC-computer_line", when: "今天11:18" },
    { href: "//www.bilibili.com/video/BV1ab4y1Ab2B", stat: "已看完", when: "昨天 20:10" },
    { href: "//live.bilibili.com/123456", stat: "聊天电台" },
    { href: "//www.bilibili.com/bangumi/play/ep12345", stat: "10:00/24:00" },
    { href: "//www.bilibili.com/cheese/play/ep1" },
    { href: "//www.bilibili.com/video/BV1ex4y1Ex1A", when: "今天11:18" }, // the same row drawn twice
    { href: "//www.bilibili.com/video/BV1cd4y1Cd3C", stat: "", when: "很久以前" },
  ]);
  const r = readHistory(doc, LOADED, AT);
  it("keeps videos only, and counts what it left out", () => {
    expect(r.rows.map((x) => x.video_id)).toEqual(["BV1ex4y1Ex1A", "BV1ab4y1Ab2B", "BV1cd4y1Cd3C"]);
    expect(r.skipped).toEqual({ live: 1, show: 1, other: 1 });
  });
  it("a row says what the page said", () => {
    expect(r.rows[0]).toEqual({
      seen_id: "BV1ex4y1Ex1A@2026-12-21T11:18", video_id: "BV1ex4y1Ex1A", title: "Glass Harbour, live at the pier", uploader_name: "Juniper Varga",
      seen_text: "今天11:18", seen_at: "2026-12-21T11:18", watched_s: 61, length_s: 2616, finished: false, device: "computer", first_kept_at: AT, last_kept_at: AT,
    } satisfies SeenRow);
    expect(r.rows[1]).toMatchObject({ finished: true, seen_at: "2026-12-20T20:10", device: "phone" });
    expect(r.rows[1]).not.toHaveProperty("watched_s");
  });
  it("words for when it cannot read are kept, and name the row", () => {
    expect(r.rows[2]).toMatchObject({ seen_text: "很久以前", seen_id: "BV1cd4y1Cd3C@很久以前", finished: false });
    expect(r.rows[2]).not.toHaveProperty("seen_at");
  });
  it("an empty page gives no rows", () => expect(readHistory(page([]), LOADED, AT)).toEqual({ rows: [], skipped: { live: 0, show: 0, other: 0 } }));
});

describe("D17: kept rows, refreshed rather than doubled", () => {
  const fresh = () => openDb(new IDBFactory());
  const row = (id: string, at: string, extra: Partial<SeenRow> = {}): SeenRow => ({
    seen_id: `${id}@2026-12-21T11:18`, video_id: id, title: "t", uploader_name: "u", seen_text: "今天11:18", seen_at: "2026-12-21T11:18", finished: false, device: "phone", first_kept_at: at, last_kept_at: at, ...extra,
  });
  it("a second tap adds what is new and keeps when a row was first kept", async () => {
    const db = await fresh();
    expect(await putSeen(db, [row("BV1ex4y1Ex1A", "2026-12-21T01:00:00Z")])).toEqual({ added: 1, refreshed: 0 });
    expect(await putSeen(db, [row("BV1ex4y1Ex1A", "2026-12-22T01:00:00Z", { watched_s: 90 }), row("BV1ab4y1Ab2B", "2026-12-22T01:00:00Z")])).toEqual({ added: 1, refreshed: 1 });
    const all = await loadSeen(db);
    expect(all).toHaveLength(2);
    expect(all.find((x) => x.video_id === "BV1ex4y1Ex1A")).toMatchObject({ first_kept_at: "2026-12-21T01:00:00Z", last_kept_at: "2026-12-22T01:00:00Z", watched_s: 90 });
  });
  it("oldest viewing first; rows without a time last", async () => {
    const db = await fresh();
    await putSeen(db, [row("BV1cc", "a", { seen_id: "BV1cc@x", seen_at: undefined, seen_text: "x" }), row("BV1bb", "a", { seen_id: "BV1bb@2026-12-21", seen_at: "2026-12-21T09:00" }), row("BV1aa", "a", { seen_id: "BV1aa@2026-12-20", seen_at: "2026-12-20T09:00" })]);
    expect((await loadSeen(db)).map((x) => x.video_id)).toEqual(["BV1aa", "BV1bb", "BV1cc"]);
  });
  it("a browser holding the version-6 record opens it with every play kept and D17 added", async () => {
    const f = new IDBFactory();
    await new Promise<void>((ok) => {
      const o = f.open(DB_NAME, 6);
      o.onupgradeneeded = () => o.result.createObjectStore("D1", { keyPath: "play_id" }).put({ play_id: "p1", video_id: "BV1ex4y1Ex1A" });
      o.onsuccess = () => (o.result.close(), ok());
    });
    const db = await openDb(f);
    expect([...db.objectStoreNames]).toContain("D17");
    expect((await loadPlays(db)).map((p) => p.play_id)).toEqual(["p1"]);
    void putPlay;
  });
  it("Erase everything clears it", async () => {
    const db = await fresh();
    await putSeen(db, [row("BV1ex4y1Ex1A", AT)]);
    await eraseAll(db, AT);
    expect(await loadSeen(db)).toEqual([]);
  });
  it("the export carries D17, mine alone", () => {
    const e = exportRecord({ snapshot: { recordings: [], facts: [], choices: [], settings: [], events: [], people: [], songs: [], words: [], readings: [] }, plays: [], keys: [], nexts: [], histories: {}, seen: [row("BV1ex4y1Ex1A", AT)] }, false, AT);
    expect(e.D17_bilibili_history).toHaveLength(1);
    expect(exportRecord({ snapshot: { recordings: [], facts: [], choices: [], settings: [], events: [], people: [], songs: [], words: [], readings: [] }, plays: [], keys: [], nexts: [], histories: {} }, false, AT).D17_bilibili_history).toEqual([]);
  });
});

describe("the content script answers only on the history page, and only when asked", () => {
  type Listener = (m: { type: string }, s: unknown, reply: (r: unknown) => void) => void;
  async function stage(url: string) {
    vi.resetModules();
    vi.unstubAllGlobals();
    Object.defineProperty(window, "location", { value: new URL(url), configurable: true });
    document.body.innerHTML = page([{ href: "//www.bilibili.com/video/BV1ex4y1Ex1A", stat: "01:01/43:36" }]).body.innerHTML;
    const listeners: Listener[] = [];
    const sent: unknown[] = [];
    vi.stubGlobal("chrome", { runtime: { sendMessage: (m: unknown) => (sent.push(m), Promise.resolve()), onMessage: { addListener: (l: Listener) => listeners.push(l) } } });
    await import("../../extension/src/content");
    const ask = (type: string) => {
      let got: unknown = "no reply";
      for (const l of listeners) l({ type }, {}, (r) => (got = r));
      return got;
    };
    return { ask, sent };
  }
  afterEach(() => vi.unstubAllGlobals());
  it("on the history page: hello says so, and read-history gives the rows", async () => {
    const { ask, sent } = await stage("https://www.bilibili.com/history");
    expect((ask("key:hello") as { history: boolean }).history).toBe(true);
    const r = ask("key:read-history") as HistoryPageRead;
    expect(r.rows.map((x) => x.video_id)).toEqual(["BV1ex4y1Ex1A"]);
    // Nothing of the history was sent unasked.
    expect(JSON.stringify(sent)).not.toContain("BV1ex4y1Ex1A");
  });
  it("on any other page: hello says not, and read-history gives nothing", async () => {
    const { ask } = await stage("https://www.bilibili.com/account/history");
    expect((ask("key:hello") as { history: boolean }).history).toBe(false);
    expect(ask("key:read-history")).toBeNull();
  });
  it("the reader, and the content script that runs it, never scroll, fetch or call Bilibili", () => {
    for (const f of ["history.ts", "content.ts"]) {
      const src = readFileSync(join(import.meta.dirname, "../../extension/src", f), "utf8");
      expect(src).not.toMatch(/fetch\(|XMLHttpRequest|scrollTo|scrollBy|scrollIntoView|\.scroll\(|scrollTop|api\.bilibili/);
      expect(src).not.toMatch(/^import (?!type)[^;]*@sot\/core/m);
    }
  });
});

describe("the card: one button, words made from the counts", () => {
  afterEach(() => vi.unstubAllGlobals());
  const read: HistoryPageRead = {
    rows: readHistory(page([{ href: "//www.bilibili.com/video/BV1ex4y1Ex1A" }, { href: "//www.bilibili.com/video/BV1ab4y1Ab2B", when: "昨天 10:00" }]), LOADED, AT).rows,
    skipped: { live: 3, show: 1, other: 0 },
  };
  it("the sentence after a tap", () => {
    expect(keptSentence(read, { added: 1, refreshed: 1 })).toEqual(["Kept 2 videos: 1 new, 1 kept before.", "Left out: 3 live streams, 1 show."]);
    expect(keptSentence({ rows: read.rows.slice(0, 1), skipped: { live: 0, show: 0, other: 0 } }, { added: 1, refreshed: 0 })).toEqual(["Kept 1 video: 1 new, 0 kept before."]);
  });
  async function mount(r: () => Promise<HistoryPageRead | null>) {
    vi.stubGlobal("indexedDB", new IDBFactory());
    vi.resetModules();
    const { HistoryKeep: Card } = await import("../ui/HistoryKeep");
    const el = document.createElement("div");
    document.body.replaceChildren(el);
    const root = createRoot(el);
    await act(async () => root.render(createElement(Card, { read: r })));
    return el;
  }
  /** Tap, then wait until the card has said something (the write goes through IndexedDB's own timers). */
  async function tap(el: HTMLElement) {
    await act(async () => el.querySelector("button")!.click());
    for (let i = 0; i < 100 && !el.querySelector('[role="status"]'); i++) await act(async () => new Promise((r) => setTimeout(r, 10)));
  }
  it("nothing is read before the tap; the tap keeps the rows and says so", async () => {
    const r = vi.fn(async () => read);
    const el = await mount(r);
    expect(r).not.toHaveBeenCalled();
    expect(el.textContent).toContain(HISTORY_WORDS.what);
    await tap(el);
    expect(r).toHaveBeenCalledTimes(1);
    expect(el.textContent).toContain("Kept 2 videos: 2 new, 0 kept before.");
    expect(el.textContent).toContain(HISTORY_WORDS.after);
  });
  it("a page with no videos, and a failed read, say so", async () => {
    let el = await mount(async () => ({ rows: [], skipped: { live: 0, show: 0, other: 0 } }));
    await tap(el);
    expect(el.textContent).toContain(HISTORY_WORDS.empty);
    el = await mount(async () => null);
    await tap(el);
    expect(el.textContent).toContain(HISTORY_WORDS.failed);
  });
  it("the card appears only on the history page, on the home view", () => {
    const panel = readFileSync(join(import.meta.dirname, "../../extension/src/sidepanel.tsx"), "utf8");
    expect(panel).toMatch(/view === "home" && onHistory && <HistoryKeep/);
    void HistoryKeep;
  });
});
