/**
 * Optional Firebase Auth + Firestore account layer for Daily Trivia.
 * Email/password auth via the official CDN (dynamic import only when configured).
 *
 * The player's email lives only in Firebase Authentication; it is never written
 * to Firestore. Public data is username + scores under a random profileId.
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
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;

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

function validateEmail(raw) {
  const email = String(raw || "").trim();
  if (!email || !EMAIL_RE.test(email)) {
    return { ok: false, error: "Enter a valid email address." };
  }
  return { ok: true, email: email };
}

function validatePassword(raw) {
  const password = String(raw || "");
  if (password.length < MIN_PASSWORD_LENGTH) {
    return {
      ok: false,
      error: "Password must be at least " + MIN_PASSWORD_LENGTH + " characters.",
    };
  }
  return { ok: true, password: password };
}

function mapAuthError(err, context) {
  const code = err && err.code ? String(err.code) : "";
  switch (code) {
    case "auth/email-already-in-use":
      return "That email is already registered. Try signing in instead.";
    case "auth/invalid-email":
      return "Enter a valid email address.";
    case "auth/weak-password":
      return "Password must be at least " + MIN_PASSWORD_LENGTH + " characters.";
    case "auth/user-not-found":
    case "auth/wrong-password":
    case "auth/invalid-credential":
      return "Wrong email or password.";
    case "auth/too-many-requests":
      return "Too many attempts. Wait a moment and try again.";
    case "auth/network-request-failed":
      return "Network error. Check your connection and try again.";
    case "auth/missing-email":
      return "Enter your email address.";
    default:
      if (context === "reset") {
        return "Could not send a reset email. Try again.";
      }
      if (context === "create") {
        return "Could not create the account. Try again.";
      }
      return "Something went wrong. Try again.";
  }
}

/** Caps for packed answer details (see firestore.rules detailsJson). */
const SCORE_DETAIL_PROMPT_MAX = 200;
const SCORE_DETAIL_ANSWER_MAX = 80;
const SCORE_DETAIL_FOUND_MAX = 20;
const SCORE_DETAIL_MISSED_MAX = 20;
const SCORE_DETAIL_WRONG_MAX = 30;
const SCORE_DETAILS_JSON_MAX = 12000;

function clampDetailString(value, maxLen) {
  if (typeof value !== "string") return "";
  return value.length > maxLen ? value.slice(0, maxLen) : value;
}

function normalizeAnswerList(list, maxItems) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (let i = 0; i < list.length && out.length < maxItems; i += 1) {
    const item = list[i];
    if (typeof item !== "string") continue;
    out.push(clampDetailString(item, SCORE_DETAIL_ANSWER_MAX));
  }
  return out;
}

function categoryHasAnswerDetails(cat) {
  if (!cat || typeof cat !== "object") return false;
  return (
    (Array.isArray(cat.found) && cat.found.length > 0) ||
    (Array.isArray(cat.missed) && cat.missed.length > 0) ||
    (Array.isArray(cat.wrong) && cat.wrong.length > 0)
  );
}

function entryHasAnswerDetails(entry) {
  if (!entry || !Array.isArray(entry.categories)) return false;
  return entry.categories.some(categoryHasAnswerDetails);
}

function sanitizeDetailBlock(block) {
  if (!block || typeof block !== "object") {
    return { prompt: "", found: [], missed: [], wrong: [] };
  }
  return {
    prompt: clampDetailString(
      typeof block.prompt === "string" ? block.prompt : "",
      SCORE_DETAIL_PROMPT_MAX
    ),
    found: normalizeAnswerList(block.found, SCORE_DETAIL_FOUND_MAX),
    missed: normalizeAnswerList(block.missed, SCORE_DETAIL_MISSED_MAX),
    wrong: normalizeAnswerList(block.wrong, SCORE_DETAIL_WRONG_MAX),
  };
}

function detailBlockHasAnswers(block) {
  return (
    !!block &&
    (block.found.length > 0 ||
      block.missed.length > 0 ||
      block.wrong.length > 0 ||
      !!block.prompt)
  );
}

/**
 * Build a parallel details array from rich category objects (local history /
 * in-memory). Returns null when nothing worth storing.
 */
function extractDetailsList(categories) {
  if (!Array.isArray(categories) || categories.length === 0) return null;
  let any = false;
  const list = categories.map(function (cat) {
    if (!categoryHasAnswerDetails(cat) && !(cat && cat.prompt)) {
      return { prompt: "", found: [], missed: [], wrong: [] };
    }
    const block = sanitizeDetailBlock(cat);
    if (detailBlockHasAnswers(block)) any = true;
    return block;
  });
  return any ? list : null;
}

/**
 * Public High Scores payload: category, prompt, and found answers only.
 * Missed lists and wrong guesses stay on the private score doc.
 */
function extractPublicAnswersList(categories) {
  if (!extractDetailsList(categories)) return null;
  return categories.map(function (cat) {
    const block = sanitizeDetailBlock(cat);
    const row = {
      category: clampDetailString(
        cat && typeof cat.category === "string" ? cat.category : "",
        40
      ),
      found: block.found,
    };
    if (block.prompt) row.prompt = block.prompt;
    return row;
  });
}

function parsePublicAnswersJson(raw) {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    return parsed.map(function (block) {
      const row = {
        category: clampDetailString(
          block && typeof block.category === "string" ? block.category : "",
          40
        ),
        found: normalizeAnswerList(
          block && block.found,
          SCORE_DETAIL_FOUND_MAX
        ),
      };
      if (block && typeof block.prompt === "string" && block.prompt) {
        row.prompt = clampDetailString(block.prompt, SCORE_DETAIL_PROMPT_MAX);
      }
      return row;
    });
  } catch (err) {
    console.warn("Could not parse public answersJson:", err);
    return null;
  }
}

function firestorePublicAnswersPayload(normalized) {
  if (!normalized) return null;
  const list = extractPublicAnswersList(normalized.categories);
  if (!list) return null;
  const json = JSON.stringify(list);
  if (json.length > SCORE_DETAILS_JSON_MAX) {
    console.warn(
      "Public answersJson too large; skipping High Scores answer details."
    );
    return null;
  }
  return {
    date: normalized.date,
    answersJson: json,
  };
}

function parseDetailsJson(raw) {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.map(sanitizeDetailBlock);
  } catch (err) {
    console.warn("Could not parse score detailsJson:", err);
    return null;
  }
}

function applyDetailsToCategories(categories, detailsList) {
  if (!detailsList || !Array.isArray(detailsList)) return categories;
  return categories.map(function (cat, index) {
    const block = detailsList[index];
    if (!block || !detailBlockHasAnswers(block)) return cat;
    const next = {
      category: cat.category,
      score: cat.score,
      total: cat.total,
      found: block.found.slice(),
      missed: block.missed.slice(),
      wrong: block.wrong.slice(),
    };
    if (block.prompt) next.prompt = block.prompt;
    return next;
  });
}

/**
 * In-memory / localStorage shape: categories may include prompt/found/missed/wrong.
 * Firestore shape uses lean categories plus optional detailsJson (packed).
 */
function normalizeScoreEntry(entry, dateKey) {
  if (!entry || typeof entry !== "object") return null;
  const date =
    typeof entry.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(entry.date)
      ? entry.date
      : dateKey;
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;

  function wholeNumber(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.trunc(n);
  }

  let categories = Array.isArray(entry.categories)
    ? entry.categories
        .map(function (cat) {
          if (!cat || typeof cat !== "object") return null;
          const normalized = {
            category: String(cat.category || ""),
            score: wholeNumber(cat.score),
            total: wholeNumber(cat.total),
          };
          if (!normalized.category) return null;

          if (categoryHasAnswerDetails(cat)) {
            const block = sanitizeDetailBlock(cat);
            if (block.prompt) normalized.prompt = block.prompt;
            normalized.found = block.found;
            normalized.missed = block.missed;
            normalized.wrong = block.wrong;
          } else if (typeof cat.prompt === "string" && cat.prompt.trim()) {
            normalized.prompt = clampDetailString(
              cat.prompt,
              SCORE_DETAIL_PROMPT_MAX
            );
          }

          return normalized;
        })
        .filter(function (cat) {
          return cat && cat.category;
        })
    : [];

  if (categories.length === 0) return null;

  // Cloud docs store answer lists in detailsJson to keep category maps lean.
  if (!categories.some(categoryHasAnswerDetails)) {
    categories = applyDetailsToCategories(
      categories,
      parseDetailsJson(entry.detailsJson)
    );
  }

  const summed = categories.reduce(function (sum, cat) {
    return sum + cat.score;
  }, 0);
  const totalScore =
    typeof entry.totalScore === "number" ? wholeNumber(entry.totalScore) : summed;
  // Keep Firestore rules happy: total must equal the category sum.
  const safeTotal = totalScore === summed ? totalScore : summed;

  return {
    date: date,
    totalScore: safeTotal,
    categories: categories,
    shareText:
      typeof entry.shareText === "string" ? entry.shareText.slice(0, 500) : "",
  };
}

/**
 * Pack an in-memory score entry for a private Firestore score create.
 * Categories stay score-only; answer details go in detailsJson when present.
 */
function firestoreScorePayload(normalized) {
  if (!normalized) return null;
  const leanCategories = (normalized.categories || []).map(function (cat) {
    return {
      category: cat.category,
      score: cat.score,
      total: cat.total,
    };
  });
  const payload = {
    date: normalized.date,
    totalScore: normalized.totalScore,
    categories: leanCategories,
    shareText:
      typeof normalized.shareText === "string"
        ? normalized.shareText.slice(0, 500)
        : "",
  };
  const details = extractDetailsList(normalized.categories);
  if (details) {
    const json = JSON.stringify(details);
    if (json.length <= SCORE_DETAILS_JSON_MAX) {
      payload.detailsJson = json;
    } else {
      console.warn(
        "Score detailsJson too large; saving category scores without answer details."
      );
    }
  }
  return payload;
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
      emailVerified: false,
    },
    isConfigured: function () {
      return false;
    },
    getState: function () {
      return Object.assign({}, api.state, {
        scores: Object.assign({}, api.state.scores),
      });
    },
    onChange: function (callback) {
      if (typeof callback === "function") {
        callback(api.getState());
      }
      return function () {};
    },
    signIn: async function () {
      throw new Error("Firebase is not configured.");
    },
    createAccount: async function () {
      throw new Error("Firebase is not configured.");
    },
    sendPasswordReset: async function () {
      throw new Error("Firebase is not configured.");
    },
    resendVerificationEmail: async function () {
      throw new Error("Firebase is not configured.");
    },
    signOut: async function () {},
    claimUsername: async function () {
      throw new Error("Firebase is not configured.");
    },
    saveScoreIfFirst: async function () {
      return { saved: false, reason: "not-configured" };
    },
    enrichScoreDetails: async function () {
      return { enriched: false, reason: "not-configured" };
    },
    getHistoryMap: function () {
      return {};
    },
    getDailyLeaderboard: async function (dateId, options) {
      if (shouldUseMockLeaderboard()) {
        return buildMockLeaderboard(dateId, options);
      }
      return {
        ok: false,
        reason: "not-configured",
        date: dateId || null,
        top: [],
        you: null,
        total: 0,
        place: null,
        message:
          "Cloud leaderboards aren’t set up yet. The game still works with local scores.",
      };
    },
    getDayComments: async function (dateId) {
      if (shouldUseMockComments()) {
        return buildMockDayComments(dateId);
      }
      return emptyDayCommentsResult(dateId, "not-configured", {
        message:
          "Cloud comments aren’t set up yet. Scores and play still work as usual.",
      });
    },
    postDayComment: async function () {
      return { ok: false, reason: "not-configured", message: "Cloud comments aren’t set up yet." };
    },
    postDayReply: async function () {
      return { ok: false, reason: "not-configured", message: "Cloud comments aren’t set up yet." };
    },
    likeDayComment: async function () {
      return { ok: false, reason: "not-configured", message: "Cloud comments aren’t set up yet." };
    },
    likeDayReply: async function () {
      return { ok: false, reason: "not-configured", message: "Cloud comments aren’t set up yet." };
    },
    validateEmail: validateEmail,
    validatePassword: validatePassword,
    validateUsername: validateUsername,
    validateCommentText: validateCommentText,
  };
  return api;
}

const LEADERBOARD_TOP_LIMIT = 10;
const COMMENT_TEXT_MAX = 400;
const LIKE_CLIENT_STORAGE_KEY = "dailyTrivia.likeClientId";

function shouldUseMockLeaderboard() {
  try {
    if (window.DAILY_TRIVIA_MOCK_LEADERBOARD === true) return true;
    const params = new URLSearchParams(window.location.search);
    return params.get("mockLeaderboard") === "1";
  } catch (err) {
    return false;
  }
}

function validateCommentText(raw) {
  const text = String(raw || "").trim();
  if (!text) {
    return { ok: false, error: "Write a short comment before posting." };
  }
  if (text.length > COMMENT_TEXT_MAX) {
    return {
      ok: false,
      error: "Comments must be " + COMMENT_TEXT_MAX + " characters or fewer.",
    };
  }
  return { ok: true, text: text };
}

function isValidDateIdString(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function emptyDayCommentsResult(dateId, reason, extras) {
  const extra = extras || {};
  return {
    ok: false,
    reason: reason || "error",
    date: dateId || null,
    comments: [],
    topCommentId: null,
    message:
      extra.message || "Couldn’t load comments. Try again in a moment.",
  };
}

function shouldUseMockComments() {
  try {
    if (window.DAILY_TRIVIA_MOCK_COMMENTS === true) return true;
    const params = new URLSearchParams(window.location.search);
    return params.get("mockComments") === "1";
  } catch (err) {
    return false;
  }
}

function getOrCreateLikeClientId() {
  try {
    let id = window.localStorage.getItem(LIKE_CLIENT_STORAGE_KEY);
    if (id && /^[A-Za-z0-9_-]{16,64}$/.test(id)) return id;
    id = makeProfileId();
    window.localStorage.setItem(LIKE_CLIENT_STORAGE_KEY, id);
    return id;
  } catch (err) {
    return makeProfileId();
  }
}

function createdAtToMs(value) {
  if (!value) return 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value.toDate === "function") {
    const d = value.toDate();
    return d instanceof Date ? d.getTime() : 0;
  }
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return 0;
}

/**
 * Top comment = highest likeCount; ties go to the newest createdAt.
 */
function pickTopCommentId(comments) {
  if (!Array.isArray(comments) || comments.length === 0) return null;
  let best = comments[0];
  for (let i = 1; i < comments.length; i += 1) {
    const row = comments[i];
    if (row.likeCount > best.likeCount) {
      best = row;
      continue;
    }
    if (
      row.likeCount === best.likeCount &&
      createdAtToMs(row.createdAt) > createdAtToMs(best.createdAt)
    ) {
      best = row;
    }
  }
  return best.id;
}

function buildMockDayComments(dateId) {
  const date = isValidDateIdString(dateId) ? dateId : "2026-12-13";
  const comments = [
    {
      id: "mockcomment00000001",
      profileId: "mockprofile00000001",
      username: "TriviaFox",
      text: "That geography question was rough today.",
      createdAt: Date.now() - 3600000,
      likeCount: 4,
      likedByMe: false,
      replies: [
        {
          id: "mockreply000000001",
          profileId: "mockprofile00000002",
          username: "QuizOtter",
          text: "Agreed. I blanked on the river.",
          createdAt: Date.now() - 1800000,
          likeCount: 1,
          likedByMe: false,
        },
        {
          id: "mockreply000000002",
          profileId: "mockprofile00000004",
          username: "MapWhiz",
          text: "Same here. The second clue helped.",
          createdAt: Date.now() - 900000,
          likeCount: 0,
          likedByMe: false,
        },
      ],
    },
    {
      id: "mockcomment00000002",
      profileId: "mockprofile00000003",
      username: "DailySage",
      text: "Perfect category on sports felt great.",
      createdAt: Date.now() - 7200000,
      likeCount: 2,
      likedByMe: false,
      replies: [
        {
          id: "mockreply000000003",
          profileId: "mockprofile00000005",
          username: "SportsBee",
          text: "I missed the last one by a letter.",
          createdAt: Date.now() - 5400000,
          likeCount: 0,
          likedByMe: false,
        },
      ],
    },
  ];
  return {
    ok: true,
    reason: "mock",
    date: date,
    comments: comments,
    topCommentId: pickTopCommentId(comments),
    message: null,
  };
}

function buildMockLeaderboard(dateId, options) {
  const limit =
    options && typeof options.limit === "number" && options.limit > 0
      ? Math.min(Math.floor(options.limit), 50)
      : LEADERBOARD_TOP_LIMIT;
  const date =
    typeof dateId === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dateId)
      ? dateId
      : "2026-12-13";
  const seed = [
    { username: "TriviaFox", score: 28, profileId: "mockprofile00000001" },
    { username: "QuizOtter", score: 24, profileId: "mockprofile00000002" },
    { username: "DailySage", score: 21, profileId: "mockprofile00000003" },
    { username: "MapWhiz", score: 19, profileId: "mockprofile00000004" },
    { username: "SportsBee", score: 17, profileId: "mockprofile00000005" },
    { username: "LitLynx", score: 15, profileId: "mockprofile00000006" },
    { username: "SciNova", score: 14, profileId: "mockprofile00000007" },
    { username: "ArtPulse", score: 12, profileId: "mockprofile00000008" },
    { username: "KnowNest", score: 11, profileId: "mockprofile00000009" },
    { username: "PlainJane", score: 9, profileId: "mockprofile00000010" },
    { username: "LateBird", score: 6, profileId: "mockprofile00000011" },
  ];
  const mockAnswers = {
    mockprofile00000001: [
      {
        category: "History",
        prompt: "Name these events.",
        found: ["Moon Landing", "Printing Press"],
      },
      {
        category: "Geography",
        prompt: "Name these rivers.",
        found: ["Nile", "Amazon", "Danube"],
      },
    ],
    mockprofile00000002: [
      {
        category: "History",
        prompt: "Name these events.",
        found: ["Moon Landing"],
      },
      {
        category: "Geography",
        prompt: "Name these rivers.",
        found: ["Nile"],
      },
    ],
  };
  const includeAnswers = !!(options && options.includeAnswers);
  const youProfile = "mockprofile00000011";
  const youName = "LateBird";
  const top = seed.slice(0, limit).map(function (row, index) {
    const next = {
      rank: index + 1,
      username: row.username,
      score: row.score,
      profileId: row.profileId,
      isYou: row.profileId === youProfile,
    };
    if (includeAnswers) {
      const answers = mockAnswers[row.profileId] || null;
      next.answers = answers;
      next.hasAnswers = !!answers;
    }
    return next;
  });
  const inTop = top.some(function (row) {
    return row.isYou;
  });
  const mockTotal = seed.length;
  const mockRank = 11;
  return {
    ok: true,
    reason: "mock",
    date: date,
    top: top,
    you: inTop
      ? null
      : includeAnswers
        ? {
            rank: mockRank,
            username: youName,
            score: 6,
            profileId: youProfile,
            isYou: true,
            answers: null,
            hasAnswers: false,
          }
        : {
            rank: mockRank,
            username: youName,
            score: 6,
            profileId: youProfile,
            isYou: true,
          },
    total: mockTotal,
    place: {
      rank: mockRank,
      total: mockTotal,
    },
    message: null,
  };
}

async function createEnabledApi(config) {
  const [
    { initializeApp },
    {
      getAuth,
      createUserWithEmailAndPassword,
      signInWithEmailAndPassword,
      sendPasswordResetEmail,
      sendEmailVerification,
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
      updateDoc,
      collection,
      query,
      orderBy,
      limit,
      where,
      getCountFromServer,
      runTransaction,
      writeBatch,
      increment,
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

  const listeners = new Set();
  const state = {
    status: "loading",
    uid: null,
    profileId: null,
    username: null,
    scores: {},
    needsUsername: false,
    emailVerified: false,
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
      emailVerified: state.emailVerified,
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

  function leaderboardEntryPayload(normalized) {
    return {
      username: state.username,
      score: normalized.totalScore,
      date: normalized.date,
    };
  }

  /**
   * Create-once public found-answer list for High Scores. Skips when this
   * first play has no saved details. Never overwrites an existing doc.
   */
  async function writePublicAnswersIfPresent(profileId, normalized) {
    const payload = firestorePublicAnswersPayload(normalized);
    if (!payload || !profileId) return { answersSaved: false, reason: "no-details" };
    try {
      await setDoc(
        doc(db, "leaderboards", payload.date, "answers", profileId),
        payload
      );
      return { answersSaved: true };
    } catch (err) {
      const code = firebaseErrorCode(err);
      if (code === "already-exists" || code === "permission-denied") {
        /* already published, or rules not republished yet */
      } else {
        console.warn(
          "Public answer details save failed:",
          code || err,
          err
        );
      }
      return { answersSaved: false, reason: "error", error: err };
    }
  }

  function firebaseErrorCode(err) {
    if (!err) return "";
    if (typeof err.code === "string") return err.code;
    if (err.error && typeof err.error.code === "string") return err.error.code;
    return "";
  }

  /**
   * Create-only personal score, then (best-effort) public leaderboard row.
   *
   * These are separate writes on purpose: a leaderboard permission/index/rules
   * failure must not roll back the player's account score. Never overwrites
   * an existing score or leaderboard entry (rules are create-only).
   */
  async function writeFirstScoreAndLeaderboard(profileId, normalized) {
    const payload = firestoreScorePayload(normalized);
    if (!payload) {
      throw new Error("Invalid score payload.");
    }
    await setDoc(
      doc(db, "profiles", profileId, "scores", payload.date),
      payload
    );

    try {
      await setDoc(
        doc(db, "leaderboards", normalized.date, "entries", profileId),
        leaderboardEntryPayload(normalized)
      );
      await writePublicAnswersIfPresent(profileId, normalized);
      return { scoreSaved: true, leaderboardSaved: true };
    } catch (lbErr) {
      console.error(
        "Leaderboard entry save failed:",
        firebaseErrorCode(lbErr) || lbErr,
        lbErr
      );
      await writePublicAnswersIfPresent(profileId, normalized);
      return {
        scoreSaved: true,
        leaderboardSaved: false,
        leaderboardError: lbErr,
      };
    }
  }

  /**
   * Upload localStorage dates that the account does not already have.
   * Never overwrites an existing remote score for a date.
   * If remote is lean and local has matching answer details, enrich detailsJson.
   */
  async function mergeLocalHistory(profileId, localMap) {
    if (!localMap || typeof localMap !== "object") return;
    const dates = Object.keys(localMap);
    for (let i = 0; i < dates.length; i += 1) {
      const date = dates[i];
      const normalized = normalizeScoreEntry(localMap[date], date);
      if (!normalized) continue;
      if (state.scores[date]) {
        if (
          !entryHasAnswerDetails(state.scores[date]) &&
          entryHasAnswerDetails(normalized) &&
          state.scores[date].totalScore === normalized.totalScore
        ) {
          try {
            await enrichScoreDetails(normalized);
          } catch (err) {
            console.error(
              "Could not enrich remote score details for",
              date,
              firebaseErrorCode(err) || err,
              err
            );
          }
        }
        continue;
      }
      try {
        await writeFirstScoreAndLeaderboard(profileId, normalized);
        state.scores[normalized.date] = normalized;
      } catch (err) {
        console.error(
          "Could not merge local score for",
          date,
          firebaseErrorCode(err) || err,
          err
        );
      }
    }
  }

  /**
   * Add detailsJson to an existing lean score doc. Does not change totals.
   * Requires Firestore rules that allow details-only enrichment updates.
   */
  async function enrichScoreDetails(entry) {
    if (state.status !== "signed_in" || !state.profileId || !state.username) {
      return { enriched: false, reason: "not-signed-in" };
    }
    const normalized = normalizeScoreEntry(entry, entry && entry.date);
    if (!normalized || !entryHasAnswerDetails(normalized)) {
      return { enriched: false, reason: "invalid" };
    }
    const existing = state.scores[normalized.date];
    if (!existing) {
      return { enriched: false, reason: "missing" };
    }
    if (entryHasAnswerDetails(existing)) {
      return { enriched: false, reason: "already-has-details" };
    }
    if (existing.totalScore !== normalized.totalScore) {
      return { enriched: false, reason: "score-mismatch" };
    }

    const payload = firestoreScorePayload(normalized);
    if (!payload || typeof payload.detailsJson !== "string") {
      return { enriched: false, reason: "no-details" };
    }

    try {
      await updateDoc(
        doc(db, "profiles", state.profileId, "scores", normalized.date),
        { detailsJson: payload.detailsJson }
      );
      const merged = normalizeScoreEntry(
        {
          date: existing.date,
          totalScore: existing.totalScore,
          categories: existing.categories,
          shareText: existing.shareText || normalized.shareText || "",
          detailsJson: payload.detailsJson,
        },
        normalized.date
      );
      if (merged) {
        state.scores[merged.date] = merged;
        emit();
        await writePublicAnswersIfPresent(state.profileId, merged);
      }
      return { enriched: true };
    } catch (err) {
      console.error(
        "Remote score detail enrichment failed:",
        firebaseErrorCode(err) || err,
        err
      );
      return {
        enriched: false,
        reason: "error",
        error: err,
        code: firebaseErrorCode(err) || null,
      };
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
      state.emailVerified = false;
      emit();
      return;
    }

    state.status = "loading";
    state.uid = user.uid;
    state.emailVerified = !!user.emailVerified;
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
    await backfillLeaderboardEntries(state.profileId);
    await backfillPublicAnswers(state.profileId);

    state.status = "signed_in";
    emit();
  }

  /**
   * Create missing public leaderboard rows for scores that already exist
   * (e.g. played before leaderboards shipped). Create-only: never overwrites.
   */
  async function backfillLeaderboardEntries(profileId) {
    if (!state.username || !profileId) return;
    const dates = Object.keys(state.scores);
    for (let i = 0; i < dates.length; i += 1) {
      const normalized = state.scores[dates[i]];
      if (!normalized) continue;
      try {
        await setDoc(
          doc(db, "leaderboards", normalized.date, "entries", profileId),
          leaderboardEntryPayload(normalized)
        );
      } catch (err) {
        /* already exists or denied; leave as-is */
      }
    }
  }

  /**
   * Publish already-saved private answer details for High Scores.
   * Create-only: never changes the official score or an existing public doc.
   */
  async function backfillPublicAnswers(profileId) {
    if (!state.username || !profileId) return;
    const dates = Object.keys(state.scores);
    for (let i = 0; i < dates.length; i += 1) {
      const normalized = state.scores[dates[i]];
      if (!normalized || !entryHasAnswerDetails(normalized)) continue;
      await writePublicAnswersIfPresent(profileId, normalized);
    }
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

  async function createAccount(rawEmail, rawPassword) {
    const emailCheck = validateEmail(rawEmail);
    if (!emailCheck.ok) throw new Error(emailCheck.error);
    const passwordCheck = validatePassword(rawPassword);
    if (!passwordCheck.ok) throw new Error(passwordCheck.error);

    let credential;
    try {
      credential = await createUserWithEmailAndPassword(
        auth,
        emailCheck.email,
        passwordCheck.password
      );
    } catch (err) {
      throw new Error(mapAuthError(err, "create"));
    }

    // Cheap verification: send once on create; play can continue while pending.
    try {
      await sendEmailVerification(credential.user);
    } catch (verifyErr) {
      console.warn("Could not send verification email:", verifyErr);
    }

    await authReady;
    return getState();
  }

  async function signIn(rawEmail, rawPassword) {
    const emailCheck = validateEmail(rawEmail);
    if (!emailCheck.ok) throw new Error(emailCheck.error);
    const passwordCheck = validatePassword(rawPassword);
    if (!passwordCheck.ok) throw new Error(passwordCheck.error);

    try {
      await signInWithEmailAndPassword(
        auth,
        emailCheck.email,
        passwordCheck.password
      );
    } catch (err) {
      throw new Error(mapAuthError(err, "sign-in"));
    }

    await authReady;
    return getState();
  }

  async function sendPasswordReset(rawEmail) {
    const emailCheck = validateEmail(rawEmail);
    if (!emailCheck.ok) throw new Error(emailCheck.error);
    try {
      await sendPasswordResetEmail(auth, emailCheck.email);
    } catch (err) {
      // Avoid leaking whether an email is registered: show a generic success-style
      // message for user-not-found, and map other failures clearly.
      if (err && err.code === "auth/user-not-found") {
        return { sent: true };
      }
      throw new Error(mapAuthError(err, "reset"));
    }
    return { sent: true };
  }

  async function resendVerificationEmail() {
    const user = auth.currentUser;
    if (!user) {
      throw new Error("Sign in before resending a verification email.");
    }
    if (user.emailVerified) {
      state.emailVerified = true;
      emit();
      return { sent: false, alreadyVerified: true };
    }
    try {
      await sendEmailVerification(user);
      return { sent: true };
    } catch (err) {
      throw new Error(mapAuthError(err, "reset"));
    }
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

      // Private mapping: profileId + username only; never email.
      transaction.set(userRef, {
        profileId: profileId,
        username: username,
      });

      transaction.set(usernameRef, {
        profileId: profileId,
        username: username,
      });

      transaction.set(profileRef, {
        username: username,
        createdAt: new Date(),
      });
    });

    state.profileId = profileId;
    state.username = username;
    state.needsUsername = false;
    state.scores = {};
    state.emailVerified = !!(auth.currentUser && auth.currentUser.emailVerified);

    const localMap = localHistoryReader();
    await mergeLocalHistory(profileId, localMap);

    state.status = "signed_in";
    emit();
    return getState();
  }

  async function saveScoreIfFirst(entry) {
    if (state.status !== "signed_in" || !state.profileId || !state.username) {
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
      const writeResult = await writeFirstScoreAndLeaderboard(
        state.profileId,
        normalized
      );
      state.scores[normalized.date] = normalized;
      emit();
      return {
        saved: true,
        leaderboardSaved: !!writeResult.leaderboardSaved,
        leaderboardError: writeResult.leaderboardError || null,
      };
    } catch (err) {
      console.error(
        "Remote score save failed:",
        firebaseErrorCode(err) || err,
        err
      );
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
      return {
        saved: false,
        reason: "error",
        error: err,
        code: firebaseErrorCode(err) || null,
      };
    }
  }

  function getHistoryMap() {
    if (state.status === "signed_in") {
      return Object.assign({}, state.scores);
    }
    return null;
  }

  /**
   * Public daily leaderboard for a calendar date.
   * Returns top N (username + score) plus the signed-in player's own row when
   * they have a score outside the top list. Also returns total entry count and
   * place ({ rank, total }) for the signed-in player when they have an entry
   * (rank = higher scores + 1). Readable while signed out.
   */
  async function getDailyLeaderboard(dateId, options) {
    if (shouldUseMockLeaderboard()) {
      return buildMockLeaderboard(dateId, options);
    }
    const date =
      typeof dateId === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dateId)
        ? dateId
        : null;
    if (!date) {
      return {
        ok: false,
        reason: "invalid-date",
        date: null,
        top: [],
        you: null,
        total: 0,
        place: null,
        message: "Pick a valid date to view the leaderboard.",
      };
    }

    const topLimit =
      options && typeof options.limit === "number" && options.limit > 0
        ? Math.min(Math.floor(options.limit), 50)
        : LEADERBOARD_TOP_LIMIT;

    try {
      const entriesRef = collection(db, "leaderboards", date, "entries");

      let total = 0;
      try {
        const totalSnap = await getCountFromServer(entriesRef);
        total = totalSnap.data().count || 0;
      } catch (totalErr) {
        console.warn("Could not count leaderboard entries:", totalErr);
      }

      const topSnap = await getDocs(
        query(entriesRef, orderBy("score", "desc"), orderBy("username"), limit(topLimit))
      );

      const includeAnswers = !!(options && options.includeAnswers);
      const answersByProfile = {};
      if (includeAnswers) {
        try {
          const answersSnap = await getDocs(
            collection(db, "leaderboards", date, "answers")
          );
          answersSnap.forEach(function (answerDoc) {
            const parsed = parsePublicAnswersJson(
              (answerDoc.data() || {}).answersJson
            );
            if (parsed) answersByProfile[answerDoc.id] = parsed;
          });
        } catch (answersErr) {
          if (firebaseErrorCode(answersErr) !== "permission-denied") {
            console.warn("Could not load public answer details:", answersErr);
          }
        }
      }

      function attachAnswers(row) {
        if (!includeAnswers || !row) return row;
        const answers = answersByProfile[row.profileId] || null;
        row.answers = answers;
        row.hasAnswers = !!answers;
        return row;
      }

      const top = [];
      let youInTop = false;
      let myScore = null;
      let myUsername = null;
      topSnap.forEach(function (entryDoc) {
        const data = entryDoc.data() || {};
        const username =
          typeof data.username === "string" ? data.username : "Player";
        const score = typeof data.score === "number" ? data.score : 0;
        const isYou =
          state.status === "signed_in" &&
          state.profileId &&
          entryDoc.id === state.profileId;
        if (isYou) {
          youInTop = true;
          myScore = score;
          myUsername = username;
        }
        top.push(
          attachAnswers({
            rank: top.length + 1,
            username: username,
            score: score,
            profileId: entryDoc.id,
            isYou: !!isYou,
          })
        );
      });

      let you = null;
      if (
        state.status === "signed_in" &&
        state.profileId &&
        !youInTop
      ) {
        const mineSnap = await getDoc(
          doc(db, "leaderboards", date, "entries", state.profileId)
        );
        if (mineSnap.exists()) {
          const mine = mineSnap.data() || {};
          myScore = typeof mine.score === "number" ? mine.score : 0;
          myUsername =
            typeof mine.username === "string"
              ? mine.username
              : state.username || "You";
        }
      }

      let place = null;
      let placeRank = null;
      if (
        state.status === "signed_in" &&
        state.profileId &&
        myScore !== null &&
        total > 0
      ) {
        try {
          const higherSnap = await getCountFromServer(
            query(entriesRef, where("score", ">", myScore))
          );
          placeRank = (higherSnap.data().count || 0) + 1;
          place = { rank: placeRank, total: total };
        } catch (countErr) {
          console.warn("Could not compute leaderboard rank:", countErr);
        }
      }

      if (
        state.status === "signed_in" &&
        state.profileId &&
        !youInTop &&
        myScore !== null
      ) {
        you = attachAnswers({
          rank: placeRank != null ? placeRank : top.length + 1,
          username: myUsername || state.username || "You",
          score: myScore,
          profileId: state.profileId,
          isYou: true,
        });
      }

      return {
        ok: true,
        reason: null,
        date: date,
        top: top,
        you: you,
        total: total,
        place: place,
        message: top.length === 0 ? "No scores on the board for this day yet." : null,
      };
    } catch (err) {
      console.warn("Leaderboard fetch failed:", err);
      return {
        ok: false,
        reason: "error",
        date: date,
        top: [],
        you: null,
        total: 0,
        place: null,
        message: "Couldn’t load the leaderboard. Try again in a moment.",
      };
    }
  }

  function mapCommentDoc(snap, likedByMe) {
    const data = snap.data() || {};
    return {
      id: snap.id,
      profileId: typeof data.profileId === "string" ? data.profileId : "",
      username: typeof data.username === "string" ? data.username : "",
      text: typeof data.text === "string" ? data.text : "",
      createdAt: createdAtToMs(data.createdAt),
      likeCount:
        typeof data.likeCount === "number" && data.likeCount >= 0
          ? Math.floor(data.likeCount)
          : 0,
      likedByMe: !!likedByMe,
      replies: [],
    };
  }

  async function getDayComments(dateId) {
    if (shouldUseMockComments()) {
      return buildMockDayComments(dateId);
    }
    if (!isValidDateIdString(dateId)) {
      return emptyDayCommentsResult(dateId, "invalid-date", {
        message: "Pick a valid date to view comments.",
      });
    }
    const date = dateId;
    const clientLikeId = getOrCreateLikeClientId();
    try {
      const commentsSnap = await getDocs(
        collection(db, "dayComments", date, "comments")
      );
      const comments = [];
      const commentDocs = [];
      commentsSnap.forEach(function (commentSnap) {
        commentDocs.push(commentSnap);
      });

      for (let i = 0; i < commentDocs.length; i += 1) {
        const commentSnap = commentDocs[i];
        const likeRef = doc(
          db,
          "dayComments",
          date,
          "comments",
          commentSnap.id,
          "likes",
          clientLikeId
        );
        let likedByMe = false;
        try {
          const likeSnap = await getDoc(likeRef);
          likedByMe = likeSnap.exists();
        } catch (likeErr) {
          likedByMe = false;
        }

        const comment = mapCommentDoc(commentSnap, likedByMe);
        const repliesSnap = await getDocs(
          collection(
            db,
            "dayComments",
            date,
            "comments",
            commentSnap.id,
            "replies"
          )
        );
        const replies = [];
        const replyDocs = [];
        repliesSnap.forEach(function (replySnap) {
          replyDocs.push(replySnap);
        });
        for (let r = 0; r < replyDocs.length; r += 1) {
          const replySnap = replyDocs[r];
          const replyLikeRef = doc(
            db,
            "dayComments",
            date,
            "comments",
            commentSnap.id,
            "replies",
            replySnap.id,
            "likes",
            clientLikeId
          );
          let replyLiked = false;
          try {
            const replyLikeSnap = await getDoc(replyLikeRef);
            replyLiked = replyLikeSnap.exists();
          } catch (replyLikeErr) {
            replyLiked = false;
          }
          const reply = mapCommentDoc(replySnap, replyLiked);
          delete reply.replies;
          replies.push(reply);
        }
        replies.sort(function (a, b) {
          return a.createdAt - b.createdAt;
        });
        comment.replies = replies;
        comments.push(comment);
      }

      comments.sort(function (a, b) {
        if (b.likeCount !== a.likeCount) return b.likeCount - a.likeCount;
        return b.createdAt - a.createdAt;
      });

      return {
        ok: true,
        reason: null,
        date: date,
        comments: comments,
        topCommentId: pickTopCommentId(comments),
        message:
          comments.length === 0 ? "No comments for this day yet." : null,
      };
    } catch (err) {
      console.warn("Day comments fetch failed:", err);
      return emptyDayCommentsResult(date, "error");
    }
  }

  function commentCreatePayload(date, text) {
    return {
      date: date,
      profileId: state.profileId,
      username: state.username,
      text: text,
      createdAt: new Date(),
      likeCount: 0,
    };
  }

  async function postDayComment(dateId, rawText) {
    if (state.status !== "signed_in" || !state.profileId || !state.username) {
      return {
        ok: false,
        reason: "not-signed-in",
        message: "Sign in with an account to post a comment.",
      };
    }
    if (!isValidDateIdString(dateId)) {
      return {
        ok: false,
        reason: "invalid-date",
        message: "Pick a valid date before commenting.",
      };
    }
    const checked = validateCommentText(rawText);
    if (!checked.ok) {
      return { ok: false, reason: "invalid", message: checked.error };
    }
    try {
      const ref = doc(collection(db, "dayComments", dateId, "comments"));
      const payload = commentCreatePayload(dateId, checked.text);
      await setDoc(ref, payload);
      return {
        ok: true,
        comment: {
          id: ref.id,
          profileId: payload.profileId,
          username: payload.username,
          text: payload.text,
          createdAt: Date.now(),
          likeCount: 0,
          likedByMe: false,
          replies: [],
        },
      };
    } catch (err) {
      console.warn("Post comment failed:", err);
      return {
        ok: false,
        reason: "error",
        message: "Couldn’t post that comment. Try again.",
        code: firebaseErrorCode(err) || null,
      };
    }
  }

  async function postDayReply(dateId, commentId, rawText) {
    if (state.status !== "signed_in" || !state.profileId || !state.username) {
      return {
        ok: false,
        reason: "not-signed-in",
        message: "Sign in with an account to reply.",
      };
    }
    if (!isValidDateIdString(dateId) || typeof commentId !== "string" || !commentId) {
      return {
        ok: false,
        reason: "invalid",
        message: "Couldn’t find that comment.",
      };
    }
    const checked = validateCommentText(rawText);
    if (!checked.ok) {
      return { ok: false, reason: "invalid", message: checked.error };
    }
    try {
      const parentRef = doc(db, "dayComments", dateId, "comments", commentId);
      const parentSnap = await getDoc(parentRef);
      if (!parentSnap.exists()) {
        return {
          ok: false,
          reason: "missing",
          message: "That comment is no longer available.",
        };
      }
      const ref = doc(
        collection(db, "dayComments", dateId, "comments", commentId, "replies")
      );
      const payload = commentCreatePayload(dateId, checked.text);
      await setDoc(ref, payload);
      return {
        ok: true,
        reply: {
          id: ref.id,
          profileId: payload.profileId,
          username: payload.username,
          text: payload.text,
          createdAt: Date.now(),
          likeCount: 0,
          likedByMe: false,
        },
      };
    } catch (err) {
      console.warn("Post reply failed:", err);
      return {
        ok: false,
        reason: "error",
        message: "Couldn’t post that reply. Try again.",
        code: firebaseErrorCode(err) || null,
      };
    }
  }

  async function likeTarget(parentRef, likesCollectionPath) {
    const clientLikeId = getOrCreateLikeClientId();
    const likeRef = doc(
      db,
      ...likesCollectionPath.concat([clientLikeId])
    );
    try {
      const existing = await getDoc(likeRef);
      if (existing.exists()) {
        return { ok: true, alreadyLiked: true };
      }
      const batch = writeBatch(db);
      batch.set(likeRef, { createdAt: new Date() });
      batch.update(parentRef, { likeCount: increment(1) });
      await batch.commit();
      return { ok: true, alreadyLiked: false };
    } catch (err) {
      const code = firebaseErrorCode(err);
      if (code === "already-exists" || code === "permission-denied") {
        try {
          const again = await getDoc(likeRef);
          if (again.exists()) {
            return { ok: true, alreadyLiked: true };
          }
        } catch (ignore) {
          /* fall through */
        }
      }
      console.warn("Like failed:", err);
      return {
        ok: false,
        reason: "error",
        message: "Couldn’t register that like. Try again.",
        code: code || null,
      };
    }
  }

  async function likeDayComment(dateId, commentId) {
    if (!isValidDateIdString(dateId) || typeof commentId !== "string" || !commentId) {
      return { ok: false, reason: "invalid", message: "Couldn’t like that comment." };
    }
    const parentRef = doc(db, "dayComments", dateId, "comments", commentId);
    return likeTarget(parentRef, [
      "dayComments",
      dateId,
      "comments",
      commentId,
      "likes",
    ]);
  }

  async function likeDayReply(dateId, commentId, replyId) {
    if (
      !isValidDateIdString(dateId) ||
      typeof commentId !== "string" ||
      !commentId ||
      typeof replyId !== "string" ||
      !replyId
    ) {
      return { ok: false, reason: "invalid", message: "Couldn’t like that reply." };
    }
    const parentRef = doc(
      db,
      "dayComments",
      dateId,
      "comments",
      commentId,
      "replies",
      replyId
    );
    return likeTarget(parentRef, [
      "dayComments",
      dateId,
      "comments",
      commentId,
      "replies",
      replyId,
      "likes",
    ]);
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
    signIn: signIn,
    createAccount: createAccount,
    sendPasswordReset: sendPasswordReset,
    resendVerificationEmail: resendVerificationEmail,
    signOut: signOutUser,
    claimUsername: claimUsername,
    saveScoreIfFirst: saveScoreIfFirst,
    enrichScoreDetails: enrichScoreDetails,
    getHistoryMap: getHistoryMap,
    getDailyLeaderboard: getDailyLeaderboard,
    getDayComments: getDayComments,
    postDayComment: postDayComment,
    postDayReply: postDayReply,
    likeDayComment: likeDayComment,
    likeDayReply: likeDayReply,
    validateEmail: validateEmail,
    validatePassword: validatePassword,
    validateUsername: validateUsername,
    validateCommentText: validateCommentText,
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
