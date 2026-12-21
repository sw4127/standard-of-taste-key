// @vitest-environment happy-dom
/**
 * T1.11 What the page says the video is (FR-T1.11, Amendment of 2026-12-14): `page_music`, `title_says`,
 * `page_chapters` with `page_chapters_more`, `is_music` with `music_why`. `page_zone` is never read from what
 * the page shows, because Bilibili's page shows no category (checked on the live page on 2026-12-21); it comes
 * only from the page's own state under a guard, tested in t1-11-zone.test.ts.
 *
 * Page-shaped fixtures only: the description block (`#v_desc .basic-desc-info`, lines separated by line
 * breaks) and Bilibili's music tag (`.bgm-tag .bgm-link`, "发现《…》") as read on the live page. Titles, IDs,
 * uploaders and songs are made up (rule 8); no one's real plays are used.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { IDBFactory } from "fake-indexeddb";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CHAPTERS_MAX, musicOf, pageSays, readChapters, readPage, readShown } from "../../extension/src/page";
import { isMusic, titleSays, TITLE_WORDS, withEvidence } from "./evidence";
import { IS_MUSIC, MUSIC_WHY, TITLE_KINDS, type LivePage, type PageFacts, type PlayRow } from "./model";
import { exportRecord } from "./numbers";
import { recordClosed, rowFor, t111Fields } from "./recorder";
import { eraseAll, loadPlays, openDb, putPlay } from "./storage";

const FACTS: PageFacts = {
  video_id: "BV1ex4y1Ex1A", part_number: 1, page_title: "Juniper Varga《Glass Harbour》", uploader_name: "an uploader", uploader_id: "1",
  list_title: "", list_position: null, page_tags: ["indie"],
};
const msg = (over: Partial<LivePage> = {}): LivePage => ({ facts: FACTS, play_token: "t", heard_seconds: 30, playing: true, ended: false, began_how: "his search", ...over });
const row = (over: Partial<PlayRow> = {}): PlayRow => ({ ...rowFor(msg(), null, "2026-12-21T10:00:00")!, ...over });
const exported = (plays: PlayRow[]) =>
  exportRecord({ snapshot: { recordings: {}, facts: {}, choices: [], settings: null, events: [], people: [], songs: [], words: [] } as never, plays, keys: [], nexts: [], histories: {} }, false, "x");

/** A Bilibili video page as drawn: title, tags, the music tag when given, the description when given. */
function page(o: { title?: string; music?: string; desc?: string; tags?: string[]; zoneTag?: string } = {}) {
  const doc = document.implementation.createHTMLDocument("x");
  doc.body.innerHTML = `
    <h1 class="video-title">${o.title ?? FACTS.page_title}</h1>
    <div id="v_desc" class="video-desc-container"><div class="basic-desc-info"><span class="desc-info-text"></span></div></div>
    <div class="video-tag-container"><div class="tag-panel">
      ${o.music ? `<div class="tag not-btn-tag"><div class="bgm-tag"><div class="tag-link bgm-link"><span class="tag-txt">${o.music}</span></div></div></div>` : ""}
      ${(o.tags ?? ["音乐", "indie"]).map((t) => `<div class="tag"><div class="ordinary-tag"><a class="tag-link">${t}</a></div></div>`).join("")}
    </div></div>`;
  doc.querySelector(".desc-info-text")!.textContent = o.desc ?? "";
  return doc;
}
const URL_A = "https://www.bilibili.com/video/BV1ex4y1Ex1A/";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("page_zone: never guessed from what the page shows", () => {
  it("a page with a tag that names a category gets no page_zone; nothing on a row is guessed from tags", () => {
    const facts = readPage(page({ tags: ["音乐", "翻唱"] }), URL_A)!;
    const r = rowFor({ ...msg(), facts }, null, "2026-12-21T10:00:00")!;
    expect(r).not.toHaveProperty("page_zone");
    expect(withEvidence({ ...r, page_tags: ["音乐", "音乐综合"] })).not.toHaveProperty("page_zone");
  });
});

describe("page_music: Bilibili's own music tag, as shown", () => {
  it("stored when the tag is there, as its title; no artist, because none is shown", () => {
    const says = pageSays(readShown(page({ music: "发现《Glass Harbour》" })), undefined);
    expect(says.page_music).toEqual({ title: "Glass Harbour" });
    expect(rowFor(msg(says), null, "2026-12-21T10:00:00")!.page_music).toEqual({ title: "Glass Harbour" });
  });
  it("absent when there is no tag, and never filled from the title", () => {
    const says = pageSays(readShown(page({ title: "Juniper Varga《Glass Harbour》" })), undefined);
    expect(says).not.toHaveProperty("page_music");
    expect(rowFor(msg(says), null, "2026-12-21T10:00:00")).not.toHaveProperty("page_music");
  });
  it("a tag that does not read 发现《…》 is not taken as a song", () => {
    expect(musicOf("发现")).toBeUndefined();
    expect(musicOf("发现《》")).toBeUndefined();
    expect(musicOf("Glass Harbour")).toBeUndefined();
  });
});

describe("title_says: what the title and tags say, never what the recording is", () => {
  const cases: [string, (typeof TITLE_KINDS)[number]][] = [
    ["【翻唱】Glass Harbour", "cover"], ["Glass Harbour (Cover)", "cover"],
    ["Glass Harbour 现场版", "live"], ["Glass Harbour LIVE 2024", "live"], ["2024 演唱会 Glass Harbour", "live"],
    ["Glass Harbour remix", "remix"], ["Glass Harbour 混音版", "remix"],
    ["Glass Harbour 伴奏", "instrumental"], ["纯音乐 Glass Harbour", "instrumental"], ["Glass Harbour (Instrumental)", "instrumental"],
    ["十首合集", "several songs"], ["串烧 2024", "several songs"], ["我的歌单", "several songs"], ["Winter playlist", "several songs"],
    ["Glass Harbour 降调", "changed speed or pitch"], ["升调版", "changed speed or pitch"], ["加速版", "changed speed or pitch"], ["慢速版", "changed speed or pitch"],
    ["Glass Harbour (slowed)", "changed speed or pitch"], ["Glass Harbour sped up", "changed speed or pitch"],
    ["官方 MV", "official"], ["Glass Harbour Official Video", "official"], ["Glass Harbour [MV]", "official"],
    // Live, 2026-12-21: a title drew "Playlist" in mathematical bold letters and the scan missed it.
    ["\u{1D64B}\u{1D661}\u{1D656}\u{1D66E}\u{1D661}\u{1D65E}\u{1D668}\u{1D669} | winter", "several songs"], ["Glass Harbour Ｃｏｖｅｒ", "cover"],
  ];
  it.each(cases)("%s → %s", (title, kind) => {
    expect(titleSays(title)).toContain(kind);
  });
  it("every word of the list is tested above, and every kind is one of FR-T1.11's seven", () => {
    const all = cases.map((c) => c[0]).join(" ").toLowerCase();
    for (const [k, words] of Object.entries(TITLE_WORDS)) {
      expect(TITLE_KINDS).toContain(k);
      for (const w of words) expect(all).toContain(w.toLowerCase());
    }
  });
  it("a word is matched whole: no Garden/den-style hit inside a longer word", () => {
    expect(titleSays("Alive")).toEqual([]);
    expect(titleSays("Coverage of the match")).toEqual([]);
    expect(titleSays("MVP highlights")).toEqual([]);
    expect(titleSays("Deliverance")).toEqual([]);
    expect(titleSays("Remixed")).toEqual([]);
  });
  it("a Chinese word is not read where it is part of another word: 非官方, 加速器", () => {
    expect(titleSays("非官方翻译")).toEqual([]);
    expect(titleSays("游戏加速器推荐")).toEqual([]);
  });
  it("Bilibili's music tag, read among the tags, is a song's name and is not scanned", () => {
    expect(titleSays("Glass Harbour", ["发现《Live Forever》", "indie"])).toEqual([]);
    const facts = readPage(page({ music: "发现《Live Forever》", tags: ["indie"] }), URL_A)!;
    expect(facts.page_tags).toContain("发现《Live Forever》");
    expect(rowFor({ ...msg(), facts }, null, "2026-12-21T10:00:00")!.title_says).toEqual([]);
  });
  it("the tags count as the title does; an empty list when nothing is found", () => {
    expect(titleSays("Glass Harbour", ["翻唱"])).toEqual(["cover"]);
    expect(titleSays("Glass Harbour", ["indie"])).toEqual([]);
    expect(row().title_says).toEqual([]);
    expect(row({ page_title: "x" }).title_says).toEqual([]);
  });
  it("is kept on the row from the title and tags it holds", () => {
    const r = rowFor({ ...msg(), facts: { ...FACTS, page_title: "Glass Harbour 翻唱 live" } }, null, "2026-12-21T10:00:00")!;
    expect(r.title_says).toEqual(["cover", "live"]);
  });
});

describe("page_chapters: the time marks of the description shown", () => {
  it("two marks store two rows with the right seconds and their lines' text", () => {
    expect(readChapters("Songs in this video:\n00:00 Glass Harbour\n03:41 Second Lamp")).toEqual({
      chapters: [{ second: 0, text: "Glass Harbour" }, { second: 221, text: "Second Lamp" }], more: false,
    });
  });
  it("one mark stores nothing", () => {
    expect(readChapters("00:00 Glass Harbour\nthanks for watching")).toBeNull();
    expect(pageSays({ music: "", desc: "00:00 Glass Harbour" }, undefined)).toEqual({});
  });
  it("70 marks keep 60 and set page_chapters_more", () => {
    const desc = Array.from({ length: 70 }, (_, i) => `${Math.floor((i * 3) / 60)}:${String((i * 3) % 60).padStart(2, "0")}:00 song ${i + 1}`).join("\n");
    const r = readChapters(desc)!;
    expect(r.chapters).toHaveLength(CHAPTERS_MAX);
    expect(r.more).toBe(true);
    const stored = rowFor(msg(pageSays({ music: "", desc }, undefined)), null, "2026-12-21T10:00:00")!;
    expect(stored.page_chapters).toHaveLength(60);
    expect(stored.page_chapters_more).toBe(true);
  });
  it('"1:02:03" is 3,723 seconds; a mark at the end of its line and a numbered line count (the number is not kept as text)', () => {
    const r = readChapters("01. 0:00 Glass Harbour\n02. 1:02:03 Second Lamp\nLow Bell 1:10:00")!;
    expect(r.chapters.map((c) => c.second)).toEqual([0, 3723, 4200]);
    expect(r.chapters.map((c) => c.text)).toEqual(["Glass Harbour", "Second Lamp", "Low Bell"]);
  });
  it("a time inside a sentence, a year or a bad second is no mark", () => {
    expect(readChapters("演出 19:30 开始\n明天 20:00 再见")).toBeNull();
    expect(readChapters("00:75 x\n2024:01 y")).toBeNull();
  });
});

describe("is_music: decided by code from the evidence", () => {
  it("one test for each kind of evidence that makes music (zone is never met: no category is stored)", () => {
    expect(isMusic({ match_state: "unsure", page_music: { title: "Glass Harbour" } })).toEqual({ is_music: "music", music_why: ["page music card"] });
    expect(isMusic({ match_state: "certain" })).toEqual({ is_music: "music", music_why: ["matched song"] });
    expect(isMusic({ match_state: "fixed by me" })).toEqual({ is_music: "music", music_why: ["his fix"] });
  });
  it("a tag alone, or a word of the title alone, is unsure", () => {
    const r = rowFor({ ...msg(), facts: { ...FACTS, page_title: "官方 MV 翻唱", page_tags: ["音乐", "music"] } }, null, "2026-12-21T10:00:00")!;
    expect(r.is_music).toBe("unsure");
    expect(r.music_why).toEqual([]);
  });
  it('"not music" only from his own mark, which wins over every other kind', () => {
    expect(isMusic({ match_state: "not a song", page_music: { title: "x" } })).toEqual({ is_music: "not music", music_why: ["his mark"] });
    for (const m of ["unsure", "certain", "fixed by me"] as const) expect(isMusic({ match_state: m }).is_music).not.toBe("not music");
  });
  it("music_why lists every kind that held", () => {
    expect(isMusic({ match_state: "certain", page_music: { title: "x" } }).music_why).toEqual(["page music card", "matched song"]);
  });
  it("moves with the match: a later certain match, his fix, his mark and an undo each change it when the row is written", async () => {
    const db = await openDb(new IDBFactory());
    const r = row();
    await putPlay(db, r);
    expect((await loadPlays(db))[0]!.is_music).toBe("unsure");
    await putPlay(db, { ...r, match_state: "certain" });
    expect((await loadPlays(db))[0]!.is_music).toBe("music");
    await putPlay(db, { ...r, match_state: "not a song" });
    expect((await loadPlays(db))[0]!.is_music).toBe("not music");
    await putPlay(db, r);
    expect((await loadPlays(db))[0]!.is_music).toBe("unsure");
  });
  it("every value stored is one of FR-T1.11's, word for word", () => {
    const r = row({ match_state: "certain", page_music: { title: "x" } });
    expect(IS_MUSIC).toContain(withEvidence(r).is_music);
    for (const w of withEvidence(r).music_why!) expect(MUSIC_WHY).toContain(w);
  });
});

describe("never a value the page did not show for this video", () => {
  it("after a change of video inside the page, the last video's music tag and description are not taken", () => {
    const before = { music: "发现《Glass Harbour》", desc: "00:00 Glass Harbour\n03:41 Second Lamp" };
    expect(pageSays(before, before)).toEqual({});
    const redrawn = { music: "发现《Low Bell》", desc: "00:00 Low Bell\n02:10 Tide" };
    expect(pageSays(redrawn, before)).toEqual({ page_music: { title: "Low Bell" }, page_chapters: [{ second: 0, text: "Low Bell" }, { second: 130, text: "Tide" }] });
  });
  it("once kept, a play's music tag and time marks are never changed by a later message (it may be the next video's)", () => {
    const first = rowFor(msg({ page_music: { title: "Glass Harbour" } }), null, "2026-12-21T10:00:00")!;
    const later = rowFor(msg({ heard_seconds: 60, page_music: { title: "Low Bell" } }), first, "2026-12-21T10:00:00")!;
    expect(later.page_music).toEqual({ title: "Glass Harbour" });
  });
  it("a tag drawn after the play was first kept is added once seen", () => {
    const first = rowFor(msg(), null, "2026-12-21T10:00:00")!;
    expect(first).not.toHaveProperty("page_music");
    const later = rowFor(msg({ heard_seconds: 40, page_music: { title: "Glass Harbour" } }), first, "2026-12-21T10:00:00")!;
    expect(later.page_music).toEqual({ title: "Glass Harbour" });
    expect(later.is_music).toBe("music");
  });
});

describe("rows from before T1.11, both paths, export and erase", () => {
  const OLD: PlayRow = {
    play_id: "play-old", source: "live page", ...FACTS, started_at: "2026-12-12T18:00:00", heard_seconds: 30, reached_end: "no",
    recording_id: "", match_state: "certain", match_rule_version: "v7.3", recorded_with: "panel closed", began_how: "his search",
    ended_how: "unknown", went_back: [], sounding_seconds: 30, in_view_seconds: 30,
  };
  it("a row stored before this build loads, is added to, counts and exports as before, with none of the new fields", async () => {
    const db = await openDb(new IDBFactory());
    await putPlay(db, OLD);
    expect((await loadPlays(db))[0]).toEqual(OLD);
    await recordClosed(db, msg({ play_token: "old", heard_seconds: 40, page_music: { title: "Glass Harbour" }, page_chapters: [{ second: 0, text: "a" }, { second: 9, text: "b" }] }));
    const [r] = await loadPlays(db);
    expect(r).toEqual({ ...OLD, heard_seconds: 40, sounding_seconds: 30, in_view_seconds: 30 });
    for (const k of ["page_zone", "page_music", "title_says", "page_chapters", "page_chapters_more", "is_music", "music_why"]) expect(r).not.toHaveProperty(k);
    expect(withEvidence(OLD)).toBe(OLD);
    expect(t111Fields(msg(), OLD)).toEqual({});
    expect(exported([r!]).D1_plays[0]).not.toHaveProperty("is_music");
  });
  it("the export carries each new field; erase clears them with the plays", async () => {
    const db = await openDb(new IDBFactory());
    await recordClosed(db, msg({ facts: { ...FACTS, page_title: "Glass Harbour 翻唱" }, page_music: { title: "Glass Harbour" }, page_chapters: [{ second: 0, text: "a" }, { second: 9, text: "b" }], page_chapters_more: true }));
    const ex = JSON.parse(JSON.stringify(exported(await loadPlays(db)))).D1_plays[0];
    expect(ex).toMatchObject({
      page_music: { title: "Glass Harbour" }, title_says: ["cover"], page_chapters: [{ second: 0, text: "a" }, { second: 9, text: "b" }], page_chapters_more: true,
      is_music: "music", music_why: ["page music card"],
    });
    expect(ex).not.toHaveProperty("page_zone");
    await eraseAll(db, "2026-12-21T11:00:00");
    expect(await loadPlays(db)).toEqual([]);
  });
  it("the open panel and the closed panel store the same values for the same messages", async () => {
    const messages: LivePage[] = [
      msg({ play_token: "p1", heard_seconds: 2, facts: { ...FACTS, page_title: "Glass Harbour 翻唱" } }),
      msg({ play_token: "p1", heard_seconds: 12, facts: { ...FACTS, page_title: "Glass Harbour 翻唱" }, page_music: { title: "Glass Harbour" } }),
      msg({ play_token: "p1", heard_seconds: 20, playing: false, facts: { ...FACTS, page_title: "Glass Harbour 翻唱" }, page_music: { title: "Glass Harbour" }, page_chapters: [{ second: 0, text: "a" }, { second: 9, text: "b" }] }),
    ];
    const db = await openDb(new IDBFactory());
    for (const m of messages) await recordClosed(db, m, "2026-12-21T10:00:00");
    const pick = (p: PlayRow) => [p.play_id, p.page_music, p.title_says, p.page_chapters, p.page_chapters_more, p.is_music, p.music_why];
    const closed = (await loadPlays(db)).map(pick);

    vi.resetModules();
    vi.unstubAllGlobals();
    const factory = new IDBFactory();
    vi.stubGlobal("indexedDB", factory);
    // The rule's lookup finds nothing, so the match stays unsure on both paths.
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ count: 0, recordings: [] }), { status: 200, headers: { "content-type": "application/json" } })));
    const { hydrate } = await import("../ui/store");
    const { NowPlaying } = await import("../ui/NowPlaying");
    await hydrate();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    for (const m of messages) await act(async () => root.render(createElement(NowPlaying, { live: { ...m, facts: m.facts! } })));
    await act(async () => new Promise((r) => setTimeout(r, 300)));
    const text = host.textContent;
    act(() => root.unmount());
    host.remove();
    const open = (await loadPlays(await openDb(factory))).map(pick);
    expect(open).toEqual(closed);
    expect(closed[0]).toEqual(["play-p1", { title: "Glass Harbour" }, ["cover"], [{ second: 0, text: "a" }, { second: 9, text: "b" }], undefined, "music", ["page music card"]]);
    // Nothing new on the panel: no word of the new fields is drawn.
    expect(text).not.toMatch(/page music card|title says|is_music|time mark/i);
  });
});

describe("nothing new on any screen, nothing fetched, the content script stands alone", () => {
  it("no panel or website file reads the new fields (the text of every screen is unchanged)", () => {
    const files = ["../ui/NowPlaying.tsx", "../ui/PanelHome.tsx", "../ui/Songs.tsx", "../ui/MyNumbers.tsx", "../ui/LookBack.tsx", "../../extension/src/sidepanel.tsx"];
    for (const f of files) {
      const src = readFileSync(join(import.meta.dirname, f), "utf8");
      // NowPlaying passes them to the store and draws none of them.
      const drawn = src.replace(/t111Fields\([^)]*\)/g, "").replace(/live\.page_(music|chapters|zone)|row\.page_(music|chapters|zone)|row\.title_says/g, "");
      expect(drawn, f).not.toMatch(/page_music|page_chapters|title_says|is_music|music_why|page_zone/);
    }
  });
  it("the content script reads the page and fetches nothing; it imports nothing from core but types", () => {
    const content = readFileSync(join(import.meta.dirname, "../../extension/src/content.ts"), "utf8");
    const pageSrc = readFileSync(join(import.meta.dirname, "../../extension/src/page.ts"), "utf8");
    expect(content).not.toMatch(/^import (?!type)[^;]*@sot\/core/m);
    for (const src of [content, pageSrc]) expect(src).not.toMatch(/fetch\(|XMLHttpRequest|__INITIAL_STATE__/);
  });
});

describe("the content script on a page that changes video inside itself", () => {
  /** The real content script on a stand-in page; the address, title, music tag and description are redrawn by the test. */
  async function stage() {
    vi.resetModules();
    vi.unstubAllGlobals();
    vi.useFakeTimers({ toFake: ["setInterval", "Date"] });
    vi.setSystemTime(new Date(2026, 11, 21, 20, 0, 0));
    const at = (u: string) => Object.defineProperty(window, "location", { value: new URL(u), configurable: true });
    const draw = (id: string, title: string, music: string, desc: string) => {
      at(`https://www.bilibili.com/video/${id}/`);
      document.body.innerHTML = `<h1 class="video-title">${title}</h1><div class="player"><video></video></div>
        <div id="v_desc"><div class="basic-desc-info"><span class="desc-info-text"></span></div></div>
        <div class="video-tag-container"><div class="tag-panel">${music ? `<div class="bgm-tag"><div class="tag-link bgm-link"><span>${music}</span></div></div>` : ""}</div></div>`;
      document.querySelector(".desc-info-text")!.textContent = desc;
    };
    draw("BV1ex4y1Ex1A", "Juniper Varga《Glass Harbour》", "发现《Glass Harbour》", "00:00 Glass Harbour\n03:41 Second Lamp");
    Object.defineProperty(document, "referrer", { value: "", configurable: true });
    vi.spyOn(performance, "getEntriesByType").mockImplementation(((t: string) => (t === "navigation" ? [{ type: "navigate" }] : [])) as unknown as typeof performance.getEntriesByType);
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
    run(15);
    return {
      sent,
      run,
      /** The player and address move to the next video; the title is redrawn; the music tag and description are not yet. */
      change: (redrawRest: boolean) => {
        fire("emptied");
        fire("loadstart");
        t = 0;
        fire("play");
        const keep = video;
        const music = document.querySelector(".bgm-link span")?.textContent ?? "";
        const desc = document.querySelector(".desc-info-text")!.textContent!;
        draw("BV1ex4y1Ex1B", "The Quiet Lanterns《Low Bell》", redrawRest ? "发现《Low Bell》" : music, redrawRest ? "00:00 Low Bell\n02:10 Tide" : desc);
        document.querySelector("video")!.replaceWith(keep);
        video = keep;
      },
      redraw: () => {
        document.querySelector(".bgm-link span")!.textContent = "发现《Low Bell》";
        document.querySelector(".desc-info-text")!.textContent = "00:00 Low Bell\n02:10 Tide";
      },
    };
  }
  const last = (sent: LivePage[], id: string) => sent.filter((m) => m.facts?.video_id === id).at(-1)!;

  it("the first video's tag and marks are read; the next video takes none of them while they are still drawn, and its own once redrawn", async () => {
    const s = await stage();
    expect(last(s.sent, "BV1ex4y1Ex1A").page_music).toEqual({ title: "Glass Harbour" });
    expect(last(s.sent, "BV1ex4y1Ex1A").page_chapters).toHaveLength(2);
    s.change(false);
    s.run(20);
    const stale = s.sent.filter((m) => m.facts?.video_id === "BV1ex4y1Ex1B");
    expect(stale.length).toBeGreaterThan(0);
    for (const m of stale) {
      expect(m).not.toHaveProperty("page_music");
      expect(m).not.toHaveProperty("page_chapters");
    }
    s.redraw();
    s.run(5);
    expect(last(s.sent, "BV1ex4y1Ex1B").page_music).toEqual({ title: "Low Bell" });
    expect(last(s.sent, "BV1ex4y1Ex1B").page_chapters?.[1]).toEqual({ second: 130, text: "Tide" });
  });
  it("stored through the recorder, each play keeps only its own video's page", async () => {
    const s = await stage();
    s.change(false);
    s.run(20);
    s.redraw();
    s.run(5);
    vi.useRealTimers();
    const db = await openDb(new IDBFactory());
    for (const m of s.sent) await recordClosed(db, m, m.began_at ?? "2026-12-21T20:00:00");
    const rows = (await loadPlays(db)).sort((a, b) => a.started_at.localeCompare(b.started_at) || a.video_id.localeCompare(b.video_id));
    expect(rows.map((r) => [r.video_id, r.page_music?.title, r.page_chapters?.[0]?.text, r.is_music])).toEqual([
      ["BV1ex4y1Ex1A", "Glass Harbour", "Glass Harbour", "music"],
      ["BV1ex4y1Ex1B", "Low Bell", "Low Bell", "music"],
    ]);
  });
});

describe("the check page Bob reads (checks/t1-11-page.mjs; never shipped)", () => {
  const base = (id: string, at: string, over: Partial<PlayRow>): PlayRow => ({ ...row({ play_id: id, started_at: at }), ...over });
  it("puts each step's expected line first and says from the newest plays whether it is met", async () => {
    const { renderCheckPage, steps } = await import("../../checks/t1-11-page.mjs");
    const plays: PlayRow[] = [
      withEvidence(base("p1", "2026-12-21T20:00:00", { page_music: { title: "Glass Harbour" } })),
      withEvidence(base("p2", "2026-12-21T20:05:00", { page_title: "a game review" })),
      withEvidence(base("p3", "2026-12-21T20:10:00", { page_title: "Glass Harbour 翻唱" })),
      withEvidence(base("p4", "2026-12-21T20:15:00", { page_chapters: [{ second: 0, text: "Low Bell" }, { second: 221, text: "Tide" }] })),
      { play_id: "old", source: "live page", ...FACTS, started_at: "2026-12-12T10:00:00", heard_seconds: 30, reached_end: "no", recording_id: "", match_state: "unsure", match_rule_version: "" } satisfies PlayRow,
    ].sort((a, b) => b.started_at.localeCompare(a.started_at));
    const s = steps(plays);
    expect(s.map((x) => x.met)).toEqual([true, true, true, "compare", null, true]);
    expect(s[3]!.seen).toContain('2; the first at 0:00, "Low Bell"');
    const html = renderCheckPage({ exported_at: "2026-12-21T12:30:00Z", D1_plays: plays });
    expect(html.indexOf("Expected")).toBeLessThan(html.indexOf("Your last"));
    expect(html).toContain("No play in this export breaks a rule of T1.11.");
    expect(html).toContain("Recorded before T1.11.");
  });
  it("names every fault: Not music without his mark, a category stored, a word outside the seven", async () => {
    const { faults } = await import("../../checks/t1-11-page.mjs");
    const bad = [
      { ...row(), is_music: "not music" as const },
      { ...row(), page_zone: "音乐" },
      { ...row(), title_says: ["acoustic"] as never },
    ];
    expect(faults(bad)).toHaveLength(3);
    expect(faults([withEvidence(row())])).toEqual([]);
  });
});
