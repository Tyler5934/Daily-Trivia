#!/usr/bin/env node
/**
 * Validate data/question-bank.json against the Daily Trivia schema.
 * No external deps — safe for GitHub Actions without secrets.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const BANK_PATH = resolve(ROOT, "data/question-bank.json");

const EXPECTED_CATEGORIES = [
  "History",
  "Geography",
  "Science & Nature",
  "Sports",
  "Entertainment",
  "Arts & Literature",
  "General Knowledge",
];

const CATEGORY_SLUGS = [
  "history",
  "geography",
  "science",
  "sports",
  "entertainment",
  "arts",
  "general",
];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const errors = [];

function fail(msg) {
  errors.push(msg);
}

function isNonEmptyString(v) {
  return typeof v === "string" && v.trim().length > 0;
}

function validateAnswer(answer, path) {
  if (!answer || typeof answer !== "object" || Array.isArray(answer)) {
    fail(`${path}: answer must be an object`);
    return;
  }
  if (!isNonEmptyString(answer.canonical)) {
    fail(`${path}.canonical: required non-empty string`);
  }
  if (!Array.isArray(answer.aliases)) {
    fail(`${path}.aliases: must be an array of strings`);
  } else {
    answer.aliases.forEach((alias, i) => {
      if (typeof alias !== "string") {
        fail(`${path}.aliases[${i}]: must be a string`);
      }
    });
  }
}

function validateQuestion(q, path, date, expectedCategory, expectedSlug) {
  if (!q || typeof q !== "object" || Array.isArray(q)) {
    fail(`${path}: question must be an object`);
    return;
  }
  const expectedId = `${date}-${expectedSlug}`;
  if (q.id !== expectedId) {
    fail(`${path}.id: expected "${expectedId}", got ${JSON.stringify(q.id)}`);
  }
  if (q.category !== expectedCategory) {
    fail(
      `${path}.category: expected "${expectedCategory}", got ${JSON.stringify(q.category)}`
    );
  }
  if (!isNonEmptyString(q.prompt)) {
    fail(`${path}.prompt: required non-empty string`);
  }
  if (
    typeof q.timeLimit !== "number" ||
    !Number.isInteger(q.timeLimit) ||
    q.timeLimit <= 0
  ) {
    fail(`${path}.timeLimit: must be a positive integer`);
  }
  if (!Array.isArray(q.answers)) {
    fail(`${path}.answers: must be an array`);
  } else {
    if (q.answers.length < 5) {
      fail(`${path}.answers: need at least 5 answers, got ${q.answers.length}`);
    }
    q.answers.forEach((a, i) => validateAnswer(a, `${path}.answers[${i}]`));
  }
}

function validateDay(day, path, seenDates, seenIds) {
  if (!day || typeof day !== "object" || Array.isArray(day)) {
    fail(`${path}: day must be an object`);
    return;
  }
  if (!DATE_RE.test(day.date || "")) {
    fail(`${path}.date: must be YYYY-MM-DD, got ${JSON.stringify(day.date)}`);
  } else if (seenDates.has(day.date)) {
    fail(`${path}.date: duplicate date "${day.date}"`);
  } else {
    seenDates.add(day.date);
  }

  if (!Array.isArray(day.questions)) {
    fail(`${path}.questions: must be an array`);
    return;
  }
  if (day.questions.length !== 7) {
    fail(
      `${path}.questions: expected exactly 7 questions, got ${day.questions.length}`
    );
  }

  day.questions.forEach((q, i) => {
    const category = EXPECTED_CATEGORIES[i];
    const slug = CATEGORY_SLUGS[i];
    if (!category) return;
    validateQuestion(q, `${path}.questions[${i}]`, day.date, category, slug);
    if (q && typeof q.id === "string") {
      if (seenIds.has(q.id)) {
        fail(`${path}.questions[${i}].id: duplicate id "${q.id}"`);
      } else {
        seenIds.add(q.id);
      }
    }
  });
}

function main() {
  let raw;
  try {
    raw = readFileSync(BANK_PATH, "utf8");
  } catch (err) {
    console.error(`Failed to read ${BANK_PATH}: ${err.message}`);
    process.exit(1);
  }

  let bank;
  try {
    bank = JSON.parse(raw);
  } catch (err) {
    console.error(`Invalid JSON in ${BANK_PATH}: ${err.message}`);
    process.exit(1);
  }

  if (!bank || typeof bank !== "object" || Array.isArray(bank)) {
    fail("root: must be an object");
  } else {
    if (bank.version !== 1) {
      fail(`version: expected 1, got ${JSON.stringify(bank.version)}`);
    }
    if (bank.timezone !== "America/New_York") {
      fail(
        `timezone: expected "America/New_York", got ${JSON.stringify(bank.timezone)}`
      );
    }
    if (!Array.isArray(bank.days)) {
      fail("days: must be an array");
    } else if (bank.days.length === 0) {
      fail("days: must contain at least one day");
    } else {
      const seenDates = new Set();
      const seenIds = new Set();
      bank.days.forEach((day, i) =>
        validateDay(day, `days[${i}]`, seenDates, seenIds)
      );

      // Prefer chronological order (game sorts at runtime; warn only).
      for (let i = 1; i < bank.days.length; i += 1) {
        const prev = bank.days[i - 1]?.date;
        const curr = bank.days[i]?.date;
        if (DATE_RE.test(prev || "") && DATE_RE.test(curr || "") && curr < prev) {
          console.warn(
            `warning: days not chronological at index ${i} (${prev} then ${curr})`
          );
        }
      }
    }
  }

  if (errors.length) {
    console.error(`question-bank validation failed (${errors.length} error(s)):`);
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }

  console.log(
    `OK: ${BANK_PATH} — ${bank.days.length} day(s), schema version ${bank.version}`
  );
}

main();
