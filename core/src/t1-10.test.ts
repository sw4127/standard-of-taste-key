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
import { readFileSync } from "node:fs";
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
  vi.stubGlobal("chrome", { runtime: { sendMessage: (m: LivePage) => (sent.push(m), Promise.resolve()), onMessage: { addListener: () => {} } } });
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
    rows: async () => {
      paused = true;
      fire("pause");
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
    heard_seconds: 10 + i, reached_end: "no", recording_id: "", match_state: "unsure", match_rule_version: "", ...(how ? { began_how: how } : {}),
  });
  it("lists the last 20 plays newest first in plain words, counts the unknowns, and names plays from before this build", async () => {
    const { renderCheckPage, BEGAN_WORDS } = await import("../../checks/t1-10-page.mjs");
    const plays = [play(1), ...BEGAN_HOW.map((h, i) => play(i + 2, h)), ...Array.from({ length: 15 }, (_, i) => play(i + 20, "unknown"))];
    const html: string = renderCheckPage({ exported_at: "2026-12-11T21:00:00", D1_plays: plays });
    expect((html.match(/<tr><td/g) ?? []).length).toBe(20);
    expect(html.indexOf("Example title 34")).toBeLessThan(html.indexOf("Example title 33")); // newest first
    expect(html).not.toContain("Example title 1 "); // the oldest falls off
    expect(html).toContain("Of these 20 plays, 16 say &quot;unknown&quot; for how they began. In the whole export, 16 of 25 plays say &quot;unknown&quot;.");
    expect(html).toContain("&lt;b&gt;"); // a title is text, never markup
    for (const h of BEGAN_HOW.slice(5)) expect(html).toContain((BEGAN_WORDS as Record<string, string>)[h]!.replace(/\(/g, "("));
    const old: string = renderCheckPage({ D1_plays: [play(1), play(2, "his search")] });
    expect(old).toContain("Recorded before this build, so how it began was not kept.");
    expect(old).toContain("1 was recorded before this build.");
    expect(Object.keys(BEGAN_WORDS)).toEqual([...BEGAN_HOW]);
  });
});
