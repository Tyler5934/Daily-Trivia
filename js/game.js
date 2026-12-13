(function () {
  "use strict";

  const QUESTIONS = window.DAILY_TRIVIA_QUESTIONS || [];

  const CATEGORY_EMOJI = {
    History: "📜",
    Geography: "🌍",
    "Science & Nature": "🔬",
    Sports: "🏈",
    Entertainment: "🎬",
    "Arts & Literature": "📚",
    "General Knowledge": "💡",
  };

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
    gameScreen: document.getElementById("game-screen"),
    resultsScreen: document.getElementById("results-screen"),
    startBtn: document.getElementById("start-btn"),
    skipBtn: document.getElementById("skip-btn"),
    replayBtn: document.getElementById("replay-btn"),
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
    finalSub: document.getElementById("final-sub"),
    scoreSummary: document.getElementById("score-summary"),
    summaryScoreLine: document.getElementById("summary-score-line"),
    summaryEmojiLine: document.getElementById("summary-emoji-line"),
    categoryResults: document.getElementById("category-results"),
    liveRegion: document.getElementById("live-region"),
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
  };

  function announce(message) {
    els.liveRegion.textContent = message;
  }

  function showScreen(name) {
    els.startScreen.hidden = name !== "start";
    els.gameScreen.hidden = name !== "game";
    els.resultsScreen.hidden = name !== "results";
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
    window.requestAnimationFrame(() => {
      els.answerInput.focus();
    });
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
    // 30s total per question — do not restart on correct answers.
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

    els.category.textContent = state.question.category;
    els.prompt.textContent = state.question.prompt;
    els.progress.textContent =
      "Question " + (state.index + 1) + " of " + QUESTIONS.length;
    els.answerInput.value = "";
    els.answerInput.removeAttribute("aria-invalid");
    els.answerInput.disabled = false;
    els.skipBtn.disabled = false;
    setFeedback("", null);
    renderFound();
    renderWrong();
    updateLiveScore();
    startTimer();

    window.requestAnimationFrame(() => {
      els.answerInput.focus();
    });

    announce(
      state.question.category +
        ". " +
        state.question.prompt +
        " " +
        (state.question.timeLimit || 30) +
        " seconds."
    );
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
      setFeedback("Not on the list — try another!", "bad");
      announce("Incorrect.");
      clearAnswerInput();
      window.setTimeout(() => {
        els.answerInput.removeAttribute("aria-invalid");
      }, 350);
      return;
    }

    if (state.found.has(answerIndex)) {
      setFeedback("Already found — keep going!", "bad");
      announce("Already found.");
      clearAnswerInput();
      return;
    }

    // Timer keeps running — correct answers never reset it.
    const canonical = state.question.answers[answerIndex].canonical;
    state.found.add(answerIndex);
    state.totalScore += 1;
    els.answerInput.removeAttribute("aria-invalid");
    clearAnswerInput();
    setFeedback("Nice! +" + 1, "ok");
    renderFound();
    updateLiveScore();
    announce("Correct: " + canonical + ".");
  }

  function finishQuestion(reason) {
    if (state.locked) return;
    state.locked = true;
    clearTimer();
    els.answerInput.disabled = true;
    els.skipBtn.disabled = true;

    const foundIndexes = Array.from(state.found).sort((a, b) => a - b);
    const found = foundIndexes.map(
      (i) => state.question.answers[i].canonical
    );
    const missed = state.question.answers
      .map((answer, index) => ({ answer, index }))
      .filter(({ index }) => !state.found.has(index))
      .map(({ answer }) => answer.canonical);
    const wrong = Array.from(state.wrongAnswers.values());

    state.results.push({
      category: state.question.category,
      prompt: state.question.prompt,
      score: found.length,
      total: state.question.answers.length,
      found,
      missed,
      wrong,
      reason,
    });

    const delay = reason === "skip" ? 200 : 650;
    window.setTimeout(() => {
      state.index += 1;
      if (state.index >= QUESTIONS.length) {
        showResults();
      } else {
        loadQuestion();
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

  function buildShareText() {
    // Category emoji + count in question order, including zeros: 📜2 | 🌍0 | …
    const emojiLine = state.results
      .map((result) => {
        const emoji = CATEGORY_EMOJI[result.category] || "⭐";
        return emoji + result.score;
      })
      .join(" | ");

    return "Daily Score: " + state.totalScore + "\n" + emojiLine;
  }

  function showResults() {
    clearTimer();
    showScreen("results");

    els.finalScore.textContent = String(state.totalScore);
    const maxPossible = QUESTIONS.reduce(
      (sum, q) => sum + q.answers.length,
      0
    );
    els.finalSub.textContent =
      "out of " + maxPossible + " possible across " + QUESTIONS.length + " categories";

    state.shareText = buildShareText();
    const lines = state.shareText.split("\n");
    els.summaryScoreLine.textContent = lines[0] || "";
    els.summaryEmojiLine.textContent = lines[1] || "";
    els.copySummaryBtn.textContent = "Copy";
    els.copySummaryBtn.classList.remove("btn--copied");
    els.copySummaryBtn.setAttribute("aria-label", "Copy score summary");

    els.categoryResults.innerHTML = "";
    state.results.forEach((result, i) => {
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
        items: result.missed,
        emptyText:
          result.found.length === result.total
            ? "You found every answer!"
            : "None missed.",
      });

      appendAnswerSection(breakdown, {
        kind: "wrong",
        label: "Wrong guesses",
        items: result.wrong || [],
        emptyText: "No wrong guesses.",
      });

      card.appendChild(breakdown);
      els.categoryResults.appendChild(card);
    });

    announce(
      "Game over. Your daily score is " + state.totalScore + " points."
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

  function startGame() {
    if (!QUESTIONS.length) {
      announce("No questions loaded.");
      return;
    }
    state.index = 0;
    state.totalScore = 0;
    state.results = [];
    state.shareText = "";
    showScreen("game");
    loadQuestion();
  }

  function onSubmit(event) {
    event.preventDefault();
    submitAnswer(els.answerInput.value);
  }

  function onSkip() {
    if (state.locked) return;
    setFeedback("Skipped.", null);
    announce("Question skipped.");
    finishQuestion("skip");
  }

  els.startBtn.addEventListener("click", startGame);
  els.replayBtn.addEventListener("click", startGame);
  els.copySummaryBtn.addEventListener("click", onCopySummary);
  els.skipBtn.addEventListener("click", onSkip);
  els.answerForm.addEventListener("submit", onSubmit);

  showScreen("start");
})();
