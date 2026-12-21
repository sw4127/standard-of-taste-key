/**
 * T1.11 What the page says the video is (FR-T1.11, Amendment of 2026-12-14): the word list of `title_says`
 * (kept in this one file, as the handover asks), and `is_music` with `music_why`, decided by code from the
 * evidence a play holds. Pure functions over a PlayRow: no page, no network, no model.
 *
 * Applied wherever a play is written (the open panel's store, the closed panel's recorder, the IndexedDB
 * writes), so a match found later, a fix or a mark moves `is_music` at once. A row stored before T1.11 has
 * no `title_says` and is returned exactly as it was.
 */
import { TITLE_KINDS, type IsMusic, type MusicWhy, type PlayRow, type TitleKind } from "./model";
import { isMusicZone } from "./zones";

/**
 * FR-T1.11's word list, word for word, one entry per kind. A word with Latin letters is matched whole, case
 * ignored: "live" is found in "Live 2024" and not in "Alive" (no letter or digit may touch it on either
 * side). A Chinese word is found as a run of characters anywhere, since Chinese has no spaces between
 * words; the two exceptions below keep a word from being read where the title says its opposite.
 */
export const TITLE_WORDS: Record<TitleKind, readonly string[]> = {
  cover: ["翻唱", "cover"],
  live: ["现场", "live", "演唱会"],
  remix: ["remix", "混音"],
  instrumental: ["伴奏", "纯音乐", "instrumental"],
  "several songs": ["合集", "串烧", "歌单", "playlist"],
  "changed speed or pitch": ["降调", "升调", "加速", "慢速", "slowed", "sped up"],
  official: ["官方", "official", "MV"],
};

/**
 * Engineering's convention (build log, T1.11): a Chinese word is not counted where the characters around it
 * make it another word. "非官方" means unofficial; "加速器" is a network accelerator, an advert on many game
 * videos, not a changed speed.
 */
const NOT_WHEN: Partial<Record<string, { before?: string[]; after?: string[] }>> = {
  官方: { before: ["非"] },
  加速: { after: ["器"] },
};

const latin = /[A-Za-z]/;
const escape = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+");

function holds(text: string, word: string): boolean {
  if (latin.test(word)) return new RegExp(`(?<![A-Za-z0-9])${escape(word)}(?![A-Za-z0-9])`, "i").test(text);
  const not = NOT_WHEN[word];
  for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + 1)) {
    const before = text.slice(0, i);
    const after = text.slice(i + word.length);
    if (not?.before?.some((b) => before.endsWith(b)) || not?.after?.some((a) => after.startsWith(a))) continue;
    return true;
  }
  return false;
}

/**
 * Bilibili's music tag ("发现《…》") sits among the tags and is read into `page_tags` with them (T1.2's reader).
 * It names a song, not the video: a song called "Live Forever" says nothing about whether the video is live.
 */
export const isMusicTag = (tag: string) => /^发现《.*》$/.test(tag.trim());

/** FR-T1.11 `title_says`: the kinds whose words the title or a tag holds, in the list's order; empty when none. */
export function titleSays(title: string, tags: readonly string[] = []): TitleKind[] {
  // NFKC first, so letters a title draws in a decorative alphabet (𝙋𝙡𝙖𝙮𝙡𝙞𝙨𝙩, Ｃｏｖｅｒ) read as the plain word.
  const texts = [title, ...tags.filter((t) => !isMusicTag(t))].map((t) => t.normalize("NFKC"));
  return TITLE_KINDS.filter((k) => TITLE_WORDS[k].some((w) => texts.some((t) => holds(t, w))));
}

/**
 * FR-T1.11 `is_music` and `music_why`. "music" only on one of the four kinds of evidence; "not music" only on
 * his own mark (a play he marked as not a song), which wins over every other kind; everything else "unsure".
 * A tag or a word of the title never makes a play music. "zone" is met when the play's `page_zone` is one of
 * Bilibili's music categories (core/src/zones.ts); a category outside music never makes a play "not music".
 */
export function isMusic(p: Pick<PlayRow, "match_state" | "page_music" | "page_zone">): { is_music: IsMusic; music_why: MusicWhy[] } {
  if (p.match_state === "not a song") return { is_music: "not music", music_why: ["his mark"] };
  const why: MusicWhy[] = [];
  if (isMusicZone(p.page_zone)) why.push("zone");
  if (p.page_music) why.push("page music card");
  if (p.match_state === "certain") why.push("matched song");
  if (p.match_state === "fixed by me") why.push("his fix");
  return { is_music: why.length ? "music" : "unsure", music_why: why };
}

/** A play stored from T1.11 on, with `title_says` and `is_music` made from what it holds now; any older play exactly as it was. */
export function withEvidence(p: PlayRow): PlayRow {
  if (p.title_says === undefined) return p;
  return { ...p, title_says: titleSays(p.page_title, p.page_tags), ...isMusic(p) };
}
