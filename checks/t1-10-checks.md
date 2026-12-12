# T1.10 checks: what a play row also records (2026-12-11)

Bob's six checks for T1.10 (FR-T1.10, Amendment of 2026-12-11), fixed before the build. Bob runs them; the
build does not. This sheet holds no private material: no plays, no titles, no exports. In the verdict column
write only "Passed" or "Failed" and what you saw, never a song or video title.

**Before you start.** Open `chrome://extensions`, press the reload arrow on "The Key", then reload every
Bilibili tab that is already open. A tab opened before the reload keeps the old script, and its plays get none
of the new facts.

**How the checks are read.** You never read the export file itself. Export once (in the panel, "My numbers and
export", then "Export my record"), move the file into `Prototype1\docs\rebuild-2026-10\exports\`, and the chat
runs `node checks/t1-10-page.mjs <the file>`. It writes `t1-10-check.html` beside the file. Open that page. It
shows your last 20 plays, newest first, one line each: when it began, the video, how it began, how it ended,
what you went back to (as minute:second), and the seconds heard, with sound on and in view. Its top line counts
the plays that say "unknown" for how they began. Plays you chose are in green, plays the player brought on are
in brown.

**"Unknown" is never a failure.** The record says "unknown" whenever it cannot be sure.

**T1.10 fails if** any play says something that did not happen (above all that you clicked or searched for a
video that came on by itself), if a play T1.9 would have kept is missing, or if anything new appears on any
screen.

| # | What to do | What passes | Verdict |
|---|---|---|---|
| 1 | Listen as you normally do, for as long as you choose, panel open or closed. Export once and open the page. | No line on the page says something that did not happen. | Passed. One play since the reload, and its line is true (opened from the home page, no search). |
| 2 | Read the same page. | At least one video you picked yourself and one the player brought on by itself, and each line says rightly which it was. | Passed. One searched, one from the home page, two next in a list by the player; each line right. |
| 3 | On one song, drag the player back once (for example from 1:20 to 0:40) and listen on past where you were. Export and open the page. | That play shows one stretch in "What you went back to" whose start and end are each within five seconds of where you went. | Passed. The drag back shows to the second; a press of Bilibili's play-from-start also shows, rightly. |
| 4 | Mute one video for part of it (the player's own mute, its volume at zero, or a right click on the tab, "Mute site"). Let another video play for a while in a tab that is not the one showing. Export and open the page. | The first shows fewer seconds with sound on than seconds heard. The second shows fewer seconds in view than seconds heard. | Passed. Muted: fewer seconds with sound on. Another tab in front: fewer seconds in view. |
| 5 | While doing the checks above, look at Bilibili's pages, The Key's toolbar icon, its panel and its settings. | Nothing of The Key's looks different anywhere. | Passed. Nothing looked different. |
| 6 | Read the page's top line: when the export holds more than 20 plays, it says how many in the whole export were recorded before this build, and any of them among the last 20 are at the bottom. Then press "Erase everything in this browser", confirm, export again, and open the page for that file. | Plays from before this build are counted (more than none, since you had plays before today), and any shown say only "Recorded before this build" and their seconds heard. After the erase the page shows no play. | Passed. Old plays counted and carry no new fields. Erase not run, at Bob's word: he keeps his record. |

**Known limits after the build** (so a result is not misread):
- A video picked from Bilibili's own search page reads "his search" only for the first play of that tab. A video
  you open from somewhere else, from a bookmark, or in a tab Chrome restored reads "his click elsewhere" or
  "unknown".
- A play reads "the player brought it on" (next in a list, autoplay, repeated) only when the earlier video
  reached its end and you did nothing after that end. A click of yours a moment before the end does not count
  for what follows, so a few such plays read "unknown".
- The player is credited only when it acts within 15 seconds of the end. A video that starts later than that with
  no click seen reads "unknown", because a headphone button, a media key or Chrome's own media controls make no
  click on the page.
- A click inside the side list or a list counts only if it lands on a video. A click on the autoplay switch, a
  header or blank space there chose nothing.
- When the player loops a video, each pass is its own play: the earlier reads "It played to its end" and the next
  "The player played it again by itself". If you clicked anything in the three seconds before the loop, the next
  pass reads "unknown", because it may have been your own drag back to the start.
- "In view" means the tab is the one showing in its Chrome window. A window hidden behind another program still
  counts as in view.
- "Sound on" sees only the player and the tab. The computer's own volume and headphones are not seen.
- A stretch you went back to ends at the point you dragged back from; what you hear after it is new listening
  and is not part of the stretch. A drag back of one second or less is not counted.
- If the video changes without a click of yours and you then close the page, how the earlier play ended reads
  "unknown".
