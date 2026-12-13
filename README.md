# Daily Trivia

Play here: **https://tyler5934.github.io/Daily-Trivia/index.html**

Seven categories. Thirty seconds. Type as many correct answers as you can. A new set loads each calendar day (`America/New_York`).

## How to Play

- Open the link above and start today’s run (the start screen shows the date for the set in play).
- Use **Main Menu** for **Score History** and **Play Previous Days** (calendar of dates that have a set; future and empty days stay locked). If cloud save is enabled on the site, you can optionally **Sign In** or **Create Account** with email and password to sync scores (you’ll pick a public username once; your email stays private). Signed-in first finishes also appear on that day’s leaderboard (username and score only).
- On **Score History**, tap a **played** day in the week bars or month calendar to reopen that date’s final results (score, category breakdown, and the copy/share summary). Tap an unplayed day to focus that date’s Monday–Sunday week and global top scores. **Play Previous Days** is calendar-only for picking an earlier set.
- You’ll get one question each for History, Geography, Science & Nature, Sports, Entertainment, Arts & Literature, and General Knowledge.
- Type an answer and press Enter (or Submit). Each unique correct answer is worth 1 point; duplicates don’t count.
- Close spellings still count: near-misses are autocorrected to the real answer.
- You have 30 seconds per question. The timer keeps running when you get answers right.
- Skip anytime with no penalty if you’re stuck (Skip Question button, **Escape**, or **Tab**).
- At the end, you’ll see a shareable summary: `Daily Trivia` plus the run’s date (e.g. `December 13, 2026`), `Daily Score: NUMBER`, a line of category emojis with counts (e.g. `📜2 | 🌍1 | 🔬0`), and the play link on the last line. Use **Copy** to share it. When signed in, the results screen also shows your place among that day’s players so far.
- Your **first completed play** of a date is saved as that day’s official score in this browser (replays don’t overwrite it). Archive days you finish also count for that date’s history.

Questions live in `data/question-bank.json`. Serve the site over HTTP (GitHub Pages or a local static server); opening `index.html` as a `file://` page can’t fetch the bank.
