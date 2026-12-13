# Firebase setup (optional Google sign-in)

Daily Trivia works without Firebase. Scores stay in the browser (`localStorage`) until you turn on cloud save.

This guide walks through creating a free Firebase project and wiring it to the GitHub Pages site at `https://tyler5934.github.io/Daily-Trivia/`.

## What you get

- **Sign In With Google** from the main menu
- A **unique public username** (chosen once; the only public player info)
- **Synced score history** across devices (first completed play per date)

## Privacy (what is stored)

| Stored | Where | Public? |
| --- | --- | --- |
| Username | Firestore `usernames/…` and `profiles/…` | Yes (username only) |
| Daily scores (date, total, per-category counts, share text) | `profiles/{id}/scores/{date}` | Yes (scores + username linkage) |
| Mapping from Google account → internal profile id | `users/{Google uid}` | **No** — only that signed-in user can read it |

**Not stored** in Firestore: Google email, Google display name, profile photo, or any other Google profile fields. Public docs are keyed by a random internal id, not the Google uid.

---

## 1. Create a Firebase project (Spark / free)

1. Open [Firebase Console](https://console.firebase.google.com/) and sign in with the Google account that should own the project.
2. Click **Add project** (or **Create a project**).
3. Name it something like `daily-trivia` → continue.
4. You can disable Google Analytics for this project (not required for Auth/Firestore).
5. Create the project and open it.

Stay on the **Spark** (no-cost) plan. Auth + Firestore for this game’s traffic fit Spark.

## 2. Enable Google sign-in

1. In the left sidebar: **Build** → **Authentication**.
2. Click **Get started** if prompted.
3. Open the **Sign-in method** tab.
4. Click **Google** → turn **Enable** on → set a project support email → **Save**.

## 3. Authorize the GitHub Pages domain

1. Still under **Authentication**, open the **Settings** tab.
2. Find **Authorized domains**.
3. Click **Add domain** and add:

   `tyler5934.github.io`

4. Leave the default `localhost` entry (useful for local testing).

## 4. Create Firestore (production mode)

1. Left sidebar: **Build** → **Firestore Database**.
2. Click **Create database**.
3. Choose **Start in production mode** (rules will deny everything until you publish the repo’s rules).
4. Pick a location close to you (this cannot be changed later) → **Enable**.

## 5. Publish security rules

The repo includes `firestore.rules`. Those rules must be live before anyone signs in.

### Option A — Console paste (simplest)

1. In Firestore, open the **Rules** tab.
2. Open `firestore.rules` from this repository.
3. Copy the entire file into the console editor (replace any default rules).
4. Click **Publish**.

### Option B — Firebase CLI

```bash
# from the repo root (once), after npm i -g firebase-tools and firebase login
firebase use YOUR_PROJECT_ID
firebase deploy --only firestore:rules
```

`firebase.json` in the repo already points at `firestore.rules`.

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

Until placeholders are replaced, the main menu shows a friendly “cloud save isn’t set up” note and **does not** break signed-out play.

## 7. Verify

1. Open https://tyler5934.github.io/Daily-Trivia/
2. Open **Main menu** — you should see **Sign In With Google** (not the “isn’t set up” note).
3. Sign in → on first account, choose a username on **Choose a Username** (3–20 letters/numbers/underscore).
4. Finish a day’s run → open **Score history** and confirm the score appears.
5. On another browser/device, sign in with the same Google account → history should sync.
6. **Sign Out** → the game still works; history falls back to this browser’s local scores.

### Local check without real credentials

With placeholders still in place:

```bash
python3 -m http.server 8088
# open http://127.0.0.1:8088/ → Main menu shows the not-configured message
```

### Rules unit tests (developers)

```bash
cd rules-test
npm install
npm test
```

That starts the Firestore emulator, runs allow/deny cases from `rules-test/`, then exits.

---

## Troubleshooting

| Symptom | Likely fix |
| --- | --- |
| Menu still says cloud save isn’t set up | Config placeholders not replaced, or Pages hasn’t picked up the commit |
| Sign-in popup errors mentioning unauthorized domain | Add `tyler5934.github.io` under Authentication → Settings → Authorized domains |
| Username save fails / permission denied | Publish the repo’s `firestore.rules` |
| Scores don’t sync | Confirm you’re signed in (username shown on the menu) and rules are published |

## Out of scope

Leaderboards and public player search are not part of this setup.
