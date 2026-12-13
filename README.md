# Daily Trivia

A static, browser-based trivia game: seven categories, thirty seconds per question, type as many correct answers as you can.

## Play locally

Open `index.html` in a browser, or serve the repo root with any static file server:

```bash
# example
python3 -m http.server 8080
```

Then visit `http://localhost:8080`.

## Enable GitHub Pages

1. Push this repository to GitHub.
2. Open **Settings → Pages**.
3. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
4. Choose the `main` branch and the `/ (root)` folder, then save.
5. After a minute or two, the site will be available at  
   `https://<your-username>.github.io/<repo-name>/`.

No build step is required — `index.html` at the repo root is the entry point.

## Project layout

| Path | Purpose |
| --- | --- |
| `index.html` | App shell |
| `css/styles.css` | Styles |
| `js/questions.js` | Question bank (easy to expand) |
| `js/game.js` | Game logic |

## Gameplay (iteration 1)

- One question each for History, Geography, Science & Nature, Sports, Entertainment, Arts & Literature, and General Knowledge.
- Answers are matched case-, punctuation-, and accent-insensitively, with aliases.
- Skip moves on with no penalty; Replay on the results screen restarts the run.
