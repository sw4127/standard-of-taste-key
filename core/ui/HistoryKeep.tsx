"use client";
/**
 * T1.5 as ruled by M68 (2026-12-20): on his own Bilibili history page, one card with one button. At his
 * tap the rows the page shows are kept in D17. Nothing is read before the tap, and the page is never
 * scrolled for him: how far back the record goes is how far he scrolled.
 */
import { useState } from "react";
import type { SeenRow } from "../src/model";
import { actions } from "./store";

export interface HistoryPageRead {
  rows: SeenRow[];
  skipped: { live: number; show: number; other: number };
}

const n = (k: number, one: string, many = `${one}s`) => `${k.toLocaleString("en-GB")} ${k === 1 ? one : many}`;

/** The words after a tap, made by code from the counts. */
export function keptSentence(read: HistoryPageRead, saved: { added: number; refreshed: number }): string[] {
  const out = [`Kept ${n(read.rows.length, "video")}: ${saved.added.toLocaleString("en-GB")} new, ${saved.refreshed.toLocaleString("en-GB")} kept before.`];
  const left = [
    read.skipped.live ? n(read.skipped.live, "live stream") : "",
    read.skipped.show ? n(read.skipped.show, "show") : "",
    read.skipped.other ? n(read.skipped.other, "other card") : "",
  ].filter(Boolean);
  if (left.length) out.push(`Left out: ${left.join(", ")}.`);
  return out;
}

export const HISTORY_WORDS = {
  label: "Your Bilibili history",
  what: "The Key can keep what this page shows: each video, when and on which device you played it, and how far you got. It keeps only the rows on screen now, so scroll down first, to the oldest row you mean to keep. Live streams and shows are left out.",
  button: "Keep what this page shows",
  empty: "This page shows no videos yet. Scroll down until they load, then tap again.",
  failed: "Nothing was kept. Reload this page and tap again.",
  after: "They are in your record and in Export my record. Nothing else in the panel uses them yet.",
} as const;

export function HistoryKeep({ read }: { read: () => Promise<HistoryPageRead | null> }) {
  const [said, setSaid] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const keep = async () => {
    setBusy(true);
    try {
      const r = await read().catch(() => null);
      if (!r) return setSaid([HISTORY_WORDS.failed]);
      if (r.rows.length === 0) return setSaid([HISTORY_WORDS.empty]);
      const saved = await actions.keepSeen(r.rows);
      setSaid(saved ? [...keptSentence(r, saved), HISTORY_WORDS.after] : [HISTORY_WORDS.failed]);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card stack" aria-label={HISTORY_WORDS.label}>
      <p className="label">{HISTORY_WORDS.label}</p>
      <p className="record">{HISTORY_WORDS.what}</p>
      <button type="button" className="act" disabled={busy} onClick={() => void keep()}>
        {HISTORY_WORDS.button}
      </button>
      {said && (
        <div role="status" className="stack">
          {said.map((l) => (
            <p key={l} className="record">
              {l}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
