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
  apiKey: "AIzaSyA4-9ObMb8ZJIOLsSFHR7ra31mCYlxHmmw",
  authDomain: "daily-trivia-544e2.firebaseapp.com",
  projectId: "daily-trivia-544e2",
  storageBucket: "daily-trivia-544e2.firebasestorage.app",
  messagingSenderId: "722151142518",
  appId: "1:722151142518:web:113d573dc110c5da331b57",
};

/**
 * Optional: point the client at the Firebase Auth + Firestore emulators.
 * Leave false for production / GitHub Pages.
 */
window.DAILY_TRIVIA_USE_EMULATORS = false;
