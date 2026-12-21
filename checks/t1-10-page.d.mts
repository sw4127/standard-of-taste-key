// Types for checks/t1-10-page.mjs (T1.10), so the test that reads it is type-checked.
export declare const BEGAN_WORDS: Record<string, string>;
export declare const ENDED_WORDS: Record<string, string>;
export declare function renderCheckPage(exported: { exported_at?: string; D1_plays?: unknown[] }, shown?: number): string;
export declare const BEFORE: string;
export declare const STEP_ONE: string;
export declare function isStepOne(p: unknown): boolean;
export declare function wentBackWords(p: unknown): string;
export declare function secondsWords(p: unknown): string;
export declare function esc(s: unknown): string;
export declare function when(iso: string | undefined): string;
export declare function local(iso: string | undefined): string;
