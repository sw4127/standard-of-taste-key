// @vitest-environment happy-dom
/**
 * T1.11 `page_zone` (FR-T1.11, amended 2026-12-21): Bilibili's category number, read from the page's own
 * state by a script in the page's world, and kept only when that state names the video in the address.
 *
 * Measured live on 2026-12-21: the page shows no category to a person; `__INITIAL_STATE__.videoData.tid`
 * holds it, and after a change of video inside the page the state keeps the last video's BV id and number.
 * Titles, IDs and songs below are made up (rule 8); no one's real plays are used.
 */
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { IDBFactory } from "fake-indexeddb";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ZONE_ASK, ZONE_SAY, zoneFor, zoneFrom } from "../../extension/src/page";
import { isMusic, withEvidence } from "./evidence";
import type { LivePage, PageFacts, PlayRow } from "./model";
import { recordClosed, rowFor, t111Fields } from "./recorder";
import { loadPlays, openDb } from "./storage";
import { isMusicZone, MUSIC_ZONES, zoneName, zoneTid } from "./zones";

const A = "BV1ex4y1Ex1A";
const B = "BV1ex4y1Ex1B";
const URL_A = `https://www.bilibili.com/video/${A}/`;
const URL_B = `https://www.bilibili.com/video/${B}/?spm_id_from=333.788`;
const FACTS: PageFacts = {
  video_id: A, part_number: 1, page_title: "Juniper Varga《Glass Harbour》", uploader_name: "an uploader", uploader_id: "1",
  list_title: "", list_position: null, page_tags: ["indie"],
};
const msg = (over: Partial<LivePage> = {}): LivePage => ({ facts: FACTS, play_token: "t", heard_seconds: 30, playing: true, ended: false, began_how: "his search", ...over });
const said = (bvid: string, tid: unknown, extra: Record<string, unknown> = {}) => ({ type: ZONE_SAY, bvid, tid, ...extra });
const root = join(import.meta.dirname, "../..");

/** Listeners a staged content script added to the window; removed after each test, so an earlier script never hears a later test's messages. */
const added: [string, EventListenerOrEventListenerObject][] = [];
afterEach(() => {
  for (const [t, f] of added.splice(0)) removeEventListener(t, f, true), removeEventListener(t, f);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the guard: a number is kept only when the page's state names the video in the address", () => {
  it("a message whose BV id is the address's video is taken", () => {
    expect(zoneFrom(window, window, said(A, 31), URL_A)).toEqual({ bvid: A, tid: 31 });
  });
  it("after a change of video inside the page the state still names the last video: refused", () => {
    expect(zoneFrom(window, window, said(A, 31), URL_B)).toBeUndefined();
  });
  it("a page without a video in its address takes nothing", () => {
    expect(zoneFrom(window, window, said(A, 31), "https://search.bilibili.com/all?keyword=x")).toBeUndefined();
  });
  it("malformed messages are ignored", () => {
    const bad: unknown[] = [
      null, undefined, "the-key:page-zone", 31, [ZONE_SAY, A, 31],
      { type: ZONE_SAY, bvid: A }, { type: ZONE_SAY, tid: 31 }, said(A, 31, { name: "翻唱" }),
      { type: "other", bvid: A, tid: 31 }, { type: ZONE_ASK, bvid: A, tid: 31 },
      said(A, "31"), said(A, 31.5), said(A, 0), said(A, -3), said(A, 100000), said(A, Number.NaN), said(A, Infinity), said(A, { valueOf: () => 31 }),
      said("BV1ex4y1Ex1", 31), said(`${A}x`, 31), said("av170001", 31), { type: ZONE_SAY, bvid: [A], tid: 31 },
    ];
    for (const d of bad) expect(zoneFrom(window, window, d, URL_A), JSON.stringify(d) ?? String(d)).toBeUndefined();
  });
  it("a message from another window (a frame on the page) is ignored", () => {
    const other = {};
    expect(zoneFrom(other, window, said(A, 31), URL_A)).toBeUndefined();
    expect(zoneFrom(null, window, said(A, 31), URL_A)).toBeUndefined();
  });
  it("a zone said is sent only while it names both the play's video and the address's", () => {
    expect(zoneFor({ bvid: A, tid: 31 }, FACTS, URL_A)).toEqual({ page_zone: "31" });
    expect(zoneFor({ bvid: A, tid: 31 }, { ...FACTS, video_id: B }, URL_B)).toEqual({});
    expect(zoneFor({ bvid: A, tid: 31 }, FACTS, URL_B)).toEqual({});
    expect(zoneFor({ bvid: A, tid: 31 }, null, URL_A)).toEqual({});
    expect(zoneFor(undefined, FACTS, URL_A)).toEqual({});
  });
});

describe("the music categories, by number", () => {
  it("the classic music partition, named from the table only", () => {
    expect(MUSIC_ZONES).toEqual({ 3: "音乐", 28: "原创音乐", 31: "翻唱", 30: "VOCALOID·UTAU", 59: "演奏", 193: "MV", 29: "音乐现场", 130: "音乐综合", 243: "乐评盘点", 244: "音乐教学", 194: "电音" });
    expect(zoneName("31")).toBe("翻唱");
    expect(zoneName("29")).toBe("音乐现场");
    for (const tid of Object.keys(MUSIC_ZONES)) expect(isMusicZone(tid)).toBe(true);
  });
  it("any other number keeps its number and no name; a stored value that is not digits is no zone", () => {
    expect(zoneTid("17")).toBe(17);
    expect(zoneName("17")).toBeUndefined();
    expect(isMusicZone("17")).toBe(false);
    for (const z of [undefined, "", "翻唱", "音乐", "031", "3.0", " 3", "toString", "constructor", "100000"]) {
      expect(zoneName(z)).toBeUndefined();
      expect(isMusicZone(z)).toBe(false);
    }
  });
});

describe("is_music with the zone: code decides", () => {
  it("a music category makes a play music, because of the zone", () => {
    expect(isMusic({ match_state: "unsure", page_zone: "31" })).toEqual({ is_music: "music", music_why: ["zone"] });
    expect(isMusic({ match_state: "certain", page_zone: "29", page_music: { title: "Glass Harbour" } })).toEqual({ is_music: "music", music_why: ["zone", "page music card", "matched song"] });
  });
  it("a category outside music never makes a play not music", () => {
    expect(isMusic({ match_state: "unsure", page_zone: "17" })).toEqual({ is_music: "unsure", music_why: [] });
    expect(isMusic({ match_state: "certain", page_zone: "17" })).toEqual({ is_music: "music", music_why: ["matched song"] });
  });
  it("his mark wins over the zone", () => {
    expect(isMusic({ match_state: "not a song", page_zone: "31" })).toEqual({ is_music: "not music", music_why: ["his mark"] });
  });
});

describe("page_zone travels like page_music: the first value seen is kept, old rows untouched", () => {
  it("stored from the first message that carries it, never changed by a later one", () => {
    const r = rowFor(msg({ page_zone: "31" }), null, "2026-12-21T10:00:00")!;
    expect(r).toMatchObject({ page_zone: "31", is_music: "music", music_why: ["zone"] });
    expect(t111Fields(msg({ page_zone: "29" }), r).page_zone).toBe("31");
    const late = rowFor(msg(), null, "2026-12-21T10:00:00")!;
    expect(late).not.toHaveProperty("page_zone");
    expect(rowFor(msg({ page_zone: "31", heard_seconds: 40 }), late, "2026-12-21T10:00:00")).toMatchObject({ page_zone: "31", is_music: "music" });
  });
  it("a message zone not in digits is not stored", () => {
    for (const z of ["翻唱", "", "31 翻唱", "0"]) expect(rowFor(msg({ page_zone: z }), null, "2026-12-21T10:00:00"), z).not.toHaveProperty("page_zone");
  });
  it("a row from before T1.11 gets no zone and is returned unchanged", () => {
    const OLD: PlayRow = {
      play_id: "play-old", source: "live page", ...FACTS, started_at: "2026-12-12T18:00:00", heard_seconds: 30, reached_end: "no",
      recording_id: "", match_state: "unsure", match_rule_version: "",
    };
    expect(t111Fields(msg({ page_zone: "31" }), OLD)).toEqual({});
    expect(withEvidence(OLD)).toBe(OLD);
  });
});

/** The real content script on a stand-in page; the page-world script's messages are dispatched by the test. */
async function stage(id = A) {
  vi.resetModules();
  vi.unstubAllGlobals();
  vi.useFakeTimers({ toFake: ["setInterval", "Date"] });
  vi.setSystemTime(new Date(2026, 11, 21, 20, 0, 0));
  const at = (u: string) => Object.defineProperty(window, "location", { value: new URL(u), configurable: true });
  const draw = (vid: string, title: string) => {
    at(`https://www.bilibili.com/video/${vid}/`);
    document.body.innerHTML = `<h1 class="video-title">${title}</h1><div class="player"><video></video></div>`;
  };
  draw(id, "Juniper Varga《Glass Harbour》");
  Object.defineProperty(document, "referrer", { value: "", configurable: true });
  vi.spyOn(performance, "getEntriesByType").mockImplementation(((t: string) => (t === "navigation" ? [{ type: "navigate" }] : [])) as unknown as typeof performance.getEntriesByType);
  const add = globalThis.addEventListener.bind(globalThis);
  vi.spyOn(globalThis, "addEventListener").mockImplementation(((t: string, f: EventListenerOrEventListenerObject, o?: boolean | AddEventListenerOptions) => {
    added.push([t, f]);
    add(t, f, o);
  }) as typeof addEventListener);
  const posted: unknown[] = [];
  vi.spyOn(window, "postMessage").mockImplementation(((m: unknown) => void posted.push(m)) as typeof window.postMessage);
  let video = document.querySelector("video")!;
  let t = 0;
  let paused = true;
  Object.defineProperty(video, "paused", { get: () => paused, configurable: true });
  Object.defineProperty(video, "currentTime", { get: () => t, set: (v: number) => (t = v), configurable: true });
  Object.defineProperty(video, "duration", { get: () => 240, configurable: true });
  const fire = (e: string) => video.dispatchEvent(new Event(e));
  const sent: LivePage[] = [];
  vi.stubGlobal("chrome", { runtime: { sendMessage: (m: LivePage) => (sent.push(m), Promise.resolve()), onMessage: { addListener: () => {} } } });
  await import("../../extension/src/content");
  const run = (seconds: number) => {
    for (let i = 0; i < seconds * 4; i++) {
      vi.advanceTimersByTime(250);
      if (!paused) {
        t += 0.25;
        fire("timeupdate");
      }
    }
  };
  fire("loadstart");
  fire("durationchange");
  paused = false;
  fire("play");
  return {
    sent, posted, run,
    /** What the page-world script posts: a MessageEvent from this window. */
    say: (data: unknown, source: unknown = window) => window.dispatchEvent(new MessageEvent("message", { data, source: source as Window })),
    /** The player and address move to the next video inside the page. */
    change: () => {
      fire("emptied");
      fire("loadstart");
      t = 0;
      fire("play");
      const keep = video;
      draw(B, "The Quiet Lanterns《Low Bell》");
      document.querySelector("video")!.replaceWith(keep);
      video = keep;
    },
  };
}
const of = (sent: LivePage[], id: string) => sent.filter((m) => m.facts?.video_id === id);
async function stored(sent: LivePage[]) {
  vi.useRealTimers();
  const db = await openDb(new IDBFactory());
  for (const m of sent) await recordClosed(db, m, m.began_at ?? "2026-12-21T20:00:00");
  return (await loadPlays(db)).sort((a, b) => a.started_at.localeCompare(b.started_at) || a.video_id.localeCompare(b.video_id));
}

describe("the content script with the page-world script", () => {
  it("asks for the zone when it starts, so it is said whichever script ran first", async () => {
    const s = await stage();
    expect(s.posted).toContainEqual({ type: ZONE_ASK });
  });
  it("a matching BV id: the number is sent and stored, and the play is music because of the zone", async () => {
    const s = await stage();
    s.run(3);
    s.say(said(A, 31));
    s.run(10);
    expect(of(s.sent, A).at(-1)!.page_zone).toBe("31");
    const [r] = await stored(s.sent);
    expect(r).toMatchObject({ video_id: A, page_zone: "31", is_music: "music", music_why: ["zone"] });
  });
  it("after a change of video inside the page, the state's old BV id brings no zone to the next play", async () => {
    const s = await stage();
    s.say(said(A, 31));
    s.run(10);
    s.change();
    s.run(5);
    // Asked again once the page settled; the page's state still names the first video.
    expect(s.posted.filter((m) => (m as { type?: string }).type === ZONE_ASK).length).toBeGreaterThanOrEqual(2);
    s.say(said(A, 31));
    s.run(15);
    expect(of(s.sent, B).length).toBeGreaterThan(0);
    for (const m of of(s.sent, B)) expect(m).not.toHaveProperty("page_zone");
    const rows = await stored(s.sent);
    expect(rows.map((r) => [r.video_id, r.page_zone, r.is_music])).toEqual([[A, "31", "music"], [B, undefined, "unsure"]]);
  });
  it("malformed messages, and messages from another window, are ignored", async () => {
    const s = await stage();
    for (const d of [said(A, "31"), said(A, 31, { name: "翻唱" }), { type: ZONE_SAY, bvid: A }, "x", null]) s.say(d);
    s.say(said(A, 31), {});
    s.run(10);
    for (const m of s.sent) expect(m).not.toHaveProperty("page_zone");
  });
  it("no message: no zone", async () => {
    const s = await stage();
    s.run(10);
    expect(s.sent.length).toBeGreaterThan(0);
    for (const m of s.sent) expect(m).not.toHaveProperty("page_zone");
    expect((await stored(s.sent))[0]).not.toHaveProperty("page_zone");
  });
});

describe("the open panel stores the zone as the closed panel does", () => {
  it("same rows on both paths, the zone arriving after the play was first kept", async () => {
    const messages: LivePage[] = [
      msg({ play_token: "z1", heard_seconds: 2 }),
      msg({ play_token: "z1", heard_seconds: 4, page_zone: "31" }),
      msg({ play_token: "z1", heard_seconds: 6, playing: false, page_zone: "29" }),
    ];
    const pick = (p: PlayRow) => [p.play_id, p.page_zone, p.is_music, p.music_why];
    const db = await openDb(new IDBFactory());
    for (const m of messages) await recordClosed(db, m, "2026-12-21T10:00:00");
    const closed = (await loadPlays(db)).map(pick);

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
    const r = createRoot(host);
    for (const m of messages) await act(async () => r.render(createElement(NowPlaying, { live: { ...m, facts: m.facts! } })));
    await act(async () => new Promise((res) => setTimeout(res, 300)));
    act(() => r.unmount());
    host.remove();
    const open = (await loadPlays(await openDb(factory))).map(pick);
    expect(closed).toEqual([["play-z1", "31", "music", ["zone"]]]);
    expect(open).toEqual(closed);
  });
});

describe("the page-world script reads three values, fetches nothing, adds no permission", () => {
  const src = readFileSync(join(root, "extension/src/zone-main.ts"), "utf8");
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  it("never fetches, never calls Bilibili, imports nothing, draws nothing", () => {
    for (const bad of [/fetch/i, /XMLHttpRequest/, /api\.bilibili/, /bilibili\.com/, /WebSocket|EventSource|sendBeacon/, /^\s*import\b/m, /\bimport\(/, /document\./, /chrome\./, /localStorage|indexedDB|cookie/i]) {
      expect(code, String(bad)).not.toMatch(bad);
    }
  });
  it("reads only the state's BV id, the video's BV id and the video's number", () => {
    expect(code.match(/__INITIAL_STATE__/g)).toHaveLength(2); // the type and the one read
    const reads = [...code.matchAll(/\bstate\?\.([\w?.]+)/g)].map((m) => m[1]).sort();
    expect(reads).toEqual(["bvid", "videoData?.bvid", "videoData?.tid"]);
  });
  it("its message types are page.ts's", () => {
    expect(code).toContain(`"${ZONE_SAY}"`);
    expect(code).toContain(`"${ZONE_ASK}"`);
  });
  it("says the zone when it starts and again when asked; nothing when the state's two BV ids differ", async () => {
    const posted: unknown[] = [];
    vi.spyOn(window, "postMessage").mockImplementation(((m: unknown) => void posted.push(m)) as typeof window.postMessage);
    const w = window as unknown as { __INITIAL_STATE__?: unknown };
    w.__INITIAL_STATE__ = { bvid: A, videoData: { bvid: A, tid: 31, title: "not read", owner: { name: "not read" } } };
    vi.resetModules();
    await import("../../extension/src/zone-main");
    expect(posted).toEqual([{ type: ZONE_SAY, bvid: A, tid: 31 }]);
    window.dispatchEvent(new MessageEvent("message", { data: { type: ZONE_ASK }, source: window }));
    window.dispatchEvent(new MessageEvent("message", { data: { type: ZONE_ASK }, source: {} as Window }));
    expect(posted).toHaveLength(2);
    w.__INITIAL_STATE__ = { bvid: B, videoData: { bvid: A, tid: 31 } };
    window.dispatchEvent(new MessageEvent("message", { data: { type: ZONE_ASK }, source: window }));
    expect(posted).toHaveLength(2);
    delete w.__INITIAL_STATE__;
  });
  it("the manifest runs it in the page's world on Bilibili, with no new permission or host permission", () => {
    const now = JSON.parse(readFileSync(join(root, "extension/public/manifest.json"), "utf8"));
    const before = JSON.parse(execSync("git show df11ebc:extension/public/manifest.json", { cwd: root, encoding: "utf8" }));
    expect(now.permissions).toEqual(before.permissions);
    expect(now.host_permissions).toEqual(before.host_permissions);
    expect(now.optional_permissions).toBeUndefined();
    expect(now.optional_host_permissions).toBeUndefined();
    expect(now.content_scripts).toEqual([...before.content_scripts, { matches: ["https://*.bilibili.com/*"], js: ["zone.js"], run_at: "document_idle", world: "MAIN" }]);
    // "world": "MAIN" in the manifest needs Chrome 111.
    expect(Number(now.minimum_chrome_version)).toBeGreaterThanOrEqual(111);
    expect({ ...now, content_scripts: before.content_scripts }).toEqual(before);
  });
});
