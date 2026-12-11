/// <reference types="chrome" />
// T1.1: nothing shows on any page; clicking the toolbar icon opens the side panel (moment map P-0, P-1).
// T1.9: while no side panel is open in a video's window, the plays the content script reports are kept
// in D1, the store the panel reads, marked "panel closed" (FR-T1.9). No network call, no matching, no
// badge, nothing drawn: this file calls no chrome.action, notifications or fetch.
import { recordClosed } from "@sot/core/src/recorder";
import { openDb } from "@sot/core/src/storage";
import type { LiveMessage } from "./content";

const openOnClick = () => chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
chrome.runtime.onInstalled.addListener(openOnClick);
chrome.runtime.onStartup.addListener(openOnClick);

let dbp: Promise<IDBDatabase> | null = null;
const db = () =>
  (dbp ??= openDb().then((d) => {
    d.onversionchange = () => {
      d.close(); // a newer panel is upgrading the store: let it
      dbp = null;
    };
    return d;
  }));

/** Is a side panel of this extension open in this window? (chrome.runtime.getContexts, Chrome 116.) */
async function panelOpenIn(windowId: number): Promise<boolean> {
  const open = await chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL" as chrome.runtime.ContextType] });
  // Only a panel in this window hears this tab. Were a panel's window unknown, the play is stored too:
  // a play stored twice is merged into one row, while a play not stored is lost for good.
  return open.some((c) => c.windowId === windowId);
}

// Messages arrive about once a second while a video plays; each is read and written in turn, so two
// messages for one play never race and never make two rows.
let queue: Promise<unknown> = Promise.resolve();

chrome.runtime.onMessage.addListener((msg: LiveMessage, sender) => {
  if (msg?.type !== "key:page" || !msg.facts || !sender.tab) return;
  const windowId = sender.tab.windowId;
  queue = queue
    .then(async () => {
      if (await panelOpenIn(windowId)) return; // the open panel keeps this play itself
      await recordClosed(await db(), msg);
    })
    .catch(() => undefined);
});

// T1.10 (FR-T1.10, sounding seconds): the page cannot see whether Chrome has muted its tab; this part can, on
// the tab itself, with no extra permission. It tells the page once when the page first reports, and again
// whenever the tab's mute changes. Nothing is stored here and nothing leaves the browser.
const toldMute = new Map<number, boolean>();
function tellMute(tabId: number, muted: boolean) {
  if (toldMute.get(tabId) === muted) return;
  toldMute.set(tabId, muted);
  chrome.tabs?.sendMessage?.(tabId, { type: "key:muted", muted })?.catch(() => toldMute.delete(tabId));
}
chrome.runtime.onMessage.addListener((msg: LiveMessage, sender) => {
  if (msg?.type === "key:page" && sender.tab?.id !== undefined) tellMute(sender.tab.id, !!sender.tab.mutedInfo?.muted);
});
chrome.tabs?.onUpdated?.addListener((tabId, info, tab) => {
  if (info.status === "loading") toldMute.delete(tabId); // a new page in the tab has not been told
  if (info.mutedInfo) tellMute(tabId, info.mutedInfo.muted);
  // Told as soon as the page has loaded, before its first report (a page not yet listening is told again then).
  else if (info.status === "complete") tellMute(tabId, !!tab?.mutedInfo?.muted);
});
chrome.tabs?.onRemoved?.addListener((tabId) => toldMute.delete(tabId));
