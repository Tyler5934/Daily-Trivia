(function () {
  "use strict";

  const BANK_URL = "data/question-bank.json";
  const TZ = "America/New_York";
  /** localStorage key for official daily scores (first completed play per date). */
  const HISTORY_KEY = "dailyTrivia.scoreHistory";
  /**
   * localStorage key for unfinished run drafts, keyed by question date.
   * Resume always lands on the intermission screen (never mid-timer).
   */
  const RUN_STATE_KEY = "dailyTrivia.runState";
  /** Extra points when every answer in a category is found. */
  const PERFECT_CATEGORY_BONUS = 2;

  /** Active day's questions after bank load (or empty until ready). */
  let QUESTIONS = [];
  /** Calendar date of the set in play (may be earlier than today on fallback). */
  let ACTIVE_DATE = "";
  /** True when ACTIVE_DATE is not today's NY date. */
  let USED_FALLBACK_DATE = false;
  /** Full loaded bank (kept for calendar + returning to today). */
  let BANK = null;
  /** True when the player chose a specific archive/calendar date (no fallback). */
  let ARCHIVE_MODE = false;
  /** Visible month in the archive calendar: { year, monthIndex 0-11 }. */
  let calendarView = null;
  /** Visible month in the Stats date picker calendar. */
  let historyCalView = null;
  /** Stats window: 7 | 30 | 365 (days ending today, NY). */
  let historyRangeDays = 7;
  /**
   * Stats embedded leaderboard always uses today’s NY date.
   * Prior days’ boards live on High Scores; this tracks the calendar
   * month anchor only (not a selectable board day).
   */
  let historyLeaderboardDate = null;
  /** ISO date selected on the High Scores page (defaults to today, NY). */
  let todayScoresDate = null;
  /** Visible month in the High Scores date picker calendar. */
  let todayScoresCalView = null;
  /** Monotonic token so stale leaderboard fetches don’t paint over newer ones. */
  let historyLeaderboardRequestId = 0;
  let todayScoresLeaderboardRequestId = 0;
  /** Last High Scores board paint, so dropdown toggles can redraw without refetching. */
  let todayScoresLeaderboardPaint = null;
  let resultsPlaceRequestId = 0;
  let todayScoresCommentsRequestId = 0;
  let resultsCommentsRequestId = 0;
  /** Expanded "all comments" state per surface (high-scores | results). */
  const commentsExpanded = {
    "high-scores": false,
    results: false,
  };
  /**
   * Per-comment reply threads start collapsed. Keys are comment ids,
   * grouped by surface (high-scores | results).
   */
  const commentsRepliesExpanded = {
    "high-scores": {},
    results: {},
  };
  /** High Scores dropdown open state keyed by date + profileId. */
  const highScoresAnswersExpanded = {};
  /** In-flight reply composer target: { surface, commentId } or null. */
  let commentsReplyTarget = null;
  /**
   * When set, the results screen is showing a saved Stats run for this
   * YYYY-MM-DD (not a just-finished live play).
   */
  let viewingHistoryDate = null;

  const CATEGORY_EMOJI = {
    History: "📜",
    Geography: "🌍",
    "Science & Nature": "🔬",
    Sports: "🏈",
    Entertainment: "🎬",
    "Arts & Literature": "📚",
    "General Knowledge": "💡",
  };

  /** Calendar YYYY-MM-DD in America/New_York for an instant (default: now). */
  function nyCalendarDate(date) {
    const d = date instanceof Date ? date : new Date();
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(d);
    const year = parts.find((p) => p.type === "year").value;
    const month = parts.find((p) => p.type === "month").value;
    const day = parts.find((p) => p.type === "day").value;
    return year + "-" + month + "-" + day;
  }

  /**
   * Pick the day's set: exact date match, else most recent earlier date,
   * else the latest available set. Never returns null if days is non-empty.
   */
  function pickDaySet(days, targetDate) {
    if (!Array.isArray(days) || days.length === 0) {
      return null;
    }

    const sorted = days
      .slice()
      .filter((d) => d && typeof d.date === "string" && Array.isArray(d.questions))
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    if (sorted.length === 0) return null;

    const exact = sorted.find((d) => d.date === targetDate);
    if (exact) {
      return { day: exact, fallback: false };
    }

    let earlier = null;
    for (let i = 0; i < sorted.length; i += 1) {
      if (sorted[i].date < targetDate) {
        earlier = sorted[i];
      } else {
        break;
      }
    }

    if (earlier) {
      return { day: earlier, fallback: true };
    }

    // Target is before every entry; use the earliest (latest available for that case
    // is still "something playable"; prefer latest overall when nothing is earlier).
    const latest = sorted[sorted.length - 1];
    return { day: latest, fallback: latest.date !== targetDate };
  }

  function formatDisplayDate(isoDate) {
    const [y, m, d] = isoDate.split("-").map(Number);
    const utc = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    return new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
    }).format(utc);
  }

  /** Readable question date for share text, e.g. "December 13, 2026". */
  function formatShareDate(isoDate) {
    const [y, m, d] = String(isoDate || "").split("-").map(Number);
    if (!y || !m || !d) return String(isoDate || "");
    const utc = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    return new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      month: "long",
      day: "numeric",
      year: "numeric",
    }).format(utc);
  }

  /** Normalize for case / punctuation / accent-insensitive matching. */
  function normalizeAnswer(value) {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    const aLen = a.length;
    const bLen = b.length;
    if (aLen === 0) return bLen;
    if (bLen === 0) return aLen;

    let prev = new Array(bLen + 1);
    let curr = new Array(bLen + 1);
    for (let j = 0; j <= bLen; j += 1) {
      prev[j] = j;
    }

    for (let i = 1; i <= aLen; i += 1) {
      curr[0] = i;
      const aChar = a.charCodeAt(i - 1);
      for (let j = 1; j <= bLen; j += 1) {
        const cost = aChar === b.charCodeAt(j - 1) ? 0 : 1;
        curr[j] = Math.min(
          prev[j] + 1,
          curr[j - 1] + 1,
          prev[j - 1] + cost
        );
      }
      const swap = prev;
      prev = curr;
      curr = swap;
    }
    return prev[bLen];
  }

  /** Length-scaled edit-distance tolerance; no fuzzy for short strings. */
  function maxFuzzyDistance(length) {
    if (length <= 3) return 0;
    if (length <= 5) return 1;
    return Math.floor(length / 4);
  }

  function buildMatchIndex(answers) {
    const exact = new Map();
    const candidates = [];
    answers.forEach((entry, index) => {
      const keys = [entry.canonical, ...(entry.aliases || [])];
      keys.forEach((key) => {
        const normalized = normalizeAnswer(key);
        if (!normalized) return;
        if (!exact.has(normalized)) {
          exact.set(normalized, index);
        }
        candidates.push({ normalized, index, length: normalized.length });
      });
    });
    return { exact, candidates };
  }

  /**
   * Resolve typed input to an answer index.
   * Exact matches win; otherwise the unique closest fuzzy match within tolerance.
   * Ambiguous ties across different answers are rejected.
   */
  function resolveAnswer(normalized, matchIndex) {
    if (!normalized) return undefined;

    if (matchIndex.exact.has(normalized)) {
      return matchIndex.exact.get(normalized);
    }

    const inputLen = normalized.length;
    const tolerance = maxFuzzyDistance(inputLen);
    if (tolerance <= 0) return undefined;

    let bestDistance = Infinity;
    let bestIndex = undefined;
    let ambiguous = false;

    matchIndex.candidates.forEach((candidate) => {
      const pairTolerance = Math.min(
        tolerance,
        maxFuzzyDistance(candidate.length)
      );
      if (pairTolerance <= 0) return;

      const lengthDiff = Math.abs(inputLen - candidate.length);
      if (lengthDiff > pairTolerance) return;

      const distance = levenshtein(normalized, candidate.normalized);
      if (distance > pairTolerance || distance === 0) return;

      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = candidate.index;
        ambiguous = false;
      } else if (
        distance === bestDistance &&
        candidate.index !== bestIndex
      ) {
        ambiguous = true;
      }
    });

    if (ambiguous || bestIndex === undefined) return undefined;
    return bestIndex;
  }

  const els = {
    startScreen: document.getElementById("start-screen"),
    menuScreen: document.getElementById("menu-screen"),
    usernameScreen: document.getElementById("username-screen"),
    historyScreen: document.getElementById("history-screen"),
    calendarScreen: document.getElementById("calendar-screen"),
    todayScoresScreen: document.getElementById("today-scores-screen"),
    gameScreen: document.getElementById("game-screen"),
    intermissionScreen: document.getElementById("intermission-screen"),
    resultsScreen: document.getElementById("results-screen"),
    startBtn: document.getElementById("start-btn"),
    menuBtn: document.getElementById("menu-btn"),
    menuBackBtn: document.getElementById("menu-back-btn"),
    historyBtn: document.getElementById("history-btn"),
    calendarBtn: document.getElementById("calendar-btn"),
    todayHighScoresBtn: document.getElementById("today-high-scores-btn"),
    todayScoresBackBtn: document.getElementById("today-scores-back-btn"),
    todayScoresMenuTopBtn: document.getElementById("today-scores-menu-top-btn"),
    todayScoresLeaderboardTitle: document.getElementById(
      "today-scores-leaderboard-title"
    ),
    todayScoresLeaderboardDate: document.getElementById(
      "today-scores-leaderboard-date"
    ),
    todayScoresLeaderboardBody: document.getElementById(
      "today-scores-leaderboard-body"
    ),
    todayScoresComments: document.getElementById("today-scores-comments"),
    todayScoresCommentsDate: document.getElementById(
      "today-scores-comments-date"
    ),
    todayScoresCommentsBody: document.getElementById(
      "today-scores-comments-body"
    ),
    resultsComments: document.getElementById("results-comments"),
    resultsCommentsDate: document.getElementById("results-comments-date"),
    resultsCommentsBody: document.getElementById("results-comments-body"),
    todayScoresCalPrev: document.getElementById("today-scores-cal-prev"),
    todayScoresCalNext: document.getElementById("today-scores-cal-next"),
    todayScoresCalMonth: document.getElementById("today-scores-cal-month"),
    todayScoresCalGrid: document.getElementById("today-scores-cal-grid"),
    historyBackBtn: document.getElementById("history-back-btn"),
    calendarBackBtn: document.getElementById("calendar-back-btn"),
    historyRange: document.getElementById("history-range"),
    historyStats: document.getElementById("history-stats"),
    historyEmpty: document.getElementById("history-empty"),
    historyWeek: document.getElementById("history-week"),
    historyWeekTitle: document.getElementById("history-week-title"),
    historyWeekHint: document.getElementById("history-week-hint"),
    historyBars: document.getElementById("history-bars"),
    historyWeekEmpty: document.getElementById("history-week-empty"),
    historyLeaderboard: document.getElementById("history-leaderboard"),
    historyLeaderboardHeading: document.getElementById(
      "history-leaderboard-heading"
    ),
    historyLeaderboardHint: document.getElementById("history-leaderboard-hint"),
    historyLeaderboardBody: document.getElementById("history-leaderboard-body"),
    historyPicker: document.getElementById("history-picker"),
    histCalPrev: document.getElementById("hist-cal-prev"),
    histCalNext: document.getElementById("hist-cal-next"),
    histCalMonth: document.getElementById("hist-cal-month"),
    histCalGrid: document.getElementById("hist-cal-grid"),
    calPrev: document.getElementById("cal-prev"),
    calNext: document.getElementById("cal-next"),
    calMonth: document.getElementById("cal-month"),
    calGrid: document.getElementById("cal-grid"),
    skipBtn: document.getElementById("skip-btn"),
    submitBtn: document.getElementById("submit-btn"),
    endRunBtn: document.getElementById("end-run-btn"),
    endRunConfirm: document.getElementById("end-run-confirm"),
    endRunConfirmBtn: document.getElementById("end-run-confirm-btn"),
    endRunCancelBtn: document.getElementById("end-run-cancel-btn"),
    nextQuestionBtn: document.getElementById("next-question-btn"),
    intermissionMenuBtn: document.getElementById("intermission-menu-btn"),
    intermissionLead: document.getElementById("intermission-lead"),
    intermissionMeta: document.getElementById("intermission-meta"),
    replayBtn: document.getElementById("replay-btn"),
    resultsHistoryBackBtn: document.getElementById("results-history-back-btn"),
    resultsHistoryTopBtn: document.getElementById("results-history-top-btn"),
    resultsHistoryNote: document.getElementById("results-history-note"),
    resultsMenuBtn: document.getElementById("results-menu-btn"),
    resultsMenuTopBtn: document.getElementById("results-menu-top-btn"),
    resultsHeading: document.getElementById("results-heading"),
    historyMenuTopBtn: document.getElementById("history-menu-top-btn"),
    calendarMenuTopBtn: document.getElementById("calendar-menu-top-btn"),
    signInMenuTopBtn: document.getElementById("sign-in-menu-top-btn"),
    createAccountMenuTopBtn: document.getElementById(
      "create-account-menu-top-btn"
    ),
    forgotMenuTopBtn: document.getElementById("forgot-menu-top-btn"),
    copySummaryBtn: document.getElementById("copy-summary-btn"),
    answerForm: document.getElementById("answer-form"),
    answerInput: document.getElementById("answer-input"),
    feedback: document.getElementById("feedback"),
    category: document.getElementById("category"),
    prompt: document.getElementById("prompt"),
    progress: document.getElementById("progress"),
    timerValue: document.getElementById("timer-value"),
    timer: document.getElementById("timer"),
    liveScore: document.getElementById("live-score"),
    foundList: document.getElementById("found-list"),
    foundEmpty: document.getElementById("found-empty"),
    wrong: document.getElementById("wrong"),
    wrongList: document.getElementById("wrong-list"),
    finalScore: document.getElementById("final-score"),
    finalPlace: document.getElementById("final-place"),
    cloudSaveStatus: document.getElementById("cloud-save-status"),
    finalSub: document.getElementById("final-sub"),
    scoreSummary: document.getElementById("score-summary"),
    summaryTitleLine: document.getElementById("summary-title-line"),
    summaryScoreLine: document.getElementById("summary-score-line"),
    summaryEmojiLine: document.getElementById("summary-emoji-line"),
    categoryResults: document.getElementById("category-results"),
    liveRegion: document.getElementById("live-region"),
    dailyDate: document.getElementById("daily-date"),
    loadError: document.getElementById("load-error"),
    accountPanel: document.getElementById("account-panel"),
    accountSignedOut: document.getElementById("account-signed-out"),
    accountSignedIn: document.getElementById("account-signed-in"),
    accountLoading: document.getElementById("account-loading"),
    accountUnconfigured: document.getElementById("account-unconfigured"),
    accountUsername: document.getElementById("account-username"),
    accountStatusNote: document.getElementById("account-status-note"),
    verifyEmailNote: document.getElementById("verify-email-note"),
    resendVerifyBtn: document.getElementById("resend-verify-btn"),
    openSignInBtn: document.getElementById("open-sign-in-btn"),
    openCreateAccountBtn: document.getElementById("open-create-account-btn"),
    signOutBtn: document.getElementById("sign-out-btn"),
    signInScreen: document.getElementById("sign-in-screen"),
    createAccountScreen: document.getElementById("create-account-screen"),
    forgotPasswordScreen: document.getElementById("forgot-password-screen"),
    signInForm: document.getElementById("sign-in-form"),
    signInEmail: document.getElementById("sign-in-email"),
    signInPassword: document.getElementById("sign-in-password"),
    signInError: document.getElementById("sign-in-error"),
    signInSubmitBtn: document.getElementById("sign-in-submit-btn"),
    openForgotBtn: document.getElementById("open-forgot-btn"),
    signInBackBtn: document.getElementById("sign-in-back-btn"),
    createAccountForm: document.getElementById("create-account-form"),
    createEmail: document.getElementById("create-email"),
    createPassword: document.getElementById("create-password"),
    createAccountError: document.getElementById("create-account-error"),
    createAccountSubmitBtn: document.getElementById("create-account-submit-btn"),
    createAccountBackBtn: document.getElementById("create-account-back-btn"),
    forgotForm: document.getElementById("forgot-form"),
    forgotEmail: document.getElementById("forgot-email"),
    forgotError: document.getElementById("forgot-error"),
    forgotSuccess: document.getElementById("forgot-success"),
    forgotSubmitBtn: document.getElementById("forgot-submit-btn"),
    forgotBackBtn: document.getElementById("forgot-back-btn"),
    usernameForm: document.getElementById("username-form"),
    usernameInput: document.getElementById("username-input"),
    usernameError: document.getElementById("username-error"),
    usernameSubmitBtn: document.getElementById("username-submit-btn"),
    usernameCancelBtn: document.getElementById("username-cancel-btn"),
  };

  const state = {
    index: 0,
    totalScore: 0,
    results: [],
    found: new Set(),
    /** Normalized wrong guesses → first typed display text (current question). */
    wrongAnswers: new Map(),
    matchIndex: null,
    question: null,
    remaining: 30,
    timerId: null,
    locked: false,
    shareText: "",
    ready: false,
    /** True while a question is on screen and the timer may run. */
    questionActive: false,
    /** True while an unfinished run exists (paused at intermission or mid-question). */
    runInProgress: false,
  };

  function announce(message) {
    els.liveRegion.textContent = message;
  }

  function showScreen(name) {
    els.startScreen.hidden = name !== "start";
    els.menuScreen.hidden = name !== "menu";
    if (els.signInScreen) els.signInScreen.hidden = name !== "sign-in";
    if (els.createAccountScreen) {
      els.createAccountScreen.hidden = name !== "create-account";
    }
    if (els.forgotPasswordScreen) {
      els.forgotPasswordScreen.hidden = name !== "forgot";
    }
    if (els.usernameScreen) {
      els.usernameScreen.hidden = name !== "username";
    }
    els.historyScreen.hidden = name !== "history";
    els.calendarScreen.hidden = name !== "calendar";
    if (els.todayScoresScreen) {
      els.todayScoresScreen.hidden = name !== "today-scores";
    }
    els.gameScreen.hidden = name !== "game";
    if (els.intermissionScreen) {
      els.intermissionScreen.hidden = name !== "intermission";
    }
    els.resultsScreen.hidden = name !== "results";
    document.body.classList.toggle(
      "is-play-screen",
      name === "game" || name === "intermission"
    );
    if (name !== "game") {
      hideEndRunConfirm();
    }
  }

  /** True when the player has an official completion for today’s NY date. */
  function hasCompletedToday() {
    const today = nyCalendarDate();
    const history = getEffectiveHistory();
    if (history && history[today]) return true;
    // Local write can land before a signed-in remote cache refreshes.
    const local = readLocalHistory();
    return !!(local && local[today]);
  }

  /** Always show the menu item; leaderboard is viewable before play. */
  function updateTodayHighScoresVisibility() {
    if (!els.todayHighScoresBtn) return;
    els.todayHighScoresBtn.hidden = false;
  }

  function prefersMobileKeyboard() {
    try {
      if (window.matchMedia("(pointer: coarse)").matches) return true;
      if (window.matchMedia("(hover: none)").matches) return true;
      if (window.matchMedia("(max-width: 520px)").matches) return true;
    } catch (err) {
      /* ignore */
    }
    return "ontouchstart" in window;
  }

  /**
   * Focus the answer field. On phones, keep the OSK open across submits.
   * Desktop keeps the existing focus-on-question / clear-input behavior.
   */
  function focusAnswerInput() {
    if (!els.answerInput || els.answerInput.disabled) return;
    const focusNow = function () {
      try {
        els.answerInput.focus({ preventScroll: true });
      } catch (err) {
        els.answerInput.focus();
      }
    };
    focusNow();
    window.requestAnimationFrame(focusNow);
  }

  function syncVisualViewport() {
    const root = document.documentElement;
    const vv = window.visualViewport;
    if (!vv) {
      root.style.setProperty("--vv-height", window.innerHeight + "px");
      root.style.setProperty("--vv-keyboard-inset", "0px");
      root.style.setProperty("--vv-offset-top", "0px");
      document.body.classList.remove("keyboard-open");
      return;
    }
    const keyboardInset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    root.style.setProperty("--vv-height", vv.height + "px");
    root.style.setProperty("--vv-offset-top", vv.offsetTop + "px");
    root.style.setProperty("--vv-keyboard-inset", keyboardInset + "px");
    // Toggle compact play layout while the OSK is up. Category hides;
    // prompt still wraps in full (scrolls inside the sticky dock if tall).
    document.body.classList.toggle("keyboard-open", keyboardInset > 120);
  }

  function readAllRunStates() {
    try {
      const raw = window.localStorage.getItem(RUN_STATE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return {};
      }
      return parsed;
    } catch (err) {
      console.warn("Could not read run state:", err);
      return {};
    }
  }

  function writeAllRunStates(map) {
    try {
      window.localStorage.setItem(RUN_STATE_KEY, JSON.stringify(map));
      return true;
    } catch (err) {
      console.warn("Could not save run state:", err);
      return false;
    }
  }

  function readRunState(dateIso) {
    if (!dateIso) return null;
    const all = readAllRunStates();
    const entry = all[dateIso];
    if (!entry || typeof entry !== "object") return null;
    if (!Array.isArray(entry.results)) return null;
    if (typeof entry.index !== "number" || entry.index < 0) return null;
    return entry;
  }

  function clearRunState(dateIso) {
    if (!dateIso) return;
    const all = readAllRunStates();
    if (!all[dateIso]) return;
    delete all[dateIso];
    writeAllRunStates(all);
  }

  /**
   * Persist a paused/unfinished run for ACTIVE_DATE.
   * Resume always opens the intermission for state.index (next question).
   * Mid-question progress is not restored: leaving during a question returns
   * you to that question's intermission with prior results only.
   *
   * Date rollover: drafts are keyed by question date, not "today". A stale
   * unfinished run from a previous day stays in storage and is resumed when
   * that date is selected again (Previous Days / archive start). If that
   * date already has an official completed score, the draft is discarded.
   */
  function persistRunState() {
    if (!ACTIVE_DATE || !state.runInProgress) return;
    if (state.index >= QUESTIONS.length) {
      clearRunState(ACTIVE_DATE);
      return;
    }
    const all = readAllRunStates();
    all[ACTIVE_DATE] = {
      date: ACTIVE_DATE,
      index: state.index,
      totalScore: state.totalScore,
      results: state.results.slice(),
      archiveMode: !!ARCHIVE_MODE,
      updatedAt: Date.now(),
    };
    writeAllRunStates(all);
  }

  function discardStaleRunIfCompleted(dateIso) {
    if (!dateIso) return;
    const history = getEffectiveHistory();
    const local = readLocalHistory();
    if ((history && history[dateIso]) || (local && local[dateIso])) {
      clearRunState(dateIso);
    }
  }

  function hasResumableRun(dateIso) {
    discardStaleRunIfCompleted(dateIso);
    const draft = readRunState(dateIso);
    if (!draft) return false;
    if (!QUESTIONS.length) return false;
    if (draft.index < 0 || draft.index >= QUESTIONS.length) return false;
    // Completed questions must match the next-question index.
    if (draft.results.length !== draft.index) return false;
    return true;
  }

  function hideEndRunConfirm() {
    if (els.endRunConfirm) els.endRunConfirm.hidden = true;
    if (els.endRunBtn) els.endRunBtn.hidden = false;
  }

  function showEndRunConfirm() {
    if (els.endRunConfirm) els.endRunConfirm.hidden = false;
    if (els.endRunBtn) els.endRunBtn.hidden = true;
  }

  function readLocalHistory() {
    try {
      const raw = window.localStorage.getItem(HISTORY_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return {};
      }
      return parsed;
    } catch (err) {
      console.warn("Could not read score history:", err);
      return {};
    }
  }

  /** Back-compat alias used by tests and older helpers. */
  function readHistory() {
    return getEffectiveHistory();
  }

  function writeHistory(map) {
    try {
      window.localStorage.setItem(HISTORY_KEY, JSON.stringify(map));
      return true;
    } catch (err) {
      console.warn("Could not save score history:", err);
      return false;
    }
  }

  function getAccount() {
    return window.DailyTriviaAccount || null;
  }

  function isSignedInWithProfile() {
    const account = getAccount();
    if (!account || !account.configured) return false;
    const snap = account.getState();
    return snap && snap.status === "signed_in" && !!snap.profileId;
  }

  /**
   * True when a category has real answer lists (not merely empty [] shells).
   * Empty found/missed/wrong arrays must not block merging richer local details.
   */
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

  /**
   * Copy answer lists (and prompt) from a richer category onto a score row
   * without changing the official score/total.
   */
  function mergeCategoryDetails(baseCat, richCat) {
    if (!baseCat) return baseCat;
    if (!richCat || !categoryHasAnswerDetails(richCat)) return baseCat;
    return {
      category: baseCat.category,
      score: baseCat.score,
      total: baseCat.total,
      prompt: richCat.prompt || baseCat.prompt || "",
      found: Array.isArray(richCat.found) ? richCat.found.slice() : [],
      missed: Array.isArray(richCat.missed) ? richCat.missed.slice() : [],
      wrong: Array.isArray(richCat.wrong) ? richCat.wrong.slice() : [],
    };
  }

  function categoryScoresMatch(a, b) {
    if (!a || !b) return false;
    return (
      String(a.category || "") === String(b.category || "") &&
      (Number(a.score) || 0) === (Number(b.score) || 0) &&
      (Number(a.total) || 0) === (Number(b.total) || 0)
    );
  }

  /**
   * Prefer primary totals/dates; fill missing answer details from secondary
   * (typically localStorage) so signed-in cloud history does not drop them.
   * Only borrow details for categories whose score/total match, so a later
   * replay cannot overwrite the official Stats breakdown.
   */
  function mergeHistoryMaps(primary, secondary) {
    const out = {};
    const primaryMap = primary && typeof primary === "object" ? primary : {};
    const secondaryMap =
      secondary && typeof secondary === "object" ? secondary : {};

    Object.keys(primaryMap).forEach(function (iso) {
      out[iso] = primaryMap[iso];
    });

    Object.keys(secondaryMap).forEach(function (iso) {
      const secondaryEntry = secondaryMap[iso];
      if (!secondaryEntry) return;
      const primaryEntry = out[iso];
      if (!primaryEntry) {
        out[iso] = secondaryEntry;
        return;
      }
      if (!entryHasAnswerDetails(secondaryEntry)) {
        if (!primaryEntry.shareText && secondaryEntry.shareText) {
          out[iso] = Object.assign({}, primaryEntry, {
            shareText: secondaryEntry.shareText,
          });
        }
        return;
      }

      // Different daily totals means a different run (e.g. a replay).
      if (
        (Number(primaryEntry.totalScore) || 0) !==
        (Number(secondaryEntry.totalScore) || 0)
      ) {
        return;
      }

      const richByCategory = {};
      (secondaryEntry.categories || []).forEach(function (cat) {
        if (cat && cat.category) richByCategory[cat.category] = cat;
      });

      let changed = false;
      const mergedCategories = (primaryEntry.categories || []).map(function (
        cat
      ) {
        if (categoryHasAnswerDetails(cat)) return cat;
        const rich = richByCategory[cat.category];
        if (!rich || !categoryHasAnswerDetails(rich)) return cat;
        if (!categoryScoresMatch(cat, rich)) return cat;
        changed = true;
        return mergeCategoryDetails(cat, rich);
      });

      if (!changed) {
        if (!primaryEntry.shareText && secondaryEntry.shareText) {
          out[iso] = Object.assign({}, primaryEntry, {
            shareText: secondaryEntry.shareText,
          });
        }
        return;
      }

      out[iso] = Object.assign({}, primaryEntry, {
        categories: mergedCategories,
        shareText: primaryEntry.shareText || secondaryEntry.shareText || "",
      });
    });

    return out;
  }

  /** Official scores + answer lists from a detailed run of the same totals. */
  function buildEnrichedOfficialEntry(official, detailed) {
    if (!official || !detailed) return null;
    if (!entryHasAnswerDetails(detailed)) return null;
    if (!officialScoresAlign(official, detailed)) return null;
    const richByCategory = {};
    (detailed.categories || []).forEach(function (cat) {
      if (cat && cat.category) richByCategory[cat.category] = cat;
    });
    return {
      date: official.date,
      totalScore: official.totalScore,
      shareText: official.shareText || detailed.shareText || "",
      categories: (official.categories || []).map(function (cat) {
        return mergeCategoryDetails(cat, richByCategory[cat.category]);
      }),
    };
  }

  /** True when two saved runs look like the same official score (not a replay). */
  function officialScoresAlign(a, b) {
    if (!a || !b) return false;
    if ((Number(a.totalScore) || 0) !== (Number(b.totalScore) || 0)) {
      return false;
    }
    const aCats = Array.isArray(a.categories) ? a.categories : [];
    const bCats = Array.isArray(b.categories) ? b.categories : [];
    if (aCats.length !== bCats.length) return false;
    for (let i = 0; i < aCats.length; i += 1) {
      const left = aCats[i] || {};
      const right = bCats[i] || {};
      if (String(left.category || "") !== String(right.category || "")) {
        return false;
      }
      if ((Number(left.score) || 0) !== (Number(right.score) || 0)) {
        return false;
      }
      if ((Number(left.total) || 0) !== (Number(right.total) || 0)) {
        return false;
      }
    }
    return true;
  }

  function remoteScoreForDate(dateIso) {
    const account = getAccount();
    if (!account || !account.configured || !isSignedInWithProfile()) {
      return null;
    }
    const remote = account.getHistoryMap();
    if (!remote || !remote[dateIso]) return null;
    return remote[dateIso];
  }

  function hasOfficialScoreForDate(dateIso) {
    if (!dateIso) return false;
    const local = readLocalHistory();
    if (local && local[dateIso]) return true;
    return !!remoteScoreForDate(dateIso);
  }

  /**
   * When signed in, history/calendar read from the account cache, merged with
   * any richer local answer details for the same dates. When signed out, use
   * localStorage only.
   */
  function getEffectiveHistory() {
    const account = getAccount();
    if (account && account.configured) {
      const remote = account.getHistoryMap();
      if (remote) {
        return mergeHistoryMaps(remote, readLocalHistory());
      }
    }
    return readLocalHistory();
  }

  function buildScoreEntry() {
    // Persist full per-question details locally and (when signed in) on the
    // private cloud score doc so Stats can reopen the live results breakdown.
    const categories = state.results.map((result) => ({
      category: result.category,
      score: result.score,
      total: result.total,
      prompt: result.prompt || "",
      found: Array.isArray(result.found) ? result.found.slice() : [],
      missed: Array.isArray(result.missed) ? result.missed.slice() : [],
      wrong: Array.isArray(result.wrong) ? result.wrong.slice() : [],
    }));
    return {
      date: ACTIVE_DATE,
      totalScore: state.totalScore,
      categories: categories,
      shareText:
        state.shareText ||
        buildShareText(ACTIVE_DATE, state.totalScore, state.results),
    };
  }

  /**
   * Resolve a saved Stats entry for a date (already detail-merged via
   * getEffectiveHistory).
   */
  function resolveHistoryEntry(iso) {
    const effective = getEffectiveHistory();
    return effective && effective[iso] ? effective[iso] : null;
  }

  function categoryResultsFromEntry(entry) {
    if (!entry || !Array.isArray(entry.categories)) return [];
    return entry.categories.map(function (cat) {
      const hasDetails = categoryHasAnswerDetails(cat);
      return {
        category: cat.category,
        prompt: cat.prompt || "",
        score: Number(cat.score) || 0,
        total: Number(cat.total) || 0,
        found: hasDetails && Array.isArray(cat.found) ? cat.found.slice() : null,
        missed:
          hasDetails && Array.isArray(cat.missed) ? cat.missed.slice() : null,
        wrong: hasDetails && Array.isArray(cat.wrong) ? cat.wrong.slice() : [],
      };
    });
  }

  function setResultsHistoryNote(message) {
    if (!els.resultsHistoryNote) return;
    if (!message) {
      els.resultsHistoryNote.hidden = true;
      els.resultsHistoryNote.textContent = "";
      return;
    }
    els.resultsHistoryNote.hidden = false;
    els.resultsHistoryNote.textContent = message;
  }

  function setResultsChrome(options) {
    const fromHistory = !!(options && options.fromHistory);
    if (els.replayBtn) els.replayBtn.hidden = fromHistory;
    if (els.resultsHistoryBackBtn) {
      els.resultsHistoryBackBtn.hidden = !fromHistory;
    }
    if (els.resultsHistoryTopBtn) {
      els.resultsHistoryTopBtn.hidden = !fromHistory;
    }
    if (!fromHistory) {
      setResultsHistoryNote("");
      if (els.resultsHeading) els.resultsHeading.textContent = "Daily Score";
    }
  }

  function setCloudSaveStatus(message, kind) {
    if (!els.cloudSaveStatus) return;
    if (!message) {
      els.cloudSaveStatus.hidden = true;
      els.cloudSaveStatus.textContent = "";
      els.cloudSaveStatus.className = "cloud-save-status";
      return;
    }
    els.cloudSaveStatus.hidden = false;
    els.cloudSaveStatus.textContent = message;
    els.cloudSaveStatus.className =
      "cloud-save-status" + (kind ? " cloud-save-status--" + kind : "");
  }

  function formatOrdinal(n) {
    const num = Math.trunc(Number(n));
    if (!Number.isFinite(num) || num < 1) return String(n);
    const abs = Math.abs(num) % 100;
    const rem = abs % 10;
    let suffix = "th";
    if (abs < 11 || abs > 13) {
      if (rem === 1) suffix = "st";
      else if (rem === 2) suffix = "nd";
      else if (rem === 3) suffix = "rd";
    }
    return String(num) + suffix;
  }

  function hideResultsPlace() {
    if (!els.finalPlace) return;
    els.finalPlace.hidden = true;
    els.finalPlace.textContent = "";
  }

  function setResultsPlace(rank, total) {
    if (!els.finalPlace) return;
    const safeRank = Math.trunc(Number(rank));
    const safeTotal = Math.trunc(Number(total));
    if (
      !Number.isFinite(safeRank) ||
      !Number.isFinite(safeTotal) ||
      safeRank < 1 ||
      safeTotal < 1
    ) {
      hideResultsPlace();
      return;
    }
    const playersLabel = safeTotal === 1 ? "Player" : "Players";
    els.finalPlace.textContent =
      "Place: " +
      formatOrdinal(safeRank) +
      " of " +
      safeTotal +
      " " +
      playersLabel +
      " So Far";
    els.finalPlace.hidden = false;
  }

  /**
   * Signed-in place among that day's public leaderboard so far.
   * Quiet on failure or when unsigned / unavailable: leave the line hidden.
   */
  async function refreshResultsPlace() {
    hideResultsPlace();
    if (!ACTIVE_DATE || !isSignedInWithProfile()) return;

    const requestId = ++resultsPlaceRequestId;
    const account = getAccount();
    if (!account || typeof account.getDailyLeaderboard !== "function") return;

    let result;
    try {
      result = await account.getDailyLeaderboard(ACTIVE_DATE);
    } catch (err) {
      console.warn("Results place fetch failed:", err);
      return;
    }
    if (requestId !== resultsPlaceRequestId) return;
    if (!result || !result.ok || !result.place) return;
    setResultsPlace(result.place.rank, result.place.total);
  }

  function applyCloudSaveResult(result, localFallbackMessage) {
    if (!result) return;
    if (result.saved) {
      if (result.leaderboardSaved === false) {
        setCloudSaveStatus(
          "Score saved to your account, but the public leaderboard didn’t update. Try refreshing later.",
          "warn"
        );
        if (result.leaderboardError) {
          console.error(
            "Leaderboard save failed after score save:",
            result.leaderboardError.code || result.leaderboardError,
            result.leaderboardError
          );
        }
      } else {
        setCloudSaveStatus("Score saved to your account.", "ok");
        refreshResultsPlace();
      }
      return;
    }
    if (result.reason === "already-exists") {
      setCloudSaveStatus(
        "Your official score for this day was already saved.",
        "ok"
      );
      refreshResultsPlace();
      return;
    }
    if (result.reason === "error") {
      const code = result.code || (result.error && result.error.code) || "";
      console.error(
        "Cloud score save failed:",
        code || result.error,
        result.error
      );
      setCloudSaveStatus(
        "Couldn’t save your score to the cloud" +
          (code ? " (" + code + ")" : "") +
          ". " +
          localFallbackMessage,
        "bad"
      );
      return;
    }
    setCloudSaveStatus("", null);
  }

  /**
   * Persist the first completed play for ACTIVE_DATE only.
   * Replays and later runs leave the official score untouched (local and cloud).
   * Cloud failures are surfaced on the results screen (not silent).
   */
  function saveOfficialScoreIfFirst() {
    if (!ACTIVE_DATE) return false;
    const entry = buildScoreEntry();
    setCloudSaveStatus("", null);

    const local = readLocalHistory();
    const localExisting = local[ACTIVE_DATE] || null;
    const remoteExisting = remoteScoreForDate(ACTIVE_DATE);
    let wroteLocal = false;

    // Replay (or any later finish): do not replace official totals. If the
    // official score is missing answer details and this run matches those
    // totals, enrich local/cloud details only (repair lean score docs).
    if (localExisting || remoteExisting) {
      const official = remoteExisting || localExisting;
      const account = getAccount();

      if (
        official &&
        !entryHasAnswerDetails(official) &&
        entryHasAnswerDetails(entry)
      ) {
        const enriched = buildEnrichedOfficialEntry(official, entry);
        if (enriched && entryHasAnswerDetails(enriched)) {
          local[ACTIVE_DATE] = enriched;
          writeHistory(local);
          if (account && account.configured && isSignedInWithProfile()) {
            if (typeof account.enrichScoreDetails === "function") {
              setCloudSaveStatus("Saving answer details to your account…", null);
              account
                .enrichScoreDetails(enriched)
                .then(function (result) {
                  if (result && result.enriched) {
                    setCloudSaveStatus(
                      "Answer details saved to your account.",
                      "ok"
                    );
                    refreshResultsPlace();
                    return;
                  }
                  if (result && result.reason === "already-has-details") {
                    setCloudSaveStatus(
                      "Your official score for this day was already saved.",
                      "ok"
                    );
                    refreshResultsPlace();
                    return;
                  }
                  setCloudSaveStatus(
                    "Your official score for this day was already saved.",
                    "ok"
                  );
                  refreshResultsPlace();
                })
                .catch(function (err) {
                  console.error(
                    "Cloud detail enrichment failed:",
                    (err && err.code) || err,
                    err
                  );
                  setCloudSaveStatus(
                    "Your official score for this day was already saved.",
                    "ok"
                  );
                  refreshResultsPlace();
                });
              return true;
            }
          }
          return true;
        }
      }

      if (
        localExisting &&
        entryHasAnswerDetails(localExisting) &&
        remoteExisting &&
        !entryHasAnswerDetails(remoteExisting) &&
        account &&
        account.configured &&
        isSignedInWithProfile() &&
        typeof account.enrichScoreDetails === "function" &&
        officialScoresAlign(remoteExisting, localExisting)
      ) {
        const enriched = buildEnrichedOfficialEntry(
          remoteExisting,
          localExisting
        );
        if (enriched) {
          account.enrichScoreDetails(enriched).catch(function (err) {
            console.error(
              "Cloud detail enrichment failed:",
              (err && err.code) || err,
              err
            );
          });
        }
      }

      if (account && account.configured && isSignedInWithProfile()) {
        if (remoteExisting) {
          // Keep a local copy of rich cloud details for Stats offline/merge.
          if (
            entryHasAnswerDetails(remoteExisting) &&
            !entryHasAnswerDetails(localExisting)
          ) {
            local[ACTIVE_DATE] = remoteExisting;
            writeHistory(local);
          }
          setCloudSaveStatus(
            "Your official score for this day was already saved.",
            "ok"
          );
          refreshResultsPlace();
        } else if (localExisting) {
          // Official run is local-only so far; sync that first play, never this replay.
          setCloudSaveStatus("Saving score to your account…", null);
          account
            .saveScoreIfFirst(localExisting)
            .then(function (result) {
              applyCloudSaveResult(
                result,
                "Your first score is still saved in this browser."
              );
            })
            .catch(function (err) {
              console.error(
                "Cloud score save failed:",
                (err && err.code) || err,
                err
              );
              setCloudSaveStatus(
                "Couldn’t save your score to the cloud. Your first score is still saved in this browser.",
                "bad"
              );
            });
        }
      }
      return false;
    }

    // True first completion for this date.
    local[ACTIVE_DATE] = entry;
    wroteLocal = writeHistory(local);

    const account = getAccount();
    if (account && account.configured && isSignedInWithProfile()) {
      setCloudSaveStatus("Saving score to your account…", null);
      account
        .saveScoreIfFirst(entry)
        .then(function (result) {
          applyCloudSaveResult(
            result,
            "It’s still saved in this browser."
          );
        })
        .catch(function (err) {
          console.error(
            "Cloud score save failed:",
            (err && err.code) || err,
            err
          );
          setCloudSaveStatus(
            "Couldn’t save your score to the cloud. It’s still saved in this browser.",
            "bad"
          );
        });
    }

    return wroteLocal;
  }

  function setFormError(el, message) {
    if (!el) return;
    if (!message) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.textContent = message;
  }

  function setUsernameError(message) {
    setFormError(els.usernameError, message);
  }

  function updateAccountPanel(snap) {
    if (!els.accountPanel) return;

    const account = getAccount();
    els.accountPanel.hidden = false;

    const hideAll = function () {
      if (els.accountSignedOut) els.accountSignedOut.hidden = true;
      if (els.accountSignedIn) els.accountSignedIn.hidden = true;
      if (els.accountLoading) els.accountLoading.hidden = true;
      if (els.accountUnconfigured) els.accountUnconfigured.hidden = true;
    };

    hideAll();

    if (!account || !account.configured) {
      if (els.accountUnconfigured) els.accountUnconfigured.hidden = false;
      return;
    }

    const stateSnap = snap || account.getState();
    if (els.accountStatusNote) {
      els.accountStatusNote.hidden = true;
      els.accountStatusNote.textContent = "";
    }

    if (stateSnap.status === "loading") {
      if (els.accountLoading) els.accountLoading.hidden = false;
      return;
    }

    if (stateSnap.status === "signed_in" && stateSnap.username) {
      if (els.accountSignedIn) els.accountSignedIn.hidden = false;
      if (els.accountUsername) {
        els.accountUsername.textContent = stateSnap.username;
      }
      if (els.verifyEmailNote) {
        els.verifyEmailNote.hidden = !!stateSnap.emailVerified;
      }
      return;
    }

    // needs_username still counts as authenticated for the menu panel;
    // the username screen handles the next step.
    if (stateSnap.status === "needs_username") {
      if (els.accountSignedOut) els.accountSignedOut.hidden = false;
      return;
    }

    if (els.accountSignedOut) els.accountSignedOut.hidden = false;
  }

  function openSignInScreen() {
    setFormError(els.signInError, "");
    if (els.signInForm) els.signInForm.reset();
    if (els.signInSubmitBtn) els.signInSubmitBtn.disabled = false;
    showScreen("sign-in");
    announce("Sign in.");
    window.requestAnimationFrame(function () {
      if (els.signInEmail) els.signInEmail.focus();
    });
  }

  function openCreateAccountScreen() {
    setFormError(els.createAccountError, "");
    if (els.createAccountForm) els.createAccountForm.reset();
    if (els.createAccountSubmitBtn) els.createAccountSubmitBtn.disabled = false;
    showScreen("create-account");
    announce("Create account.");
    window.requestAnimationFrame(function () {
      if (els.createEmail) els.createEmail.focus();
    });
  }

  function openForgotPasswordScreen() {
    setFormError(els.forgotError, "");
    if (els.forgotSuccess) {
      els.forgotSuccess.hidden = true;
      els.forgotSuccess.textContent = "";
    }
    if (els.forgotForm) els.forgotForm.reset();
    if (els.forgotSubmitBtn) els.forgotSubmitBtn.disabled = false;
    showScreen("forgot");
    announce("Forgot password.");
    window.requestAnimationFrame(function () {
      if (els.forgotEmail) els.forgotEmail.focus();
    });
  }

  function openUsernamePicker() {
    setUsernameError("");
    if (els.usernameInput) {
      els.usernameInput.value = "";
      els.usernameInput.disabled = false;
    }
    if (els.usernameSubmitBtn) els.usernameSubmitBtn.disabled = false;
    showScreen("username");
    announce("Choose a username.");
    window.requestAnimationFrame(function () {
      if (els.usernameInput) els.usernameInput.focus();
    });
  }

  function onAccountStateChange(snap) {
    updateAccountPanel(snap);

    if (snap && snap.status === "needs_username") {
      openUsernamePicker();
      return;
    }

    if (
      snap &&
      snap.status === "signed_in" &&
      ((els.usernameScreen && !els.usernameScreen.hidden) ||
        (els.signInScreen && !els.signInScreen.hidden) ||
        (els.createAccountScreen && !els.createAccountScreen.hidden) ||
        (els.forgotPasswordScreen && !els.forgotPasswordScreen.hidden))
    ) {
      openMenu();
      announce("Signed in as " + snap.username + ".");
    }

    updateTodayHighScoresVisibility();

    if (els.historyScreen && !els.historyScreen.hidden) {
      renderHistoryScreen();
    }
    if (els.calendarScreen && !els.calendarScreen.hidden) {
      renderCalendar();
    }
    if (els.todayScoresScreen && !els.todayScoresScreen.hidden) {
      loadTodayScoresLeaderboard();
    }
    if (els.resultsScreen && !els.resultsScreen.hidden) {
      const commentsDate = viewingHistoryDate || ACTIVE_DATE;
      if (commentsDate) {
        loadDayCommentsPanel("results", commentsDate);
      }
    }
  }

  async function onSignInSubmit(event) {
    event.preventDefault();
    const account = getAccount();
    if (!account || !account.configured) return;
    setFormError(els.signInError, "");
    if (els.signInSubmitBtn) els.signInSubmitBtn.disabled = true;
    try {
      const snap = await account.signIn(
        els.signInEmail ? els.signInEmail.value : "",
        els.signInPassword ? els.signInPassword.value : ""
      );
      if (snap && snap.status === "needs_username") {
        openUsernamePicker();
      } else if (snap && snap.status === "signed_in") {
        openMenu();
        announce("Signed in as " + snap.username + ".");
      }
    } catch (err) {
      const message =
        (err && err.message) || "Could not sign in. Check your email and password.";
      setFormError(els.signInError, message);
      announce(message);
    } finally {
      if (els.signInSubmitBtn) els.signInSubmitBtn.disabled = false;
    }
  }

  async function onCreateAccountSubmit(event) {
    event.preventDefault();
    const account = getAccount();
    if (!account || !account.configured) return;
    setFormError(els.createAccountError, "");
    if (els.createAccountSubmitBtn) els.createAccountSubmitBtn.disabled = true;
    try {
      const snap = await account.createAccount(
        els.createEmail ? els.createEmail.value : "",
        els.createPassword ? els.createPassword.value : ""
      );
      if (snap && snap.status === "needs_username") {
        openUsernamePicker();
        announce("Account created. Choose a username.");
      } else if (snap && snap.status === "signed_in") {
        openMenu();
      }
    } catch (err) {
      const message =
        (err && err.message) || "Could not create the account. Try again.";
      setFormError(els.createAccountError, message);
      announce(message);
    } finally {
      if (els.createAccountSubmitBtn) els.createAccountSubmitBtn.disabled = false;
    }
  }

  async function onForgotSubmit(event) {
    event.preventDefault();
    const account = getAccount();
    if (!account || !account.configured) return;
    setFormError(els.forgotError, "");
    if (els.forgotSuccess) {
      els.forgotSuccess.hidden = true;
      els.forgotSuccess.textContent = "";
    }
    if (els.forgotSubmitBtn) els.forgotSubmitBtn.disabled = true;
    try {
      await account.sendPasswordReset(
        els.forgotEmail ? els.forgotEmail.value : ""
      );
      const ok =
        "If an account exists for that email, a reset link is on the way. Check your inbox.";
      if (els.forgotSuccess) {
        els.forgotSuccess.hidden = false;
        els.forgotSuccess.textContent = ok;
      }
      announce(ok);
    } catch (err) {
      const message =
        (err && err.message) || "Could not send a reset email. Try again.";
      setFormError(els.forgotError, message);
      announce(message);
    } finally {
      if (els.forgotSubmitBtn) els.forgotSubmitBtn.disabled = false;
    }
  }

  async function onResendVerifyClick() {
    const account = getAccount();
    if (!account || !account.configured) return;
    if (els.resendVerifyBtn) els.resendVerifyBtn.disabled = true;
    try {
      const result = await account.resendVerificationEmail();
      const message = result && result.alreadyVerified
        ? "Your email is already verified."
        : "Verification email sent. Check your inbox.";
      announce(message);
    } catch (err) {
      announce((err && err.message) || "Could not resend verification email.");
    } finally {
      if (els.resendVerifyBtn) els.resendVerifyBtn.disabled = false;
    }
  }

  async function onSignOutClick() {
    const account = getAccount();
    if (!account || !account.configured) return;
    try {
      await account.signOut();
      announce("Signed out.");
      if (els.historyScreen && !els.historyScreen.hidden) {
        renderHistoryScreen();
      }
      if (els.calendarScreen && !els.calendarScreen.hidden) {
        renderCalendar();
      }
    } catch (err) {
      console.warn("Sign-out failed:", err);
      announce("Could not sign out.");
    }
  }

  async function onUsernameSubmit(event) {
    event.preventDefault();
    const account = getAccount();
    if (!account || !account.configured) return;
    setUsernameError("");
    if (els.usernameSubmitBtn) els.usernameSubmitBtn.disabled = true;
    if (els.usernameInput) els.usernameInput.disabled = true;
    try {
      const snap = await account.claimUsername(
        els.usernameInput ? els.usernameInput.value : ""
      );
      announce("Username saved. Signed in as " + snap.username + ".");
      openMenu();
    } catch (err) {
      const message =
        (err && err.message) || "Could not save that username. Try another.";
      setUsernameError(message);
      announce(message);
      if (els.usernameInput) els.usernameInput.disabled = false;
      if (els.usernameSubmitBtn) els.usernameSubmitBtn.disabled = false;
      if (els.usernameInput) els.usernameInput.focus();
    }
  }

  async function onUsernameCancel() {
    const account = getAccount();
    if (account && account.configured) {
      try {
        await account.signOut();
      } catch (err) {
        console.warn("Sign-out during username cancel failed:", err);
      }
    }
    setUsernameError("");
    openMenu();
    announce("Signed out.");
  }

  function bindAccountUi(account) {
    if (!account) return;
    if (typeof account.setLocalHistoryReader === "function") {
      account.setLocalHistoryReader(readLocalHistory);
    }
    account.onChange(onAccountStateChange);
    updateAccountPanel(account.getState());
  }

  function bankDateSet() {
    const dates = new Set();
    if (!BANK || !Array.isArray(BANK.days)) return dates;
    BANK.days.forEach((day) => {
      if (
        day &&
        typeof day.date === "string" &&
        Array.isArray(day.questions) &&
        day.questions.length > 0
      ) {
        dates.add(day.date);
      }
    });
    return dates;
  }

  /**
   * Week-bar / selection bounds: earliest bank date → today (America/New_York).
   * Continuous range so rolling past-7 strips stay usable around sparse bank days.
   */
  function historyDateBounds() {
    const todayIso = nyCalendarDate();
    const sorted = Array.from(bankDateSet()).sort();
    if (sorted.length === 0) {
      return { min: todayIso, max: todayIso };
    }
    const earliest = sorted[0];
    const max = todayIso < earliest ? earliest : todayIso;
    return { min: earliest, max: max };
  }

  function clampHistoryDate(iso) {
    const bounds = historyDateBounds();
    if (!iso || typeof iso !== "string") return bounds.max;
    if (iso < bounds.min) return bounds.min;
    if (iso > bounds.max) return bounds.max;
    return iso;
  }

  function findExactDay(dateIso) {
    if (!BANK || !Array.isArray(BANK.days)) return null;
    return (
      BANK.days.find(
        (day) =>
          day &&
          day.date === dateIso &&
          Array.isArray(day.questions) &&
          day.questions.length > 0
      ) || null
    );
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function isoFromParts(year, monthIndex, day) {
    return year + "-" + pad2(monthIndex + 1) + "-" + pad2(day);
  }

  function parseIsoDate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return { year: y, monthIndex: m - 1, day: d };
  }

  /** Add (or subtract) whole calendar days from an ISO date; returns YYYY-MM-DD. */
  function addDaysIso(iso, delta) {
    const parts = parseIsoDate(iso);
    const utc = new Date(
      Date.UTC(parts.year, parts.monthIndex, parts.day + delta, 12, 0, 0)
    );
    return (
      utc.getUTCFullYear() +
      "-" +
      pad2(utc.getUTCMonth() + 1) +
      "-" +
      pad2(utc.getUTCDate())
    );
  }

  /** Monday of the Mon-Sun week containing iso (UTC calendar math). */
  function mondayOfWeek(iso) {
    const parts = parseIsoDate(iso);
    const utc = new Date(
      Date.UTC(parts.year, parts.monthIndex, parts.day, 12, 0, 0)
    );
    const dow = utc.getUTCDay(); // 0=Sun … 6=Sat
    const offsetToMonday = dow === 0 ? -6 : 1 - dow;
    return addDaysIso(iso, offsetToMonday);
  }

  /** Seven ISO dates Mon→Sun for the week starting on mondayIso. */
  function weekDatesFromMonday(mondayIso) {
    const days = [];
    for (let i = 0; i < 7; i += 1) {
      days.push(addDaysIso(mondayIso, i));
    }
    return days;
  }

  /** Rolling past N days ending on endIso, newest first (endIso at index 0). */
  function rollingPastDays(endIso, count) {
    const days = [];
    const n = Math.max(1, Number(count) || 1);
    for (let i = 0; i < n; i += 1) {
      days.push(addDaysIso(endIso, -i));
    }
    return days;
  }

  function formatShortDate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    const utc = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    return new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      weekday: "short",
      month: "short",
      day: "numeric",
    }).format(utc);
  }

  /** Medium date for headings, e.g. "Dec 12, 2026". */
  function formatBoardDate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    const utc = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    return new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(utc);
  }

  function listHistoryEntries(history) {
    return Object.keys(history)
      .map(function (key) {
        return history[key];
      })
      .filter(function (entry) {
        return entry && typeof entry.date === "string";
      })
      .sort(function (a, b) {
        return a.date < b.date ? 1 : a.date > b.date ? -1 : 0;
      });
  }

  /** Entries whose date is within [today-(days-1), today] inclusive. */
  function entriesInRange(entries, days, todayIso) {
    const startIso = addDaysIso(todayIso, -(days - 1));
    return entries.filter(function (entry) {
      return entry.date >= startIso && entry.date <= todayIso;
    });
  }

  function updateStartButtonLabel() {
    if (!els.startBtn) return;
    if (ACTIVE_DATE && hasResumableRun(ACTIVE_DATE)) {
      els.startBtn.textContent = "Resume Run";
      return;
    }
    const today = nyCalendarDate();
    if (ACTIVE_DATE && ACTIVE_DATE !== today) {
      els.startBtn.textContent = "Play This Day";
    } else {
      els.startBtn.textContent = "Start Today’s Run";
    }
  }

  function syncHistoryRangeButtons() {
    if (!els.historyRange) return;
    const buttons = els.historyRange.querySelectorAll(".history-range__btn");
    buttons.forEach(function (btn) {
      const days = Number(btn.getAttribute("data-range"));
      const active = days === historyRangeDays;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  function renderHistoryStats(entriesInWindow) {
    els.historyStats.innerHTML = "";
    els.historyStats.hidden = false;

    const daysPlayed = entriesInWindow.length;
    let averageLabel = "-";
    let bestLabel = "-";

    if (daysPlayed > 0) {
      const scores = entriesInWindow.map(function (entry) {
        return Number(entry.totalScore) || 0;
      });
      const best = Math.max.apply(null, scores);
      const average =
        scores.reduce(function (sum, n) {
          return sum + n;
        }, 0) / daysPlayed;
      bestLabel = String(best);
      // Always one decimal so range averages read consistently (e.g. 10.0 vs 9.2).
      averageLabel = average.toFixed(1);
    }

    [
      { label: "Days Played", value: String(daysPlayed) },
      { label: "Average", value: averageLabel },
      { label: "Best", value: bestLabel },
    ].forEach(function (stat) {
      const card = document.createElement("div");
      card.className = "history-stat";
      const value = document.createElement("p");
      value.className = "history-stat__value";
      value.textContent = stat.value;
      const label = document.createElement("p");
      label.className = "history-stat__label";
      label.textContent = stat.label;
      card.appendChild(value);
      card.appendChild(label);
      els.historyStats.appendChild(card);
    });
  }

  /** Stats leaderboard is always today’s NY calendar date. */
  function ensureHistoryLeaderboardDate(todayIso) {
    const today = todayIso || nyCalendarDate();
    historyLeaderboardDate = clampHistoryDate(today);
    return historyLeaderboardDate;
  }

  /** Point players to High Scores for prior days’ boards. */
  function announcePriorLeaderboardsOnHighScores(iso) {
    announce(
      "Previous days’ leaderboards are on High Scores" +
        (iso ? " (asked about " + formatDisplayDate(iso) + ")" : "") +
        "."
    );
  }

  function highScoresExpandKey(dateIso, profileId) {
    return String(dateIso || "") + ":" + String(profileId || "");
  }

  function appendLeaderboardPlayerRow(tbody, row, options) {
    const opts = options || {};
    const expandable = !!opts.expandable;
    const dateIso = opts.dateIso || "";
    const colspan = expandable ? 4 : 3;
    const expandKey = highScoresExpandKey(dateIso, row.profileId);
    const expanded = expandable && !!highScoresAnswersExpanded[expandKey];

    const tr = document.createElement("tr");
    tr.className = "leaderboard__row";
    if (row.isYou) tr.classList.add("leaderboard__row--you");
    if (expandable) tr.classList.add("leaderboard__row--expandable");

    const rankTd = document.createElement("td");
    rankTd.textContent = String(row.rank);
    const nameTd = document.createElement("td");
    nameTd.textContent = row.isYou
      ? row.username + " (You)"
      : row.username;
    const scoreTd = document.createElement("td");
    scoreTd.className = "leaderboard__score";
    scoreTd.textContent = String(row.score);
    tr.appendChild(rankTd);
    tr.appendChild(nameTd);
    tr.appendChild(scoreTd);

    if (expandable) {
      const toggleTd = document.createElement("td");
      toggleTd.className = "leaderboard__toggle-cell";
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "leaderboard__toggle";
      toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
      toggle.setAttribute(
        "aria-label",
        (expanded ? "Hide Answers for " : "Show Answers for ") +
          (row.username || "player")
      );
      toggle.textContent = expanded ? "Hide Answers" : "Show Answers";
      toggle.addEventListener("click", function (event) {
        event.stopPropagation();
        highScoresAnswersExpanded[expandKey] = !expanded;
        if (typeof opts.onToggle === "function") opts.onToggle();
      });
      toggleTd.appendChild(toggle);
      tr.appendChild(toggleTd);
      tr.addEventListener("click", function () {
        highScoresAnswersExpanded[expandKey] = !expanded;
        if (typeof opts.onToggle === "function") opts.onToggle();
      });
    }

    tbody.appendChild(tr);

    if (expandable && expanded) {
      const detailsTr = document.createElement("tr");
      detailsTr.className = "leaderboard__details-row";
      if (row.isYou) detailsTr.classList.add("leaderboard__row--you");
      const detailsTd = document.createElement("td");
      detailsTd.colSpan = colspan;
      detailsTd.appendChild(buildLeaderboardAnswerDetails(row));
      detailsTr.appendChild(detailsTd);
      tbody.appendChild(detailsTr);
    }
  }

  function buildLeaderboardAnswerDetails(row) {
    const wrap = document.createElement("div");
    wrap.className = "leaderboard__details";
    if (!row || !row.hasAnswers || !Array.isArray(row.answers) || !row.answers.length) {
      const note = document.createElement("p");
      note.className = "leaderboard__answers-note";
      note.textContent =
        "Answer details were not saved for this play.";
      wrap.appendChild(note);
      return wrap;
    }

    row.answers.forEach(function (block) {
      const item = document.createElement("div");
      item.className = "leaderboard__answer-block";
      const found = Array.isArray(block.found) ? block.found : [];
      const heading = document.createElement("p");
      heading.className = "leaderboard__answer-head";
      const category = block.category || "Question";
      heading.textContent =
        category +
        ": " +
        found.length +
        (found.length === 1 ? " Answer" : " Answers");
      item.appendChild(heading);
      if (block.prompt) {
        const prompt = document.createElement("p");
        prompt.className = "leaderboard__answer-prompt";
        prompt.textContent = block.prompt;
        item.appendChild(prompt);
      }
      const foundLabel = document.createElement("p");
      foundLabel.className = "leaderboard__answer-found-label";
      foundLabel.textContent = "Correct Answers Found";
      item.appendChild(foundLabel);
      if (found.length === 0) {
        const empty = document.createElement("p");
        empty.className = "leaderboard__answers-note";
        empty.textContent = "None found this round.";
        item.appendChild(empty);
      } else {
        const list = document.createElement("ul");
        list.className = "leaderboard__answer-found";
        found.forEach(function (answer) {
          const li = document.createElement("li");
          li.textContent = answer;
          list.appendChild(li);
        });
        item.appendChild(list);
      }
      wrap.appendChild(item);
    });
    return wrap;
  }

  function renderLeaderboardTable(result, options) {
    const opts = options || {};
    const wrap = document.createElement("div");
    if (!result || !result.ok) {
      const msg = document.createElement("p");
      msg.className = "leaderboard__message";
      msg.textContent =
        (result && result.message) ||
        "Couldn’t load the leaderboard. Try again in a moment.";
      wrap.appendChild(msg);
      return wrap;
    }

    if (!result.top || result.top.length === 0) {
      const msg = document.createElement("p");
      msg.className = "leaderboard__message";
      msg.textContent =
        result.message || "No scores on the board for this day yet.";
      wrap.appendChild(msg);
      return wrap;
    }

    const table = document.createElement("table");
    table.className = "leaderboard__table";
    table.setAttribute("aria-label", "Top Scores");
    const thead = document.createElement("thead");
    thead.innerHTML = opts.expandable
      ? "<tr><th scope=\"col\">Rank</th><th scope=\"col\">Username</th><th scope=\"col\">Score</th><th scope=\"col\">Answers</th></tr>"
      : "<tr><th scope=\"col\">Rank</th><th scope=\"col\">Username</th><th scope=\"col\">Score</th></tr>";
    table.appendChild(thead);
    const tbody = document.createElement("tbody");
    result.top.forEach(function (row) {
      appendLeaderboardPlayerRow(tbody, row, opts);
    });
    table.appendChild(tbody);
    wrap.appendChild(table);

    if (result.you) {
      const block = document.createElement("div");
      block.className = "leaderboard__you-block";
      const label = document.createElement("p");
      label.className = "leaderboard__you-label";
      label.textContent = "Your Rank";
      block.appendChild(label);
      const youTable = document.createElement("table");
      youTable.className = "leaderboard__table";
      youTable.setAttribute("aria-label", "Your Rank");
      const youHead = document.createElement("thead");
      if (opts.expandable) {
        youHead.innerHTML =
          "<tr><th scope=\"col\">Rank</th><th scope=\"col\">Username</th><th scope=\"col\">Score</th><th scope=\"col\">Answers</th></tr>";
        youTable.appendChild(youHead);
      }
      const youBody = document.createElement("tbody");
      appendLeaderboardPlayerRow(youBody, result.you, opts);
      youTable.appendChild(youBody);
      block.appendChild(youTable);
      wrap.appendChild(block);
    }

    return wrap;
  }

  function setLeaderboardLoading(bodyEl) {
    if (!bodyEl) return;
    bodyEl.innerHTML = "";
    const msg = document.createElement("p");
    msg.className = "leaderboard__message";
    msg.textContent = "Loading leaderboard…";
    bodyEl.appendChild(msg);
  }

  async function loadHistoryLeaderboard(dateIso) {
    if (!els.historyLeaderboardBody) return;
    const requestId = ++historyLeaderboardRequestId;
    setLeaderboardLoading(els.historyLeaderboardBody);
    const account = getAccount();
    let result;
    if (account && typeof account.getDailyLeaderboard === "function") {
      result = await account.getDailyLeaderboard(dateIso);
    } else {
      result = {
        ok: false,
        reason: "not-ready",
        date: dateIso,
        top: [],
        you: null,
        message:
          "Cloud leaderboards aren’t ready yet. The game still works with local scores.",
      };
    }
    if (requestId !== historyLeaderboardRequestId) return;
    els.historyLeaderboardBody.innerHTML = "";
    els.historyLeaderboardBody.appendChild(renderLeaderboardTable(result));
  }


  function ensureTodayScoresDate() {
    const todayIso = nyCalendarDate();
    if (!todayScoresDate || todayScoresDate > todayIso) {
      todayScoresDate = todayIso;
    } else {
      todayScoresDate = clampHistoryDate(todayScoresDate);
    }
    return todayScoresDate;
  }

  async function loadTodayScoresLeaderboard(dateIso) {
    if (!els.todayScoresLeaderboardBody) return;
    const todayIso = nyCalendarDate();
    const selected =
      dateIso && dateIso <= todayIso
        ? clampHistoryDate(dateIso)
        : ensureTodayScoresDate();
    todayScoresDate = selected;

    if (els.todayScoresLeaderboardTitle) {
      els.todayScoresLeaderboardTitle.textContent =
        formatBoardDate(selected) + " Leaderboard";
    }
    if (els.todayScoresLeaderboardDate) {
      els.todayScoresLeaderboardDate.textContent = formatShortDate(selected);
    }
    const requestId = ++todayScoresLeaderboardRequestId;
    setLeaderboardLoading(els.todayScoresLeaderboardBody);
    const account = getAccount();
    let result;
    if (account && typeof account.getDailyLeaderboard === "function") {
      result = await account.getDailyLeaderboard(selected, {
        includeAnswers: true,
      });
    } else {
      result = {
        ok: false,
        reason: "not-ready",
        date: selected,
        top: [],
        you: null,
        message:
          "Cloud leaderboards aren’t ready yet. The game still works with local scores.",
      };
    }
    if (requestId !== todayScoresLeaderboardRequestId) return;
    todayScoresLeaderboardPaint = { dateIso: selected, result: result };
    paintTodayScoresLeaderboard();
    loadDayCommentsPanel("high-scores", selected);
  }

  function paintTodayScoresLeaderboard() {
    if (!els.todayScoresLeaderboardBody || !todayScoresLeaderboardPaint) return;
    const result = todayScoresLeaderboardPaint.result;
    const dateIso = todayScoresLeaderboardPaint.dateIso;
    els.todayScoresLeaderboardBody.innerHTML = "";
    els.todayScoresLeaderboardBody.appendChild(
      renderLeaderboardTable(result, {
        expandable: true,
        dateIso: dateIso,
        onToggle: paintTodayScoresLeaderboard,
      })
    );
  }

  function commentsSurfaceEls(surface) {
    if (surface === "results") {
      return {
        root: els.resultsComments,
        dateEl: els.resultsCommentsDate,
        body: els.resultsCommentsBody,
      };
    }
    return {
      root: els.todayScoresComments,
      dateEl: els.todayScoresCommentsDate,
      body: els.todayScoresCommentsBody,
    };
  }

  function formatCommentTime(ms) {
    const value = Number(ms);
    if (!Number.isFinite(value) || value <= 0) return "";
    try {
      return new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZone: "America/New_York",
      }).format(new Date(value));
    } catch (err) {
      return "";
    }
  }

  function setCommentsBodyMessage(bodyEl, message) {
    if (!bodyEl) return;
    bodyEl.innerHTML = "";
    const p = document.createElement("p");
    p.className = "day-comments__message";
    p.textContent = message;
    bodyEl.appendChild(p);
  }

  function buildCommentNode(surface, dateIso, comment, options) {
    const opts = options || {};
    const article = document.createElement("article");
    article.className =
      "day-comments__item" + (opts.isReply ? " day-comments__item--reply" : "");
    article.dataset.commentId = comment.id;

    const meta = document.createElement("div");
    meta.className = "day-comments__meta";
    const user = document.createElement("p");
    user.className = "day-comments__user";
    user.textContent = comment.username || "Player";
    meta.appendChild(user);
    const timeLabel = formatCommentTime(comment.createdAt);
    if (timeLabel) {
      const time = document.createElement("p");
      time.className = "day-comments__time";
      time.textContent = timeLabel;
      meta.appendChild(time);
    }
    article.appendChild(meta);

    const text = document.createElement("p");
    text.className = "day-comments__text";
    text.textContent = comment.text || "";
    article.appendChild(text);

    const actions = document.createElement("div");
    actions.className = "day-comments__actions";

    const likeBtn = document.createElement("button");
    likeBtn.type = "button";
    likeBtn.className =
      "day-comments__like" + (comment.likedByMe ? " is-liked" : "");
    likeBtn.textContent =
      (comment.likedByMe ? "Liked" : "Like") +
      " · " +
      String(Number(comment.likeCount) || 0);
    likeBtn.setAttribute(
      "aria-label",
      (comment.likedByMe ? "Liked" : "Like") +
        " comment by " +
        (comment.username || "player") +
        ", " +
        String(Number(comment.likeCount) || 0) +
        " likes"
    );
    likeBtn.disabled = !!comment.likedByMe;
    likeBtn.addEventListener("click", function () {
      onLikeCommentClick(surface, dateIso, comment, opts);
    });
    actions.appendChild(likeBtn);

    if (!opts.isReply) {
      const replyBtn = document.createElement("button");
      replyBtn.type = "button";
      replyBtn.className = "day-comments__reply-toggle";
      const open =
        commentsReplyTarget &&
        commentsReplyTarget.surface === surface &&
        commentsReplyTarget.commentId === comment.id;
      replyBtn.textContent = open ? "Cancel Reply" : "Reply";
      replyBtn.addEventListener("click", function () {
        if (
          commentsReplyTarget &&
          commentsReplyTarget.surface === surface &&
          commentsReplyTarget.commentId === comment.id
        ) {
          commentsReplyTarget = null;
        } else {
          commentsReplyTarget = { surface: surface, commentId: comment.id };
        }
        renderDayCommentsPanel(surface, dateIso, opts.panelResult || null);
      });
      actions.appendChild(replyBtn);
    }

    article.appendChild(actions);

    if (
      !opts.isReply &&
      commentsReplyTarget &&
      commentsReplyTarget.surface === surface &&
      commentsReplyTarget.commentId === comment.id
    ) {
      article.appendChild(
        buildReplyCompose(surface, dateIso, comment.id, opts.panelResult)
      );
    }

    if (!opts.isReply && Array.isArray(comment.replies) && comment.replies.length) {
      const repliesOpen = !!(
        commentsRepliesExpanded[surface] &&
        commentsRepliesExpanded[surface][comment.id]
      );
      const repliesToggle = document.createElement("button");
      repliesToggle.type = "button";
      repliesToggle.className = "day-comments__replies-toggle";
      repliesToggle.setAttribute("aria-expanded", repliesOpen ? "true" : "false");
      repliesToggle.textContent = repliesOpen
        ? "Hide Replies"
        : "Show Replies (" + comment.replies.length + ")";
      repliesToggle.addEventListener("click", function () {
        if (!commentsRepliesExpanded[surface]) {
          commentsRepliesExpanded[surface] = {};
        }
        commentsRepliesExpanded[surface][comment.id] = !repliesOpen;
        renderDayCommentsPanel(surface, dateIso, opts.panelResult || null);
      });
      article.appendChild(repliesToggle);

      if (repliesOpen) {
        const repliesWrap = document.createElement("div");
        repliesWrap.className = "day-comments__replies";
        comment.replies.forEach(function (reply) {
          repliesWrap.appendChild(
            buildCommentNode(surface, dateIso, reply, {
              isReply: true,
              parentCommentId: comment.id,
              panelResult: opts.panelResult,
            })
          );
        });
        article.appendChild(repliesWrap);
      }
    }

    return article;
  }

  function buildReplyCompose(surface, dateIso, commentId, panelResult) {
    const wrap = document.createElement("div");
    wrap.className = "day-comments__reply-compose";
    if (!isSignedInWithProfile()) {
      const prompt = document.createElement("p");
      prompt.className = "day-comments__signin-prompt";
      prompt.textContent = "Sign in with an account to reply.";
      wrap.appendChild(prompt);
      return wrap;
    }

    const label = document.createElement("label");
    label.className = "day-comments__compose-label";
    label.setAttribute("for", surface + "-reply-" + commentId);
    label.textContent = "Write a Reply";
    const input = document.createElement("textarea");
    input.id = surface + "-reply-" + commentId;
    input.className = "day-comments__compose-input";
    input.rows = 3;
    input.maxLength = 400;
    input.placeholder = "Share a reply for this day";
    const actions = document.createElement("div");
    actions.className = "day-comments__compose-actions";
    const postBtn = document.createElement("button");
    postBtn.type = "button";
    postBtn.className = "btn btn--primary";
    postBtn.textContent = "Post Reply";
    const err = document.createElement("p");
    err.className = "day-comments__compose-error";
    err.hidden = true;
    postBtn.addEventListener("click", async function () {
      err.hidden = true;
      err.textContent = "";
      postBtn.disabled = true;
      const account = getAccount();
      if (!account || typeof account.postDayReply !== "function") {
        err.textContent = "Cloud comments aren’t ready yet.";
        err.hidden = false;
        postBtn.disabled = false;
        return;
      }
      const result = await account.postDayReply(dateIso, commentId, input.value);
      postBtn.disabled = false;
      if (!result || !result.ok) {
        err.textContent =
          (result && result.message) || "Couldn’t post that reply. Try again.";
        err.hidden = false;
        return;
      }
      commentsReplyTarget = null;
      if (!commentsRepliesExpanded[surface]) {
        commentsRepliesExpanded[surface] = {};
      }
      commentsRepliesExpanded[surface][commentId] = true;
      announce("Reply posted.");
      await loadDayCommentsPanel(surface, dateIso, { forceExpand: true });
    });
    actions.appendChild(postBtn);
    wrap.appendChild(label);
    wrap.appendChild(input);
    wrap.appendChild(actions);
    wrap.appendChild(err);
    return wrap;
  }

  function buildComposeBlock(surface, dateIso) {
    if (isSignedInWithProfile()) {
      const wrap = document.createElement("div");
      wrap.className = "day-comments__compose";
      const label = document.createElement("label");
      label.className = "day-comments__compose-label";
      label.setAttribute("for", surface + "-comment-input");
      label.textContent = "Add a Comment";
      const input = document.createElement("textarea");
      input.id = surface + "-comment-input";
      input.className = "day-comments__compose-input";
      input.rows = 3;
      input.maxLength = 400;
      input.placeholder = "Say something about this day’s trivia";
      const actions = document.createElement("div");
      actions.className = "day-comments__compose-actions";
      const postBtn = document.createElement("button");
      postBtn.type = "button";
      postBtn.className = "btn btn--primary";
      postBtn.textContent = "Post Comment";
      const err = document.createElement("p");
      err.className = "day-comments__compose-error";
      err.hidden = true;
      postBtn.addEventListener("click", async function () {
        err.hidden = true;
        err.textContent = "";
        postBtn.disabled = true;
        const account = getAccount();
        if (!account || typeof account.postDayComment !== "function") {
          err.textContent = "Cloud comments aren’t ready yet.";
          err.hidden = false;
          postBtn.disabled = false;
          return;
        }
        const result = await account.postDayComment(dateIso, input.value);
        postBtn.disabled = false;
        if (!result || !result.ok) {
          err.textContent =
            (result && result.message) ||
            "Couldn’t post that comment. Try again.";
          err.hidden = false;
          return;
        }
        input.value = "";
        announce("Comment posted.");
        await loadDayCommentsPanel(surface, dateIso, { forceExpand: true });
      });
      actions.appendChild(postBtn);
      wrap.appendChild(label);
      wrap.appendChild(input);
      wrap.appendChild(actions);
      wrap.appendChild(err);
      return wrap;
    }

    const prompt = document.createElement("p");
    prompt.className = "day-comments__signin-prompt";
    prompt.textContent = "Sign in with an account to leave a comment.";
    return prompt;
  }

  async function onLikeCommentClick(surface, dateIso, comment, options) {
    const opts = options || {};
    const account = getAccount();
    if (!account) return;
    let result;
    if (opts.isReply && opts.parentCommentId) {
      if (typeof account.likeDayReply !== "function") return;
      result = await account.likeDayReply(
        dateIso,
        opts.parentCommentId,
        comment.id
      );
    } else {
      if (typeof account.likeDayComment !== "function") return;
      result = await account.likeDayComment(dateIso, comment.id);
    }
    if (!result || !result.ok) {
      announce(
        (result && result.message) || "Couldn’t register that like. Try again."
      );
      return;
    }
    await loadDayCommentsPanel(surface, dateIso);
  }

  function renderDayCommentsPanel(surface, dateIso, result) {
    const parts = commentsSurfaceEls(surface);
    if (!parts.body) return;
    if (parts.dateEl) {
      parts.dateEl.textContent = formatShortDate(dateIso);
    }

    parts.body.innerHTML = "";
    if (!result) {
      setCommentsBodyMessage(parts.body, "Loading comments…");
      return;
    }

    const comments = Array.isArray(result.comments) ? result.comments : [];
    const expanded = !!commentsExpanded[surface];
    const topId = result.topCommentId || (comments[0] && comments[0].id) || null;
    let visible = comments;
    if (!expanded && comments.length > 0 && topId) {
      visible = comments.filter(function (row) {
        return row.id === topId;
      });
      if (visible.length === 0) visible = comments.slice(0, 1);
    }

    if (comments.length === 0) {
      const msg = document.createElement("p");
      msg.className = "day-comments__message";
      msg.textContent =
        result.message ||
        (result.ok
          ? "No comments for this day yet."
          : "Couldn’t load comments. Try again in a moment.");
      parts.body.appendChild(msg);
    } else {
      const thread = document.createElement("div");
      thread.className = "day-comments__thread";
      visible.forEach(function (comment) {
        thread.appendChild(
          buildCommentNode(surface, dateIso, comment, {
            panelResult: result,
          })
        );
      });
      parts.body.appendChild(thread);

      if (comments.length > 1) {
        const expandBtn = document.createElement("button");
        expandBtn.type = "button";
        expandBtn.className = "day-comments__expand";
        expandBtn.setAttribute("aria-expanded", expanded ? "true" : "false");
        expandBtn.textContent = expanded
          ? "Show Top Comment"
          : "Show All Comments (" + comments.length + ")";
        expandBtn.addEventListener("click", function () {
          commentsExpanded[surface] = !expanded;
          renderDayCommentsPanel(surface, dateIso, result);
        });
        parts.body.appendChild(expandBtn);
      }
    }

    parts.body.appendChild(buildComposeBlock(surface, dateIso));
  }

  async function loadDayCommentsPanel(surface, dateIso, options) {
    const parts = commentsSurfaceEls(surface);
    if (!parts.body || !dateIso) return;
    const opts = options || {};
    if (opts.forceExpand) commentsExpanded[surface] = true;
    if (opts.resetExpand) {
      commentsExpanded[surface] = false;
      commentsRepliesExpanded[surface] = {};
    }

    const requestId =
      surface === "results"
        ? ++resultsCommentsRequestId
        : ++todayScoresCommentsRequestId;
    renderDayCommentsPanel(surface, dateIso, null);

    const account = getAccount();
    let result;
    if (account && typeof account.getDayComments === "function") {
      result = await account.getDayComments(dateIso);
    } else {
      result = {
        ok: false,
        reason: "not-ready",
        date: dateIso,
        comments: [],
        topCommentId: null,
        message:
          "Cloud comments aren’t ready yet. Scores and play still work as usual.",
      };
    }

    if (surface === "results") {
      if (requestId !== resultsCommentsRequestId) return;
    } else if (requestId !== todayScoresCommentsRequestId) {
      return;
    }
    renderDayCommentsPanel(surface, dateIso, result);
  }

  function renderHistoryWeekBars(history) {
    const todayIso = nyCalendarDate();
    const displayDates = rollingPastDays(todayIso, 7);
    const bounds = historyDateBounds();
    ensureHistoryLeaderboardDate(todayIso);

    if (els.historyWeekTitle) {
      els.historyWeekTitle.textContent = "Past 7 Days";
    }
    if (els.historyWeekHint) {
      els.historyWeekHint.textContent = "Today first, then prior days";
    }

    els.historyBars.innerHTML = "";

    let maxScore = 0;
    let playedInWeek = 0;
    displayDates.forEach(function (iso) {
      const entry = history[iso];
      if (entry) {
        playedInWeek += 1;
        maxScore = Math.max(maxScore, Number(entry.totalScore) || 0);
      }
    });
    const barMax = Math.max(maxScore, 1);

    displayDates.forEach(function (iso) {
      const entry = history[iso];
      const score = entry ? Number(entry.totalScore) || 0 : null;
      const selectable = iso >= bounds.min && iso <= bounds.max;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "history-bar";
      if (iso === todayIso) btn.classList.add("history-bar--today");
      if (score === null) btn.classList.add("history-bar--empty");
      if (iso === todayIso) btn.classList.add("history-bar--selected");
      btn.disabled = !selectable;
      if (!selectable) btn.classList.add("history-bar--empty");

      const label = document.createElement("div");
      label.className = "history-bar__label";
      const dateEl = document.createElement("span");
      dateEl.className = "history-bar__date";
      dateEl.textContent = formatShortDate(iso);
      const scoreEl = document.createElement("span");
      scoreEl.className = "history-bar__score";
      scoreEl.textContent = score === null ? "-" : String(score) + " pts";
      label.appendChild(dateEl);
      label.appendChild(scoreEl);

      const track = document.createElement("div");
      track.className = "history-bar__track";
      track.setAttribute("role", "presentation");
      const fill = document.createElement("div");
      fill.className = "history-bar__fill";
      const pct = score === null ? 0 : Math.round((score / barMax) * 100);
      fill.style.width = pct + "%";
      track.appendChild(fill);

      btn.appendChild(label);
      btn.appendChild(track);
      btn.setAttribute("role", "listitem");
      let unavailableReason = ", unavailable";
      if (iso > bounds.max) unavailableReason = ", future date";
      else if (iso < bounds.min) unavailableReason = ", before question bank";
      const played = score !== null;
      btn.setAttribute(
        "aria-label",
        formatDisplayDate(iso) +
          (played ? ", " + score + " points" : ", not played") +
          (iso === todayIso ? ", today’s leaderboard" : "") +
          (selectable
            ? played
              ? ", open saved results"
              : ", previous boards on High Scores"
            : unavailableReason)
      );
      btn.setAttribute("aria-pressed", iso === todayIso ? "true" : "false");
      if (selectable) {
        btn.addEventListener("click", function () {
          if (played) {
            openHistoricalResults(iso);
          } else {
            announcePriorLeaderboardsOnHighScores(iso);
          }
        });
      }
      els.historyBars.appendChild(btn);
    });

    els.historyWeekEmpty.hidden = playedInWeek > 0;
    els.historyBars.hidden = false;
  }

  function ensureHistoryCalView() {
    if (historyCalView) return;
    const anchor = historyLeaderboardDate || nyCalendarDate();
    const parts = parseIsoDate(anchor);
    historyCalView = { year: parts.year, monthIndex: parts.monthIndex };
  }

  function shiftHistoryCalMonth(delta) {
    ensureHistoryCalView();
    let year = historyCalView.year;
    let monthIndex = historyCalView.monthIndex + delta;
    while (monthIndex < 0) {
      monthIndex += 12;
      year -= 1;
    }
    while (monthIndex > 11) {
      monthIndex -= 12;
      year += 1;
    }
    historyCalView = { year: year, monthIndex: monthIndex };
    renderHistoryCalendar(readHistory());
  }

  function selectHistoryWeek(iso) {
    announcePriorLeaderboardsOnHighScores(iso);
  }

  function renderHistoryCalendar(history) {
    if (!els.histCalGrid || !els.histCalMonth) return;
    ensureHistoryCalView();
    const year = historyCalView.year;
    const monthIndex = historyCalView.monthIndex;
    const todayIso = nyCalendarDate();
    const available = bankDateSet();
    const weekSet = new Set(rollingPastDays(todayIso, 7));

    const monthLabel = new Intl.DateTimeFormat("en-US", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(year, monthIndex, 1, 12, 0, 0)));
    els.histCalMonth.textContent = monthLabel;

    const firstDow = new Date(Date.UTC(year, monthIndex, 1, 12, 0, 0)).getUTCDay();
    const daysInMonth = new Date(
      Date.UTC(year, monthIndex + 1, 0, 12, 0, 0)
    ).getUTCDate();
    const prevMonthDays = new Date(
      Date.UTC(year, monthIndex, 0, 12, 0, 0)
    ).getUTCDate();

    els.histCalGrid.innerHTML = "";

    function appendHistCell(options) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cal-day";
      if (options.muted) btn.classList.add("cal-day--muted");
      if (options.disabled) btn.classList.add("cal-day--disabled");
      if (options.available) btn.classList.add("cal-day--available");
      if (options.played) btn.classList.add("cal-day--played");
      if (options.inWeek) btn.classList.add("cal-day--in-week");
      if (options.lbSelected) btn.classList.add("cal-day--lb-selected");
      if (options.today) btn.classList.add("cal-day--today");
      btn.disabled = !!options.disabled;

      const num = document.createElement("span");
      num.className = "cal-day__num";
      num.textContent = String(options.day);
      btn.appendChild(num);

      if (options.scoreLabel) {
        const score = document.createElement("span");
        score.className = "cal-day__score";
        score.textContent = options.scoreLabel;
        btn.appendChild(score);
      }

      if (options.iso) {
        btn.dataset.date = options.iso;
        btn.setAttribute(
          "aria-label",
          options.ariaLabel || formatDisplayDate(options.iso)
        );
        if (options.inWeek) {
          btn.setAttribute("aria-current", "true");
        }
      } else {
        btn.setAttribute("aria-hidden", "true");
        btn.tabIndex = -1;
      }

      if (options.onClick) {
        btn.addEventListener("click", options.onClick);
      }

      els.histCalGrid.appendChild(btn);
    }

    for (let i = 0; i < firstDow; i += 1) {
      const day = prevMonthDays - firstDow + 1 + i;
      appendHistCell({ day: day, muted: true, disabled: true });
    }

    for (let day = 1; day <= daysInMonth; day += 1) {
      const iso = isoFromParts(year, monthIndex, day);
      const hasSet = available.has(iso);
      const isFuture = iso > todayIso;
      const isToday = iso === todayIso;
      const playedEntry = history[iso];
      const inWeek = weekSet.has(iso);
      const lbSelected = isToday;
      const selectable = hasSet && !isFuture;

      let scoreLabel = "";
      let ariaLabel = formatDisplayDate(iso);
      if (playedEntry) {
        scoreLabel = String(playedEntry.totalScore);
        ariaLabel += ", scored " + playedEntry.totalScore;
      } else if (selectable) {
        ariaLabel += ", unplayed";
      }
      if (inWeek) {
        ariaLabel += ", in past 7 days";
      }
      if (lbSelected) {
        ariaLabel += ", today’s leaderboard";
      }
      if (selectable) {
        ariaLabel += playedEntry
          ? ", open saved results"
          : ", previous boards on High Scores";
      } else if (isFuture) {
        ariaLabel += ", future date";
      } else {
        ariaLabel += ", no question set";
      }

      appendHistCell({
        day: day,
        iso: iso,
        today: isToday,
        disabled: !selectable,
        available: selectable && !playedEntry,
        played: !!playedEntry && selectable,
        inWeek: inWeek,
        lbSelected: lbSelected,
        scoreLabel: playedEntry && selectable ? scoreLabel : "",
        ariaLabel: ariaLabel,
        onClick: selectable
          ? function () {
              if (playedEntry) {
                openHistoricalResults(iso);
              } else {
                selectHistoryWeek(iso);
              }
            }
          : null,
      });
    }

    const filled = firstDow + daysInMonth;
    const trailing = (7 - (filled % 7)) % 7;
    for (let i = 1; i <= trailing; i += 1) {
      appendHistCell({ day: i, muted: true, disabled: true });
    }
  }

  function renderHistoryScreen() {
    const history = readHistory();
    const allEntries = listHistoryEntries(history);
    const todayIso = nyCalendarDate();

    syncHistoryRangeButtons();

    // Always show week bars, calendar, and leaderboard so public boards stay
    // reachable even before the player has a personal score history.
    els.historyWeek.hidden = false;
    if (els.historyPicker) els.historyPicker.hidden = false;
    if (els.historyLeaderboard) els.historyLeaderboard.hidden = false;

    if (allEntries.length === 0) {
      els.historyEmpty.hidden = false;
      els.historyStats.hidden = true;
      els.historyStats.innerHTML = "";
    } else {
      els.historyEmpty.hidden = true;
      const ranged = entriesInRange(allEntries, historyRangeDays, todayIso);
      renderHistoryStats(ranged);
    }

    renderHistoryWeekBars(history);
    renderHistoryCalendar(history);

    const lbDate = ensureHistoryLeaderboardDate(todayIso);

    if (els.historyLeaderboardHeading) {
      els.historyLeaderboardHeading.textContent = "Today’s Leaderboard";
    }
    if (els.historyLeaderboardHint) {
      els.historyLeaderboardHint.textContent =
        "Top scores for " +
        formatDisplayDate(lbDate) +
        ". Tap a played day above to open your saved results. Previous days’ boards are on High Scores. First completed play per player counts.";
    }
    loadHistoryLeaderboard(lbDate);
  }

  function ensureTodayScoresCalView() {
    if (todayScoresCalView) return;
    const anchor = ensureTodayScoresDate();
    const parts = parseIsoDate(anchor);
    todayScoresCalView = { year: parts.year, monthIndex: parts.monthIndex };
  }

  function shiftTodayScoresCalMonth(delta) {
    ensureTodayScoresCalView();
    let year = todayScoresCalView.year;
    let monthIndex = todayScoresCalView.monthIndex + delta;
    while (monthIndex < 0) {
      monthIndex += 12;
      year -= 1;
    }
    while (monthIndex > 11) {
      monthIndex -= 12;
      year += 1;
    }
    todayScoresCalView = { year: year, monthIndex: monthIndex };
    renderTodayScoresCalendar();
  }

  function selectTodayScoresDate(iso) {
    const todayIso = nyCalendarDate();
    if (!iso || iso > todayIso) return;
    const clamped = clampHistoryDate(iso);
    todayScoresDate = clamped;
    const parts = parseIsoDate(clamped);
    todayScoresCalView = { year: parts.year, monthIndex: parts.monthIndex };
    commentsExpanded["high-scores"] = false;
    commentsRepliesExpanded["high-scores"] = {};
    commentsReplyTarget = null;
    renderTodayScoresCalendar();
    loadTodayScoresLeaderboard(clamped);
    announce("Leaderboard for " + formatDisplayDate(clamped) + ".");
  }

  function renderTodayScoresCalendar() {
    if (!els.todayScoresCalGrid || !els.todayScoresCalMonth) return;
    ensureTodayScoresCalView();
    const year = todayScoresCalView.year;
    const monthIndex = todayScoresCalView.monthIndex;
    const todayIso = nyCalendarDate();
    const available = bankDateSet();
    const selected = ensureTodayScoresDate();

    const monthLabel = new Intl.DateTimeFormat("en-US", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(year, monthIndex, 1, 12, 0, 0)));
    els.todayScoresCalMonth.textContent = monthLabel;

    const firstDow = new Date(Date.UTC(year, monthIndex, 1, 12, 0, 0)).getUTCDay();
    const daysInMonth = new Date(
      Date.UTC(year, monthIndex + 1, 0, 12, 0, 0)
    ).getUTCDate();
    const prevMonthDays = new Date(
      Date.UTC(year, monthIndex, 0, 12, 0, 0)
    ).getUTCDate();

    els.todayScoresCalGrid.innerHTML = "";

    function appendCell(options) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cal-day";
      if (options.muted) btn.classList.add("cal-day--muted");
      if (options.disabled) btn.classList.add("cal-day--disabled");
      if (options.available) btn.classList.add("cal-day--available");
      if (options.selected) btn.classList.add("cal-day--lb-selected");
      if (options.selected) btn.classList.add("cal-day--in-week");
      if (options.today) btn.classList.add("cal-day--today");
      btn.disabled = !!options.disabled;

      const num = document.createElement("span");
      num.className = "cal-day__num";
      num.textContent = String(options.day);
      btn.appendChild(num);

      if (options.iso) {
        btn.dataset.date = options.iso;
        btn.setAttribute(
          "aria-label",
          options.ariaLabel || formatDisplayDate(options.iso)
        );
        if (options.selected) {
          btn.setAttribute("aria-current", "true");
        }
      } else {
        btn.setAttribute("aria-hidden", "true");
        btn.tabIndex = -1;
      }

      if (options.onClick) {
        btn.addEventListener("click", options.onClick);
      }

      els.todayScoresCalGrid.appendChild(btn);
    }

    for (let i = 0; i < firstDow; i += 1) {
      const day = prevMonthDays - firstDow + 1 + i;
      appendCell({ day: day, muted: true, disabled: true });
    }

    for (let day = 1; day <= daysInMonth; day += 1) {
      const iso = isoFromParts(year, monthIndex, day);
      const hasSet = available.has(iso);
      const isFuture = iso > todayIso;
      const isToday = iso === todayIso;
      const isSelected = iso === selected;
      const selectable = hasSet && !isFuture;

      let ariaLabel = formatDisplayDate(iso);
      if (selectable) {
        ariaLabel += isSelected
          ? ", selected leaderboard"
          : ", view leaderboard";
      } else if (isFuture) {
        ariaLabel += ", future date";
      } else {
        ariaLabel += ", no question set";
      }

      appendCell({
        day: day,
        iso: iso,
        today: isToday,
        disabled: !selectable,
        available: selectable && !isSelected,
        selected: isSelected,
        ariaLabel: ariaLabel,
        onClick: selectable
          ? function () {
              selectTodayScoresDate(iso);
            }
          : null,
      });
    }

    const filled = firstDow + daysInMonth;
    const trailing = (7 - (filled % 7)) % 7;
    for (let i = 1; i <= trailing; i += 1) {
      appendCell({ day: i, muted: true, disabled: true });
    }
  }

  function ensureCalendarView() {
    if (calendarView) return;
    const today = parseIsoDate(nyCalendarDate());
    calendarView = { year: today.year, monthIndex: today.monthIndex };
  }

  function shiftCalendarMonth(delta) {
    ensureCalendarView();
    let year = calendarView.year;
    let monthIndex = calendarView.monthIndex + delta;
    while (monthIndex < 0) {
      monthIndex += 12;
      year -= 1;
    }
    while (monthIndex > 11) {
      monthIndex -= 12;
      year += 1;
    }
    calendarView = { year: year, monthIndex: monthIndex };
    renderCalendar();
  }

  function renderCalendar() {
    ensureCalendarView();
    const year = calendarView.year;
    const monthIndex = calendarView.monthIndex;
    const todayIso = nyCalendarDate();
    const available = bankDateSet();
    const history = readHistory();

    const monthLabel = new Intl.DateTimeFormat("en-US", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(year, monthIndex, 1, 12, 0, 0)));
    els.calMonth.textContent = monthLabel;

    const firstDow = new Date(Date.UTC(year, monthIndex, 1, 12, 0, 0)).getUTCDay();
    const daysInMonth = new Date(
      Date.UTC(year, monthIndex + 1, 0, 12, 0, 0)
    ).getUTCDate();
    const prevMonthDays = new Date(
      Date.UTC(year, monthIndex, 0, 12, 0, 0)
    ).getUTCDate();

    els.calGrid.innerHTML = "";

    function appendCell(options) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cal-day";
      if (options.muted) btn.classList.add("cal-day--muted");
      if (options.disabled) btn.classList.add("cal-day--disabled");
      if (options.available) btn.classList.add("cal-day--available");
      if (options.played) btn.classList.add("cal-day--played");
      if (options.today) btn.classList.add("cal-day--today");
      btn.disabled = !!options.disabled;

      const num = document.createElement("span");
      num.className = "cal-day__num";
      num.textContent = String(options.day);
      btn.appendChild(num);

      if (options.scoreLabel) {
        const score = document.createElement("span");
        score.className = "cal-day__score";
        score.textContent = options.scoreLabel;
        btn.appendChild(score);
      }

      if (options.iso) {
        btn.dataset.date = options.iso;
        btn.setAttribute(
          "aria-label",
          options.ariaLabel || formatDisplayDate(options.iso)
        );
      } else {
        btn.setAttribute("aria-hidden", "true");
        btn.tabIndex = -1;
      }

      if (options.onClick) {
        btn.addEventListener("click", options.onClick);
      }

      els.calGrid.appendChild(btn);
    }

    for (let i = 0; i < firstDow; i += 1) {
      const day = prevMonthDays - firstDow + 1 + i;
      appendCell({ day: day, muted: true, disabled: true });
    }

    for (let day = 1; day <= daysInMonth; day += 1) {
      const iso = isoFromParts(year, monthIndex, day);
      const hasSet = available.has(iso);
      const isFuture = iso > todayIso;
      const isToday = iso === todayIso;
      const playedEntry = history[iso];
      const playable = hasSet && !isFuture;

      let scoreLabel = "";
      let ariaLabel = formatDisplayDate(iso);
      if (playedEntry) {
        scoreLabel = String(playedEntry.totalScore) + " pts";
        ariaLabel += ", scored " + playedEntry.totalScore;
      } else if (playable) {
        scoreLabel = "Play";
        ariaLabel += ", available to play";
      } else if (isFuture && hasSet) {
        ariaLabel += ", locked until that day";
      } else {
        ariaLabel += ", no question set";
      }

      appendCell({
        day: day,
        iso: iso,
        today: isToday,
        disabled: !playable,
        available: playable && !playedEntry,
        played: playable && !!playedEntry,
        scoreLabel: playable ? scoreLabel : "",
        ariaLabel: ariaLabel,
        onClick: playable
          ? function () {
              selectArchiveDate(iso);
            }
          : null,
      });
    }

    const filled = firstDow + daysInMonth;
    const trailing = (7 - (filled % 7)) % 7;
    for (let i = 1; i <= trailing; i += 1) {
      appendCell({ day: i, muted: true, disabled: true });
    }
  }

  function openMenu() {
    clearTimer();
    state.questionActive = false;
    viewingHistoryDate = null;
    setResultsChrome({ fromHistory: false });
    updateAccountPanel();
    updateTodayHighScoresVisibility();
    updateStartButtonLabel();
    showScreen("menu");
    announce("Main Menu.");
  }

  function openHistory() {
    viewingHistoryDate = null;
    setResultsChrome({ fromHistory: false });
    renderHistoryScreen();
    showScreen("history");
    announce("Stats.");
  }

  function openCalendar() {
    ensureCalendarView();
    renderCalendar();
    showScreen("calendar");
    announce("Previous Days calendar.");
  }

  function openTodayHighScores() {
    todayScoresDate = nyCalendarDate();
    const parts = parseIsoDate(todayScoresDate);
    todayScoresCalView = { year: parts.year, monthIndex: parts.monthIndex };
    commentsExpanded["high-scores"] = false;
    commentsRepliesExpanded["high-scores"] = {};
    commentsReplyTarget = null;
    renderTodayScoresCalendar();
    loadTodayScoresLeaderboard(todayScoresDate);
    showScreen("today-scores");
    announce("High Scores.");
  }

  function returnToStart() {
    if (!BANK) {
      showScreen("start");
      return;
    }
    ARCHIVE_MODE = false;
    const target = targetDateFromQuery();
    applyDaySelection(BANK, target);
    showScreen("start");
    announce("Back to Start.");
  }

  function selectArchiveDate(dateIso) {
    const day = findExactDay(dateIso);
    if (!day) {
      announce("No question set for that date.");
      return;
    }
    QUESTIONS = day.questions;
    ACTIVE_DATE = day.date;
    USED_FALLBACK_DATE = false;
    ARCHIVE_MODE = true;
    state.ready = true;
    els.startBtn.disabled = false;
    els.startBtn.hidden = false;
    if (els.loadError) {
      els.loadError.hidden = true;
      els.loadError.textContent = "";
    }
    showLoadedDate(nyCalendarDate());
    updateStartButtonLabel();
    showScreen("start");
    announce("Ready to play " + formatDisplayDate(dateIso) + ".");
  }

  function clearTimer() {
    if (state.timerId !== null) {
      window.clearInterval(state.timerId);
      state.timerId = null;
    }
  }

  function updateTimerDisplay() {
    els.timerValue.textContent = String(state.remaining);
    els.timer.classList.remove("timer--warn", "timer--danger");
    if (state.remaining <= 5) {
      els.timer.classList.add("timer--danger");
    } else if (state.remaining <= 10) {
      els.timer.classList.add("timer--warn");
    }
  }

  function updateLiveScore() {
    els.liveScore.innerHTML =
      'Score: <strong id="live-score-value">' +
      state.totalScore +
      "</strong> · Found this round: <strong>" +
      state.found.size +
      "</strong>";
  }

  function renderFound() {
    const foundIndexes = Array.from(state.found).sort((a, b) => a - b);
    els.foundList.innerHTML = "";
    if (foundIndexes.length === 0) {
      els.foundEmpty.hidden = false;
      return;
    }
    els.foundEmpty.hidden = true;
    foundIndexes.forEach((answerIndex) => {
      const li = document.createElement("li");
      li.className = "found__item";
      li.textContent = state.question.answers[answerIndex].canonical;
      els.foundList.appendChild(li);
    });
  }

  function renderWrong() {
    els.wrongList.innerHTML = "";
    if (state.wrongAnswers.size === 0) {
      els.wrong.hidden = true;
      return;
    }
    els.wrong.hidden = false;
    state.wrongAnswers.forEach((display) => {
      const li = document.createElement("li");
      li.className = "wrong__item";
      li.textContent = display;
      els.wrongList.appendChild(li);
    });
  }

  function clearAnswerInput() {
    els.answerInput.value = "";
    // Keep focus (and the on-screen keyboard on phones) after submit/wrong.
    focusAnswerInput();
  }

  function setFeedback(message, kind) {
    els.feedback.textContent = message;
    els.feedback.className = "feedback";
    if (kind) {
      els.feedback.classList.add("feedback--" + kind);
    }
  }

  function startTimer() {
    clearTimer();
    // 30s total per question; do not restart on correct answers.
    state.remaining = state.question.timeLimit || 30;
    updateTimerDisplay();
    state.timerId = window.setInterval(() => {
      state.remaining -= 1;
      updateTimerDisplay();
      if (state.remaining <= 0) {
        clearTimer();
        announce("Time's up.");
        finishQuestion("time");
      }
    }, 1000);
  }

  function loadQuestion() {
    state.question = QUESTIONS[state.index];
    state.found = new Set();
    state.wrongAnswers = new Map();
    state.matchIndex = buildMatchIndex(state.question.answers);
    state.locked = false;
    state.questionActive = true;
    state.runInProgress = true;
    hideEndRunConfirm();

    els.category.textContent = state.question.category;
    els.prompt.textContent = state.question.prompt;
    els.progress.textContent =
      "Question " + (state.index + 1) + " of " + QUESTIONS.length;
    els.answerInput.value = "";
    els.answerInput.removeAttribute("aria-invalid");
    els.answerInput.disabled = false;
    els.skipBtn.disabled = false;
    if (els.submitBtn) els.submitBtn.disabled = false;
    setFeedback("", null);
    renderFound();
    renderWrong();
    updateLiveScore();
    // Timer starts only while the question is actively shown.
    startTimer();
    // Persist a checkpoint so a mid-question close resumes at this intermission.
    persistRunState();

    // Phones: open the OSK immediately. Desktop: same focus as before.
    focusAnswerInput();

    announce(
      state.question.category +
        ". " +
        state.question.prompt +
        " " +
        (state.question.timeLimit || 30) +
        " seconds."
    );
  }

  function updateIntermissionCopy() {
    const nextNum = state.index + 1;
    const total = QUESTIONS.length;
    if (els.intermissionMeta) {
      els.intermissionMeta.textContent =
        "Up Next: Question " +
        nextNum +
        " of " +
        total +
        " · Score: " +
        state.totalScore;
    }
    if (els.intermissionLead) {
      if (state.index === 0) {
        els.intermissionLead.textContent =
          "Your progress is saved on this device. Start when you’re ready.";
      } else {
        els.intermissionLead.textContent =
          "Your progress is saved on this device.";
      }
    }
  }

  function showIntermission() {
    clearTimer();
    state.questionActive = false;
    state.locked = true;
    state.runInProgress = true;
    hideEndRunConfirm();
    persistRunState();
    updateIntermissionCopy();
    updateStartButtonLabel();
    showScreen("intermission");
    if (els.nextQuestionBtn) {
      window.requestAnimationFrame(function () {
        els.nextQuestionBtn.focus();
      });
    }
    announce(
      "Intermission. Question " +
        (state.index + 1) +
        " of " +
        QUESTIONS.length +
        " is next."
    );
  }

  function beginNextQuestion() {
    if (!QUESTIONS.length || state.index >= QUESTIONS.length) {
      showResults();
      return;
    }
    showScreen("game");
    loadQuestion();
  }

  /**
   * Pad remaining questions as unanswered (score 0) so End Run uses the same
   * save path as a normal finish.
   */
  function padUnansweredResults() {
    while (state.results.length < QUESTIONS.length) {
      const qIndex = state.results.length;
      const question = QUESTIONS[qIndex];
      if (!question) break;
      const missed = (question.answers || []).map(function (answer) {
        return answer.canonical;
      });
      state.results.push({
        category: question.category,
        prompt: question.prompt,
        score: 0,
        total: question.answers.length,
        found: [],
        missed: missed,
        wrong: [],
        reason: "ended",
      });
    }
    state.index = QUESTIONS.length;
  }

  /**
   * When ending mid-question, keep that question's found / missed / wrong
   * guesses in the saved results (score for answers found so far).
   */
  function captureOpenQuestionOnEndRun() {
    if (!state.question || state.index >= QUESTIONS.length) return;
    if (state.results.length !== state.index) return;

    const foundIndexes = Array.from(state.found).sort(function (a, b) {
      return a - b;
    });
    const found = foundIndexes.map(function (i) {
      return state.question.answers[i].canonical;
    });
    const answerTotal = state.question.answers.length;
    const missed = state.question.answers
      .map(function (answer, index) {
        return { answer: answer, index: index };
      })
      .filter(function (item) {
        return !state.found.has(item.index);
      })
      .map(function (item) {
        return item.answer.canonical;
      });
    const wrong = Array.from(state.wrongAnswers.values());
    const isPerfect = found.length === answerTotal && answerTotal > 0;
    const bonus = isPerfect ? PERFECT_CATEGORY_BONUS : 0;

    state.results.push({
      category: state.question.category,
      prompt: state.question.prompt,
      score: found.length + bonus,
      total: answerTotal,
      found: found,
      missed: missed,
      wrong: wrong,
      reason: "ended",
    });
  }

  function endRunNow() {
    if (!state.runInProgress) return;
    clearTimer();
    state.questionActive = false;
    state.locked = true;
    hideEndRunConfirm();
    // Drop a result that finished but has not advanced yet (timer/UI delay).
    if (state.results.length > state.index) {
      state.results = state.results.slice(0, state.index);
    }
    // Keep progress on the open question (including wrong guesses typed).
    captureOpenQuestionOnEndRun();
    state.totalScore = state.results.reduce(function (sum, result) {
      return sum + (Number(result.score) || 0);
    }, 0);
    padUnansweredResults();
    showResults();
  }

  function submitAnswer(raw) {
    if (state.locked) return;

    const trimmed = String(raw || "").trim();
    const normalized = normalizeAnswer(trimmed);
    if (!normalized) {
      setFeedback("Type an answer first.", "bad");
      return;
    }

    const answerIndex = resolveAnswer(normalized, state.matchIndex);
    if (answerIndex === undefined) {
      els.answerInput.setAttribute("aria-invalid", "true");
      if (!state.wrongAnswers.has(normalized)) {
        state.wrongAnswers.set(normalized, trimmed);
        renderWrong();
      }
      setFeedback("Not on the list. Try another!", "bad");
      announce("Incorrect.");
      clearAnswerInput();
      window.setTimeout(() => {
        els.answerInput.removeAttribute("aria-invalid");
      }, 350);
      return;
    }

    if (state.found.has(answerIndex)) {
      setFeedback("Already found. Keep going!", "bad");
      announce("Already found.");
      clearAnswerInput();
      return;
    }

    // Timer keeps running; correct answers never reset it.
    const canonical = state.question.answers[answerIndex].canonical;
    state.found.add(answerIndex);
    state.totalScore += 1;
    els.answerInput.removeAttribute("aria-invalid");
    clearAnswerInput();
    renderFound();
    updateLiveScore();

    // Full answer set found: perfect category bonus, Congrats, then intermission.
    if (state.found.size === state.question.answers.length) {
      setFeedback("Congrats! +2", "ok");
      announce("Congrats. Perfect category bonus.");
      finishQuestion("perfect");
      return;
    }

    setFeedback("Nice! +" + 1, "ok");
    announce("Correct: " + canonical + ".");
  }

  function finishQuestion(reason) {
    if (state.locked) return;
    state.locked = true;
    state.questionActive = false;
    clearTimer();
    els.answerInput.disabled = true;
    els.skipBtn.disabled = true;
    if (els.submitBtn) els.submitBtn.disabled = true;

    const foundIndexes = Array.from(state.found).sort((a, b) => a - b);
    const found = foundIndexes.map(
      (i) => state.question.answers[i].canonical
    );
    const answerTotal = state.question.answers.length;
    const missed = state.question.answers
      .map((answer, index) => ({ answer, index }))
      .filter(({ index }) => !state.found.has(index))
      .map(({ answer }) => answer.canonical);
    const wrong = Array.from(state.wrongAnswers.values());
    const isPerfect = found.length === answerTotal && answerTotal > 0;
    const bonus = isPerfect ? PERFECT_CATEGORY_BONUS : 0;
    const categoryScore = found.length + bonus;
    if (bonus > 0) {
      state.totalScore += bonus;
      updateLiveScore();
    }

    state.results.push({
      category: state.question.category,
      prompt: state.question.prompt,
      score: categoryScore,
      total: answerTotal,
      found,
      missed,
      wrong,
      reason,
    });

    const delay =
      reason === "skip" ? 200 : reason === "perfect" ? 1100 : 650;
    window.setTimeout(() => {
      state.index += 1;
      if (state.index >= QUESTIONS.length) {
        showResults();
      } else {
        // Pause between questions; timer starts only after Next Question.
        showIntermission();
      }
    }, delay);
  }

  function appendAnswerSection(parent, options) {
    const section = document.createElement("div");
    section.className = "answer-section answer-section--" + options.kind;

    const label = document.createElement("p");
    label.className = "answer-section__label";
    label.textContent = options.label;
    section.appendChild(label);

    if (!options.items || options.items.length === 0) {
      const empty = document.createElement("p");
      empty.className = "answer-section__empty";
      empty.textContent = options.emptyText;
      section.appendChild(empty);
    } else {
      const list = document.createElement("ul");
      list.className = "answer-section__list";
      options.items.forEach((item) => {
        const li = document.createElement("li");
        li.className = "answer-section__item answer-section__item--" + options.kind;
        li.textContent = item;
        list.appendChild(li);
      });
      section.appendChild(list);
    }

    parent.appendChild(section);
  }

  /**
   * Category → prompt map for a question date, using the same pickDaySet
   * selection the game uses (exact date, else most recent earlier set).
   */
  function promptsByCategoryForDate(dateIso) {
    const map = {};
    if (!BANK || !dateIso) return map;
    const picked = pickDaySet(BANK.days, dateIso);
    if (!picked || !picked.day || !Array.isArray(picked.day.questions)) {
      return map;
    }
    picked.day.questions.forEach(function (question) {
      if (
        !question ||
        typeof question.category !== "string" ||
        typeof question.prompt !== "string"
      ) {
        return;
      }
      const prompt = question.prompt.trim();
      if (!prompt) return;
      map[question.category] = prompt;
    });
    return map;
  }

  /**
   * Prefer a stored prompt on the result; otherwise look up the bank for
   * that date. Empty string means omit (older days / unresolved).
   */
  function resolveResultPrompt(result, promptMap) {
    if (result && typeof result.prompt === "string") {
      const stored = result.prompt.trim();
      if (stored) return stored;
    }
    if (
      result &&
      result.category &&
      promptMap &&
      typeof promptMap[result.category] === "string"
    ) {
      return promptMap[result.category];
    }
    return "";
  }

  /**
   * Shared copy/share summary for a completed run.
   * dateIso is the question date of that run (YYYY-MM-DD), never "today",
   * so past-day result views keep the correct date in the template:
   * Daily Trivia DATE / Daily Score: NUMBER / EMOJIS
   */
  function buildShareText(dateIso, totalScore, categoryResults) {
    const date = dateIso || ACTIVE_DATE;
    const score = totalScore != null ? totalScore : state.totalScore;
    const results = categoryResults || state.results;
    // Category emoji + count in question order, including zeros: 📜2 | 🌍0 | …
    const emojiLine = (results || [])
      .map((result) => {
        const emoji = CATEGORY_EMOJI[result.category] || "⭐";
        return emoji + result.score;
      })
      .join(" | ");

    return (
      "Daily Trivia " +
      formatShareDate(date) +
      "\n" +
      "Daily Score: " +
      score +
      "\n" +
      emojiLine
    );
  }

  /** Paint emoji/score tokens so pairs wrap as units, not mid-token. */
  function paintEmojiLine(emojiLine) {
    if (!els.summaryEmojiLine) return;
    els.summaryEmojiLine.replaceChildren();
    const raw = String(emojiLine || "").trim();
    if (!raw) return;
    const parts = raw.split(" | ");
    parts.forEach(function (part, index) {
      if (index > 0) {
        els.summaryEmojiLine.appendChild(document.createTextNode(" | "));
      }
      const token = document.createElement("span");
      token.className = "score-summary__token";
      token.textContent = part;
      els.summaryEmojiLine.appendChild(token);
    });
  }

  /** Paint the three-line share preview from a built summary string. */
  function paintShareSummary(shareText) {
    const lines = String(shareText || "").split("\n");
    if (els.summaryTitleLine) {
      els.summaryTitleLine.textContent = lines[0] || "";
    }
    if (els.summaryScoreLine) {
      els.summaryScoreLine.textContent = lines[1] || "";
    }
    paintEmojiLine(lines[2] || "");
    if (els.copySummaryBtn) {
      els.copySummaryBtn.textContent = "Copy";
      els.copySummaryBtn.classList.remove("btn--copied");
      els.copySummaryBtn.setAttribute("aria-label", "Copy Score Summary");
    }
  }

  function renderCategoryResultCards(results, options) {
    const showAnswerDetails = !(options && options.showAnswerDetails === false);
    const dateIso =
      (options && options.dateIso) || viewingHistoryDate || ACTIVE_DATE;
    const promptMap = promptsByCategoryForDate(dateIso);
    els.categoryResults.innerHTML = "";
    (results || []).forEach(function (result, i) {
      const card = document.createElement("article");
      card.className = "category-card";
      card.style.animationDelay = i * 0.05 + "s";

      const head = document.createElement("div");
      head.className = "category-card__head";

      const name = document.createElement("h3");
      name.className = "category-card__name";
      const emoji = CATEGORY_EMOJI[result.category] || "⭐";
      name.textContent = emoji + " " + result.category;

      const score = document.createElement("p");
      score.className = "category-card__score";
      score.textContent = result.score + " / " + result.total;

      head.appendChild(name);
      head.appendChild(score);
      card.appendChild(head);

      const promptText = resolveResultPrompt(result, promptMap);
      if (promptText) {
        const promptEl = document.createElement("p");
        promptEl.className = "category-card__prompt";
        promptEl.textContent = promptText;
        card.appendChild(promptEl);
      }

      if (showAnswerDetails && Array.isArray(result.found)) {
        const breakdown = document.createElement("div");
        breakdown.className = "answer-breakdown";

        appendAnswerSection(breakdown, {
          kind: "correct",
          label: "Correct",
          items: result.found,
          emptyText: "None found this round.",
        });

        appendAnswerSection(breakdown, {
          kind: "missed",
          label: "Missed",
          items: Array.isArray(result.missed) ? result.missed : [],
          emptyText:
            result.found.length === result.total
              ? "You found every answer!"
              : "None missed.",
        });

        appendAnswerSection(breakdown, {
          kind: "wrong",
          label: "Wrong Guesses",
          items: result.wrong || [],
          emptyText: "No wrong guesses.",
        });

        card.appendChild(breakdown);
      }

      els.categoryResults.appendChild(card);
    });
  }

  function showResults() {
    clearTimer();
    state.questionActive = false;
    state.runInProgress = false;
    hideEndRunConfirm();
    if (ACTIVE_DATE) clearRunState(ACTIVE_DATE);
    updateStartButtonLabel();
    viewingHistoryDate = null;
    setResultsChrome({ fromHistory: false });
    showScreen("results");

    els.finalScore.textContent = String(state.totalScore);
    hideResultsPlace();
    const maxPossible = QUESTIONS.reduce(
      (sum, q) => sum + q.answers.length + PERFECT_CATEGORY_BONUS,
      0
    );
    els.finalSub.textContent =
      "out of " + maxPossible + " possible across " + QUESTIONS.length + " categories";

    state.shareText = buildShareText(ACTIVE_DATE, state.totalScore, state.results);
    paintShareSummary(state.shareText);

    // First completed play for this date becomes the official stored score.
    // Place refreshes after a successful cloud/leaderboard save (or already-exists).
    saveOfficialScoreIfFirst();
    if (isSignedInWithProfile()) {
      refreshResultsPlace();
    }

    renderCategoryResultCards(state.results, {
      showAnswerDetails: true,
      dateIso: ACTIVE_DATE,
    });

    commentsExpanded.results = false;
    commentsRepliesExpanded.results = {};
    commentsReplyTarget = null;
    if (ACTIVE_DATE) {
      loadDayCommentsPanel("results", ACTIVE_DATE, { resetExpand: true });
    }

    announce(
      "Game over. Your daily score is " + state.totalScore + " points."
    );
  }

  /**
   * Reopen the results screen for a saved Stats date.
   * Uses stored run data; rebuilds the share summary via buildShareText with
   * that run's question date. Days saved before answer details existed show
   * category scores (and bank prompts when available) with a short note.
   */
  function openHistoricalResults(iso) {
    const dateIso = clampHistoryDate(iso);
    const entry = resolveHistoryEntry(dateIso);
    if (!entry) {
      announce(
        "No saved score for " +
          formatDisplayDate(dateIso) +
          ". Previous days’ leaderboards are on High Scores."
      );
      return;
    }

    viewingHistoryDate = dateIso;

    const categoryResults = categoryResultsFromEntry(entry);
    const totalScore = Number(entry.totalScore) || 0;
    const hasDetails = entryHasAnswerDetails(entry);

    clearTimer();
    setResultsChrome({ fromHistory: true });
    setCloudSaveStatus("", null);
    hideResultsPlace();
    showScreen("results");

    if (els.resultsHeading) {
      els.resultsHeading.textContent = "Daily Score";
    }
    els.finalScore.textContent = String(totalScore);
    els.finalSub.textContent = formatDisplayDate(dateIso) + " · saved score";

    if (hasDetails) {
      setResultsHistoryNote("");
    } else {
      setResultsHistoryNote(
        "Only category scores were saved for this day."
      );
    }

    state.shareText = buildShareText(dateIso, totalScore, categoryResults);
    paintShareSummary(state.shareText);
    renderCategoryResultCards(categoryResults, {
      showAnswerDetails: hasDetails,
      dateIso: dateIso,
    });

    commentsExpanded.results = false;
    commentsRepliesExpanded.results = {};
    commentsReplyTarget = null;
    loadDayCommentsPanel("results", dateIso, { resetExpand: true });

    announce(
      "Saved results for " +
        formatDisplayDate(dateIso) +
        ". Score " +
        totalScore +
        " points."
    );
  }

  function copyWithFallback(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }

    return new Promise(function (resolve, reject) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-9999px";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      try {
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        if (ok) resolve();
        else reject(new Error("Copy command failed"));
      } catch (err) {
        document.body.removeChild(ta);
        reject(err);
      }
    });
  }

  function onCopySummary() {
    if (!state.shareText) return;
    copyWithFallback(state.shareText)
      .then(() => {
        els.copySummaryBtn.textContent = "Copied!";
        els.copySummaryBtn.classList.add("btn--copied");
        announce("Score summary copied.");
        window.setTimeout(() => {
          els.copySummaryBtn.textContent = "Copy";
          els.copySummaryBtn.classList.remove("btn--copied");
        }, 1600);
      })
      .catch(() => {
        els.copySummaryBtn.textContent = "Copy failed";
        announce("Could not copy score summary.");
        window.setTimeout(() => {
          els.copySummaryBtn.textContent = "Copy";
        }, 1600);
      });
  }

  function applyRunDraft(draft) {
    state.index = draft.index;
    state.totalScore = Number(draft.totalScore) || 0;
    state.results = Array.isArray(draft.results) ? draft.results.slice() : [];
    state.shareText = "";
    state.runInProgress = true;
    state.questionActive = false;
    state.locked = true;
  }

  function startFreshRun() {
    state.index = 0;
    state.totalScore = 0;
    state.results = [];
    state.shareText = "";
    state.runInProgress = true;
    state.questionActive = false;
    clearRunState(ACTIVE_DATE);
  }

  function startGame() {
    if (!state.ready || !QUESTIONS.length) {
      announce("Questions are not ready yet.");
      return;
    }
    viewingHistoryDate = null;
    setResultsChrome({ fromHistory: false });
    discardStaleRunIfCompleted(ACTIVE_DATE);

    const draft = readRunState(ACTIVE_DATE);
    if (draft && hasResumableRun(ACTIVE_DATE)) {
      applyRunDraft(draft);
      showIntermission();
      return;
    }

    startFreshRun();
    // First question starts immediately; intermission appears between questions.
    showScreen("game");
    loadQuestion();
  }

  function onSubmit(event) {
    event.preventDefault();
    submitAnswer(els.answerInput.value);
    // Do not blur after submit; keep the OSK open on phones.
    focusAnswerInput();
  }

  function onSkip() {
    if (state.locked || !state.questionActive) return;
    setFeedback("Skipped.", null);
    announce("Question skipped.");
    finishQuestion("skip");
  }

  function onEndRunClick() {
    if (!state.runInProgress || !state.questionActive) return;
    showEndRunConfirm();
    announce("Confirm ending this run.");
  }

  function onEndRunConfirm() {
    endRunNow();
  }

  function onEndRunCancel() {
    hideEndRunConfirm();
    focusAnswerInput();
  }

  function onIntermissionMenu() {
    clearTimer();
    state.questionActive = false;
    state.runInProgress = true;
    persistRunState();
    updateStartButtonLabel();
    openMenu();
    announce("Run paused. Resume from the start screen when you’re ready.");
  }

  /**
   * Intermission: Enter / Tab start the next question.
   * Active question: Escape / Tab skip (Tab preventDefault keeps focus).
   */
  function onKeyDown(event) {
    const isEscape = event.key === "Escape";
    const isTab = event.key === "Tab";
    const isEnter = event.key === "Enter";

    if (
      els.intermissionScreen &&
      !els.intermissionScreen.hidden &&
      (isEnter || isTab)
    ) {
      event.preventDefault();
      beginNextQuestion();
      return;
    }

    if (!isEscape && !isTab) return;
    if (
      els.gameScreen.hidden ||
      !state.questionActive ||
      state.locked ||
      els.skipBtn.disabled
    ) {
      return;
    }
    event.preventDefault();
    onSkip();
  }

  function showLoadError(message) {
    state.ready = false;
    els.startBtn.disabled = true;
    els.startBtn.hidden = true;
    if (els.dailyDate) {
      els.dailyDate.textContent = "";
      els.dailyDate.hidden = true;
    }
    if (els.loadError) {
      els.loadError.hidden = false;
      els.loadError.textContent = message;
    }
    announce(message);
  }

  function showLoadedDate(todayIso) {
    if (!els.dailyDate) return;
    els.dailyDate.hidden = false;
    const pretty = formatDisplayDate(ACTIVE_DATE);
    const realToday = nyCalendarDate();
    if (ARCHIVE_MODE && ACTIVE_DATE !== realToday) {
      els.dailyDate.textContent = "Archive · " + pretty;
    } else if (USED_FALLBACK_DATE) {
      els.dailyDate.textContent =
        "Playing " + pretty + " (latest available set)";
    } else if (ACTIVE_DATE === realToday) {
      els.dailyDate.textContent = "Today · " + pretty;
    } else {
      // Exact bank match for a non-today date (e.g. local ?date= override).
      els.dailyDate.textContent = pretty;
    }
    // Keep a data attribute for tests / debugging.
    els.dailyDate.dataset.date = ACTIVE_DATE;
    els.dailyDate.dataset.today = todayIso;
    els.dailyDate.dataset.fallback = USED_FALLBACK_DATE ? "1" : "0";
    els.dailyDate.dataset.archive = ARCHIVE_MODE ? "1" : "0";
    updateStartButtonLabel();
  }

  function applyDaySelection(bank, targetDate) {
    const picked = pickDaySet(bank.days, targetDate);
    if (!picked || !picked.day.questions || picked.day.questions.length === 0) {
      showLoadError(
        "The question bank loaded, but no playable day was found. Please try again later."
      );
      return false;
    }
    QUESTIONS = picked.day.questions;
    ACTIVE_DATE = picked.day.date;
    USED_FALLBACK_DATE = picked.fallback;
    ARCHIVE_MODE = false;
    state.ready = true;
    els.startBtn.disabled = false;
    els.startBtn.hidden = false;
    if (els.loadError) {
      els.loadError.hidden = true;
      els.loadError.textContent = "";
    }
    showLoadedDate(targetDate);
    return true;
  }

  function targetDateFromQuery() {
    // Optional ?date=YYYY-MM-DD override for local verification of fallbacks.
    try {
      const params = new URLSearchParams(window.location.search);
      const raw = params.get("date");
      if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        return raw;
      }
    } catch (err) {
      /* ignore */
    }
    return nyCalendarDate();
  }

  function loadQuestionBank() {
    const isFileProtocol = window.location.protocol === "file:";
    if (els.dailyDate) {
      els.dailyDate.hidden = false;
      els.dailyDate.textContent = "Loading today’s questions…";
    }
    els.startBtn.disabled = true;

    fetch(BANK_URL, { cache: "no-cache" })
      .then(function (response) {
        if (!response.ok) {
          throw new Error("HTTP " + response.status);
        }
        return response.json();
      })
      .then(function (bank) {
        if (!bank || !Array.isArray(bank.days)) {
          throw new Error("Invalid bank shape");
        }
        BANK = bank;
        const target = targetDateFromQuery();
        applyDaySelection(bank, target);
      })
      .catch(function (err) {
        console.error("Failed to load question bank:", err);
        let message =
          "Couldn’t load today’s questions. Check your connection and refresh the page.";
        if (isFileProtocol) {
          message =
            "Couldn’t load the question bank. Opening this page as a file (file://) can’t fetch data/question-bank.json; serve the folder over HTTP (for example: python3 -m http.server) or use the GitHub Pages link.";
        }
        showLoadError(message);
      });
  }

  // Expose pure helpers for automated checks (no gameplay side effects).
  window.__DAILY_TRIVIA_TEST__ = {
    nyCalendarDate: nyCalendarDate,
    pickDaySet: pickDaySet,
    formatDisplayDate: formatDisplayDate,
    formatShareDate: formatShareDate,
    buildShareText: buildShareText,
    paintShareSummary: paintShareSummary,
    promptsByCategoryForDate: promptsByCategoryForDate,
    resolveResultPrompt: resolveResultPrompt,
    readHistory: readHistory,
    readLocalHistory: readLocalHistory,
    getEffectiveHistory: getEffectiveHistory,
    mergeHistoryMaps: mergeHistoryMaps,
    entryHasAnswerDetails: entryHasAnswerDetails,
    officialScoresAlign: officialScoresAlign,
    hasOfficialScoreForDate: hasOfficialScoreForDate,
    openHistoricalResults: openHistoricalResults,
    HISTORY_KEY: HISTORY_KEY,
    RUN_STATE_KEY: RUN_STATE_KEY,
    mondayOfWeek: mondayOfWeek,
    addDaysIso: addDaysIso,
    weekDatesFromMonday: weekDatesFromMonday,
    rollingPastDays: rollingPastDays,
    prefersMobileKeyboard: prefersMobileKeyboard,
  };

  els.startBtn.addEventListener("click", startGame);
  els.replayBtn.addEventListener("click", startGame);
  if (els.resultsHistoryBackBtn) {
    els.resultsHistoryBackBtn.addEventListener("click", openHistory);
  }
  if (els.resultsHistoryTopBtn) {
    els.resultsHistoryTopBtn.addEventListener("click", openHistory);
  }
  els.resultsMenuBtn.addEventListener("click", openMenu);
  [
    els.resultsMenuTopBtn,
    els.historyMenuTopBtn,
    els.calendarMenuTopBtn,
    els.signInMenuTopBtn,
    els.createAccountMenuTopBtn,
    els.forgotMenuTopBtn,
    els.todayScoresMenuTopBtn,
  ].forEach(function (btn) {
    if (btn) btn.addEventListener("click", openMenu);
  });
  els.copySummaryBtn.addEventListener("click", onCopySummary);
  els.skipBtn.addEventListener("click", onSkip);
  els.answerForm.addEventListener("submit", onSubmit);
  document.addEventListener("keydown", onKeyDown);
  if (els.endRunBtn) {
    els.endRunBtn.addEventListener("click", onEndRunClick);
  }
  if (els.endRunConfirmBtn) {
    els.endRunConfirmBtn.addEventListener("click", onEndRunConfirm);
  }
  if (els.endRunCancelBtn) {
    els.endRunCancelBtn.addEventListener("click", onEndRunCancel);
  }
  if (els.nextQuestionBtn) {
    els.nextQuestionBtn.addEventListener("click", beginNextQuestion);
  }
  if (els.intermissionMenuBtn) {
    els.intermissionMenuBtn.addEventListener("click", onIntermissionMenu);
  }

  syncVisualViewport();
  window.addEventListener("resize", syncVisualViewport);
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", syncVisualViewport);
    window.visualViewport.addEventListener("scroll", syncVisualViewport);
  }

  els.menuBtn.addEventListener("click", openMenu);
  els.menuBackBtn.addEventListener("click", returnToStart);
  els.historyBtn.addEventListener("click", openHistory);
  els.calendarBtn.addEventListener("click", openCalendar);
  if (els.todayHighScoresBtn) {
    els.todayHighScoresBtn.addEventListener("click", openTodayHighScores);
  }
  if (els.todayScoresBackBtn) {
    els.todayScoresBackBtn.addEventListener("click", openMenu);
  }
  els.historyBackBtn.addEventListener("click", openMenu);
  els.calendarBackBtn.addEventListener("click", openMenu);
  els.calPrev.addEventListener("click", function () {
    shiftCalendarMonth(-1);
  });
  els.calNext.addEventListener("click", function () {
    shiftCalendarMonth(1);
  });

  if (els.historyRange) {
    els.historyRange.addEventListener("click", function (event) {
      const btn = event.target.closest(".history-range__btn");
      if (!btn || !els.historyRange.contains(btn)) return;
      const days = Number(btn.getAttribute("data-range"));
      if (![7, 30, 365].includes(days) || days === historyRangeDays) return;
      historyRangeDays = days;
      renderHistoryScreen();
      announce(
        days === 7
          ? "Stats for Past 7 Days."
          : days === 30
            ? "Stats for Past 30 Days."
            : "Stats for Past Year."
      );
    });
  }

  if (els.histCalPrev) {
    els.histCalPrev.addEventListener("click", function () {
      shiftHistoryCalMonth(-1);
    });
  }
  if (els.histCalNext) {
    els.histCalNext.addEventListener("click", function () {
      shiftHistoryCalMonth(1);
    });
  }
  if (els.todayScoresCalPrev) {
    els.todayScoresCalPrev.addEventListener("click", function () {
      shiftTodayScoresCalMonth(-1);
    });
  }
  if (els.todayScoresCalNext) {
    els.todayScoresCalNext.addEventListener("click", function () {
      shiftTodayScoresCalMonth(1);
    });
  }

  if (els.openSignInBtn) {
    els.openSignInBtn.addEventListener("click", openSignInScreen);
  }
  if (els.openCreateAccountBtn) {
    els.openCreateAccountBtn.addEventListener("click", openCreateAccountScreen);
  }
  if (els.signOutBtn) {
    els.signOutBtn.addEventListener("click", onSignOutClick);
  }
  if (els.resendVerifyBtn) {
    els.resendVerifyBtn.addEventListener("click", onResendVerifyClick);
  }
  if (els.signInForm) {
    els.signInForm.addEventListener("submit", onSignInSubmit);
  }
  if (els.openForgotBtn) {
    els.openForgotBtn.addEventListener("click", openForgotPasswordScreen);
  }
  if (els.signInBackBtn) {
    els.signInBackBtn.addEventListener("click", openMenu);
  }
  if (els.createAccountForm) {
    els.createAccountForm.addEventListener("submit", onCreateAccountSubmit);
  }
  if (els.createAccountBackBtn) {
    els.createAccountBackBtn.addEventListener("click", openMenu);
  }
  if (els.forgotForm) {
    els.forgotForm.addEventListener("submit", onForgotSubmit);
  }
  if (els.forgotBackBtn) {
    els.forgotBackBtn.addEventListener("click", openSignInScreen);
  }
  if (els.usernameForm) {
    els.usernameForm.addEventListener("submit", onUsernameSubmit);
  }
  if (els.usernameCancelBtn) {
    els.usernameCancelBtn.addEventListener("click", onUsernameCancel);
  }

  function initAccountBridge() {
    if (window.DailyTriviaAccount) {
      bindAccountUi(window.DailyTriviaAccount);
      return;
    }
    window.addEventListener(
      "dailytrivia-account-ready",
      function (event) {
        bindAccountUi(event.detail || window.DailyTriviaAccount);
      },
      { once: true }
    );
    // Fallback if the module event already fired before this listener.
    if (window.DailyTriviaAccountReady) {
      window.DailyTriviaAccountReady.then(function (api) {
        if (api) bindAccountUi(api);
      });
    }
  }

  showScreen("start");
  initAccountBridge();
  loadQuestionBank();
})();
