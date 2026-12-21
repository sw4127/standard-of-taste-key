/**
 * T1.11 `page_zone`: Bilibili's category number (its "tid") for the video, and the names of the music
 * categories only. A play stores the number as its page gave it (`page_zone: "31"`); a name is only ever
 * read from this table, never stored and never guessed, so a number outside it keeps no name.
 *
 * The classic set of Bilibili's music partition (音乐区). 194 (电音) is an old number kept so a page that
 * still carries it is read the same way.
 */
export const MUSIC_ZONES: Readonly<Record<number, string>> = {
  3: "音乐",
  28: "原创音乐",
  31: "翻唱",
  30: "VOCALOID·UTAU",
  59: "演奏",
  193: "MV",
  29: "音乐现场",
  130: "音乐综合",
  243: "乐评盘点",
  244: "音乐教学",
  194: "电音",
};

/** A stored `page_zone` is a whole number of one to five digits, written as the page gave it; anything else is no zone. */
export const ZONE_FORM = /^[1-9][0-9]{0,4}$/;

/** The category number a stored `page_zone` holds, or undefined when it holds none. */
export function zoneTid(zone: string | undefined): number | undefined {
  return zone !== undefined && ZONE_FORM.test(zone) ? Number(zone) : undefined;
}

/** The music category's name for a stored `page_zone`, from the table only; undefined for any other number. */
export function zoneName(zone: string | undefined): string | undefined {
  const tid = zoneTid(zone);
  return tid !== undefined && Object.hasOwn(MUSIC_ZONES, tid) ? MUSIC_ZONES[tid] : undefined;
}

/** Whether a stored `page_zone` is one of the music categories. A number outside the table says nothing either way. */
export const isMusicZone = (zone: string | undefined) => zoneName(zone) !== undefined;
