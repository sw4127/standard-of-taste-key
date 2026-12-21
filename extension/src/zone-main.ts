/**
 * FR-T1.11 `page_zone`, the one script that runs in the page's own world (manifest: "world": "MAIN").
 * Bilibili's page shows no category to a person; the number exists only in the page's own state. This
 * script reads three values of that state and nothing else: the BV id at its top, the video's BV id and
 * the video's category number. It sends them to The Key's content script in the same tab with
 * window.postMessage, once when it starts and again whenever the content script asks. It fetches nothing,
 * calls nothing of Bilibili's, changes nothing on the page and imports nothing.
 *
 * The content script keeps the number only when the BV id is the video in the address at that moment
 * (extension/src/page.ts, zoneFrom): after a change of video inside the page, the state still names the
 * last video.
 */
export {};

// The same two strings as ZONE_SAY and ZONE_ASK in page.ts (a test holds them equal).
const SAY = "the-key:page-zone";
const ASK = "the-key:page-zone-ask";

function say() {
  let bvid: unknown, top: unknown, tid: unknown;
  try {
    const state = (window as unknown as { __INITIAL_STATE__?: { bvid?: unknown; videoData?: { bvid?: unknown; tid?: unknown } } }).__INITIAL_STATE__;
    top = state?.bvid;
    bvid = state?.videoData?.bvid;
    tid = state?.videoData?.tid;
  } catch {
    return;
  }
  if (typeof bvid !== "string" || typeof tid !== "number") return;
  // The two BV ids of the state disagree: which video the number is for is not known, so nothing is said.
  if (top !== undefined && top !== bvid) return;
  try {
    window.postMessage({ type: SAY, bvid, tid }, location.origin);
  } catch {
    // Nothing is said; the content script records the play without a zone.
  }
}

addEventListener("message", (e: MessageEvent) => {
  if (e.source === window && typeof e.data === "object" && e.data !== null && e.data.type === ASK) say();
});
say();
