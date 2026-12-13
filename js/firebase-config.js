/**
 * Firebase web app config for Daily Trivia.
 *
 * Replace every YOUR_* placeholder with values from the Firebase console
 * (Project settings → Your apps → SDK setup and configuration).
 * See docs/firebase-setup.md for step-by-step instructions.
 *
 * Until these are filled in, the game hides email/password sign-in and keeps
 * using localStorage only — the live site stays playable after merging this PR.
 */
window.DAILY_TRIVIA_FIREBASE_CONFIG = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT_ID.appspot.com",
  messagingSenderId: "YOUR_MESSAGING_SENDER_ID",
  appId: "YOUR_APP_ID",
};

/**
 * Optional: point the client at the Firebase Auth + Firestore emulators.
 * Leave false for production / GitHub Pages.
 */
window.DAILY_TRIVIA_USE_EMULATORS = false;
