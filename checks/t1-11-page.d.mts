// Types for checks/t1-11-page.mjs (T1.11), so the test that reads it is type-checked.
export declare function steps(plays: unknown[]): { n: number; todo: string; expected: string; met: boolean | "compare" | null; seen: string; byEye?: boolean }[];
export declare function faults(plays: unknown[]): string[];
export declare function renderCheckPage(exported: { exported_at?: string; D1_plays?: unknown[] }, shown?: number): string;
