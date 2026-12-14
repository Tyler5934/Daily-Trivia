# Daily Trivia

Play here: **https://tyler5934.github.io/Daily-Trivia/index.html**

Seven categories. Thirty seconds. Type as many correct answers as you can. A new set loads each calendar day (`America/New_York`).

## How to Play

- Open the link above and start today’s run (the start screen shows the date for the set in play). On an iPhone you can also Add to Home Screen for a standalone app-style launch.
- Use **Main Menu** for **Stats**, **High Scores** (always available; defaults to today’s leaderboard, with a calendar to view prior days; your rank line appears only after you have a score for the day), and **Previous Days** (calendar of dates that have a set; future and empty days stay locked). If cloud save is enabled on the site, you can optionally **Sign In** or **Create Account** with email and password to sync scores (you’ll pick a public username once; your email stays private). Signed-in first finishes also appear on that day’s leaderboard (username and score only).
- On **Stats**, the Past 7 Days list is a rolling window with today first. The embedded leaderboard always shows **today’s** board (`America/New_York`). Tap a **played** day in the bars or month calendar to reopen that date’s final results (score, category breakdown with question text, and the copy/share summary). Previous days’ leaderboards are on **High Scores**. **Previous Days** is calendar-only for picking an earlier set.
- You’ll get one question each for History, Geography, Science & Nature, Sports, Entertainment, Arts & Literature, and General Knowledge.
- Type an answer and press Enter (or Submit). Each unique correct answer is worth 1 point; duplicates don’t count. Finding every answer in a category awards a **+2 perfect category bonus** (included in that category’s score, daily total, share summary, history, and leaderboard).
- Close spellings still count: near-misses are autocorrected to the real answer.
- You have 30 seconds per question. The timer runs only while a question is on screen (it starts when you tap **Next Question**, not during the pause between questions).
- Between questions you’ll see an intermission with **Next Question**, so you can pause and come back later. Progress is saved on this device for that date. Closing the tab resumes at the intermission with the same completed questions. A leftover unfinished run from a previous day stays saved under that date and resumes when you open that day again (for example via **Previous Days**); if that date already has an official score, the unfinished draft is discarded.
- Skip anytime with no penalty if you’re stuck (**Skip**, **Escape**, or **Tab**). Skip and Submit sit side by side under the answer box.
- On phones, the answer field is focused at the start of each question so the on-screen keyboard is ready; the timer and question number stay visible above the keyboard.
- **End Run** (with a confirm step) exits early, saves your score as-is for the day (unanswered questions count as zero), and opens the results screen. On phones it sits below the feedback and answer lists so the keyboard leaves room for those first. During an active question there is no Back to Menu; use **End Run**, or pause at an intermission and choose **Back to Menu** there (**Resume Run** on the start screen continues).
- At the end, you’ll see a shareable summary: `Daily Trivia` plus the run’s date (e.g. `December 13, 2026`), `Daily Score: NUMBER`, a line of category emojis with counts (e.g. `📜2 | 🌍1 | 🔬0`), and the play link on the last line. Use **Copy** to share it. The per-category breakdown lists each question above its correct, missed, and wrong answers (older saved days look the question up from the bank when it was not stored). Opening a past day from **Stats** uses the same results layout; its copy/share summary omits the play link. When signed in, the live results screen also shows your place among that day’s players so far.
- Your **first completed play** of a date is saved as that day’s official score in this browser (replays don’t overwrite it). Archive days you finish also count for that date’s history. Ending a run early still counts as that first completion when you have not already saved the date.

Questions live in `data/question-bank.json`. Serve the site over HTTP (GitHub Pages or a local static server); opening `index.html` as a `file://` page can’t fetch the bank.
