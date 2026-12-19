# Firebase setup (optional email & password accounts)

Daily Trivia works without Firebase. Scores stay in the browser (`localStorage`) until you turn on cloud save.

This guide walks through creating a free Firebase project and wiring it to the GitHub Pages site at `https://tyler5934.github.io/Daily-Trivia/`.

## What you get

- **Sign In** / **Create Account** with email and password from the main menu
- **Forgot Password** reset emails
- A verification email sent on account creation (play can continue while it’s pending)
- A **unique public username** chosen after first sign-up (the only public player info)
- **Synced score history** across devices (first completed play per date)
- **Daily global leaderboards** (username + score) on Stats and High Scores
- **Public found-answer lists** for each High Scores player row (category, prompt, and correct answers found)
- **Day comments** on High Scores and the post-run results page (threaded replies start collapsed; likes work signed out)

## How auth works (and a tradeoff)

Accounts use Firebase Authentication’s **Email/Password** provider with the player’s **real email**.

| Data | Where it lives | Public? |
| --- | --- | --- |
| Email + password hash | Firebase **Authentication** only | No |
| Username | Firestore `usernames/…` and `profiles/…` | Yes (username only) |
| Daily scores | `profiles/{id}/scores/{date}` | **No**: only the signed-in owner (may include per-question answer details) |
| Daily leaderboard rows | `leaderboards/{date}/entries/{profileId}` | Yes (username + score only) |
| Daily found-answer lists | `leaderboards/{date}/answers/{profileId}` | Yes (category, prompt, found answers; no email, missed, or wrong guesses) |
| Day comments + replies | `dayComments/{date}/comments/…` (+ `replies`) | Yes (username + text + likeCount) |
| Comment/reply likes | `…/likes/{clientLikeId}` | Yes (receipt timestamp only) |
| Auth uid → internal profile id | `users/{uid}` | **No**: only that signed-in user |

**Never written to Firestore:** the player’s email (or any other Auth profile fields). Public docs are keyed by a random internal profile id, not the Auth uid. Leaderboard rows never store email, display name, or Auth uid. Private score docs may include a `detailsJson` blob (prompt plus found, missed, and wrong-guess lists) for Stats sync across devices; category maps stay score-only. On first signed-in finish (and as a create-only backfill when the owner next signs in), a public `answersJson` doc stores category, prompt, and found answers so High Scores can show a per-player dropdown. Plays saved before answer details existed have no public answers doc; the dropdown shows a short note instead of empty lists.

### Day comments (data model)

| Path | Who can write | Notes |
| --- | --- | --- |
| `dayComments/{date}/comments/{commentId}` | Signed-in profile owner (create) | `date`, `profileId`, `username`, `text` (1–400 chars), `createdAt`, `likeCount` (must start at 0) |
| `…/replies/{replyId}` | Signed-in profile owner (create) | Same fields as a top-level comment |
| `…/likes/{clientLikeId}` | Anyone, create-once | Browser token in `localStorage`; only `{ createdAt }` |
| Parent `likeCount` | Anyone, `+1` only | Updated in the same client batch as the like receipt |

**Top comment** on High Scores / results: highest `likeCount`, newest `createdAt` on ties.

**Like abuse tradeoff:** without App Check or Cloud Functions, a determined client can mint many like tokens or bump `likeCount` without a matching receipt. Soft defenses in rules: create-once likes, `likeCount` may rise by exactly 1 per write, no deletes/edits of text, no email/uid fields. That is enough for casual play; it is not a hard anti-spam guarantee.

Because email is real, **Forgot Password** and verification emails work. There is no anonymous / username-only Auth path in this build.

---

## 1. Create a Firebase project (Spark / free)

1. Open [Firebase Console](https://console.firebase.google.com/) and sign in with the Google account that should own the project.
2. Click **Add project** (or **Create a project**).
3. Name it something like `daily-trivia` → continue.
4. You can disable Google Analytics for this project (not required for Auth/Firestore).
5. Create the project and open it.

Stay on the **Spark** (no-cost) plan. Auth + Firestore for this game’s traffic fit Spark.

## 2. Enable Email/Password sign-in

1. In the left sidebar: **Build** → **Authentication**.
2. Click **Get started** if prompted.
3. Open the **Sign-in method** tab.
4. Click **Email/Password** → turn **Enable** on → **Save**.
5. Leave “Email link (passwordless)” off unless you intentionally want it later.

You do **not** need the Google sign-in provider for this game.

## 3. Authorized domains (for the hosted site)

Firebase Auth only allows sign-in from listed domains.

1. Still under **Authentication**, open the **Settings** tab.
2. Find **Authorized domains**.
3. Confirm `localhost` is present (local testing).
4. Click **Add domain** and add:

   `tyler5934.github.io`

Password-reset and verification emails link back through Firebase; keeping this domain authorized avoids common “unauthorized domain” errors on the live site.

## 4. Create Firestore (production mode)

1. Left sidebar: **Build** → **Firestore Database**.
2. Click **Create database**.
3. Choose **Start in production mode** (rules will deny everything until you publish the repo’s rules).
4. Pick a location close to you (this cannot be changed later) → **Enable**.

## 5. Publish security rules and indexes

The repo includes `firestore.rules` and `firestore.indexes.json`. Rules must be live before anyone signs in. Indexes are required for ordered daily leaderboard queries (`score` desc, then `username`).

**Republish when rules change:** after pulling a commit that edits `firestore.rules` (for example day comments under `dayComments/{date}/…`, private score docs with optional `detailsJson`, public High Scores answer docs under `leaderboards/{date}/answers/{profileId}`, one-time detail enrichment updates, or the perfect-category bonus allowing category `score` up to `total + 2`), publish the new rules in Firebase Console → Firestore → **Rules** (or `firebase deploy --only firestore:rules`). Stale rules reject valid saves with `permission-denied` (including new comments/replies/likes, new runs that store answer details, repairs that add `detailsJson` to an older lean score doc, or first-play public answer lists). **After merging this High Scores dropdown change, Tyler must republish rules before live answer dropdowns and public answer writes work.**

### Option A: Console paste (rules) + CLI (indexes)

1. In Firestore, open the **Rules** tab.
2. Open `firestore.rules` from this repository.
3. Copy the entire file into the console editor (replace any default rules).
4. Click **Publish**.
5. Deploy indexes with the CLI (below), or create the composite index when the console link appears after the first leaderboard query.

### Option B: Firebase CLI (rules + indexes)

```bash
# from the repo root (once), after npm i -g firebase-tools and firebase login
firebase use YOUR_PROJECT_ID
firebase deploy --only firestore:rules,firestore:indexes
```

`firebase.json` in the repo already points at `firestore.rules` and `firestore.indexes.json`.

## 6. Register a web app and copy the config

1. Project overview (gear / **Project settings**) → **Your apps**.
2. Click the **Web** icon (`</>`).
3. App nickname: `Daily Trivia Web` → register (Hosting is optional; you already use GitHub Pages).
4. Copy the `firebaseConfig` object values.
5. Open `js/firebase-config.js` in this repo and replace every `YOUR_*` placeholder:

```js
window.DAILY_TRIVIA_FIREBASE_CONFIG = {
  apiKey: "…",
  authDomain: "….firebaseapp.com",
  projectId: "…",
  storageBucket: "….appspot.com",
  messagingSenderId: "…",
  appId: "…",
};
```

6. Commit and push that file (or merge a PR that only fills in the real config).
7. Wait for GitHub Pages to update, then hard-refresh the live site.

Until placeholders are replaced, the main menu shows a friendly “cloud save isn’t set up” note and **does not** break signed-out play. The Firebase CDN is not loaded while placeholders remain.

## 7. Verify

1. Open https://tyler5934.github.io/Daily-Trivia/
2. Open **Main Menu**: you should see **Sign In** and **Create Account** (not the “isn’t set up” note).
3. **Create Account** with a real email + password (8+ characters) → choose a unique username on **Choose a Username**.
4. Check that email for a verification message (optional to complete; play still works).
5. Finish a day’s run → open **Stats** and confirm the score appears.
6. On **Stats**, confirm the embedded leaderboard shows **today’s** board (username + score; your row highlighted when applicable). Tap a **played** day to open saved results. Prior days’ boards are on **High Scores**, not Stats.
7. Open **High Scores** and confirm today’s leaderboard loads (readable while signed out); pick another past date and confirm that day’s board loads. Tap a player row: newer plays show answers per question; older plays without saved details show a short note.
8. On **High Scores**, confirm the **Comments** section shows the top comment (or an empty state), expands to all comments, and that likes work while signed out. Replies start collapsed behind **Show Replies**. Signed out, the compose area is a greyed-out sign-in prompt; signed in, you can post a comment or reply.
9. Finish a day while signed in and confirm the results page shows the same comments UI near the top (under the score), with a visible compose box.
10. On another browser/device, **Sign In** with the same email → history should sync.
11. From **Sign In**, try **Forgot Password** and confirm a reset email arrives.
12. **Sign Out** → the game still works; history falls back to this browser’s local scores; public leaderboards and comments still load.

### Local check without real credentials

With placeholders still in place:

```bash
python3 -m http.server 8088
# open http://127.0.0.1:8088/ → Main menu shows the not-configured message
# Sign In / Create Account screens are reachable only after config is filled in
```

### Rules unit tests (developers)

```bash
cd rules-test
npm install
npm test
```

That starts the Firestore emulator, runs allow/deny cases from `rules-test/` (including attempts to store email in Firestore), then exits.

---

## Troubleshooting

| Symptom | Likely fix |
| --- | --- |
| Menu still says cloud save isn’t set up | Config placeholders not replaced, or Pages hasn’t picked up the commit |
| Sign-in / create fails with unauthorized domain | Add `tyler5934.github.io` under Authentication → Settings → Authorized domains |
| Username save fails / permission denied | Publish the repo’s `firestore.rules` |
| Reset / verification emails missing | Check spam; confirm Email/Password provider is enabled; confirm authorized domains |
| Scores don’t sync | Confirm you’re signed in (username shown on the menu) and rules are published |
| Leaderboard query / index error | Deploy `firestore.indexes.json` (`firebase deploy --only firestore:indexes`) and wait until the index is Enabled |
| Leaderboard empty after a scored run | Confirm rules include `leaderboards/{date}/entries` create-once; hard-refresh after Pages deploys |
| Signed in but Stats stays empty after a run | See **Cloud score save checklist** below |

## Cloud score save checklist

If you finish a day while signed in and the results screen says the cloud save failed (or Stats stays empty):

1. **Browser console (F12 → Console)** while finishing a run: look for `Remote score save failed:` or `Leaderboard entry save failed:` and note the Firebase error **code** (e.g. `permission-denied`).
2. **Results banner:** a successful account save shows “Score saved to your account.” A failure shows a clear message and still keeps the score in this browser.
3. **Firestore rules:** in Firebase Console → Firestore → **Rules**, confirm the published rules include both `match /profiles/{profileId}/scores/{dateId}` and `match /leaderboards/{dateId}/entries/{profileId}`. If you only published the older (pre-leaderboard) rules, re-publish from this repo (`firebase deploy --only firestore:rules` or paste `firestore.rules`).
4. **Indexes:** deploy `firestore.indexes.json` and wait until the composite index on `entries` (`score` DESC, `username` ASC) shows **Enabled**. Missing indexes break leaderboard *reads*, not score writes.
5. **Auth mapping:** Firestore → `users/{yourAuthUid}` should exist with `profileId` + `username` only (no email). Without that doc you’ll be stuck on **Choose a Username**.
6. **Data check:** after a successful save, `profiles/{profileId}/scores/{YYYY-MM-DD}` should exist. Leaderboard row (optional for history): `leaderboards/{date}/entries/{profileId}`. Public found answers (when details were saved): `leaderboards/{date}/answers/{profileId}`.
7. Hard-refresh the live site after deploying rules/Pages so you’re not on a cached `js/firebase-account.js`.

## Out of scope

Public player search and Google sign-in are not part of this setup.
