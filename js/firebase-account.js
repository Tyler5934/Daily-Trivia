/**
 * Optional Firebase Auth + Firestore account layer for Daily Trivia.
 * Loaded as an ES module; Firebase CDN modules are imported only when
 * js/firebase-config.js has real values (placeholders → no CDN fetch).
 *
 * Exposes window.DailyTriviaAccount for the classic game.js script.
 */

const FIREBASE_VERSION = "11.6.0";
const FIREBASE_APP_URL =
  "https://www.gstatic.com/firebasejs/" + FIREBASE_VERSION + "/firebase-app.js";
const FIREBASE_AUTH_URL =
  "https://www.gstatic.com/firebasejs/" + FIREBASE_VERSION + "/firebase-auth.js";
const FIREBASE_FIRESTORE_URL =
  "https://www.gstatic.com/firebasejs/" +
  FIREBASE_VERSION +
  "/firebase-firestore.js";

const PLACEHOLDER_MARKERS = [
  "YOUR_API_KEY",
  "YOUR_PROJECT_ID",
  "YOUR_MESSAGING_SENDER_ID",
  "YOUR_APP_ID",
];

const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;

function isConfigured(config) {
  if (!config || typeof config !== "object") return false;
  const values = [
    config.apiKey,
    config.authDomain,
    config.projectId,
    config.storageBucket,
    config.messagingSenderId,
    config.appId,
  ];
  if (values.some((v) => !v || typeof v !== "string")) return false;
  const joined = values.join(" ");
  return !PLACEHOLDER_MARKERS.some((marker) => joined.includes(marker));
}

function makeProfileId() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID().replace(/-/g, "");
  }
  const bytes = new Uint8Array(16);
  if (window.crypto && window.crypto.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function validateUsername(raw) {
  const username = String(raw || "").trim();
  if (!USERNAME_RE.test(username)) {
    return {
      ok: false,
      error:
        "Usernames must be 3–20 characters: letters, numbers, and underscores only.",
    };
  }
  return { ok: true, username: username };
}

function normalizeScoreEntry(entry, dateKey) {
  if (!entry || typeof entry !== "object") return null;
  const date =
    typeof entry.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(entry.date)
      ? entry.date
      : dateKey;
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;

  const categories = Array.isArray(entry.categories)
    ? entry.categories
        .map(function (cat) {
          if (!cat || typeof cat !== "object") return null;
          return {
            category: String(cat.category || ""),
            score: Number(cat.score) || 0,
            total: Number(cat.total) || 0,
          };
        })
        .filter(function (cat) {
          return cat && cat.category;
        })
    : [];

  if (categories.length === 0) return null;

  const totalScore =
    typeof entry.totalScore === "number"
      ? entry.totalScore
      : categories.reduce(function (sum, cat) {
          return sum + (Number(cat.score) || 0);
        }, 0);

  return {
    date: date,
    totalScore: totalScore,
    categories: categories,
    shareText:
      typeof entry.shareText === "string" ? entry.shareText.slice(0, 500) : "",
  };
}

function createDisabledApi(reason) {
  const api = {
    configured: false,
    ready: true,
    reason: reason || "not-configured",
    state: {
      status: "signed_out",
      uid: null,
      profileId: null,
      username: null,
      scores: {},
      needsUsername: false,
    },
    isConfigured: function () {
      return false;
    },
    getState: function () {
      return Object.assign({}, api.state, { scores: Object.assign({}, api.state.scores) });
    },
    onChange: function (callback) {
      if (typeof callback === "function") {
        callback(api.getState());
      }
      return function () {};
    },
    signInWithGoogle: async function () {
      throw new Error("Firebase is not configured.");
    },
    signOut: async function () {},
    claimUsername: async function () {
      throw new Error("Firebase is not configured.");
    },
    saveScoreIfFirst: async function () {
      return { saved: false, reason: "not-configured" };
    },
    getHistoryMap: function () {
      return {};
    },
  };
  return api;
}

async function createEnabledApi(config) {
  const [
    { initializeApp },
    {
      getAuth,
      GoogleAuthProvider,
      signInWithPopup,
      signOut,
      onAuthStateChanged,
      connectAuthEmulator,
    },
    {
      getFirestore,
      doc,
      getDoc,
      getDocs,
      setDoc,
      collection,
      runTransaction,
      connectFirestoreEmulator,
    },
  ] = await Promise.all([
    import(FIREBASE_APP_URL),
    import(FIREBASE_AUTH_URL),
    import(FIREBASE_FIRESTORE_URL),
  ]);

  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);

  if (window.DAILY_TRIVIA_USE_EMULATORS === true) {
    connectAuthEmulator(auth, "http://127.0.0.1:9099", {
      disableWarnings: true,
    });
    connectFirestoreEmulator(db, "127.0.0.1", 8080);
  }

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });

  const listeners = new Set();
  const state = {
    status: "loading",
    uid: null,
    profileId: null,
    username: null,
    scores: {},
    needsUsername: false,
  };

  function emit() {
    const snapshot = getState();
    listeners.forEach(function (cb) {
      try {
        cb(snapshot);
      } catch (err) {
        console.warn("DailyTriviaAccount listener error:", err);
      }
    });
  }

  function getState() {
    return {
      status: state.status,
      uid: state.uid,
      profileId: state.profileId,
      username: state.username,
      needsUsername: state.needsUsername,
      scores: Object.assign({}, state.scores),
    };
  }

  async function loadScores(profileId) {
    const snap = await getDocs(collection(db, "profiles", profileId, "scores"));
    const map = {};
    snap.forEach(function (scoreDoc) {
      const normalized = normalizeScoreEntry(scoreDoc.data(), scoreDoc.id);
      if (normalized) {
        map[normalized.date] = normalized;
      }
    });
    return map;
  }

  /**
   * Upload localStorage dates that the account does not already have.
   * Never overwrites an existing remote score for a date.
   */
  async function mergeLocalHistory(profileId, localMap) {
    if (!localMap || typeof localMap !== "object") return;
    const dates = Object.keys(localMap);
    for (let i = 0; i < dates.length; i += 1) {
      const date = dates[i];
      if (state.scores[date]) continue;
      const normalized = normalizeScoreEntry(localMap[date], date);
      if (!normalized) continue;
      try {
        await setDoc(
          doc(db, "profiles", profileId, "scores", normalized.date),
          normalized
        );
        state.scores[normalized.date] = normalized;
      } catch (err) {
        // Create-only rules: already exists or validation failed — skip.
        console.warn("Could not merge local score for", date, err);
      }
    }
  }

  async function handleUser(user, localHistoryReader) {
    if (!user) {
      state.status = "signed_out";
      state.uid = null;
      state.profileId = null;
      state.username = null;
      state.scores = {};
      state.needsUsername = false;
      emit();
      return;
    }

    state.status = "loading";
    state.uid = user.uid;
    emit();

    const userRef = doc(db, "users", user.uid);
    const userSnap = await getDoc(userRef);

    if (!userSnap.exists()) {
      state.profileId = null;
      state.username = null;
      state.scores = {};
      state.needsUsername = true;
      state.status = "needs_username";
      emit();
      return;
    }

    const data = userSnap.data() || {};
    state.profileId = data.profileId || null;
    state.username = data.username || null;
    state.needsUsername = false;

    if (!state.profileId) {
      state.needsUsername = true;
      state.status = "needs_username";
      emit();
      return;
    }

    state.scores = await loadScores(state.profileId);

    const localMap =
      typeof localHistoryReader === "function" ? localHistoryReader() : {};
    await mergeLocalHistory(state.profileId, localMap);

    state.status = "signed_in";
    emit();
  }

  let localHistoryReader = function () {
    return {};
  };

  function setLocalHistoryReader(fn) {
    if (typeof fn === "function") {
      localHistoryReader = fn;
    }
  }

  let authReadyResolve;
  const authReady = new Promise(function (resolve) {
    authReadyResolve = resolve;
  });

  onAuthStateChanged(auth, function (user) {
    handleUser(user, localHistoryReader)
      .catch(function (err) {
        console.error("Auth state handling failed:", err);
        state.status = user ? "error" : "signed_out";
        emit();
      })
      .finally(function () {
        if (authReadyResolve) {
          authReadyResolve();
          authReadyResolve = null;
        }
      });
  });

  async function signInWithGoogle() {
    await signInWithPopup(auth, provider);
    await authReady;
    return getState();
  }

  async function signOutUser() {
    await signOut(auth);
  }

  async function claimUsername(rawUsername) {
    const user = auth.currentUser;
    if (!user) {
      throw new Error("Sign in before choosing a username.");
    }

    const checked = validateUsername(rawUsername);
    if (!checked.ok) {
      throw new Error(checked.error);
    }

    const username = checked.username;
    const nameKey = username.toLowerCase();
    const profileId = makeProfileId();
    const userRef = doc(db, "users", user.uid);
    const usernameRef = doc(db, "usernames", nameKey);
    const profileRef = doc(db, "profiles", profileId);

    await runTransaction(db, async function (transaction) {
      const existingUser = await transaction.get(userRef);
      if (existingUser.exists()) {
        throw new Error("This account already has a username.");
      }

      const existingName = await transaction.get(usernameRef);
      if (existingName.exists()) {
        throw new Error("That username is taken. Try another.");
      }

      // Private mapping: profileId + username only (no email / Google name / photo).
      transaction.set(userRef, {
        profileId: profileId,
        username: username,
      });

      // Public claim — keyed by lowercase username; no Google uid field.
      transaction.set(usernameRef, {
        profileId: profileId,
        username: username,
      });

      // Public profile — username is the only player-facing field.
      transaction.set(profileRef, {
        username: username,
        createdAt: new Date(),
      });
    });

    state.profileId = profileId;
    state.username = username;
    state.needsUsername = false;
    state.scores = {};

    const localMap = localHistoryReader();
    await mergeLocalHistory(profileId, localMap);

    state.status = "signed_in";
    emit();
    return getState();
  }

  async function saveScoreIfFirst(entry) {
    if (state.status !== "signed_in" || !state.profileId) {
      return { saved: false, reason: "not-signed-in" };
    }
    const normalized = normalizeScoreEntry(entry, entry && entry.date);
    if (!normalized) {
      return { saved: false, reason: "invalid" };
    }
    if (state.scores[normalized.date]) {
      return { saved: false, reason: "already-exists" };
    }

    try {
      await setDoc(
        doc(db, "profiles", state.profileId, "scores", normalized.date),
        normalized
      );
      state.scores[normalized.date] = normalized;
      emit();
      return { saved: true };
    } catch (err) {
      console.warn("Remote score save failed:", err);
      // Refresh cache in case the doc already existed.
      try {
        const existing = await getDoc(
          doc(db, "profiles", state.profileId, "scores", normalized.date)
        );
        if (existing.exists()) {
          const remote = normalizeScoreEntry(existing.data(), existing.id);
          if (remote) {
            state.scores[remote.date] = remote;
            emit();
          }
          return { saved: false, reason: "already-exists" };
        }
      } catch (readErr) {
        /* ignore */
      }
      return { saved: false, reason: "error", error: err };
    }
  }

  function getHistoryMap() {
    if (state.status === "signed_in") {
      return Object.assign({}, state.scores);
    }
    return null;
  }

  return {
    configured: true,
    ready: true,
    reason: null,
    isConfigured: function () {
      return true;
    },
    getState: getState,
    whenReady: function () {
      return authReady.then(function () {
        return getState();
      });
    },
    onChange: function (callback) {
      if (typeof callback !== "function") return function () {};
      listeners.add(callback);
      callback(getState());
      return function () {
        listeners.delete(callback);
      };
    },
    setLocalHistoryReader: setLocalHistoryReader,
    signInWithGoogle: signInWithGoogle,
    signOut: signOutUser,
    claimUsername: claimUsername,
    saveScoreIfFirst: saveScoreIfFirst,
    getHistoryMap: getHistoryMap,
    validateUsername: validateUsername,
  };
}

async function boot() {
  const config = window.DAILY_TRIVIA_FIREBASE_CONFIG;
  let api;

  if (!isConfigured(config)) {
    api = createDisabledApi("not-configured");
  } else {
    try {
      api = await createEnabledApi(config);
    } catch (err) {
      console.error("Firebase init failed:", err);
      api = createDisabledApi("init-failed");
    }
  }

  window.DailyTriviaAccount = api;
  window.dispatchEvent(
    new CustomEvent("dailytrivia-account-ready", { detail: api })
  );
  return api;
}

const bootPromise = boot();

window.DailyTriviaAccountReady = bootPromise;
