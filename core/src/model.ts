/**
 * The data model (PRD section 4), the parts each step needs. Store numbers follow the PRD (D2, D3, D6,
 * D11, D12, D13, D14). Storage in IndexedDB arrives with T1.6; these are the row shapes.
 */
import type { Key } from "./design/key-colour";

export const PARTS = [
  "the opening", "a verse", "the chorus", "the bridge", "the voice", "the words", "the beat", "the sound of it", "not sure",
] as const;
export type Part = (typeof PARTS)[number];

/** FR-T9.2 (changed 2026-11-10): what a person may come back for in a whole album. */
export const ALBUM_PARTS = ["one song on it", "how it flows from start to finish", "its overall sound", "its words", "can't say"] as const;
export type AlbumPart = (typeof ALBUM_PARTS)[number];

/**
 * FR-T9.8 (2026-11-10): when a record found the person, as nested ranges, each inside the next, so no
 * answer is two things at once. The person taps the narrowest range that is true; "can't say" sits beside.
 */
export const FOUND = ["this month", "this year", "the last three years", "longer ago", "can't say"] as const;
export type Found = (typeof FOUND)[number];
/** The ranges only, narrowest first; each lies inside the next. */
export const FOUND_RANGES = ["this month", "this year", "the last three years", "longer ago"] as const;

/** FR-T9.8: answers stored under the earlier five options are read as the PRD says. */
export function readFound(old: string): Found | "unanswered" {
  if (old === "a year or two ago") return "the last three years";
  return (FOUND as readonly string[]).includes(old) ? (old as Found) : "unanswered";
}

/** The ranges that light with a pick: the one tapped and every wider one. */
export const litRanges = (f: Found | "unanswered"): Found[] => {
  const i = (FOUND_RANGES as readonly string[]).indexOf(f);
  return i < 0 ? [] : [...FOUND_RANGES.slice(i)];
};

/** Where a fact came from: a page that states it, or the example data (which states nothing real). */
export interface Source {
  label: string; // "MusicBrainz", "AcousticBrainz", "Example data (fictional)"
  url?: string;
}

/** D2 + the D3 facts a pattern needs, gathered per recording. */
export interface SongFacts {
  /** A recording's MusicBrainz ID; for an album (FR-T9.1), "album:" and its release group's ID. */
  recording_id: string;
  /** FR-T9.1: an album is stored as an album, never as its title track. */
  kind?: "album";
  release_group_id?: string;
  title: string;
  artist_credit: string;
  lead_artist_id: string;
  lead_artist: string;
  first_release_year?: number;
  date_source: Source;
  date_disputed: boolean;
  key?: Key & { strength: number; source: Source };
  bpm?: { value: number; source: Source };
  /** Credited people with their role (D3 kinds producer, writer, recording engineer, mixer…). */
  people: { name: string; role: CreditRole; source: Source; /** e.g. "guitar", "lead vocals" */ detail?: string }[];
  /** Where it was recorded, mixed or mastered, and when, where MusicBrainz says (D3 studio / recording date). */
  places?: { name: string; role: PlaceRole; date?: string; source: Source }[];
}

export type PlaceRole = "recorded at" | "mixed at" | "mastered at";

export type CreditRole =
  | "producer" | "writer" | "recording engineer" | "mixer" | "mastering engineer" | "arranger" | "programming" | "performer";

/** D13 Named Songs. */
export interface NamedSong {
  entry_id: string;
  person_id: string;
  typed_text: string;
  recording_id: string;
  comes_back_for: Part | AlbumPart | "unanswered";
  found_me: Found | "unanswered";
  /** FR-T9.8: for "longer ago", the year he gave, if any. */
  found_year?: number;
  /** FR-T9.1: a song or an album. Rows saved before 2026-11-12 have none and are songs. */
  kind?: "song" | "album";
  entered_at: string; // ISO
}

export const isAlbum = (x: { kind?: string }) => x.kind === "album";
export const albumId = (release_group_id: string) => `album:${release_group_id}`;

/** D11 Listening History, as read from a Spotify export (every other field dropped at parse). */
export interface HistoryRow {
  history_id: string;
  person_id: string;
  ended_at_utc: string; // Spotify's ts
  local_time: string; // ISO date-time, local to the row's country
  country: string;
  track_uri: string;
  track: string;
  artist: string;
  album: string;
  ms_played: number;
}

/**
 * D17 Bilibili history (T1.5 as ruled by M68, 2026-12-20): one row for each video his own history page at
 * bilibili.com/history showed when he tapped to keep it. Read from the page in front of him, at his tap only;
 * nothing is fetched and the page is never scrolled by the extension. A row says what the page said: it cannot
 * say how long he listened in one sitting, how often, or whether he chose the play (V17).
 */
export interface SeenRow {
  /** `${video_id}@${seen_at ?? seen_text}`: the page keeps one row per video, so a later viewing is a new row. */
  seen_id: string;
  video_id: string;
  title: string;
  uploader_name: string;
  /** The page's own words for when, as shown ("今天11:18", "昨天 20:10", "12-15 09:03"). */
  seen_text: string;
  /** Local date-time ("YYYY-MM-DDTHH:MM") worked out from seen_text and the time the page loaded; absent when the words could not be read. */
  seen_at?: string;
  /** "01:01/43:36" on the page: where he stopped, and the video's length. Absent on rows the page shows as finished. */
  watched_s?: number;
  length_s?: number;
  /** The page says 已看完 (watched to the end). */
  finished: boolean;
  /** The page's device icon. */
  device: SeenDevice;
  /** When he first, and last, kept this row (ISO). */
  first_kept_at: string;
  last_kept_at: string;
}
export const SEEN_DEVICES = ["phone", "computer", "pad", "tv", "unknown"] as const;
export type SeenDevice = (typeof SEEN_DEVICES)[number];

/** A song a line is about: the person's answer and the record's facts together. */
export interface Song {
  entry: NamedSong;
  facts: SongFacts;
}

/** D1 Plays: one row per Bilibili video played while the extension is installed (FR-T1.2). */
export interface PlayRow {
  play_id: string;
  source: "live page";
  video_id: string;
  part_number: number;
  page_title: string;
  uploader_name: string;
  uploader_id: string;
  list_title: string;
  list_position: number | null;
  page_tags: string[];
  started_at: string; // local time, ISO without zone
  heard_seconds: number;
  reached_end: "yes" | "no" | "unknown";
  recording_id: string; // empty until matched
  match_state: "certain" | "unsure" | "not a song" | "fixed by me";
  match_rule_version: string;
  /** The song as the status line names it (title · artist), kept with the play. */
  song_title?: string;
  song_artist?: string;
  /** FR-T1.9: whether the side panel was open when this play was first stored. Plays stored before T1.9 have none: all were stored by the open panel. */
  recorded_with?: "panel open" | "panel closed";
  /** FR-T1.9: the video's own length, read from the page's player, so a play matched later passes rule v7.2's length check as it would have live. */
  duration_seconds?: number;
  /**
   * FR-T1.9 point 3 (defect fix of 2026-11-15): for a play stored with the panel closed, the local time of
   * the panel opening whose sentence counted it. Set once and never changed, so each such play is counted
   * once, whatever happens to its song afterwards.
   */
  counted_at_opening?: string;
  /**
   * FR-T1.10 (Amendment of 2026-12-11): how this play began, set once when the play is first stored and never
   * changed. Plays stored before T1.10 have none. "unknown" whenever the evidence FR-T1.10 names is not there.
   */
  began_how?: BeganHow;
  /** FR-T1.10: how the play ended, the latest known. */
  ended_how?: EndedHow;
  /** FR-T1.10: the stretches heard again after moving the player backwards inside this play, at most 20, in seconds of the video. */
  went_back?: { start: number; end: number }[];
  /** FR-T1.10: set when there were more than 20 such stretches. */
  went_back_more?: true;
  /** FR-T1.10: on a play that began as "his replay" or "repeated by the player", the ID of the play it repeats. */
  replay_of?: string;
  /** FR-T1.10: seconds heard while the player was not muted, its volume above zero and the tab not muted (where seen). Never above heard_seconds. */
  sounding_seconds?: number;
  /** FR-T1.10: seconds heard while the tab was the one in view. Never above heard_seconds. */
  in_view_seconds?: number;
  /**
   * FR-T1.11 (Amendment of 2026-12-14). Every field below is optional; a play stored before T1.11 has none.
   * A play stored from T1.11 on always has `title_says` (an empty list when no word was found), which is
   * how a T1.11 row is told from an older one. `page_zone` is never set: Bilibili's page shows no category
   * to a person (checked live on 2026-12-21), and the build stores nothing the page did not show.
   *
   * Amended 2026-12-21 (the line above is kept as history): `page_zone` is Bilibili's category number for
   * the video (its "tid"), written as digits ("31"), from the page's own state, read by a script in the
   * page's world (extension/src/zone-main.ts). It is kept only when the state names the same video as
   * the address at that moment: after a change of video inside the page, the state still holds the last
   * video's number, and then nothing is kept. A name is never stored; core/src/zones.ts names the music
   * categories only.
   */
  page_zone?: string;
  /** FR-T1.11: Bilibili's own music tag on the page ("发现《…》"), as it shows it: a song title; no artist is shown. */
  page_music?: PageMusic;
  /** FR-T1.11: the kinds of version word found in the title and tags. Says what the title says, never what the recording is. */
  title_says?: TitleKind[];
  /** FR-T1.11: the time marks of the description shown on the page, two or more, at most 60. */
  page_chapters?: Chapter[];
  /** FR-T1.11: set when the description listed more than 60 time marks. */
  page_chapters_more?: true;
  /** FR-T1.11: decided by code from the evidence above and the play's match (core/src/evidence.ts). */
  is_music?: IsMusic;
  /** FR-T1.11: every kind of evidence `is_music` rests on. */
  music_why?: MusicWhy[];
}

/** FR-T1.11: the page's music tag, as shown. */
export interface PageMusic {
  title: string;
  artist?: string;
}
/** FR-T1.11: one time mark, its second and the text on its line. */
export interface Chapter {
  second: number;
  text: string;
}
/** FR-T1.11, `title_says`: the seven kinds, word for word. */
export const TITLE_KINDS = ["cover", "live", "remix", "instrumental", "several songs", "changed speed or pitch", "official"] as const;
export type TitleKind = (typeof TITLE_KINDS)[number];
/** FR-T1.11, `is_music`: the three values. */
export const IS_MUSIC = ["music", "not music", "unsure"] as const;
export type IsMusic = (typeof IS_MUSIC)[number];
/** FR-T1.11, `music_why`: the kinds of evidence. "his mark" is the one kind behind "not music". */
export const MUSIC_WHY = ["zone", "page music card", "matched song", "his fix", "his mark"] as const;
export type MusicWhy = (typeof MUSIC_WHY)[number];

/** FR-T1.10, `ended_how`: the four values, word for word. */
export const ENDED_HOW = ["played to its end", "he moved to another video", "he left or closed the page", "unknown"] as const;
export type EndedHow = (typeof ENDED_HOW)[number];

/**
 * FR-T1.10, `began_how`: the nine values, word for word. The first five mean he chose the video; the next
 * three mean he did not; "unknown" means it cannot be shown.
 */
export const BEGAN_HOW = [
  "his search", "his click on the side list", "his click in a list", "his click elsewhere", "his replay",
  "next in a list, by the player", "autoplay, by the player", "repeated by the player", "unknown",
] as const;
export type BeganHow = (typeof BEGAN_HOW)[number];

/** What the content script reads from the Bilibili page in front of the user (FR-T1.2). */
export interface PageFacts {
  video_id: string; // the BV number
  part_number: number;
  page_title: string;
  uploader_name: string;
  uploader_id: string;
  list_title: string;
  list_position: number | null;
  page_tags: string[];
}

/** The page as the panel hears it: its facts and its seconds heard so far. */
export interface LivePage {
  facts: PageFacts | null;
  /** One per viewing of a video: the panel keeps one play per token, however often it is opened. */
  play_token: string;
  heard_seconds: number;
  playing: boolean;
  ended: boolean;
  /** The video's own length in seconds, read from the page's player, when it has one (FR-T1.4: "same length as this video"). */
  duration_seconds?: number;
  /** FR-T1.9: local time this viewing first played; a play that began while recording was paused, or before an erase, is never stored. */
  began_at?: string;
  /** FR-T1.10: how this viewing began, decided by the content script when the viewing began; the same in every message for it. */
  began_how?: BeganHow;
  /** FR-T1.10: the rest of the play's new fields, as the page knows them now (see PlayRow). */
  ended_how?: EndedHow;
  went_back?: { start: number; end: number }[];
  went_back_more?: true;
  replay_of?: string;
  sounding_seconds?: number;
  in_view_seconds?: number;
  /** FR-T1.11: what the page shows about this video now, read only once it is this video's own (content.ts). */
  page_music?: PageMusic;
  page_chapters?: Chapter[];
  page_chapters_more?: true;
  /** FR-T1.11: the category number, digits only, sent only when the page's state names the video in the address. */
  page_zone?: string;
}

/** D5 Keys: every line shown on the panel, with what the person did with it (T2.2–T2.6). */
export interface KeyRow {
  key_id: string;
  recording_id: string;
  play_id: string;
  template_id: string;
  /** What the line rests on, in words (play dates, counts), for the record. */
  evidence: string[];
  text_shown: string;
  shown_at: string;
  seconds_heard_when_shown: number;
  /** FR-T2.4: the threshold that applied (15 or 60), logged with the real seconds. */
  threshold_seconds: number;
  /** The quiet line's offer was shown with it (FR-T2.5). */
  offer_shown?: boolean;
  proof_opened_at?: string;
  dropped: boolean;
}

/** D7 Next Records: every next record suggested, with its reasons (FR-T4.5). */
export interface NextRow {
  suggestion_id: string;
  from_recording_id: string;
  play_id: string;
  release_group_id: string;
  record_title: string;
  artist: string;
  first_release?: string;
  start_track_recording_id?: string;
  start_track_title?: string;
  /** Every recording on the record, so a later play of any of its tracks is noticed. */
  track_recording_ids: string[];
  reasons: { kind: "uploader" | "trusted_judge" | "artist_new" | "shared_person"; text: string; evidence: string[] }[];
  uploader_id?: string;
  shown_at: string;
  search_opened_at?: string;
  uploader_opened_at?: string;
  later_played_play_id?: string;
}
