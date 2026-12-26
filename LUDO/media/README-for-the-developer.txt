LUDO game animations (portrait 9:16, 30 fps, silent, H.264 so they play on iPhone Safari, Chrome, Edge)

FILES
  720/   ludo-intro-720.mp4        5.4 s   opening animation (first thing the player sees)
         ludo-match_start-720.mp4 4.5 s   plays when a match starts (VS splash, board builds, pieces drop in)
         ludo-win-720.mp4         5.8 s   winner celebration (trophy, fireworks, confetti, "WINNER!")
         ludo-lose-720.mp4        4.6 s   gentle "NICE TRY!" screen (sad pawn, rain cloud)
  1080/  the same four at 1080x1920 (use for large screens or if 720 looks soft)
  cues.json       timestamps (seconds) of the key moments in every video, for syncing sound effects
  *-first-frame.jpg / *-last-frame.jpg   use as posters and as the frame to hold at the end

HOW TO USE
  - <video muted playsinline preload="auto" disablepictureinpicture>. Videos have no audio track; all sounds come from the game's sound system, triggered from cues.json
    using video.currentTime (or requestVideoFrameCallback) so sound and picture stay in sync.
  - Autoplay works only because the video is muted + playsinline. Start the audio engine on the first user gesture as usual; if audio is still locked, the animation plays silently with no message.
  - Preload the videos after the page's first paint (intro first, then the others). Show the first-frame jpg as the poster until the video can play.
  - Layout: the video fills the screen on phones (object-fit: cover is safe: all important content is in the central area). On wide screens use object-fit: contain, centered, on a background of the same deep purple gradient (#4a2491 top, #0f0726 bottom) so the edges blend.
  - Any tap or key press skips a video (no visible hint). When a video ends, keep the last frame visible while the UI fades in over it; do not flash a blank screen.
  - Respect prefers-reduced-motion: skip the video and show the last-frame jpg with the UI fading in.
  - The intro ends on the LUDO logo; transition into the home screen with a fade or circular reveal over about 0.4 s.
  - match_start contains no names or colors that depend on the players (the banners are neutral and the board shows all four colors); overlay the real player names and colors as HTML on top at the "vs_slam" cue, and start the actual game board right after the "ready_burst" cue.
  - win/lose contain no names; overlay the winner name and the Play again / Quit buttons as HTML at about 2.5 s.
  - Keep file names lowercase and paths relative (Netlify is case-sensitive).
