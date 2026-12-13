/**
 * Daily Trivia — Iteration 1 question bank.
 * Each entry: one question per category with accepted answers + aliases.
 * Expand later by adding more question objects or rotating by date.
 */
window.DAILY_TRIVIA_QUESTIONS = [
  {
    id: "history-1",
    category: "History",
    prompt: "Name as many of the original 13 colonies of the United States as you can.",
    timeLimit: 30,
    answers: [
      { canonical: "Delaware", aliases: ["de"] },
      { canonical: "Pennsylvania", aliases: ["pa", "penn"] },
      { canonical: "New Jersey", aliases: ["nj", "jersey"] },
      { canonical: "Georgia", aliases: ["ga"] },
      { canonical: "Connecticut", aliases: ["ct", "conn"] },
      {
        canonical: "Massachusetts",
        aliases: ["ma", "mass", "massachusetts bay", "massachusetts bay colony"],
      },
      { canonical: "Maryland", aliases: ["md"] },
      { canonical: "South Carolina", aliases: ["sc", "s carolina", "s. carolina"] },
      { canonical: "New Hampshire", aliases: ["nh"] },
      { canonical: "Virginia", aliases: ["va"] },
      { canonical: "New York", aliases: ["ny"] },
      { canonical: "North Carolina", aliases: ["nc", "n carolina", "n. carolina"] },
      {
        canonical: "Rhode Island",
        aliases: ["ri", "rhode island and providence plantations"],
      },
    ],
  },
  {
    id: "geography-1",
    category: "Geography",
    prompt: "Name as many countries that share a land border with Brazil as you can.",
    timeLimit: 30,
    answers: [
      { canonical: "Argentina", aliases: ["argentine republic"] },
      {
        canonical: "Bolivia",
        aliases: ["plurinational state of bolivia"],
      },
      { canonical: "Colombia", aliases: ["columbia", "republic of colombia"] },
      {
        canonical: "French Guiana",
        aliases: ["guyane", "guyane francaise", "france"],
      },
      { canonical: "Guyana", aliases: ["co-operative republic of guyana"] },
      { canonical: "Paraguay", aliases: ["republic of paraguay"] },
      { canonical: "Peru", aliases: ["republic of peru"] },
      { canonical: "Suriname", aliases: ["surinam", "republic of suriname"] },
      { canonical: "Uruguay", aliases: ["oriental republic of uruguay"] },
      {
        canonical: "Venezuela",
        aliases: ["bolivarian republic of venezuela"],
      },
    ],
  },
  {
    id: "science-1",
    category: "Science & Nature",
    prompt: "Name as many common cloud types (cloud genera) as you can.",
    timeLimit: 30,
    answers: [
      { canonical: "Cirrus", aliases: ["ci"] },
      { canonical: "Cirrocumulus", aliases: ["cc"] },
      { canonical: "Cirrostratus", aliases: ["cs"] },
      { canonical: "Altocumulus", aliases: ["ac"] },
      { canonical: "Altostratus", aliases: ["as"] },
      { canonical: "Nimbostratus", aliases: ["ns", "nimbus"] },
      { canonical: "Stratocumulus", aliases: ["sc"] },
      { canonical: "Stratus", aliases: ["st"] },
      { canonical: "Cumulus", aliases: ["cu"] },
      {
        canonical: "Cumulonimbus",
        aliases: ["cb", "thunderhead", "thundercloud"],
      },
    ],
  },
  {
    id: "sports-1",
    category: "Sports",
    prompt: "Name as many common player positions in American football as you can.",
    timeLimit: 30,
    answers: [
      {
        canonical: "Quarterback",
        aliases: ["qb", "signal caller"],
      },
      {
        canonical: "Running Back",
        aliases: ["rb", "halfback", "hb", "tailback", "tb", "fullback", "fb"],
      },
      {
        canonical: "Wide Receiver",
        aliases: ["wr", "receiver", "wideout"],
      },
      { canonical: "Tight End", aliases: ["te"] },
      {
        canonical: "Offensive Lineman",
        aliases: [
          "ol",
          "offensive line",
          "center",
          "c",
          "guard",
          "g",
          "offensive guard",
          "og",
          "tackle",
          "offensive tackle",
          "ot",
          "left tackle",
          "right tackle",
          "left guard",
          "right guard",
        ],
      },
      {
        canonical: "Defensive Lineman",
        aliases: [
          "dl",
          "defensive line",
          "defensive end",
          "de",
          "defensive tackle",
          "dt",
          "nose tackle",
          "nt",
        ],
      },
      {
        canonical: "Linebacker",
        aliases: ["lb", "middle linebacker", "mlb", "outside linebacker", "olb"],
      },
      {
        canonical: "Cornerback",
        aliases: ["cb", "corner"],
      },
      {
        canonical: "Safety",
        aliases: ["s", "free safety", "fs", "strong safety", "ss"],
      },
      { canonical: "Kicker", aliases: ["k", "placekicker", "pk"] },
      { canonical: "Punter", aliases: ["p"] },
      {
        canonical: "Long Snapper",
        aliases: ["ls", "snapper"],
      },
    ],
  },
  {
    id: "entertainment-1",
    category: "Entertainment",
    prompt: "Name as many Pixar theatrical feature films as you can.",
    timeLimit: 30,
    answers: [
      { canonical: "Toy Story", aliases: ["toystory"] },
      { canonical: "A Bug's Life", aliases: ["bugs life", "a bugs life"] },
      {
        canonical: "Toy Story 2",
        aliases: ["toystory 2", "toystory2"],
      },
      {
        canonical: "Monsters, Inc.",
        aliases: ["monsters inc", "monsters incorporated", "monster's inc"],
      },
      { canonical: "Finding Nemo", aliases: ["nemo"] },
      {
        canonical: "The Incredibles",
        aliases: ["incredibles"],
      },
      { canonical: "Cars", aliases: [] },
      { canonical: "Ratatouille", aliases: ["ratatouille"] },
      { canonical: "WALL-E", aliases: ["walle", "wall e"] },
      { canonical: "Up", aliases: [] },
      { canonical: "Toy Story 3", aliases: ["toystory 3", "toystory3"] },
      { canonical: "Cars 2", aliases: ["cars2"] },
      { canonical: "Brave", aliases: [] },
      {
        canonical: "Monsters University",
        aliases: ["monster university"],
      },
      { canonical: "Inside Out", aliases: ["insideout"] },
      {
        canonical: "The Good Dinosaur",
        aliases: ["good dinosaur"],
      },
      { canonical: "Finding Dory", aliases: ["dory"] },
      { canonical: "Cars 3", aliases: ["cars3"] },
      { canonical: "Coco", aliases: [] },
      {
        canonical: "Incredibles 2",
        aliases: ["the incredibles 2"],
      },
      { canonical: "Toy Story 4", aliases: ["toystory 4", "toystory4"] },
      { canonical: "Onward", aliases: [] },
      { canonical: "Soul", aliases: [] },
      { canonical: "Luca", aliases: [] },
      {
        canonical: "Turning Red",
        aliases: ["turningred"],
      },
      { canonical: "Lightyear", aliases: [] },
      {
        canonical: "Elemental",
        aliases: [],
      },
      {
        canonical: "Inside Out 2",
        aliases: ["insideout 2", "insideout2"],
      },
    ],
  },
  {
    id: "arts-1",
    category: "Arts & Literature",
    prompt: "Name as many plays written by William Shakespeare as you can.",
    timeLimit: 30,
    answers: [
      {
        canonical: "Romeo and Juliet",
        aliases: ["romeo & juliet", "romeo + juliet"],
      },
      { canonical: "Hamlet", aliases: ["the tragedy of hamlet"] },
      { canonical: "Macbeth", aliases: ["the scottish play", "mac beth"] },
      {
        canonical: "Othello",
        aliases: ["the tragedy of othello", "othello the moor of venice"],
      },
      {
        canonical: "King Lear",
        aliases: ["lear"],
      },
      {
        canonical: "A Midsummer Night's Dream",
        aliases: ["midsummer nights dream", "midsummer night's dream"],
      },
      {
        canonical: "Julius Caesar",
        aliases: ["caesar"],
      },
      {
        canonical: "The Tempest",
        aliases: ["tempest"],
      },
      {
        canonical: "Twelfth Night",
        aliases: ["12th night"],
      },
      {
        canonical: "Much Ado About Nothing",
        aliases: ["much ado"],
      },
      {
        canonical: "The Merchant of Venice",
        aliases: ["merchant of venice"],
      },
      {
        canonical: "As You Like It",
        aliases: [],
      },
      {
        canonical: "The Taming of the Shrew",
        aliases: ["taming of the shrew"],
      },
      {
        canonical: "Richard III",
        aliases: ["richard the third", "richard 3", "richard iii"],
      },
      {
        canonical: "Henry V",
        aliases: ["henry the fifth", "henry 5", "henry v"],
      },
      {
        canonical: "A Comedy of Errors",
        aliases: ["comedy of errors", "the comedy of errors"],
      },
      {
        canonical: "Antony and Cleopatra",
        aliases: ["anthony and cleopatra", "antony & cleopatra"],
      },
      {
        canonical: "The Winter's Tale",
        aliases: ["winters tale", "winter's tale"],
      },
    ],
  },
  {
    id: "general-1",
    category: "General Knowledge",
    prompt: "Name as many signs of the zodiac as you can.",
    timeLimit: 30,
    answers: [
      { canonical: "Aries", aliases: ["ram"] },
      { canonical: "Taurus", aliases: ["bull"] },
      { canonical: "Gemini", aliases: ["twins"] },
      { canonical: "Cancer", aliases: ["crab"] },
      { canonical: "Leo", aliases: ["lion"] },
      { canonical: "Virgo", aliases: ["maiden"] },
      { canonical: "Libra", aliases: ["scales", "balance"] },
      { canonical: "Scorpio", aliases: ["scorpius", "scorpion"] },
      {
        canonical: "Sagittarius",
        aliases: ["archer", "sagitarius"],
      },
      { canonical: "Capricorn", aliases: ["goat", "capricornus"] },
      { canonical: "Aquarius", aliases: ["water bearer", "waterbearer"] },
      { canonical: "Pisces", aliases: ["fish", "fishes"] },
    ],
  },
];
