// @vitest-environment happy-dom
/**
 * T1.10 What a play row also records (FR-T1.10, Amendment of 2026-12-11). Step 1: `began_how`.
 *
 * The content script runs on a stand-in Bilibili page, with a stand-in media element, Bilibili's side list
 * (`.recommend-list-v1`) and the list a video belongs to (`.video-pod`), as read on the live page on
 * 2026-12-11. Its messages are fed to the real recorder (panel closed) and to the real panel card (panel open).
 * A click the browser reports as made by a person is staged by marking the event trusted; a script's click
 * is left untrusted. Titles, IDs, uploaders and lists are made up (rule 8); no one's real plays are used.
 */
import { beganOnChange } from "../../extension/src/page";
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { IDBFactory } from "fake-indexeddb";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BEGAN_HOW, type BeganHow, type LivePage, type PageFacts, type PlayRow } from "./model";
import { exportRecord } from "./numbers";
import { recordClosed, rowFor } from "./recorder";
import { eraseAll, loadPlays, openDb, putPlay } from "./storage";

const V = {
  A: { id: "BV1ex4y1Ex0A", title: "Juniper Varga《Glass Harbour》", length: 257 },
  B: { id: "BV1ex4y1Ex0B", title: "The Quiet Lanterns《Second Lamp》", length: 226 },
  C: { id: "BV1ex4y1Ex0C", title: "Marrow & Tide《Low Bell》", length: 199 },
};
type Vid = keyof typeof V;
const url = (v: Vid) => `https://www.bilibili.com/video/${V[v].id}/`;

/** The page as Bilibili draws it: title, player, the list beside the player, the list the video belongs to. */
function drawPage(v: Vid, list: { title: string; active: number } | null) {
  document.body.innerHTML = `
    <h1 class="video-title">${V[v].title}</h1>
    <div class="player"><video></video><div class="bpx-player-ctrl-btn bpx-player-ctrl-next">next</div><div class="like">like</div></div>
    <div class="desc"><a class="plain" href="/video/${V.C.id}/">a link in the text</a><a class="away" target="_blank" href="/video/${V.C.id}/">new tab</a></div>
    <div class="rcmd-tab">
      ${list ? `<div class="video-pod"><div class="video-pod__header"><div class="title">${list.title}</div></div><div class="video-pod__list">
        ${[1, 2, 3].map((i) => `<div class="pod-item video-pod__item" data-key="BVx${i}"><div class="simple-base-item${i === list.active ? " active" : ""}"><div class="title-txt">item ${i}</div></div></div>`).join("")}
      </div></div>` : ""}
      <div class="recommend-list-v1"><div class="next-play"><a class="rec" href="/video/${V.C.id}/?spm_id_from=333.788.recommend_more_video.0">next up</a></div></div>
    </div>`;
}

interface StageOpts {
  navigation?: string;
  referrer?: string;
  list?: { title: string; active: number } | null;
}

async function stagePage(start: Vid, opts: StageOpts = {}) {
  vi.resetModules();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useFakeTimers({ toFake: ["setInterval", "Date"] });
  vi.setSystemTime(new Date(2026, 11, 11, 20, 0, 0));
  const at = (u: string) => Object.defineProperty(window, "location", { value: new URL(u), configurable: true });
  at(url(start));
  Object.defineProperty(document, "referrer", { value: opts.referrer ?? "", configurable: true });
  vi.spyOn(performance, "getEntriesByType").mockImplementation(((t: string) => (t === "navigation" ? [{ type: opts.navigation ?? "navigate" }] : [])) as unknown as typeof performance.getEntriesByType);
  let list = opts.list ?? null;
  drawPage(start, list);
  let video = document.querySelector("video")!;
  let t = 0;
  let duration = Number.NaN;
  let paused = true;
  const wire = () => {
    video = document.querySelector("video")!;
    Object.defineProperty(video, "paused", { get: () => paused, configurable: true });
    Object.defineProperty(video, "currentTime", { get: () => t, set: (v: number) => (t = v), configurable: true });
    Object.defineProperty(video, "duration", { get: () => duration, configurable: true });
  };
  wire();
  const fire = (e: string) => video.dispatchEvent(new Event(e));
  // The stand-in page never follows a link (the real page's own code decides that; the content script only watches).
  document.addEventListener("click", (e) => e.preventDefault());
  const sent: LivePage[] = [];
  const pageListeners: ((m: unknown, s: unknown, r: (x: unknown) => void) => void)[] = [];
  vi.stubGlobal("chrome", { runtime: { sendMessage: (m: LivePage) => (sent.push(m), Promise.resolve()), onMessage: { addListener: (l: (typeof pageListeners)[number]) => pageListeners.push(l) } } });
  let visible = true;
  Object.defineProperty(document, "visibilityState", { get: () => (visible ? "visible" : "hidden"), configurable: true });
  await import("../../extension/src/content");
  const click = (selector: string, trusted: boolean, init: MouseEventInit = {}) => {
    const e = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init });
    if (trusted) Object.defineProperty(e, "isTrusted", { value: true });
    document.querySelector(selector)!.dispatchEvent(e);
  };
  const s = {
    sent,
    /** A click, tap or key the browser reports as his. */
    his: (selector: string, init?: MouseEventInit) => click(selector, true, init),
    /** A click made by a script on the page: not his. */
    script: (selector: string) => click(selector, false),
    key: () => {
      const e = new KeyboardEvent("keydown", { key: "k", bubbles: true });
      Object.defineProperty(e, "isTrusted", { value: true });
      document.body.dispatchEvent(e);
    },
    /** Bilibili changes video inside the page: the player loads it, the address and title follow, the list moves. */
    change: (v: Vid, nextList: { title: string; active: number } | null = list) => {
      fire("emptied");
      fire("loadstart");
      t = 0;
      duration = V[v].length;
      fire("durationchange");
      paused = false;
      fire("play");
      s.run(0.5);
      at(url(v));
      list = nextList;
      const keepVideo = video;
      drawPage(v, list);
      document.querySelector("video")!.replaceWith(keepVideo); // the same player element stays
      s.run(1);
    },
    /** He drags the player to another second (it keeps playing or stays paused as it was). */
    seek: (to: number) => {
      t = to;
      fire("seeking");
      fire("timeupdate");
      fire("seeked");
    },
    pause: () => {
      paused = true;
      fire("pause");
    },
    mute: (on: boolean) => void (video.muted = on),
    volume: (v: number) => void (video.volume = v),
    /** The tab is or is not the one in view. */
    view: (on: boolean) => void (visible = on),
    /** Chrome mutes or unmutes the tab: the background part tells the page. */
    tabMute: (on: boolean) => pageListeners.forEach((l) => l({ type: "key:muted", muted: on }, {}, () => {})),
    /** The page goes away: the tab is closed or he goes to another page. */
    leave: () => {
      // Earlier tests' copies of the content script are still listening on this window; only this page's own plays count.
      const mine = new Set(sent.map((m) => m.play_token));
      const n = sent.length;
      window.dispatchEvent(new Event("pagehide"));
      const after = sent.splice(n);
      sent.push(...after.filter((m) => mine.has(m.play_token)));
    },
    load: () => {
      fire("emptied");
      fire("loadstart");
      t = 0;
      duration = V[start].length;
      fire("durationchange");
    },
    play: () => {
      paused = false;
      fire("play");
    },
    end: () => {
      t = duration;
      paused = true;
      fire("pause");
      fire("ended");
    },
    run: (seconds: number) => {
      for (let i = 0; i < seconds * 4; i++) {
        vi.advanceTimersByTime(250);
        if (!paused) {
          t += 0.25;
          fire("timeupdate");
        }
      }
    },
    /** The rows D1 holds with the panel closed: every message fed to the real recorder, in order. */
    rows: async (stop = true) => {
      if (stop) {
        paused = true;
        fire("pause");
      }
      vi.useRealTimers();
      const db = await openDb(new IDBFactory());
      for (const m of sent) await recordClosed(db, m, m.began_at ?? "2026-12-11T20:00:00");
      return (await loadPlays(db)).sort((a, b) => a.started_at.localeCompare(b.started_at) || a.play_id.localeCompare(b.play_id));
    },
  };
  return s;
}

/** Open a page, let it settle, play it for a while. */
async function opened(v: Vid, opts: StageOpts = {}) {
  const s = await stagePage(v, opts);
  s.load();
  s.play();
  s.run(20);
  return s;
}
const hows = (rows: PlayRow[]) => rows.map((r) => [r.page_title, r.began_how]);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("began_how: one test for each of the nine values", () => {
  it("his search: a page opened from Bilibili's search page; the kind is kept, never the search words or the address", async () => {
    const s = await opened("A", { referrer: "https://search.bilibili.com/all?keyword=SECRETWORDS&from_source=webtop_search" });
    const rows = await s.rows();
    expect(hows(rows)).toEqual([[V.A.title, "his search"]]);
    const everything = JSON.stringify(rows) + JSON.stringify(s.sent);
    for (const leak of ["SECRETWORDS", "keyword", "search.bilibili.com", "webtop"]) expect(everything).not.toContain(leak);
  });
  it("his click elsewhere: a page opened from any other page", async () => {
    const s = await opened("A", { referrer: "https://www.bilibili.com/" });
    expect(hows(await s.rows())).toEqual([[V.A.title, "his click elsewhere"]]);
  });
  it("his click on the side list: the video changed in the page after his click in the list beside the player", async () => {
    const s = await opened("A");
    s.his(".recommend-list-v1 a.rec");
    s.change("C");
    s.run(20);
    expect(hows(await s.rows())).toEqual([[V.A.title, "unknown"], [V.C.title, "his click on the side list"]]);
  });
  it("his click in a list: the video changed after his click on an item of the list it belongs to", async () => {
    const s = await opened("A", { list: { title: "Example Sessions", active: 1 } });
    s.his(".video-pod__item[data-key='BVx3'] .title-txt");
    s.change("B", { title: "Example Sessions", active: 3 });
    s.run(20);
    expect((await s.rows()).map((r) => r.began_how)).toEqual(["unknown", "his click in a list"]);
  });
  it("his click elsewhere: the video changed after his click on a link in the page, or the player's own next button", async () => {
    for (const where of [".desc a.plain", ".bpx-player-ctrl-next"]) {
      const s = await opened("A");
      s.run(100);
      s.his(where);
      s.change("B", null);
      s.run(20);
      expect((await s.rows()).map((r) => r.began_how)).toEqual(["unknown", "his click elsewhere"]);
    }
  });
  it("his replay: he started the same video again after it reached its end", async () => {
    const s = await opened("A");
    s.end();
    s.run(3);
    s.his(".player video");
    s.play();
    s.run(20);
    expect((await s.rows()).map((r) => r.began_how)).toEqual(["unknown", "his replay"]);
  });
  it("next in a list, by the player: after the end, with no action of his, the next item of the same list", async () => {
    const s = await opened("A", { list: { title: "Example Sessions", active: 1 } });
    s.end();
    s.run(2);
    s.change("B", { title: "Example Sessions", active: 2 });
    s.run(20);
    expect((await s.rows()).map((r) => r.began_how)).toEqual(["unknown", "next in a list, by the player"]);
  });
  it("autoplay, by the player: after the end, with no action of his, a video no list explains", async () => {
    const s = await opened("A", { list: { title: "Example Sessions", active: 1 } });
    s.end();
    s.run(2);
    s.change("C", null);
    s.run(20);
    expect((await s.rows()).map((r) => r.began_how)).toEqual(["unknown", "autoplay, by the player"]);
  });
  it("repeated by the player: the same video started again after its end with no action of his (the player's loop)", async () => {
    const s = await opened("A");
    s.run(237);
    s.end();
    s.play();
    s.run(20);
    const rows = await s.rows();
    expect(rows.map((r) => r.began_how)).toEqual(["unknown", "repeated by the player"]);
    expect(rows.every((r) => r.video_id === V.A.id)).toBe(true);
  });
  it("unknown: a tab the browser restored, a reload, and a page opened with no page before it", async () => {
    for (const opts of [
      { navigation: "back_forward", referrer: "https://www.bilibili.com/" },
      { navigation: "reload", referrer: "https://search.bilibili.com/all?keyword=x" },
      { navigation: "navigate", referrer: "" },
      { navigation: "prerender", referrer: "https://www.bilibili.com/" },
    ]) {
      const s = await opened("A", opts);
      expect((await s.rows()).map((r) => r.began_how)).toEqual(["unknown"]);
    }
  });
  it("unknown: a page Bilibili moved to its /zh-Hans/ address, whose referrer is the same video (item C, found live 2026-12-21)", async () => {
    const { beganOnOpen } = await import("../../extension/src/page");
    const zh = `https://www.bilibili.com/zh-Hans/video/${V.A.id}/`;
    expect(beganOnOpen("navigate", url("A"), zh)).toBe("unknown");
    expect(beganOnOpen("navigate", `https://www.bilibili.com/video/${V.B.id}/`, zh)).toBe("his click elsewhere");
    expect(beganOnOpen("navigate", "https://search.bilibili.com/all?keyword=x", zh)).toBe("his search");
    const s = await opened("A", { referrer: `https://www.bilibili.com/video/${V.A.id}/?spm_id_from=x` });
    expect(hows(await s.rows())).toEqual([[V.A.title, "unknown"]]);
  });
  it("every value stored is one of the nine, word for word", () => {
    expect(BEGAN_HOW).toEqual([
      "his search", "his click on the side list", "his click in a list", "his click elsewhere", "his replay",
      "next in a list, by the player", "autoplay, by the player", "repeated by the player", "unknown",
    ]);
  });
});

describe("began_how: never a wrong value (E-R6)", () => {
  it("a page opened from search: only its first play is his search; what the player brings on next is the player's", async () => {
    const s = await opened("A", { referrer: "https://search.bilibili.com/all?keyword=x" });
    s.end();
    s.run(2);
    s.change("C", null);
    s.run(20);
    expect((await s.rows()).map((r) => r.began_how)).toEqual(["his search", "autoplay, by the player"]);
  });
  it("a page opened from search and never played, then his click in the side list: the side list, never his search", async () => {
    const s = await stagePage("A", { referrer: "https://search.bilibili.com/all?keyword=x" });
    s.load();
    s.run(10);
    s.his(".recommend-list-v1 a.rec");
    s.change("C", null);
    s.run(20);
    expect((await s.rows()).map((r) => r.began_how)).toEqual(["his click on the side list"]);
  });
  it("a click made by a script is not his action: mid-video it gives unknown, after the end it is the player's", async () => {
    const mid = await opened("A");
    mid.script(".recommend-list-v1 a.rec");
    mid.change("C", null);
    mid.run(20);
    expect((await mid.rows()).at(-1)!.began_how).toBe("unknown");
    const after = await opened("A");
    after.end();
    after.run(2);
    after.script(".recommend-list-v1 a.rec");
    after.change("C", null);
    after.run(20);
    expect((await after.rows()).at(-1)!.began_how).toBe("autoplay, by the player");
  });
  it("a click of his made before the end never chose what the player brought on after it", async () => {
    const s = await opened("A");
    s.his(".recommend-list-v1 a.rec"); // he clicks, the video does not change (say the link opened elsewhere)
    s.run(2);
    s.end();
    s.run(1);
    s.change("C", null);
    s.run(20);
    const last = (await s.rows()).at(-1)!;
    expect(last.began_how).toBe("autoplay, by the player");
  });
  it("a click of his after the end that is not on a video (a like, a key) gives unknown, never his click and never the player's", async () => {
    for (const act of ["like", "key"] as const) {
      const s = await opened("A");
      s.end();
      s.run(1);
      if (act === "like") s.his(".like");
      else s.key();
      s.run(1);
      s.change("C", null);
      s.run(20);
      expect((await s.rows()).at(-1)!.began_how).toBe("unknown");
    }
  });
  it("a click on the side list more than five seconds before the change does not count", async () => {
    const s = await opened("A");
    s.his(".recommend-list-v1 a.rec");
    s.run(7);
    s.change("C", null);
    s.run(20);
    expect((await s.rows()).at(-1)!.began_how).toBe("unknown");
  });
  it("a click that opens another tab is not a choice of what plays in this tab", async () => {
    for (const [sel, init] of [[".desc a.away", {}], [".recommend-list-v1 a.rec", { ctrlKey: true }]] as const) {
      const s = await opened("A");
      s.end();
      s.run(1); // after the end, so only the new tab keeps it from counting
      s.his(sel, init);
      s.run(1);
      s.change("C", null);
      s.run(20);
      expect((await s.rows()).at(-1)!.began_how).toBe("unknown");
    }
  });
  it("the browser's back button after the end is his action, of no known kind: unknown, never the player's", async () => {
    const s = await opened("A");
    s.end();
    s.run(1);
    const e = new PopStateEvent("popstate");
    Object.defineProperty(e, "isTrusted", { value: true });
    window.dispatchEvent(e);
    s.change("C", null);
    s.run(20);
    expect((await s.rows()).at(-1)!.began_how).toBe("unknown");
  });
  it("a video changed with no action and no end before it: unknown", async () => {
    const s = await opened("A");
    s.change("C", null);
    s.run(20);
    expect((await s.rows()).at(-1)!.began_how).toBe("unknown");
  });
  it("the value is never changed after the play is first stored", async () => {
    const msg = (how: BeganHow, heard: number): LivePage => ({ facts: FACTS, play_token: "t", heard_seconds: heard, playing: true, ended: false, began_how: how });
    const first = rowFor(msg("his search", 2), null, "2026-12-11T20:00:00")!;
    expect(first.began_how).toBe("his search");
    expect(rowFor(msg("unknown", 9), first, "2026-12-11T20:00:09")!.began_how).toBe("his search");
    expect(rowFor(msg("unknown", 9), { ...first, match_rule_version: "v7.3" }, "2026-12-11T20:00:09")!.began_how).toBe("his search");
    // Through the real store, panel closed.
    const db = await openDb(new IDBFactory());
    await recordClosed(db, msg("his click elsewhere", 2));
    await recordClosed(db, msg("autoplay, by the player", 8));
    expect((await loadPlays(db))[0]!.began_how).toBe("his click elsewhere");
  });
});

const FACTS: PageFacts = {
  video_id: V.A.id, part_number: 1, page_title: V.A.title, uploader_name: "Example Uploader", uploader_id: "123456", list_title: "", list_position: null, page_tags: [],
};

describe("rows from before T1.10, both paths, export and erase", () => {
  it("a row stored before this build loads, is added to and exports as before, with none of the new fields", async () => {
    const db = await openDb(new IDBFactory());
    const old: PlayRow = {
      play_id: "play-old", source: "live page", ...FACTS, started_at: "2026-11-15T18:00:00", heard_seconds: 30, reached_end: "no",
      recording_id: "", match_state: "unsure", match_rule_version: "", recorded_with: "panel closed",
    };
    await putPlay(db, old);
    await recordClosed(db, { facts: FACTS, play_token: "old", heard_seconds: 40, playing: true, ended: false, began_how: "his search" });
    const [row] = await loadPlays(db);
    expect(row).toEqual({ ...old, heard_seconds: 40 });
    expect("began_how" in row!).toBe(false);
    const ex = exportRecord({ snapshot: { recordings: {}, facts: {}, choices: [], settings: null, events: [], people: [], songs: [], words: [] } as never, plays: [row!], keys: [], nexts: [], histories: {} }, false, "x");
    expect(ex.D1_plays[0]).not.toHaveProperty("began_how");
  });
  it("the open panel and the closed panel store the same began_how for the same messages", async () => {
    const s = await opened("A", { referrer: "https://search.bilibili.com/all?keyword=x" });
    s.his(".recommend-list-v1 a.rec");
    s.change("C", null);
    s.run(20);
    s.end();
    s.play();
    s.run(5);
    const closed = (await s.rows()).map((r) => [r.play_id, r.began_how]);
    expect(closed.map((c) => c[1])).toEqual(["his search", "his click on the side list", "repeated by the player"]);
    // The same messages, now to the panel's own card (NowPlaying), as Chrome would deliver them to an open panel.
    vi.resetModules();
    vi.unstubAllGlobals();
    const factory = new IDBFactory();
    vi.stubGlobal("indexedDB", factory);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ count: 0, recordings: [] }), { status: 200, headers: { "content-type": "application/json" } })));
    const { hydrate } = await import("../ui/store");
    const { NowPlaying } = await import("../ui/NowPlaying");
    await hydrate();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    for (const m of s.sent) if (m.facts) await act(async () => root.render(createElement(NowPlaying, { live: { ...m, facts: m.facts! } })));
    await act(async () => new Promise((r) => setTimeout(r, 300)));
    act(() => root.unmount());
    host.remove();
    const open = (await loadPlays(await openDb(factory))).map((p) => [p.play_id, p.began_how]);
    expect(open.sort()).toEqual(closed.sort());
  });
  it("the open panel never gives began_how to a play already on the record without one, nor changes one it has", async () => {
    const { beganHowFor } = await import("../ui/NowPlaying");
    const live: LivePage = { facts: FACTS, play_token: "old", heard_seconds: 40, playing: true, ended: false, began_how: "his search" };
    const old = { ...rowFor({ ...live, began_how: undefined }, null, "2026-11-15T18:00:00")! };
    expect(old).not.toHaveProperty("began_how");
    expect(beganHowFor(old, live)).toEqual({});
    expect(beganHowFor({ ...old, began_how: "autoplay, by the player" }, live)).toEqual({ began_how: "autoplay, by the player" });
    expect(beganHowFor(undefined, live)).toEqual({ began_how: "his search" });
  });
  it("the export carries began_how; erase leaves no play", async () => {
    const db = await openDb(new IDBFactory());
    await recordClosed(db, { facts: FACTS, play_token: "e", heard_seconds: 5, playing: true, ended: false, began_how: "his click in a list" });
    const plays = await loadPlays(db);
    const ex = exportRecord({ snapshot: { recordings: {}, facts: {}, choices: [], settings: null, events: [], people: [], songs: [], words: [] } as never, plays, keys: [], nexts: [], histories: {} }, false, "x");
    expect(JSON.parse(JSON.stringify(ex)).D1_plays[0].began_how).toBe("his click in a list");
    await eraseAll(db, "2026-12-11T21:00:00");
    expect(await loadPlays(db)).toEqual([]);
  });
  it("the content script still imports nothing from core but types (it must stand alone)", () => {
    const src = readFileSync(join(import.meta.dirname, "../../extension/src/content.ts"), "utf8");
    expect(src).not.toMatch(/^import (?!type)[^;]*@sot\/core/m);
  });
});

describe("the check page Bob reads (checks/t1-10-page.mjs; never shipped)", () => {
  const play = (i: number, how?: BeganHow): PlayRow => ({
    play_id: `p${i}`, source: "live page", ...FACTS, page_title: `Example title ${i} <b>`, started_at: `2026-12-11T20:${String(i).padStart(2, "0")}:00`,
    heard_seconds: 10 + i, reached_end: "no", recording_id: "", match_state: "unsure", match_rule_version: "", ...(how ? { began_how: how, ended_how: "unknown" } : {}),
  });
  it("lists the last 20 plays newest first in plain words, counts the unknowns, and names plays from before this build", async () => {
    const { renderCheckPage, BEGAN_WORDS } = await import("../../checks/t1-10-page.mjs");
    const plays = [play(1), ...BEGAN_HOW.map((h, i) => play(i + 2, h)), ...Array.from({ length: 15 }, (_, i) => play(i + 20, "unknown"))];
    const html: string = renderCheckPage({ exported_at: "2026-12-11T21:00:00", D1_plays: plays });
    expect((html.match(/<tr><td/g) ?? []).length).toBe(20);
    expect(html.indexOf("Example title 34")).toBeLessThan(html.indexOf("Example title 33")); // newest first
    expect(html).not.toContain("Example title 1 "); // the oldest falls off
    expect(html).toContain("Of these 20 plays, 16 say &quot;unknown&quot; for how they began. In the whole export, 16 of 25 plays say &quot;unknown&quot;; 1 was recorded before this build.");
    expect(html).toContain("&lt;b&gt;"); // a title is text, never markup
    for (const h of BEGAN_HOW.slice(5)) expect(html).toContain((BEGAN_WORDS as Record<string, string>)[h]!.replace(/\(/g, "("));
    const old: string = renderCheckPage({ D1_plays: [play(1), play(2, "his search")] });
    expect(old).toContain("Recorded before this build, so how it began was not kept.");
    expect(old).toContain("1 was recorded before this build.");
    expect(Object.keys(BEGAN_WORDS)).toEqual([...BEGAN_HOW]);
  });
});

// ---- Step 2: how it ended, what he went back to, replays, sound and view ------------------------------------

describe("ended_how: one test for each of the four values", () => {
  it("played to its end, and still so after the page is then left", async () => {
    const s = await opened("A");
    s.run(237);
    s.end();
    s.run(3);
    s.leave();
    const rows = await s.rows(false);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reached_end: "yes", ended_how: "played to its end" });
  });
  it("he moved to another video: the video changed after his own click, before its end", async () => {
    const s = await opened("A");
    s.his(".recommend-list-v1 a.rec");
    s.change("C", null);
    s.run(20);
    const rows = await s.rows();
    expect(rows.map((r) => r.ended_how)).toEqual(["he moved to another video", "unknown"]);
  });
  it("he left or closed the page: the page went away before the end", async () => {
    const s = await opened("A");
    s.leave();
    const rows = await s.rows(false);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reached_end: "no", ended_how: "he left or closed the page" });
  });
  it("unknown: a play still open, and a video changed with no action of his before its end", async () => {
    const open = await opened("A");
    expect((await open.rows()).map((r) => r.ended_how)).toEqual(["unknown"]);
    const s = await opened("A");
    s.change("C", null);
    s.run(10);
    expect((await s.rows()).map((r) => r.ended_how)).toEqual(["unknown", "unknown"]);
  });
  it("the player's autoplay after the end: the earlier play reads played to its end, never he moved", async () => {
    const s = await opened("A", { list: { title: "Example Sessions", active: 1 } });
    s.end();
    s.run(2);
    s.change("B", { title: "Example Sessions", active: 2 });
    s.run(10);
    expect((await s.rows()).map((r) => r.ended_how)).toEqual(["played to its end", "unknown"]);
  });
});

describe("ended_how: the latest known, kept honest by the recorder", () => {
  it("a row that reached its end reads played to its end whatever a later message says", () => {
    const m = (over: Partial<LivePage>): LivePage => ({ facts: FACTS, play_token: "s", heard_seconds: 200, playing: false, ended: false, began_how: "his search", ...over });
    const ended = rowFor(m({ ended: true, ended_how: "played to its end" }), null, "2026-12-11T20:00:00")!;
    expect(rowFor(m({ ended_how: "he left or closed the page" }), ended, "2026-12-11T20:04:00")).toMatchObject({ reached_end: "yes", ended_how: "played to its end" });
    const open = rowFor(m({ ended_how: "unknown" }), null, "2026-12-11T20:00:00")!;
    expect(rowFor(m({ ended_how: "he left or closed the page" }), open, "2026-12-11T20:04:00")!.ended_how).toBe("he left or closed the page");
  });
  it("a page the browser kept and shows again (he came back to it): the play goes on, and it is no longer said to have been left", async () => {
    const s = await opened("A");
    s.leave();
    const e = new Event("pageshow");
    Object.defineProperty(e, "persisted", { value: true });
    window.dispatchEvent(e);
    s.run(10);
    const rows = await s.rows();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.ended_how).toBe("unknown");
  });
});

describe("went_back: the stretches heard again inside one play", () => {
  it("moved back from second 80 to second 40 and heard to second 60: one stretch, 40 to 60", async () => {
    const s = await opened("A");
    s.run(60); // the player is at second 80
    s.seek(40);
    s.run(20);
    const [row] = await s.rows();
    expect(row!.went_back).toEqual([{ start: 40, end: 60 }]);
    expect(row!.went_back_more).toBeUndefined();
  });
  it("a move forward stores none", async () => {
    const s = await opened("A");
    s.seek(150);
    s.run(20);
    expect((await s.rows())[0]!.went_back).toEqual([]);
  });
  it("heard on past the second he moved back from: the stretch ends there (what follows is new)", async () => {
    const s = await opened("A");
    s.run(100); // at 120
    s.seek(90);
    s.run(60); // to 150
    expect((await s.rows())[0]!.went_back).toEqual([{ start: 90, end: 120 }]);
  });
  it("moved back while paused, then played: still a stretch", async () => {
    const s = await opened("A");
    s.run(40); // at 60
    s.pause();
    s.seek(30);
    s.play();
    s.run(10);
    expect((await s.rows())[0]!.went_back).toEqual([{ start: 30, end: 40 }]);
  });
  it("the player starting the video over from its last seconds with no end reported: not a move back, but the end of one play and a new one", async () => {
    const s = await opened("A");
    s.run(236); // at 256 of 257
    s.seek(0);
    s.run(30);
    const rows = await s.rows();
    expect(rows.map((r) => [r.began_how, r.ended_how, r.reached_end])).toEqual([["unknown", "played to its end", "yes"], ["repeated by the player", "unknown", "no"]]);
    expect(rows[0]!.went_back).toEqual([]);
    expect(rows[1]!.replay_of).toBe(rows[0]!.play_id);
  });
  it("the same with an action of his just before (it may be his own drag to the start): the new play reads unknown", async () => {
    const s = await opened("A");
    s.run(236);
    s.his(".like");
    s.seek(0);
    s.run(30);
    const rows = await s.rows();
    expect(rows.map((r) => r.began_how)).toEqual(["unknown", "unknown"]);
    expect(rows[1]!.replay_of).toBeUndefined();
  });
  it("25 moves back keep 20 and set went_back_more", async () => {
    const s = await opened("A");
    s.run(60); // at 80
    for (let i = 0; i < 25; i++) {
      s.seek(70);
      s.run(5);
    }
    const [row] = await s.rows();
    expect(row!.went_back).toHaveLength(20);
    expect(row!.went_back!.every((w) => w.start === 70 && w.end === 75)).toBe(true);
    expect(row!.went_back_more).toBe(true);
  });
});

describe("replay_of: a video started again after its end is a new row that names the earlier one", () => {
  it("his replay after the end makes a new row naming the earlier play", async () => {
    const s = await opened("A");
    s.end();
    s.run(3);
    s.his(".player video");
    s.play();
    s.run(10);
    const [first, again] = await s.rows();
    expect(again).toMatchObject({ began_how: "his replay", replay_of: first!.play_id });
    expect(first!.replay_of).toBeUndefined();
  });
  it("the player's own loop makes a new row with repeated by the player, naming the earlier; a third pass names the second", async () => {
    const s = await opened("A");
    s.end();
    s.play();
    s.run(10);
    s.end();
    s.play();
    s.run(10);
    const rows = await s.rows();
    expect(rows.map((r) => r.began_how)).toEqual(["unknown", "repeated by the player", "repeated by the player"]);
    expect(rows[1]!.replay_of).toBe(rows[0]!.play_id);
    expect(rows[2]!.replay_of).toBe(rows[1]!.play_id);
  });
});

describe("whole-build red-team: a value never says the player chose what he may have chosen, or he chose what the player did", () => {
  it("a click inside the side list or a list that is on no video (a switch, a header, blank space) chooses nothing", async () => {
    for (const where of [".recommend-list-v1 .next-play", ".video-pod__header .title"]) {
      const s = await opened("A", { list: { title: "Example Sessions", active: 1 } });
      s.end();
      s.run(1);
      s.his(where);
      s.change("C", null);
      s.run(10);
      const how = (await s.rows())[1]!.began_how;
      expect(["autoplay, by the player", "unknown"], where).toContain(how);
    }
  });
  it("a click a moment after the video changed never chose it", async () => {
    const s = await opened("A");
    s.end();
    s.run(1);
    s.change("C", null);
    vi.advanceTimersByTime(500); // half a second after the change, before the page settles
    s.his(".recommend-list-v1 a.rec");
    s.run(10);
    expect((await s.rows())[1]!.began_how).not.toMatch(/^his/);
  });
  it("the rule itself: a click of his even half a second after the change never chose it", () => {
    const how = beganOnChange({ changeAt: 10_000, endedAt: 9_000, action: { at: 10_500, kind: "side list" }, nextInList: false });
    expect(how).not.toMatch(/^his/);
  });
  it("a start or change long after the end, with no action seen, reads unknown (a headphone button makes no event on the page)", async () => {
    const replay = await opened("A");
    replay.end();
    replay.run(60);
    replay.play();
    replay.run(5);
    expect((await replay.rows()).map((r) => r.began_how)).toEqual(["unknown", "unknown"]);
    const change = await opened("A");
    change.end();
    change.run(60);
    change.change("C", null);
    change.run(5);
    expect((await change.rows()).map((r) => r.began_how)).toEqual(["unknown", "unknown"]);
  });
});

describe("replay_of names only a play on the record", () => {
  it("a replay whose earlier play was never stored (begun while paused, say) names none; one whose earlier play is stored names it", async () => {
    const db = await openDb(new IDBFactory());
    const m = (token: string, replay_of?: string): LivePage => ({ facts: FACTS, play_token: token, heard_seconds: 5, playing: true, ended: false, began_how: "repeated by the player", ...(replay_of ? { replay_of } : {}) });
    await recordClosed(db, m("r2", "play-never"));
    await recordClosed(db, { ...m("r3"), began_how: "his search" });
    await recordClosed(db, m("r4", "play-r3"));
    const by = Object.fromEntries((await loadPlays(db)).map((p) => [p.play_id, p.replay_of]));
    expect(by).toEqual({ "play-r2": undefined, "play-r3": undefined, "play-r4": "play-r3" });
  });
});

describe("sounding_seconds and in_view_seconds", () => {
  const near = (a: number | undefined, b: number) => expect(Math.abs((a ?? -99) - b)).toBeLessThanOrEqual(1);
  it("a play muted for half its heard time stores half; volume zero and a muted tab count as not sounding", async () => {
    for (const quiet of ["mute", "volume", "tab"] as const) {
      const s = await stagePage("A");
      s.load();
      s.play();
      s.run(20);
      if (quiet === "mute") s.mute(true);
      else if (quiet === "volume") s.volume(0);
      else s.tabMute(true);
      s.run(20);
      const [row] = await s.rows();
      near(row!.heard_seconds, 40);
      near(row!.sounding_seconds, 20);
      near(row!.in_view_seconds, 40);
    }
  });
  it("a tab out of view adds no in-view seconds", async () => {
    const s = await stagePage("A");
    s.load();
    s.play();
    s.run(10);
    s.view(false);
    s.run(30);
    s.view(true);
    s.run(10);
    const [row] = await s.rows();
    near(row!.heard_seconds, 50);
    near(row!.in_view_seconds, 20);
    near(row!.sounding_seconds, 50);
  });
  it("neither is ever larger than heard_seconds, on any row, however the messages are mixed", async () => {
    const s = await opened("A");
    s.view(false);
    s.mute(true);
    s.seek(5);
    s.run(30);
    s.mute(false);
    s.end();
    s.play();
    s.run(7);
    for (const r of await s.rows()) {
      expect(r.sounding_seconds!).toBeLessThanOrEqual(r.heard_seconds);
      expect(r.in_view_seconds!).toBeLessThanOrEqual(r.heard_seconds);
    }
    const big: LivePage = { facts: FACTS, play_token: "x", heard_seconds: 10, playing: true, ended: false, began_how: "unknown", sounding_seconds: 99, in_view_seconds: 99 };
    expect(rowFor(big, null, "2026-12-11T20:00:00")).toMatchObject({ sounding_seconds: 10, in_view_seconds: 10 });
  });
  it("the background part tells the page its tab's mute: once on the first report, and again when it changes; no new permission", async () => {
    vi.resetModules();
    vi.unstubAllGlobals();
    const told: unknown[] = [];
    const runtimeListeners: ((m: unknown, s: unknown) => void)[] = [];
    let updated: (id: number, info: { mutedInfo?: { muted: boolean }; status?: string }, tab?: { mutedInfo?: { muted: boolean } }) => void = () => {};
    vi.stubGlobal("indexedDB", new IDBFactory());
    vi.stubGlobal("chrome", {
      sidePanel: { setPanelBehavior: () => Promise.resolve() },
      runtime: { onInstalled: { addListener: () => {} }, onStartup: { addListener: () => {} }, onMessage: { addListener: (l: (typeof runtimeListeners)[number]) => runtimeListeners.push(l) }, getContexts: async () => [] },
      tabs: { sendMessage: (id: number, m: unknown) => (told.push([id, m]), Promise.resolve()), onUpdated: { addListener: (l: typeof updated) => (updated = l) }, onRemoved: { addListener: () => {} } },
    });
    await import("../../extension/src/background");
    const page = { type: "key:page", facts: null, play_token: "t", heard_seconds: 0, playing: false, ended: false };
    for (let i = 0; i < 3; i++) runtimeListeners.forEach((l) => l(page, { tab: { id: 7, windowId: 1, mutedInfo: { muted: true } } }));
    updated(7, { mutedInfo: { muted: false } });
    updated(7, { status: "loading" });
    runtimeListeners.forEach((l) => l(page, { tab: { id: 7, windowId: 1, mutedInfo: { muted: false } } }));
    updated(8, { status: "loading" });
    updated(8, { status: "complete" }, { mutedInfo: { muted: true } }); // told as soon as the page has loaded
    expect(told).toEqual([[7, { type: "key:muted", muted: true }], [7, { type: "key:muted", muted: false }], [7, { type: "key:muted", muted: false }], [8, { type: "key:muted", muted: true }]]);
    const manifest = JSON.parse(readFileSync(join(import.meta.dirname, "../../extension/public/manifest.json"), "utf8"));
    expect(manifest.permissions).toEqual(["sidePanel"]);
    expect(manifest.host_permissions).toEqual(["https://musicbrainz.org/*", "https://acousticbrainz.org/*", "https://www.wikidata.org/*"]);
  });
});

describe("every new field: rows from before, both paths, export, erase, and nothing new on any screen", () => {
  it("a row from before this build stays exactly as it was when a message with every new field arrives for it", async () => {
    const db = await openDb(new IDBFactory());
    const old: PlayRow = {
      play_id: "play-old2", source: "live page", ...FACTS, started_at: "2026-11-15T18:00:00", heard_seconds: 30, reached_end: "no",
      recording_id: "", match_state: "unsure", match_rule_version: "", recorded_with: "panel closed",
    };
    await putPlay(db, old);
    await recordClosed(db, {
      facts: FACTS, play_token: "old2", heard_seconds: 40, playing: false, ended: false, began_how: "his search", ended_how: "he left or closed the page",
      went_back: [{ start: 1, end: 9 }], went_back_more: true, replay_of: "play-x", sounding_seconds: 20, in_view_seconds: 20,
    });
    expect((await loadPlays(db))[0]).toEqual({ ...old, heard_seconds: 40 });
  });
  it("the open panel and the closed panel store the same values of every new field for the same messages", async () => {
    const s = await opened("A", { referrer: "https://www.bilibili.com/" });
    s.mute(true);
    s.view(false);
    s.run(10);
    s.seek(15);
    s.run(10);
    s.his(".recommend-list-v1 a.rec");
    s.change("C", null);
    s.run(20);
    s.end();
    s.play();
    s.run(5);
    s.leave();
    const pick = (r: PlayRow) => [r.play_id, r.began_how, r.ended_how, JSON.stringify(r.went_back), r.went_back_more, r.replay_of, r.sounding_seconds, r.in_view_seconds, r.heard_seconds];
    const closed = (await s.rows(false)).map(pick);
    expect(closed.map((c) => [c[1], c[2]])).toEqual([["his click elsewhere", "he moved to another video"], ["his click on the side list", "played to its end"], ["repeated by the player", "he left or closed the page"]]);
    vi.resetModules();
    vi.unstubAllGlobals();
    const factory = new IDBFactory();
    vi.stubGlobal("indexedDB", factory);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ count: 0, recordings: [] }), { status: 200, headers: { "content-type": "application/json" } })));
    const { hydrate } = await import("../ui/store");
    const { NowPlaying } = await import("../ui/NowPlaying");
    await hydrate();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    for (const m of s.sent) if (m.facts) await act(async () => root.render(createElement(NowPlaying, { live: { ...m, facts: m.facts! } })));
    await act(async () => new Promise((r) => setTimeout(r, 300)));
    act(() => root.unmount());
    host.remove();
    const open = (await loadPlays(await openDb(factory))).map(pick);
    expect(open.sort()).toEqual(closed.sort());
  });
  it("the export carries each new field; erase leaves no play", async () => {
    const db = await openDb(new IDBFactory());
    await recordClosed(db, { facts: FACTS, play_token: "e1", heard_seconds: 5, playing: false, ended: true, began_how: "his search" });
    await recordClosed(db, {
      facts: FACTS, play_token: "e2", heard_seconds: 50, playing: false, ended: false, began_how: "his replay", ended_how: "he left or closed the page",
      went_back: [{ start: 10, end: 20 }], went_back_more: true, replay_of: "play-e1", sounding_seconds: 30, in_view_seconds: 40,
    });
    const ex = exportRecord({ snapshot: { recordings: {}, facts: {}, choices: [], settings: null, events: [], people: [], songs: [], words: [] } as never, plays: await loadPlays(db), keys: [], nexts: [], histories: {} }, false, "x");
    expect(JSON.parse(JSON.stringify(ex)).D1_plays.find((p: PlayRow) => p.play_id === "play-e2")).toMatchObject({
      began_how: "his replay", ended_how: "he left or closed the page", went_back: [{ start: 10, end: 20 }], went_back_more: true, replay_of: "play-e1", sounding_seconds: 30, in_view_seconds: 40,
    });
    await eraseAll(db, "2026-12-11T21:00:00");
    expect(await loadPlays(db)).toEqual([]);
  });
  it("the text of every panel screen, the website's pages and the extension's page is the same as before this build", () => {
    // Every quoted string and every piece of JSX text in each screen file, here and at fr-core-1-v7-3's last commit (de12fb5).
    const words = (src: string) => new Set([...src.matchAll(/"([^"\n]*)"|`([^`]*)`|>([^<>{}\n]+)</g)].map((m) => (m[1] ?? m[2] ?? m[3] ?? "").trim()).filter(Boolean));
    const root = join(import.meta.dirname, "../..");
    const files = execSync("git ls-files core/ui extension/src extension/sidepanel.html extension/public web/app web/src", { cwd: root, encoding: "utf8" })
      .split("\n").filter((f) => /\.(tsx|html|json|css)$/.test(f) && !f.includes(".test."));
    expect(files.length).toBeGreaterThan(10);
    // T1.5 (M68, 2026-12-21) is the one later build that adds to a screen, by name: its card, and the two words
    // that place it in the panel. Its own words are held by t1-5.test.ts. Nothing else may change.
    const T15_FILES = ["core/ui/HistoryKeep.tsx"];
    const T15_WORDS: Record<string, string[]> = { "extension/src/sidepanel.tsx": ["@sot/core/ui/HistoryKeep", "key:read-history"] };
    for (const f of files.filter((x) => !T15_FILES.includes(x))) {
      const before = execSync(`git show de12fb5:${f}`, { cwd: root, encoding: "utf8" });
      // T1.11 page_zone (2026-12-21): the manifest gained the page-world script's entry. These three words are
      // its configuration, read by Chrome, never shown to a person; no other word may be added.
      const config = f === "extension/public/manifest.json" ? ["MAIN", "world", "zone.js"] : [];
      expect([...words(readFileSync(join(root, f), "utf8"))].filter((w) => !config.includes(w)).sort(), f).toEqual([...new Set([...words(before), ...(T15_WORDS[f] ?? [])])].sort());
    }
    // The content script draws nothing on any Bilibili page.
    const content = readFileSync(join(root, "extension/src/content.ts"), "utf8") + readFileSync(join(root, "extension/src/page.ts"), "utf8");
    for (const drawn of ["createElement", "appendChild", "innerHTML", "insertAdjacent", ".style", "attachShadow"]) expect(content).not.toContain(drawn);
  });
});

describe("the check page's new columns (Step 2)", () => {
  it("says how each play ended, what was gone back to in minutes and seconds, and seconds heard, with sound on and in view", async () => {
    const { renderCheckPage, ENDED_WORDS } = await import("../../checks/t1-10-page.mjs");
    const base = { source: "live page", ...FACTS, reached_end: "no", recording_id: "", match_state: "unsure", match_rule_version: "" };
    const html: string = renderCheckPage({ D1_plays: [
      { ...base, play_id: "a", page_title: "Example A", started_at: "2026-12-11T20:00:00", heard_seconds: 120, began_how: "his search", ended_how: "he left or closed the page", went_back: [{ start: 40, end: 60 }, { start: 75, end: 130 }], went_back_more: true, sounding_seconds: 60, in_view_seconds: 90 },
      { ...base, play_id: "b", page_title: "Example B", started_at: "2026-12-11T19:00:00", heard_seconds: 30, began_how: "autoplay, by the player", ended_how: "played to its end", went_back: [], sounding_seconds: 30, in_view_seconds: 0 },
      { ...base, play_id: "c", page_title: "Example C", started_at: "2026-11-15T19:00:00", heard_seconds: 12 },
    ] });
    expect(html).toContain("You left or closed the page before its end.");
    expect(html).toContain("0:40 to 1:00; 1:15 to 2:10; and more than 20 in all.");
    expect(html).toContain("120 heard, 60 with sound on, 90 in view.");
    expect(html).toContain("It played to its end.");
    expect(html).toContain("Nothing.");
    expect(html).toContain("<td>12 heard.</td>"); // a play from before this build: nothing claimed about it
    expect(Object.keys(ENDED_WORDS)).toEqual(["played to its end", "he moved to another video", "he left or closed the page", "unknown"]);
  });
});

describe("the check page's two notes, fixed for Bob (2026-12-12)", () => {
  const base = { source: "live page", ...FACTS, reached_end: "no", recording_id: "", match_state: "unsure", match_rule_version: "" };
  it("a play from the build's first step (how it began, nothing else new) is named as such, never as a full T1.10 play", async () => {
    const { renderCheckPage } = await import("../../checks/t1-10-page.mjs");
    const html: string = renderCheckPage({ D1_plays: [
      { ...base, play_id: "a", page_title: "Example A", started_at: "2026-12-11T20:00:00", heard_seconds: 30, began_how: "his search" },
      { ...base, play_id: "b", page_title: "Example B", started_at: "2026-12-11T21:00:00", heard_seconds: 40, began_how: "unknown", ended_how: "unknown", went_back: [], sounding_seconds: 40, in_view_seconds: 40 },
      { ...base, play_id: "c", page_title: "Example C", started_at: "2026-11-15T19:00:00", heard_seconds: 12 },
    ] });
    expect(html).toContain("Of these 3 plays, 1 says &quot;unknown&quot; for how it began. 1 was recorded before this build and 1 by its first step, which kept only how a play began.");
    const rowA = html.split("\n").find((l) => l.includes("Example A"))!;
    expect(rowA).toContain("You opened it from a Bilibili search.");
    expect(rowA).toContain("<td>Recorded by the first step of this build, which kept only how a play began.</td><td></td><td>30 heard.</td>");
    expect(rowA).not.toContain("?");
  });
  it("the export's own time (written in UTC) is shown in local time, as the plays are; a time with no zone is shown as it is", async () => {
    const { renderCheckPage } = await import("../../checks/t1-10-page.mjs");
    const utc = "2026-12-12T19:53:26.474Z";
    const d = new Date(utc);
    const two = (n: number) => String(n).padStart(2, "0");
    const expected = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
    expect(renderCheckPage({ exported_at: utc, D1_plays: [] })).toContain(`From the export made ${expected} (local time`);
    expect(renderCheckPage({ exported_at: "2026-12-12T14:53:00", D1_plays: [] })).toContain("From the export made 2026-12-12 14:53 (local time");
  });
  it("one play is said in the singular", async () => {
    const { renderCheckPage } = await import("../../checks/t1-10-page.mjs");
    const html: string = renderCheckPage({ D1_plays: [{ ...base, play_id: "a", page_title: "Example A", started_at: "2026-12-11T20:00:00", heard_seconds: 3, began_how: "unknown", ended_how: "unknown" }] });
    expect(html).toContain("This one play says &quot;unknown&quot; for how it began.");
    const many: string = renderCheckPage({ D1_plays: Array.from({ length: 22 }, (_, i) => ({ ...base, play_id: `m${i}`, page_title: "Example", started_at: `2026-12-11T20:${String(i).padStart(2, "0")}:00`, heard_seconds: 3, began_how: i === 0 ? "unknown" : "his search", ended_how: "unknown" })) });
    expect(many).toContain("In the whole export, 1 of 22 plays says &quot;unknown&quot;.");
  });
});
