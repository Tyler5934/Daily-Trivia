/**
 * Firestore security rules tests for Daily Trivia.
 * Run via: npm test  (starts the emulator through firebase emulators:exec)
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  getDocs,
  writeBatch,
  Timestamp,
} from "firebase/firestore";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const RULES = readFileSync(resolve(ROOT, "firestore.rules"), "utf8");

const PROJECT_ID = "demo-daily-trivia";

const USER_A = "auth-user-aaa";
const USER_B = "auth-user-bbb";
const PROFILE_A = "profileaaaaaaaaaaaaaa";
const PROFILE_B = "profilebbbbbbbbbbbbbb";

function pastDate() {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 2);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function futureDate() {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 5);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function validCategories(scores) {
  const cats = [
    "History",
    "Geography",
    "Science & Nature",
    "Sports",
    "Entertainment",
    "Arts & Literature",
    "General Knowledge",
  ];
  return cats.map((category, i) => ({
    category,
    score: scores[i] ?? 0,
    total: 10,
  }));
}

function validScore(date, scores) {
  const categories = validCategories(scores);
  const totalScore = categories.reduce((sum, c) => sum + c.score, 0);
  return {
    date,
    totalScore,
    categories,
    shareText: `Daily Score: ${totalScore}\n📜${categories[0].score}`,
  };
}

/** Score payload with packed answer details (private score docs). */
function validScoreWithDetails(date, scores) {
  const payload = validScore(date, scores);
  payload.detailsJson = JSON.stringify(
    payload.categories.map((cat, i) => ({
      prompt: `Sample prompt for ${cat.category}`,
      found: i === 0 ? ["Answer A", "Answer B"] : [],
      missed: i === 0 ? ["Answer C"] : ["Lone Miss"],
      wrong: i === 0 ? ["Nope"] : [],
    }))
  );
  return payload;
}

let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: RULES,
      host: "127.0.0.1",
      port: 8080,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

async function seedOwnerA() {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "users", USER_A), {
      profileId: PROFILE_A,
      username: "Alpha_One",
    });
    await setDoc(doc(db, "usernames", "alpha_one"), {
      profileId: PROFILE_A,
      username: "Alpha_One",
    });
    await setDoc(doc(db, "profiles", PROFILE_A), {
      username: "Alpha_One",
      createdAt: Timestamp.now(),
    });
  });
}

describe("private users/{uid} mapping", () => {
  it("allows the owner to read their mapping", async () => {
    await seedOwnerA();
    const db = testEnv.authenticatedContext(USER_A).firestore();
    await assertSucceeds(getDoc(doc(db, "users", USER_A)));
  });

  it("denies other users reading the private mapping", async () => {
    await seedOwnerA();
    const db = testEnv.authenticatedContext(USER_B).firestore();
    await assertFails(getDoc(doc(db, "users", USER_A)));
  });

  it("denies unauthenticated reads of the private mapping", async () => {
    await seedOwnerA();
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, "users", USER_A)));
  });

  it("denies writing email or Auth profile fields into the mapping", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    await assertFails(
      setDoc(doc(db, "users", USER_A), {
        profileId: PROFILE_A,
        username: "Alpha_One",
        email: "secret@example.com",
      })
    );
    await assertFails(
      setDoc(doc(db, "users", USER_A), {
        profileId: PROFILE_A,
        username: "Alpha_One",
        displayName: "Auth Display Name",
      })
    );
    await assertFails(
      setDoc(doc(db, "users", USER_A), {
        profileId: PROFILE_A,
        username: "Alpha_One",
        photoURL: "https://example.com/a.png",
      })
    );
  });

  it("denies user B writing user A mapping", async () => {
    const db = testEnv.authenticatedContext(USER_B).firestore();
    await assertFails(
      setDoc(doc(db, "users", USER_A), {
        profileId: PROFILE_B,
        username: "Hacker",
      })
    );
  });
});

describe("usernames claims", () => {
  it("allows a first-time claim in a consistent multi-doc write", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    // Rules use getAfter/existsAfter, so create mapping + claim + profile together.
    await assertSucceeds(
      setDoc(doc(db, "users", USER_A), {
        profileId: PROFILE_A,
        username: "FreshPlayer",
      })
    );
    // After mapping exists, username + profile creates must see willOwnProfile.
    // Create them as separate writes now that users/{uid} exists.
    await assertSucceeds(
      setDoc(doc(db, "usernames", "freshplayer"), {
        profileId: PROFILE_A,
        username: "FreshPlayer",
      })
    );
    await assertSucceeds(
      setDoc(doc(db, "profiles", PROFILE_A), {
        username: "FreshPlayer",
        createdAt: Timestamp.now(),
      })
    );
  });

  it("allows public read of username docs", async () => {
    await seedOwnerA();
    const db = testEnv.unauthenticatedContext().firestore();
    await assertSucceeds(getDoc(doc(db, "usernames", "alpha_one")));
  });

  it("denies claiming an existing username", async () => {
    await seedOwnerA();
    const db = testEnv.authenticatedContext(USER_B).firestore();
    await assertSucceeds(
      setDoc(doc(db, "users", USER_B), {
        profileId: PROFILE_B,
        username: "Alpha_One",
      })
    );
    await assertFails(
      setDoc(doc(db, "usernames", "alpha_one"), {
        profileId: PROFILE_B,
        username: "Alpha_One",
      })
    );
  });

  it("denies updating or deleting a username claim", async () => {
    await seedOwnerA();
    const ownerDb = testEnv.authenticatedContext(USER_A).firestore();
    await assertFails(
      updateDoc(doc(ownerDb, "usernames", "alpha_one"), {
        username: "Renamed",
      })
    );
    await assertFails(deleteDoc(doc(ownerDb, "usernames", "alpha_one")));
  });

  it("denies username docs that include email", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    await assertSucceeds(
      setDoc(doc(db, "users", USER_A), {
        profileId: PROFILE_A,
        username: "NoEmail",
      })
    );
    await assertFails(
      setDoc(doc(db, "usernames", "noemail"), {
        profileId: PROFILE_A,
        username: "NoEmail",
        email: "leak@example.com",
      })
    );
  });
});

describe("public profiles", () => {
  it("allows anyone to read a profile username", async () => {
    await seedOwnerA();
    const db = testEnv.unauthenticatedContext().firestore();
    await assertSucceeds(getDoc(doc(db, "profiles", PROFILE_A)));
  });

  it("denies profile creates that embed email", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    await assertSucceeds(
      setDoc(doc(db, "users", USER_A), {
        profileId: PROFILE_A,
        username: "Clean",
      })
    );
    await assertFails(
      setDoc(doc(db, "profiles", PROFILE_A), {
        username: "Clean",
        createdAt: Timestamp.now(),
        email: "nope@example.com",
      })
    );
  });
});

describe("scores", () => {
  const date = pastDate();

  beforeEach(async () => {
    await seedOwnerA();
  });

  it("allows the owner to create a valid first score", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    await assertSucceeds(
      setDoc(
        doc(db, "profiles", PROFILE_A, "scores", date),
        validScore(date, [2, 1, 0, 3, 1, 0, 2])
      )
    );
  });

  it("allows the owner to read their score docs", async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(
        doc(db, "profiles", PROFILE_A, "scores", date),
        validScore(date, [1, 1, 1, 1, 1, 1, 1])
      );
    });
    const db = testEnv.authenticatedContext(USER_A).firestore();
    await assertSucceeds(
      getDoc(doc(db, "profiles", PROFILE_A, "scores", date))
    );
    await assertSucceeds(
      getDocs(collection(db, "profiles", PROFILE_A, "scores"))
    );
  });

  it("denies public and other-user reads of private score docs", async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(
        doc(db, "profiles", PROFILE_A, "scores", date),
        validScore(date, [1, 1, 1, 1, 1, 1, 1])
      );
    });
    const anon = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(anon, "profiles", PROFILE_A, "scores", date)));
    await assertFails(getDocs(collection(anon, "profiles", PROFILE_A, "scores")));
    const other = testEnv.authenticatedContext(USER_B).firestore();
    await assertFails(
      getDoc(doc(other, "profiles", PROFILE_A, "scores", date))
    );
  });

  it("allows creating a score with per-question answer details", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    await assertSucceeds(
      setDoc(
        doc(db, "profiles", PROFILE_A, "scores", date),
        validScoreWithDetails(date, [2, 1, 0, 3, 1, 0, 2])
      )
    );
  });

  it("denies oversized detailsJson on score docs", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    const payload = validScore(date, [1, 0, 0, 0, 0, 0, 0]);
    payload.detailsJson = "x".repeat(12001);
    await assertFails(
      setDoc(doc(db, "profiles", PROFILE_A, "scores", date), payload)
    );
  });

  it("denies answer-detail fields nested on category maps", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    const payload = validScore(date, [1, 0, 0, 0, 0, 0, 0]);
    payload.categories[0].found = ["Nope"];
    await assertFails(
      setDoc(doc(db, "profiles", PROFILE_A, "scores", date), payload)
    );
  });

  it("denies overwriting an existing score", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    const ref = doc(db, "profiles", PROFILE_A, "scores", date);
    await assertSucceeds(setDoc(ref, validScore(date, [2, 0, 0, 0, 0, 0, 0])));
    await assertFails(setDoc(ref, validScore(date, [9, 9, 9, 9, 9, 9, 9])));
    await assertFails(updateDoc(ref, { totalScore: 99 }));
  });

  it("allows adding detailsJson to a lean score without changing totals", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    const ref = doc(db, "profiles", PROFILE_A, "scores", date);
    const lean = validScore(date, [2, 1, 0, 0, 0, 0, 0]);
    await assertSucceeds(setDoc(ref, lean));
    await assertSucceeds(
      updateDoc(ref, {
        detailsJson: JSON.stringify([
          { prompt: "History Q", found: ["A"], missed: ["B"], wrong: [] },
          { prompt: "", found: [], missed: [], wrong: [] },
          { prompt: "", found: [], missed: [], wrong: [] },
          { prompt: "", found: [], missed: [], wrong: [] },
          { prompt: "", found: [], missed: [], wrong: [] },
          { prompt: "", found: [], missed: [], wrong: [] },
          { prompt: "", found: [], missed: [], wrong: [] },
        ]),
      })
    );
  });

  it("denies changing totals while enriching detailsJson", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    const ref = doc(db, "profiles", PROFILE_A, "scores", date);
    await assertSucceeds(setDoc(ref, validScore(date, [2, 0, 0, 0, 0, 0, 0])));
    await assertFails(
      updateDoc(ref, {
        totalScore: 3,
        detailsJson: JSON.stringify([{ prompt: "x", found: ["A"], missed: [], wrong: [] }]),
      })
    );
  });

  it("denies deleting scores", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    const ref = doc(db, "profiles", PROFILE_A, "scores", date);
    await assertSucceeds(setDoc(ref, validScore(date, [1, 0, 0, 0, 0, 0, 0])));
    await assertFails(deleteDoc(ref));
  });

  it("denies another user writing scores under this profile", async () => {
    const db = testEnv.authenticatedContext(USER_B).firestore();
    await assertFails(
      setDoc(
        doc(db, "profiles", PROFILE_A, "scores", date),
        validScore(date, [1, 0, 0, 0, 0, 0, 0])
      )
    );
  });

  it("denies scores that store email", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    const payload = validScore(date, [1, 0, 0, 0, 0, 0, 0]);
    payload.email = "leak@example.com";
    await assertFails(
      setDoc(doc(db, "profiles", PROFILE_A, "scores", date), payload)
    );
  });

  it("denies scores where totalScore does not equal category sum", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    const payload = validScore(date, [1, 1, 1, 1, 1, 1, 1]);
    payload.totalScore = 999;
    await assertFails(
      setDoc(doc(db, "profiles", PROFILE_A, "scores", date), payload)
    );
  });

  it("denies negative category scores", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    const payload = validScore(date, [1, 0, 0, 0, 0, 0, 0]);
    payload.categories[0].score = -1;
    payload.totalScore = -1;
    await assertFails(
      setDoc(doc(db, "profiles", PROFILE_A, "scores", date), payload)
    );
  });

  it("allows a perfect-category bonus of total + 2", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    // total is 10 per category in validCategories; score 12 = all found + 2 bonus.
    const payload = validScore(date, [12, 10, 0, 0, 0, 0, 0]);
    await assertSucceeds(
      setDoc(doc(db, "profiles", PROFILE_A, "scores", date), payload)
    );
  });

  it("denies category scores above total + 2", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    const payload = validScore(date, [13, 0, 0, 0, 0, 0, 0]);
    await assertFails(
      setDoc(doc(db, "profiles", PROFILE_A, "scores", date), payload)
    );
  });

  it("denies future play dates", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    const bad = futureDate();
    await assertFails(
      setDoc(
        doc(db, "profiles", PROFILE_A, "scores", bad),
        validScore(bad, [1, 0, 0, 0, 0, 0, 0])
      )
    );
  });

  it("denies unauthenticated score creates", async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(
      setDoc(
        doc(db, "profiles", PROFILE_A, "scores", date),
        validScore(date, [1, 0, 0, 0, 0, 0, 0])
      )
    );
  });
});

function validLeaderboardEntry(date, score, username) {
  return {
    date,
    score,
    username: username || "Alpha_One",
  };
}

describe("daily leaderboards", () => {
  const date = pastDate();

  beforeEach(async () => {
    await seedOwnerA();
  });

  it("allows the owner to create a matching score + leaderboard entry", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    const scorePayload = validScore(date, [2, 1, 0, 3, 1, 0, 2]);
    await assertSucceeds(
      setDoc(doc(db, "profiles", PROFILE_A, "scores", date), scorePayload)
    );
    await assertSucceeds(
      setDoc(
        doc(db, "leaderboards", date, "entries", PROFILE_A),
        validLeaderboardEntry(date, scorePayload.totalScore, "Alpha_One")
      )
    );
  });

  it("allows the client-style batch write of score + leaderboard together", async () => {
    // Mirrors the previous writeBatch path; either sequential or batched must work.
    const db = testEnv.authenticatedContext(USER_A).firestore();
    const scorePayload = validScore(date, [1, 2, 0, 0, 1, 0, 1]);
    const batch = writeBatch(db);
    batch.set(doc(db, "profiles", PROFILE_A, "scores", date), scorePayload);
    batch.set(
      doc(db, "leaderboards", date, "entries", PROFILE_A),
      validLeaderboardEntry(date, scorePayload.totalScore, "Alpha_One")
    );
    await assertSucceeds(batch.commit());
    const scoreSnap = await getDoc(
      doc(db, "profiles", PROFILE_A, "scores", date)
    );
    const boardSnap = await getDoc(
      doc(db, "leaderboards", date, "entries", PROFILE_A)
    );
    assert.equal(scoreSnap.exists(), true);
    assert.equal(boardSnap.exists(), true);
    assert.equal(boardSnap.data().score, scorePayload.totalScore);
  });

  it("allows public (signed-out) reads of leaderboard entries", async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(
        doc(db, "leaderboards", date, "entries", PROFILE_A),
        validLeaderboardEntry(date, 9, "Alpha_One")
      );
    });
    const db = testEnv.unauthenticatedContext().firestore();
    await assertSucceeds(
      getDoc(doc(db, "leaderboards", date, "entries", PROFILE_A))
    );
    await assertSucceeds(
      getDocs(collection(db, "leaderboards", date, "entries"))
    );
  });

  it("denies overwriting or deleting a leaderboard entry", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    const scorePayload = validScore(date, [1, 0, 0, 0, 0, 0, 0]);
    await assertSucceeds(
      setDoc(doc(db, "profiles", PROFILE_A, "scores", date), scorePayload)
    );
    const ref = doc(db, "leaderboards", date, "entries", PROFILE_A);
    await assertSucceeds(
      setDoc(ref, validLeaderboardEntry(date, scorePayload.totalScore))
    );
    await assertFails(
      setDoc(ref, validLeaderboardEntry(date, 99, "Alpha_One"))
    );
    await assertFails(updateDoc(ref, { score: 99 }));
    await assertFails(deleteDoc(ref));
  });

  it("denies leaderboard entries that include email or auth uid fields", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    const scorePayload = validScore(date, [1, 0, 0, 0, 0, 0, 0]);
    await assertSucceeds(
      setDoc(doc(db, "profiles", PROFILE_A, "scores", date), scorePayload)
    );
    await assertFails(
      setDoc(doc(db, "leaderboards", date, "entries", PROFILE_A), {
        ...validLeaderboardEntry(date, scorePayload.totalScore),
        email: "leak@example.com",
      })
    );
    await assertFails(
      setDoc(doc(db, "leaderboards", date, "entries", PROFILE_A), {
        ...validLeaderboardEntry(date, scorePayload.totalScore),
        uid: USER_A,
      })
    );
  });

  it("denies a leaderboard entry whose score does not match the score doc", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    const scorePayload = validScore(date, [2, 0, 0, 0, 0, 0, 0]);
    await assertSucceeds(
      setDoc(doc(db, "profiles", PROFILE_A, "scores", date), scorePayload)
    );
    await assertFails(
      setDoc(
        doc(db, "leaderboards", date, "entries", PROFILE_A),
        validLeaderboardEntry(date, 99, "Alpha_One")
      )
    );
  });

  it("denies another user writing under this profile’s leaderboard path", async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, "users", USER_B), {
        profileId: PROFILE_B,
        username: "Beta_Two",
      });
      await setDoc(doc(db, "profiles", PROFILE_B), {
        username: "Beta_Two",
        createdAt: Timestamp.now(),
      });
      await setDoc(
        doc(db, "profiles", PROFILE_A, "scores", date),
        validScore(date, [1, 0, 0, 0, 0, 0, 0])
      );
    });
    const db = testEnv.authenticatedContext(USER_B).firestore();
    await assertFails(
      setDoc(
        doc(db, "leaderboards", date, "entries", PROFILE_A),
        validLeaderboardEntry(date, 1, "Beta_Two")
      )
    );
  });

  it("denies unauthenticated leaderboard creates", async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(
      setDoc(
        doc(db, "leaderboards", date, "entries", PROFILE_A),
        validLeaderboardEntry(date, 1, "Alpha_One")
      )
    );
  });
});

function validPublicAnswers(date) {
  return {
    date,
    answersJson: JSON.stringify([
      {
        category: "History",
        prompt: "Sample prompt for History",
        found: ["Answer A", "Answer B"],
      },
      { category: "Geography", found: [] },
    ]),
  };
}

describe("public high scores answers", () => {
  const date = pastDate();

  beforeEach(async () => {
    await seedOwnerA();
  });

  it("allows the owner to create public answers after the score exists", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    await assertSucceeds(
      setDoc(
        doc(db, "profiles", PROFILE_A, "scores", date),
        validScoreWithDetails(date, [2, 1, 0, 0, 0, 0, 0])
      )
    );
    await assertSucceeds(
      setDoc(
        doc(db, "leaderboards", date, "answers", PROFILE_A),
        validPublicAnswers(date)
      )
    );
  });

  it("allows public (signed-out) reads of answer details", async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(
        doc(db, "leaderboards", date, "answers", PROFILE_A),
        validPublicAnswers(date)
      );
    });
    const db = testEnv.unauthenticatedContext().firestore();
    await assertSucceeds(
      getDoc(doc(db, "leaderboards", date, "answers", PROFILE_A))
    );
    await assertSucceeds(
      getDocs(collection(db, "leaderboards", date, "answers"))
    );
  });

  it("denies overwriting or deleting public answers", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    await assertSucceeds(
      setDoc(
        doc(db, "profiles", PROFILE_A, "scores", date),
        validScoreWithDetails(date, [1, 0, 0, 0, 0, 0, 0])
      )
    );
    const ref = doc(db, "leaderboards", date, "answers", PROFILE_A);
    await assertSucceeds(setDoc(ref, validPublicAnswers(date)));
    await assertFails(setDoc(ref, validPublicAnswers(date)));
    await assertFails(updateDoc(ref, { answersJson: "[]" }));
    await assertFails(deleteDoc(ref));
  });

  it("denies public answers that include email or auth uid fields", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    await assertSucceeds(
      setDoc(
        doc(db, "profiles", PROFILE_A, "scores", date),
        validScore(date, [1, 0, 0, 0, 0, 0, 0])
      )
    );
    await assertFails(
      setDoc(doc(db, "leaderboards", date, "answers", PROFILE_A), {
        ...validPublicAnswers(date),
        email: "leak@example.com",
      })
    );
    await assertFails(
      setDoc(doc(db, "leaderboards", date, "answers", PROFILE_A), {
        ...validPublicAnswers(date),
        uid: USER_A,
      })
    );
  });

  it("denies public answers without a matching score doc", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    await assertFails(
      setDoc(
        doc(db, "leaderboards", date, "answers", PROFILE_A),
        validPublicAnswers(date)
      )
    );
  });

  it("denies oversized answersJson", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    await assertSucceeds(
      setDoc(
        doc(db, "profiles", PROFILE_A, "scores", date),
        validScore(date, [1, 0, 0, 0, 0, 0, 0])
      )
    );
    await assertFails(
      setDoc(doc(db, "leaderboards", date, "answers", PROFILE_A), {
        date,
        answersJson: "x".repeat(12001),
      })
    );
  });

  it("denies another user writing under this profile’s answers path", async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, "users", USER_B), {
        profileId: PROFILE_B,
        username: "Beta_Two",
      });
      await setDoc(doc(db, "profiles", PROFILE_B), {
        username: "Beta_Two",
        createdAt: Timestamp.now(),
      });
      await setDoc(
        doc(db, "profiles", PROFILE_A, "scores", date),
        validScore(date, [1, 0, 0, 0, 0, 0, 0])
      );
    });
    const db = testEnv.authenticatedContext(USER_B).firestore();
    await assertFails(
      setDoc(
        doc(db, "leaderboards", date, "answers", PROFILE_A),
        validPublicAnswers(date)
      )
    );
  });

  it("denies unauthenticated public answer creates", async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(
        doc(db, "profiles", PROFILE_A, "scores", date),
        validScore(date, [1, 0, 0, 0, 0, 0, 0])
      );
    });
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(
      setDoc(
        doc(db, "leaderboards", date, "answers", PROFILE_A),
        validPublicAnswers(date)
      )
    );
  });

  it("still denies stuffing answersJson onto the leaderboard entry", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    const scorePayload = validScore(date, [1, 0, 0, 0, 0, 0, 0]);
    await assertSucceeds(
      setDoc(doc(db, "profiles", PROFILE_A, "scores", date), scorePayload)
    );
    await assertFails(
      setDoc(doc(db, "leaderboards", date, "entries", PROFILE_A), {
        ...validLeaderboardEntry(date, scorePayload.totalScore),
        answersJson: validPublicAnswers(date).answersJson,
      })
    );
  });
});

function validComment(date, username, profileId) {
  return {
    date,
    profileId: profileId || PROFILE_A,
    username: username || "Alpha_One",
    text: "That sports category was tough.",
    createdAt: Timestamp.now(),
    likeCount: 0,
  };
}

const CLIENT_LIKE_A = "clientlikeaaaaaaaaaa";
const CLIENT_LIKE_B = "clientlikebbbbbbbbbb";
const COMMENT_A = "commentaaaaaaaaaaaaaa";
const REPLY_A = "replyaaaaaaaaaaaaaaaa";

describe("day comments", () => {
  const date = pastDate();

  beforeEach(async () => {
    await seedOwnerA();
  });

  it("allows a signed-in profile owner to create a comment", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    await assertSucceeds(
      setDoc(
        doc(db, "dayComments", date, "comments", COMMENT_A),
        validComment(date)
      )
    );
  });

  it("allows public reads of comments and replies", async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(
        doc(db, "dayComments", date, "comments", COMMENT_A),
        validComment(date)
      );
      await setDoc(
        doc(db, "dayComments", date, "comments", COMMENT_A, "replies", REPLY_A),
        validComment(date)
      );
    });
    const db = testEnv.unauthenticatedContext().firestore();
    await assertSucceeds(
      getDoc(doc(db, "dayComments", date, "comments", COMMENT_A))
    );
    await assertSucceeds(
      getDocs(collection(db, "dayComments", date, "comments"))
    );
    await assertSucceeds(
      getDoc(
        doc(db, "dayComments", date, "comments", COMMENT_A, "replies", REPLY_A)
      )
    );
  });

  it("denies unauthenticated comment creates", async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(
      setDoc(
        doc(db, "dayComments", date, "comments", COMMENT_A),
        validComment(date)
      )
    );
  });

  it("denies comments that include email or auth uid fields", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    await assertFails(
      setDoc(doc(db, "dayComments", date, "comments", COMMENT_A), {
        ...validComment(date),
        email: "leak@example.com",
      })
    );
    await assertFails(
      setDoc(doc(db, "dayComments", date, "comments", COMMENT_A), {
        ...validComment(date),
        uid: USER_A,
      })
    );
  });

  it("denies comments with empty or oversized text", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    await assertFails(
      setDoc(doc(db, "dayComments", date, "comments", COMMENT_A), {
        ...validComment(date),
        text: "",
      })
    );
    await assertFails(
      setDoc(doc(db, "dayComments", date, "comments", COMMENT_A), {
        ...validComment(date),
        text: "x".repeat(401),
      })
    );
  });

  it("denies creating a comment with a non-zero likeCount", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    await assertFails(
      setDoc(doc(db, "dayComments", date, "comments", COMMENT_A), {
        ...validComment(date),
        likeCount: 3,
      })
    );
  });

  it("allows a signed-in user to reply under a comment", async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(
        doc(db, "dayComments", date, "comments", COMMENT_A),
        validComment(date)
      );
    });
    const db = testEnv.authenticatedContext(USER_A).firestore();
    await assertSucceeds(
      setDoc(
        doc(db, "dayComments", date, "comments", COMMENT_A, "replies", REPLY_A),
        validComment(date)
      )
    );
  });

  it("allows anonymous like receipt + likeCount bump together", async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(
        doc(db, "dayComments", date, "comments", COMMENT_A),
        validComment(date)
      );
    });
    const db = testEnv.unauthenticatedContext().firestore();
    const commentRef = doc(db, "dayComments", date, "comments", COMMENT_A);
    const likeRef = doc(
      db,
      "dayComments",
      date,
      "comments",
      COMMENT_A,
      "likes",
      CLIENT_LIKE_A
    );
    const batch = writeBatch(db);
    batch.set(likeRef, { createdAt: Timestamp.now() });
    batch.update(commentRef, { likeCount: 1 });
    await assertSucceeds(batch.commit());
  });

  it("denies reusing the same client like id on a comment", async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(
        doc(db, "dayComments", date, "comments", COMMENT_A),
        validComment(date)
      );
      await setDoc(
        doc(db, "dayComments", date, "comments", COMMENT_A, "likes", CLIENT_LIKE_A),
        { createdAt: Timestamp.now() }
      );
    });
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(
      setDoc(
        doc(
          db,
          "dayComments",
          date,
          "comments",
          COMMENT_A,
          "likes",
          CLIENT_LIKE_A
        ),
        { createdAt: Timestamp.now() }
      )
    );
  });

  it("denies likeCount jumps greater than +1", async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(
        doc(db, "dayComments", date, "comments", COMMENT_A),
        validComment(date)
      );
    });
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(
      updateDoc(doc(db, "dayComments", date, "comments", COMMENT_A), {
        likeCount: 5,
      })
    );
  });

  it("denies editing comment text after create", async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(
        doc(db, "dayComments", date, "comments", COMMENT_A),
        validComment(date)
      );
    });
    const db = testEnv.authenticatedContext(USER_A).firestore();
    await assertFails(
      updateDoc(doc(db, "dayComments", date, "comments", COMMENT_A), {
        text: "Edited after the fact",
      })
    );
  });

  it("denies deleting comments or likes", async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(
        doc(db, "dayComments", date, "comments", COMMENT_A),
        validComment(date)
      );
      await setDoc(
        doc(db, "dayComments", date, "comments", COMMENT_A, "likes", CLIENT_LIKE_A),
        { createdAt: Timestamp.now() }
      );
    });
    const db = testEnv.authenticatedContext(USER_A).firestore();
    await assertFails(
      deleteDoc(doc(db, "dayComments", date, "comments", COMMENT_A))
    );
    await assertFails(
      deleteDoc(
        doc(
          db,
          "dayComments",
          date,
          "comments",
          COMMENT_A,
          "likes",
          CLIENT_LIKE_A
        )
      )
    );
  });

  it("allows anonymous like bump on a reply", async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(
        doc(db, "dayComments", date, "comments", COMMENT_A),
        validComment(date)
      );
      await setDoc(
        doc(db, "dayComments", date, "comments", COMMENT_A, "replies", REPLY_A),
        validComment(date)
      );
    });
    const db = testEnv.unauthenticatedContext().firestore();
    const replyRef = doc(
      db,
      "dayComments",
      date,
      "comments",
      COMMENT_A,
      "replies",
      REPLY_A
    );
    const likeRef = doc(
      db,
      "dayComments",
      date,
      "comments",
      COMMENT_A,
      "replies",
      REPLY_A,
      "likes",
      CLIENT_LIKE_B
    );
    const batch = writeBatch(db);
    batch.set(likeRef, { createdAt: Timestamp.now() });
    batch.update(replyRef, { likeCount: 1 });
    await assertSucceeds(batch.commit());
  });

  it("denies future comment dates", async () => {
    const db = testEnv.authenticatedContext(USER_A).firestore();
    const bad = futureDate();
    await assertFails(
      setDoc(
        doc(db, "dayComments", bad, "comments", COMMENT_A),
        validComment(bad)
      )
    );
  });
});

describe("smoke", () => {
  it("loads non-empty rules", () => {
    assert.ok(RULES.includes("rules_version"));
    assert.ok(RULES.includes("match /users/{uid}"));
    assert.ok(RULES.includes("match /usernames/{nameKey}"));
    assert.ok(RULES.includes("match /scores/{dateId}"));
    assert.ok(RULES.includes("match /leaderboards/{dateId}"));
    assert.ok(RULES.includes("match /answers/{profileId}"));
    assert.ok(RULES.includes("match /dayComments/{dateId}"));
  });
});
