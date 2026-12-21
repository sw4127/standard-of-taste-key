# T1.11 checks: what the page itself says about a video (2026-12-21)

Bob's six scripted checks for T1.11 (FR-T1.11, Amendment of 2026-12-14), fixed before the build and written
as a script: do the steps in order; the expected line is written before you start; the check page says
whether your newest plays meet it. No step asks you to remember anything, and none asks you to erase your
record. This sheet holds no private material: in the verdict column write only "Passed" or "Failed" and a
few plain words, never a song or video title.

**One change from the handover, and why.** Bilibili's video page shows no category anywhere a person can
read it (checked on live pages on 2026-12-21), so this build stores none. Step 1 therefore asks for a video
that shows Bilibili's own music tag, the "发现《…》" tag among the tags under the video, in place of "a video
from the music category".

**Before you start.** Open `chrome://extensions`, press the reload arrow on "The Key", then reload every
Bilibili tab that is already open. A tab opened before the reload keeps the old script.

**How the checks are read.** Do steps 1 to 4, each video for at least 30 seconds. Then export once (in the
panel, "My numbers and export", then "Export my record") and move the file into
`Prototype1\docs\rebuild-2026-10\exports\`. The chat runs `node checks/t1-11-page.mjs <the file>`, which
writes `t1-11-check.html` beside the file. Open that page. Its top table lists each step, its expected line,
and "Met", "Not met" or "Not done yet" from your newest plays. Under it, any play that breaks a rule of
T1.11 is named in red. Then your last 20 plays, one line each, with T1.10's columns beside T1.11's.

**"Unsure" is never a failure.** T1.11 fails if any play is stored with a value that says what the page did
not show, if any play reads "Not music" without your own mark, if any play is missing that T1.10 would have
kept, or if anything new appears on any screen.

| # | What to do | Expected | Verdict |
|---|---|---|---|
| 1 | Play any video that shows the 发现《…》 tag under it. | The tag's song title is shown; "Music, because of the page's music tag." | |
| 2 | Play any video that is plainly no music (a game, a talk, a review), with no 发现《…》 tag. | "Unsure"; never "Not music". | |
| 3 | Play any video whose title holds 翻唱 or "cover". | "The title says: cover." | |
| 4 | Play any video whose description lists several songs with time marks (such as 00:00 and 03:41). | The number of marks, and the first mark's time and text, the same as the description on the page. | |
| 5 | Nothing to do. Look at Bilibili's pages, the toolbar, The Key's panel and its settings. | Nothing of The Key's looks different anywhere. | |
| 6 | Nothing to do. | The page says your plays from before this build are still there, with none of the new fields. | |
