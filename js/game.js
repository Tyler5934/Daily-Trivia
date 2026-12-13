(function () {
  "use strict";

  const QUESTIONS = window.DAILY_TRIVIA_QUESTIONS || [];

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

  function buildMatchIndex(answers) {
    const map = new Map();
    answers.forEach((entry, index) => {
      const keys = [entry.canonical, ...(entry.aliases || [])];
      keys.forEach((key) => {
        const normalized = normalizeAnswer(key);
        if (normalized) {
          map.set(normalized, index);
        }
      });
    });
    return map;
  }

  const els = {
    startScreen: document.getElementById("start-screen"),
    gameScreen: document.getElementById("game-screen"),
    resultsScreen: document.getElementById("results-screen"),
    startBtn: document.getElementById("start-btn"),
    skipBtn: document.getElementById("skip-btn"),
    replayBtn: document.getElementById("replay-btn"),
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
    finalScore: document.getElementById("final-score"),
    finalSub: document.getElementById("final-sub"),
    categoryResults: document.getElementById("category-results"),
    liveRegion: document.getElementById("live-region"),
  };

  const state = {
    index: 0,
    totalScore: 0,
    results: [],
    found: new Set(),
    matchIndex: null,
    question: null,
    remaining: 30,
    timerId: null,
    locked: false,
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

  function setFeedback(message, kind) {
    els.feedback.textContent = message;
    els.feedback.className = "feedback";
    if (kind) {
      els.feedback.classList.add("feedback--" + kind);
    }
  }

  function startTimer() {
    clearTimer();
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

    const normalized = normalizeAnswer(raw);
    if (!normalized) {
      setFeedback("Type an answer first.", "bad");
      return;
    }

    const answerIndex = state.matchIndex.get(normalized);
    if (answerIndex === undefined) {
      els.answerInput.setAttribute("aria-invalid", "true");
      setFeedback("Not on the list — try another!", "bad");
      announce("Incorrect.");
      window.setTimeout(() => {
        els.answerInput.removeAttribute("aria-invalid");
      }, 350);
      return;
    }

    if (state.found.has(answerIndex)) {
      setFeedback("Already found — keep going!", "bad");
      announce("Already found.");
      els.answerInput.value = "";
      return;
    }

    state.found.add(answerIndex);
    state.totalScore += 1;
    els.answerInput.value = "";
    els.answerInput.removeAttribute("aria-invalid");
    setFeedback("Nice! +" + 1, "ok");
    renderFound();
    updateLiveScore();
    announce(
      "Correct: " + state.question.answers[answerIndex].canonical + "."
    );
  }

  function finishQuestion(reason) {
    if (state.locked) return;
    state.locked = true;
    clearTimer();
    els.answerInput.disabled = true;
    els.skipBtn.disabled = true;

    const found = Array.from(state.found);
    const missed = state.question.answers
      .map((answer, index) => ({ answer, index }))
      .filter(({ index }) => !state.found.has(index))
      .map(({ answer }) => answer.canonical);

    state.results.push({
      category: state.question.category,
      prompt: state.question.prompt,
      score: found.length,
      total: state.question.answers.length,
      found: found.map((i) => state.question.answers[i].canonical),
      missed,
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

    els.categoryResults.innerHTML = "";
    state.results.forEach((result, i) => {
      const card = document.createElement("article");
      card.className = "category-card";
      card.style.animationDelay = i * 0.05 + "s";

      const head = document.createElement("div");
      head.className = "category-card__head";

      const name = document.createElement("h3");
      name.className = "category-card__name";
      name.textContent = result.category;

      const score = document.createElement("p");
      score.className = "category-card__score";
      score.textContent = result.score + " / " + result.total;

      head.appendChild(name);
      head.appendChild(score);
      card.appendChild(head);

      const missedWrap = document.createElement("div");
      missedWrap.className = "missed";

      const label = document.createElement("p");
      label.className = "missed__label";
      label.textContent = "Missed";

      missedWrap.appendChild(label);

      if (result.missed.length === 0) {
        const none = document.createElement("p");
        none.className = "missed__none";
        none.textContent = "You found every answer!";
        missedWrap.appendChild(none);
      } else {
        const list = document.createElement("ul");
        list.className = "missed__list";
        result.missed.forEach((item) => {
          const li = document.createElement("li");
          li.className = "missed__item";
          li.textContent = item;
          list.appendChild(li);
        });
        missedWrap.appendChild(list);
      }

      card.appendChild(missedWrap);
      els.categoryResults.appendChild(card);
    });

    announce(
      "Game over. Your daily score is " + state.totalScore + " points."
    );
  }

  function startGame() {
    if (!QUESTIONS.length) {
      announce("No questions loaded.");
      return;
    }
    state.index = 0;
    state.totalScore = 0;
    state.results = [];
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
  els.skipBtn.addEventListener("click", onSkip);
  els.answerForm.addEventListener("submit", onSubmit);

  showScreen("start");
})();
