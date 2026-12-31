"use strict";

const fs = require("fs");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const express = require("express");
const cors = require("cors");
const { Server } = require("socket.io");

const seedQuestionsModule = require("./data/seed-questions");
const shopCatalogModule = require("./data/shop-catalog");

// ==================== SHARED CATALOG & SEED CONTRACTS ====================
const QUESTIONS_ELMAS = Array.isArray(seedQuestionsModule.QUESTIONS_ELMAS)
  ? seedQuestionsModule.QUESTIONS_ELMAS
  : [];
const QUESTIONS_CEVHER = Array.isArray(seedQuestionsModule.QUESTIONS_CEVHER)
  ? seedQuestionsModule.QUESTIONS_CEVHER
  : [];
const DAILY_QUESTIONS = Array.isArray(seedQuestionsModule.DAILY_QUESTIONS)
  ? seedQuestionsModule.DAILY_QUESTIONS
  : [];

const CATALOG_LIST = Array.isArray(shopCatalogModule.SHOP_CATALOG)
  ? shopCatalogModule.SHOP_CATALOG
  : Object.values(shopCatalogModule.SHOP_CATALOG || {});
const CATALOG_MAP = new Map(CATALOG_LIST.map((item) => [item.id, item]));

const RARITIES = shopCatalogModule.RARITIES || {
  nadir: { label: "Nadir", color: "#3b82f6", bg: "#dbeafe", order: 1 },
  destansi: { label: "Destansı", color: "#9333ea", bg: "#f3e8ff", order: 2 },
  mistik: { label: "Mistik", color: "#0d9488", bg: "#ccfbf1", order: 3 },
  efsanevi: { label: "Efsanevi", color: "#d97706", bg: "#fef3c7", order: 4 }
};

const SLOTS = shopCatalogModule.SLOTS || {
  shoes: { label: "Ayakkabı", icon: "👟", required: true },
  pants: { label: "Pantolon / Şalvar", icon: "👖", required: true },
  top: { label: "Üst / Kaftan", icon: "🧥", required: true },
  hat: { label: "Şapka / Sarık / Taç", icon: "👑", required: false },
  cape: { label: "Pelerin", icon: "🦸", required: false }
};

const VALID_SLOTS = ["shoes", "pants", "top", "hat", "cape"];
const REQUIRED_SLOTS = ["shoes", "pants", "top"];

function resolveStarterForSlot(slot, preferredId) {
  if (preferredId && CATALOG_MAP.has(preferredId)) return preferredId;
  const freeItem = CATALOG_LIST.find((i) => i.slot === slot && i.price === 0);
  if (freeItem) return freeItem.id;
  if (REQUIRED_SLOTS.includes(slot)) {
    const firstInSlot = CATALOG_LIST.find((i) => i.slot === slot);
    return firstInSlot ? firstInSlot.id : null;
  }
  return null;
}

const rawDefaultEquipped = shopCatalogModule.DEFAULT_EQUIPPED || {
  shoes: "shoes_spor_mavi",
  pants: "pants_lacivert",
  top: "top_gomlek_beyaz",
  hat: "hat_takke_beyaz",
  cape: null
};

const DEFAULT_EQUIPPED = {
  shoes: resolveStarterForSlot("shoes", rawDefaultEquipped.shoes),
  pants: resolveStarterForSlot("pants", rawDefaultEquipped.pants),
  top: resolveStarterForSlot("top", rawDefaultEquipped.top),
  hat: rawDefaultEquipped.hat
    ? resolveStarterForSlot("hat", rawDefaultEquipped.hat)
    : null,
  cape: rawDefaultEquipped.cape && CATALOG_MAP.has(rawDefaultEquipped.cape)
    ? rawDefaultEquipped.cape
    : null
};

const STARTER_OWNED_IDS = Array.from(
  new Set([
    ...CATALOG_LIST.filter((i) => i.price === 0).map((i) => i.id),
    ...Object.values(DEFAULT_EQUIPPED).filter(Boolean)
  ])
);

// ==================== RANK SYSTEM (EXACT) ====================
const RANK_TIERS = [
  { min: 0,     name: "Bronz 3",  icon: "🥉", tier: "bronze",  coinBonus: 0 },
  { min: 300,   name: "Bronz 2",  icon: "🥉", tier: "bronze",  coinBonus: 1 },
  { min: 700,   name: "Bronz 1",  icon: "🥉", tier: "bronze",  coinBonus: 1 },
  { min: 1200,  name: "Gümüş 3",  icon: "🥈", tier: "silver",  coinBonus: 2 },
  { min: 1900,  name: "Gümüş 2",  icon: "🥈", tier: "silver",  coinBonus: 2 },
  { min: 2700,  name: "Gümüş 1",  icon: "🥈", tier: "silver",  coinBonus: 3 },
  { min: 3800,  name: "Altın 3",  icon: "🥇", tier: "gold",    coinBonus: 4 },
  { min: 5200,  name: "Altın 2",  icon: "🥇", tier: "gold",    coinBonus: 5 },
  { min: 7000,  name: "Altın 1",  icon: "🥇", tier: "gold",    coinBonus: 6 },
  { min: 9500,  name: "Elmas 3",  icon: "💎", tier: "diamond", coinBonus: 8 },
  { min: 12500, name: "Elmas 2",  icon: "💎", tier: "diamond", coinBonus: 10 },
  { min: 16000, name: "Elmas 1",  icon: "💎", tier: "diamond", coinBonus: 12 },
  { min: 20000, name: "Cevher",   icon: "👑", tier: "cevher",  coinBonus: 15 }
];

function getRankInfo(xp) {
  const safeXp = Math.max(0, Math.floor(Number(xp) || 0));
  let idx = 0;
  for (let i = 0; i < RANK_TIERS.length; i++) {
    if (safeXp >= RANK_TIERS[i].min) idx = i;
  }
  const cur = RANK_TIERS[idx];
  const next = RANK_TIERS[idx + 1] || null;
  if (!next) {
    return {
      name: cur.name,
      icon: cur.icon,
      tier: cur.tier,
      coinBonus: cur.coinBonus,
      xp: safeXp,
      nextName: null,
      remain: 0,
      pct: 100,
      min: cur.min,
      nextMin: cur.min
    };
  }
  const span = Math.max(1, next.min - cur.min);
  const pct = Math.min(100, Math.max(0, Math.round(((safeXp - cur.min) / span) * 100)));
  return {
    name: cur.name,
    icon: cur.icon,
    tier: cur.tier,
    coinBonus: cur.coinBonus,
    xp: safeXp,
    nextName: next.name,
    remain: Math.max(0, next.min - safeXp),
    pct,
    min: cur.min,
    nextMin: next.min
  };
}

// ==================== DAILY CALENDAR & TIMEZONE HELPERS ====================
const DAILY_CALENDAR = [10, 15, 20, 25, 30, 40, 75];
const DAY_MS = 24 * 3600 * 1000;

const istanbulFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Istanbul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});

function getIstanbulYMD(date = new Date()) {
  const parts = istanbulFormatter.formatToParts(date);
  let y = "2026";
  let m = "01";
  let d = "01";
  for (const p of parts) {
    if (p.type === "year") y = p.value;
    else if (p.type === "month") m = p.value;
    else if (p.type === "day") d = p.value;
  }
  return { y, m, d };
}

function computeIsoWeekKey(y, m, d) {
  const utc = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  const dayNum = utc.getUTCDay() || 7; // Mon=1 .. Sun=7
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const isoYear = utc.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNo = Math.ceil(((utc - yearStart) / DAY_MS + 1) / 7);
  return `${isoYear}-W${String(weekNo).padStart(2, "0")}`;
}

function getIstanbulKeys(date = new Date()) {
  const { y, m, d } = getIstanbulYMD(date);
  const daily = `${y}-${m}-${d}`;
  const monthly = `${y}-${m}`;
  const weekly = computeIsoWeekKey(y, m, d);

  const prevUtc = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d) - 1));
  const py = String(prevUtc.getUTCFullYear());
  const pm = String(prevUtc.getUTCMonth() + 1).padStart(2, "0");
  const pd = String(prevUtc.getUTCDate()).padStart(2, "0");
  const yesterday = `${py}-${pm}-${pd}`;

  return { daily, weekly, monthly, yesterday };
}

// ==================== QUESTION NORMALIZATION ====================
function defaultLabelForType(type) {
  if (type === "tf") return "Doğru / Yanlış";
  if (type === "short") return "Kısa Cevap (Yazarak)";
  if (type === "puzzle") return "Sıralama (Puzzle)";
  return "Çoktan Seçmeli";
}

function normalizeQuestion(raw, indexHint = null) {
  const prefix = indexHint !== null ? `Soru #${indexHint + 1}: ` : "";
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: `${prefix}Geçersiz soru formatı.` };
  }

  let type = String(raw.type || "").trim().toLowerCase();
  if (!type) {
    if (Array.isArray(raw.items)) type = "puzzle";
    else if (Array.isArray(raw.answers)) type = "short";
    else if (
      Array.isArray(raw.options) &&
      raw.options.length === 2 &&
      raw.options.some((o) => /^doğru$/i.test(String(o).trim()))
    ) {
      type = "tf";
    } else {
      type = "mcq";
    }
  }

  if (!["mcq", "tf", "short", "puzzle"].includes(type)) {
    return {
      ok: false,
      error: `${prefix}Geçersiz soru tipi "${type}". (mcq, tf, short, puzzle olmalı)`
    };
  }

  const text = String(raw.text || raw.question || "").trim();
  if (!text) {
    return { ok: false, error: `${prefix}Soru metni (text) boş olamaz.` };
  }

  const time = Math.max(
    5,
    Math.min(180, Math.round(Number(raw.time) || (type === "mcq" || type === "puzzle" ? 30 : 20)))
  );
  const label = String(raw.label || defaultLabelForType(type)).trim();

  if (type === "tf") {
    const options =
      Array.isArray(raw.options) && raw.options.length === 2
        ? raw.options.map((o) => String(o).trim())
        : ["Doğru", "Yanlış"];
    let answer = raw.answer;
    if (typeof answer === "boolean") {
      answer = answer ? 0 : 1;
    } else if (typeof answer === "string") {
      const s = answer.trim().toLowerCase();
      if (s === "0" || s === "doğru" || s === "dogru" || s === "d" || s === "true") answer = 0;
      else if (s === "1" || s === "yanlış" || s === "yanlis" || s === "y" || s === "false") answer = 1;
      else answer = Number(s);
    } else {
      answer = Number(answer);
    }
    if (answer !== 0 && answer !== 1) {
      return { ok: false, error: `${prefix}Doğru/Yanlış sorusunda answer 0 veya 1 olmalıdır.` };
    }
    return {
      ok: true,
      question: { type: "tf", label, time, text, options, answer }
    };
  }

  if (type === "mcq") {
    const options = Array.isArray(raw.options)
      ? raw.options.map((o) => String(o ?? "").trim()).filter((o) => o.length > 0)
      : [];
    if (options.length < 2) {
      return { ok: false, error: `${prefix}Çoktan seçmeli soruda en az 2 şık (options) olmalıdır.` };
    }
    let answer = raw.answer;
    if (typeof answer === "string") {
      const trimmed = answer.trim();
      const upper = trimmed.toUpperCase();
      const letterIdx = ["A", "B", "C", "D", "E", "F"].indexOf(upper);
      if (letterIdx !== -1 && letterIdx < options.length) {
        answer = letterIdx;
      } else if (/^\d+$/.test(trimmed)) {
        answer = Number(trimmed);
      } else {
        const matchIdx = options.findIndex((o) => o.toLowerCase() === trimmed.toLowerCase());
        answer = matchIdx;
      }
    } else {
      answer = Number(answer);
    }
    if (!Number.isInteger(answer) || answer < 0 || answer >= options.length) {
      return {
        ok: false,
        error: `${prefix}Doğru şık indeksi (answer) 0 ile ${options.length - 1} arasında olmalıdır.`
      };
    }
    return {
      ok: true,
      question: { type: "mcq", label, time, text, options, answer }
    };
  }

  if (type === "short") {
    let answers = [];
    if (Array.isArray(raw.answers)) {
      answers = raw.answers.map((a) => String(a ?? "").trim()).filter(Boolean);
    } else if (typeof raw.answers === "string") {
      answers = raw.answers.split(",").map((a) => a.trim()).filter(Boolean);
    } else if (Array.isArray(raw.answer)) {
      answers = raw.answer.map((a) => String(a ?? "").trim()).filter(Boolean);
    } else if (raw.answer !== undefined && raw.answer !== null) {
      answers = String(raw.answer).split(",").map((a) => a.trim()).filter(Boolean);
    }
    if (answers.length === 0) {
      return { ok: false, error: `${prefix}Kısa cevaplı soruda kabul edilen cevap (answers) boş olamaz.` };
    }
    return {
      ok: true,
      question: { type: "short", label, time, text, answers }
    };
  }

  // puzzle
  let items = [];
  if (Array.isArray(raw.items)) {
    items = raw.items.map((it) => String(it ?? "").trim()).filter(Boolean);
  } else if (Array.isArray(raw.words)) {
    items = raw.words.map((it) => String(it ?? "").trim()).filter(Boolean);
  } else if (typeof raw.items === "string") {
    items = raw.items.split("|").map((it) => it.trim()).filter(Boolean);
  }
  if (items.length < 2) {
    return { ok: false, error: `${prefix}Sıralama (puzzle) sorusunda en az 2 parça (items) olmalıdır.` };
  }
  return {
    ok: true,
    question: { type: "puzzle", label, time, text, items }
  };
}

// ==================== ATOMIC PERSISTENCE & AUTO-SEED ====================
const DATA_DIR = path.join(__dirname, "data");
const DB_PATH = path.join(DATA_DIR, "db.json");

function pickCatalogId(slot, preferredIds = [], preferredRarities = []) {
  for (const id of preferredIds) {
    const item = CATALOG_MAP.get(id);
    if (item && item.slot === slot) return item.id;
  }
  for (const rarity of preferredRarities) {
    const found = CATALOG_LIST.find((i) => i.slot === slot && i.rarity === rarity);
    if (found) return found.id;
  }
  return DEFAULT_EQUIPPED[slot] ?? null;
}

function normalizeStudentOutfit(student) {
  if (!Array.isArray(student.owned)) student.owned = [];
  const ownedSet = new Set([...STARTER_OWNED_IDS, ...student.owned.filter((id) => CATALOG_MAP.has(id))]);

  const eq = student.equipped && typeof student.equipped === "object" ? student.equipped : {};
  const nextEquipped = {};
  for (const slot of VALID_SLOTS) {
    const curId = eq[slot];
    const item = curId ? CATALOG_MAP.get(curId) : null;
    if (item && item.slot === slot) {
      nextEquipped[slot] = item.id;
      ownedSet.add(item.id);
    } else if (REQUIRED_SLOTS.includes(slot)) {
      nextEquipped[slot] = DEFAULT_EQUIPPED[slot];
      if (nextEquipped[slot]) ownedSet.add(nextEquipped[slot]);
    } else {
      nextEquipped[slot] = curId === undefined ? DEFAULT_EQUIPPED[slot] : null;
      if (nextEquipped[slot]) ownedSet.add(nextEquipped[slot]);
    }
  }
  student.equipped = nextEquipped;
  student.owned = Array.from(ownedSet);
}

function buildSeedDb() {
  const keys = getIstanbulKeys();
  const now = Date.now();

  const elmasSeed = QUESTIONS_ELMAS.map((q) => {
    const res = normalizeQuestion(q);
    return res.ok ? res.question : q;
  });
  const cevherSeed = QUESTIONS_CEVHER.map((q) => {
    const res = normalizeQuestion(q);
    return res.ok ? res.question : q;
  });
  const dailySeed = DAILY_QUESTIONS.filter((d) => d && d.question).map((d, idx) => ({
    id: d.id || `dq_seed_${idx + 1}`,
    infoTitle: d.infoTitle || "Günün Bilgisi",
    infoBody: d.infoBody || "",
    infoIcon: d.infoIcon || "🕌",
    question: d.question
  }));

  // Sample wrong questions for Yusuf (100001): 2 DUE + 1 UPCOMING
  const wQ1 = elmasSeed[3] || elmasSeed[0] || {
    type: "mcq",
    label: "Çoktan Seçmeli",
    time: 20,
    text: "“Yoksa onlar hiçbir şey olmadan mı yaratıldılar?” âyeti hangi sûrededir?",
    options: ["Tûr Suresi", "Fatiha Suresi", "Kevser Suresi", "İhlas Suresi"],
    answer: 0
  };
  const wQ2 = elmasSeed[4] || elmasSeed[1] || {
    type: "mcq",
    label: "Çoktan Seçmeli",
    time: 20,
    text: "Allah’ın dinini insanlara açıklayan ve uygulayarak öğreten görev nedir?",
    options: ["Hâfız", "Müezzin", "Şâri", "İmam"],
    answer: 2
  };
  const wQ3 = elmasSeed[7] || elmasSeed[2] || {
    type: "mcq",
    label: "Kelime Bilgisi",
    time: 20,
    text: "“Fıtrat” kelimesi ne anlama gelir?",
    options: ["Ölçü ve düzen", "Yaratılış", "Açık olmak", "Yolculuk"],
    answer: 1
  };

  const yusufWrongs = [
    {
      id: "w_seed_100001_1",
      question: JSON.parse(JSON.stringify(wQ1)),
      series: "elmas",
      category: "Elmas Serisi",
      wrongAt: now - 4 * DAY_MS,
      unlockedAt: now - 1 * DAY_MS, // DUE now!
      normalXp: 12,
      normalCoins: 5
    },
    {
      id: "w_seed_100001_2",
      question: JSON.parse(JSON.stringify(wQ2)),
      series: "elmas",
      category: "Elmas Serisi",
      wrongAt: now - 3.5 * DAY_MS,
      unlockedAt: now - 2 * 3600 * 1000, // DUE now!
      normalXp: 12,
      normalCoins: 5
    },
    {
      id: "w_seed_100001_3",
      question: JSON.parse(JSON.stringify(wQ3)),
      series: "elmas",
      category: "Elmas Serisi",
      wrongAt: now - 1 * DAY_MS,
      unlockedAt: now + 2 * DAY_MS, // UPCOMING in 2 days
      normalXp: 12,
      normalCoins: 5
    }
  ];

  function makeStudent({
    code,
    name,
    grade,
    xp,
    coins,
    streak,
    daily,
    weekly,
    monthly,
    loginCycleDay = 0,
    equipped,
    extraOwned = [],
    wrongs = [],
    stats = {}
  }) {
    const s = {
      code,
      name,
      grade,
      xp,
      coins,
      streak,
      lastActiveDate: keys.yesterday,
      loginCycleDay,
      lastClaimedDayIndex: loginCycleDay > 0 ? loginCycleDay - 1 : 0,
      lastLoginRewardDate: null,
      lastDailyQuestionDate: null,
      lastDailyAnswer: null,
      periodScores: { daily, weekly, monthly },
      periodKeys: {
        daily: keys.daily,
        weekly: keys.weekly,
        monthly: keys.monthly
      },
      stats: {
        quizzesDone: stats.quizzesDone ?? Math.max(1, Math.round(xp / 250)),
        vsWins: stats.vsWins ?? Math.max(0, Math.round(xp / 600)),
        vsPlayed: stats.vsPlayed ?? Math.max(1, Math.round(xp / 400))
      },
      owned: [...STARTER_OWNED_IDS, ...extraOwned],
      equipped: equipped || { ...DEFAULT_EQUIPPED },
      wrongs
    };
    normalizeStudentOutfit(s);
    return s;
  }

  const students = {
    "100001": makeStudent({
      code: "100001",
      name: "Yusuf Yılmaz",
      grade: "5. Sınıf",
      xp: 1350,
      coins: 650,
      streak: 5,
      daily: 180,
      weekly: 620,
      monthly: 1450,
      loginCycleDay: 2,
      equipped: { ...DEFAULT_EQUIPPED },
      wrongs: yusufWrongs,
      stats: { quizzesDone: 8, vsWins: 4, vsPlayed: 6 }
    }),
    "100002": makeStudent({
      code: "100002",
      name: "Zeynep Kaya",
      grade: "6. Sınıf",
      xp: 5600,
      coins: 1200,
      streak: 9,
      daily: 260,
      weekly: 980,
      monthly: 2300,
      loginCycleDay: 4,
      equipped: {
        shoes: pickCatalogId("shoes", ["shoes_cizme_turkuaz", "shoes_mest_bordo"], ["mistik", "destansi"]),
        pants: pickCatalogId("pants", ["pants_zumrut_salvar"], ["destansi", "mistik"]),
        top: pickCatalogId("top", ["top_osmanli_kaftan", "top_tunik_yesil"], ["mistik", "destansi"]),
        hat: pickCatalogId("hat", ["hat_sarik_zumrut", "hat_sarik_beyaz"], ["mistik", "destansi"]),
        cape: pickCatalogId("cape", ["cape_hilal_mistik", "cape_islemeli_bordo"], ["mistik", "destansi"])
      },
      stats: { quizzesDone: 18, vsWins: 11, vsPlayed: 15 }
    }),
    "100003": makeStudent({
      code: "100003",
      name: "Ali Demir",
      grade: "5. Sınıf",
      xp: 3100,
      coins: 420,
      streak: 4,
      daily: 140,
      weekly: 540,
      monthly: 1200,
      loginCycleDay: 1,
      equipped: {
        shoes: pickCatalogId("shoes", ["shoes_mest_bordo", "shoes_mest_kahve"], ["destansi", "nadir"]),
        pants: pickCatalogId("pants", ["pants_krem_salvar"], ["nadir"]),
        top: pickCatalogId("top", ["top_tunik_yesil"], ["destansi"]),
        hat: pickCatalogId("hat", ["hat_fes_bordo"], ["destansi"]),
        cape: pickCatalogId("cape", ["cape_basit_lacivert"], ["nadir"])
      },
      stats: { quizzesDone: 12, vsWins: 6, vsPlayed: 10 }
    }),
    "100004": makeStudent({
      code: "100004",
      name: "Meryem Çelik",
      grade: "7. Sınıf",
      xp: 21500,
      coins: 2500,
      streak: 14,
      daily: 320,
      weekly: 1280,
      monthly: 3400,
      loginCycleDay: 6,
      equipped: {
        shoes: pickCatalogId("shoes", ["shoes_altin_cizme"], ["efsanevi"]),
        pants: pickCatalogId("pants", ["pants_sirmali_sultan"], ["efsanevi"]),
        top: pickCatalogId("top", ["top_sultan_kaftani"], ["efsanevi"]),
        hat: pickCatalogId("hat", ["hat_padisah_sarigi", "hat_cevher_nur_taci"], ["efsanevi"]),
        cape: pickCatalogId("cape", ["cape_selcuklu_altin"], ["efsanevi"])
      },
      extraOwned: [
        pickCatalogId("hat", ["hat_cevher_nur_taci"], ["efsanevi"]),
        pickCatalogId("hat", ["hat_altin_sultan_taci"], ["efsanevi"])
      ].filter(Boolean),
      stats: { quizzesDone: 42, vsWins: 29, vsPlayed: 34 }
    }),
    "100005": makeStudent({
      code: "100005",
      name: "Kerem Arslan",
      grade: "6. Sınıf",
      xp: 850,
      coins: 300,
      streak: 2,
      daily: 90,
      weekly: 310,
      monthly: 780,
      loginCycleDay: 0,
      equipped: {
        shoes: pickCatalogId("shoes", ["shoes_mest_kahve"], ["nadir"]),
        pants: DEFAULT_EQUIPPED.pants,
        top: pickCatalogId("top", ["top_tshirt_turkuaz"], ["nadir"]),
        hat: pickCatalogId("hat", ["hat_takke_zumrut"], ["nadir"]),
        cape: null
      },
      stats: { quizzesDone: 5, vsWins: 2, vsPlayed: 5 }
    }),
    "100006": makeStudent({
      code: "100006",
      name: "Fatma Şahin",
      grade: "8. Sınıf",
      xp: 9800,
      coins: 900,
      streak: 7,
      daily: 210,
      weekly: 760,
      monthly: 1850,
      loginCycleDay: 3,
      equipped: {
        shoes: pickCatalogId("shoes", ["shoes_cizme_turkuaz"], ["mistik"]),
        pants: pickCatalogId("pants", ["pants_bordo_sirmali"], ["mistik"]),
        top: pickCatalogId("top", ["top_tunik_lacivert"], ["destansi"]),
        hat: pickCatalogId("hat", ["hat_altin_sultan_taci"], ["efsanevi"]),
        cape: pickCatalogId("cape", ["cape_islemeli_bordo"], ["destansi"])
      },
      stats: { quizzesDone: 25, vsWins: 16, vsPlayed: 22 }
    })
  };

  return {
    students,
    weekTitle: "1. Hafta · Tevhid, Niyet ve Tefekkür Yarışması",
    weekTitles: {
      elmas: "1. Hafta · Elmas Serisi Yarışması",
      cevher: "1. Hafta · Cevher Serisi Yarışması"
    },
    questions: {
      elmas: elmasSeed,
      cevher: cevherSeed
    },
    dailyQuestions: dailySeed,
    customDailyByDate: {},
    meta: {
      createdAt: new Date().toISOString()
    }
  };
}

let db = null;

function saveDb() {
  if (!db) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const payload = JSON.stringify(db, null, 2);
  const tmpPath = path.join(
    DATA_DIR,
    `db.json.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`
  );
  fs.writeFileSync(tmpPath, payload, "utf8");
  try {
    fs.renameSync(tmpPath, DB_PATH);
  } catch (err) {
    // Graceful fallback if Windows OneDrive/Defender briefly locks rename target
    if (err && (err.code === "EPERM" || err.code === "EACCES" || err.code === "EBUSY")) {
      fs.copyFileSync(tmpPath, DB_PATH);
      try {
        fs.unlinkSync(tmpPath);
      } catch (_) {}
    } else {
      try {
        fs.unlinkSync(tmpPath);
      } catch (_) {}
      throw err;
    }
  }
}

function loadDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_PATH)) {
    db = buildSeedDb();
    saveDb();
    return;
  }
  try {
    const raw = fs.readFileSync(DB_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !parsed.students) {
      throw new Error("Invalid db.json root structure");
    }
    db = parsed;
    if (!db.questions || typeof db.questions !== "object") {
      db.questions = { elmas: [...QUESTIONS_ELMAS], cevher: [...QUESTIONS_CEVHER] };
    }
    if (!Array.isArray(db.questions.elmas)) db.questions.elmas = [...QUESTIONS_ELMAS];
    if (!Array.isArray(db.questions.cevher)) db.questions.cevher = [...QUESTIONS_CEVHER];
    if (!Array.isArray(db.dailyQuestions)) db.dailyQuestions = [...DAILY_QUESTIONS];
    if (!db.customDailyByDate || typeof db.customDailyByDate !== "object") {
      db.customDailyByDate = {};
    }
    if (!db.weekTitle) db.weekTitle = "Haftalık Cevher Akademi Yarışması";
    if (!db.weekTitles || typeof db.weekTitles !== "object") {
      db.weekTitles = { elmas: db.weekTitle, cevher: db.weekTitle };
    }
    for (const s of Object.values(db.students)) {
      if (!s.periodScores) s.periodScores = { daily: 0, weekly: 0, monthly: 0 };
      if (!s.periodKeys) s.periodKeys = getIstanbulKeys();
      if (!s.stats) s.stats = { quizzesDone: 0, vsWins: 0, vsPlayed: 0 };
      if (!Array.isArray(s.wrongs)) s.wrongs = [];
      normalizeStudentOutfit(s);
    }
  } catch (err) {
    console.error("[DB] db.json okunamadı, yedeklenip yeniden oluşturuluyor:", err.message);
    try {
      fs.copyFileSync(DB_PATH, `${DB_PATH}.corrupt.${Date.now()}.bak`);
    } catch (_) {}
    db = buildSeedDb();
    saveDb();
  }
}

loadDb();

// ==================== STUDENT PERIOD, STREAK & HELPERS ====================
function syncStudentPeriods(student) {
  const keys = getIstanbulKeys();
  let changed = false;
  if (!student.periodScores) {
    student.periodScores = { daily: 0, weekly: 0, monthly: 0 };
    changed = true;
  }
  if (!student.periodKeys) {
    student.periodKeys = { daily: keys.daily, weekly: keys.weekly, monthly: keys.monthly };
    changed = true;
  }
  for (const period of ["daily", "weekly", "monthly"]) {
    if (student.periodKeys[period] !== keys[period]) {
      student.periodScores[period] = 0;
      student.periodKeys[period] = keys[period];
      changed = true;
    }
  }
  return changed;
}

function syncAllStudents() {
  let anyChanged = false;
  for (const s of Object.values(db.students)) {
    if (syncStudentPeriods(s)) anyChanged = true;
  }
  if (anyChanged) saveDb();
}

function addPeriodScore(student, points) {
  syncStudentPeriods(student);
  const pts = Math.max(0, Math.round(Number(points) || 0));
  student.periodScores.daily = (student.periodScores.daily || 0) + pts;
  student.periodScores.weekly = (student.periodScores.weekly || 0) + pts;
  student.periodScores.monthly = (student.periodScores.monthly || 0) + pts;
}

function recordActivity(student) {
  const { daily: today, yesterday } = getIstanbulKeys();
  if (student.lastActiveDate === today) {
    if (!student.streak || student.streak < 1) student.streak = 1;
    return;
  }
  if (student.lastActiveDate === yesterday) {
    student.streak = (Number(student.streak) || 0) + 1;
  } else {
    student.streak = 1;
  }
  student.lastActiveDate = today;
}

function getSeriesForGrade(grade) {
  return /[678]/.test(String(grade || "")) ? "cevher" : "elmas";
}

function getCategoryLabel(series) {
  return series === "cevher" ? "Cevher Serisi" : "Elmas Serisi";
}

function sanitizeStudent(student) {
  syncStudentPeriods(student);
  const now = Date.now();
  const wrongs = Array.isArray(student.wrongs) ? student.wrongs : [];
  const dueWrongsCount = wrongs.filter((w) => w.unlockedAt <= now).length;
  return {
    code: student.code,
    name: student.name,
    grade: student.grade,
    xp: student.xp,
    coins: student.coins,
    streak: student.streak || 0,
    lastActiveDate: student.lastActiveDate || null,
    loginCycleDay: student.loginCycleDay || 0,
    lastLoginRewardDate: student.lastLoginRewardDate || null,
    owned: student.owned,
    equipped: student.equipped,
    scores: {
      daily: student.periodScores.daily || 0,
      weekly: student.periodScores.weekly || 0,
      monthly: student.periodScores.monthly || 0
    },
    periodScores: {
      daily: student.periodScores.daily || 0,
      weekly: student.periodScores.weekly || 0,
      monthly: student.periodScores.monthly || 0
    },
    stats: {
      quizzesDone: student.stats?.quizzesDone || 0,
      vsWins: student.stats?.vsWins || 0,
      vsPlayed: student.stats?.vsPlayed || 0
    },
    rankInfo: getRankInfo(student.xp),
    dueWrongsCount,
    totalWrongsPending: wrongs.length
  };
}

function getDailyRewardInfo(student) {
  const today = getIstanbulKeys().daily;
  const canClaim = student.lastLoginRewardDate !== today;
  const cycle = ((Number(student.loginCycleDay) || 0) % 7 + 7) % 7;
  const dayIndex = canClaim
    ? cycle
    : (((Number(student.lastClaimedDayIndex) ?? cycle) % 7) + 7) % 7;
  return {
    canClaim,
    dayIndex,
    amount: DAILY_CALENDAR[dayIndex],
    calendar: DAILY_CALENDAR
  };
}

function getTodayDailyQuestion() {
  const today = getIstanbulKeys().daily;
  if (db.customDailyByDate && db.customDailyByDate[today]) {
    const custom = db.customDailyByDate[today];
    if (custom && custom.question) {
      return { ...custom, date: today };
    }
  }
  const list = Array.isArray(db.dailyQuestions)
    ? db.dailyQuestions.filter((d) => d && d.question)
    : [];
  if (list.length === 0) return null;

  // Deterministic rotation by Istanbul date ordinal
  const [y, m, d] = today.split("-").map(Number);
  const dayOrdinal = Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
  const picked = list[((dayOrdinal % list.length) + list.length) % list.length];
  return {
    id: picked.id || `dq_${today}`,
    date: today,
    infoTitle: picked.infoTitle || "Günün Bilgisi",
    infoBody: picked.infoBody || "",
    infoIcon: picked.infoIcon || "🕌",
    question: picked.question
  };
}

function resolveDailyRightIndex(question) {
  if (!question) return 0;
  if (typeof question.answer === "number" && Number.isInteger(question.answer)) {
    return question.answer;
  }
  const num = Number(question.answer);
  if (Number.isInteger(num) && num >= 0) return num;
  if (Array.isArray(question.options) && typeof question.answer === "string") {
    const idx = question.options.findIndex(
      (o) => String(o).trim().toLowerCase() === question.answer.trim().toLowerCase()
    );
    if (idx !== -1) return idx;
  }
  return 0;
}

// ==================== VS HELPERS (BOT & LIVE 1V1) ====================
function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildVsQuestionPool(preferredSeries = ["elmas"]) {
  const rawPool = [];
  const seenTexts = new Set();

  const pushUnique = (q) => {
    const norm = normalizeQuestion(q);
    if (!norm.ok) return;
    const key = `${norm.question.type}::${norm.question.text}`;
    if (!seenTexts.has(key)) {
      seenTexts.add(key);
      rawPool.push(norm.question);
    }
  };

  for (const s of preferredSeries) {
    for (const q of db.questions[s] || []) pushUnique(q);
  }
  for (const d of db.dailyQuestions || []) {
    if (d && d.question) pushUnique(d.question);
  }
  // Fallback to other weekly series if preferred series had 0 questions
  if (rawPool.length === 0) {
    for (const s of ["elmas", "cevher"]) {
      for (const q of db.questions[s] || []) pushUnique(q);
    }
  }

  if (rawPool.length === 0) return [];

  const picked = [];
  while (picked.length < 10) {
    const batch = shuffleArray(rawPool);
    for (const item of batch) {
      if (picked.length >= 10) break;
      picked.push(JSON.parse(JSON.stringify(item)));
    }
  }
  return picked;
}

const BOT_PROFILES = [
  {
    name: "Ahmet Selim (Bot)",
    equipped: {
      shoes: "shoes_mest_bordo",
      pants: "pants_zumrut_salvar",
      top: "top_tunik_yesil",
      hat: "hat_fes_bordo",
      cape: "cape_basit_lacivert"
    }
  },
  {
    name: "Elif Nur (Bot)",
    equipped: {
      shoes: "shoes_cizme_turkuaz",
      pants: "pants_bordo_sirmali",
      top: "top_osmanli_kaftan",
      hat: "hat_sarik_zumrut",
      cape: "cape_hilal_mistik"
    }
  },
  {
    name: "Ömer Faruk (Bot)",
    equipped: {
      shoes: "shoes_altin_cizme",
      pants: "pants_sirmali_sultan",
      top: "top_tunik_lacivert",
      hat: "hat_sarik_beyaz",
      cape: "cape_islemeli_bordo"
    }
  },
  {
    name: "Zehra Betül (Bot)",
    equipped: {
      shoes: "shoes_mest_kahve",
      pants: "pants_krem_salvar",
      top: "top_tshirt_turkuaz",
      hat: "hat_takke_zumrut",
      cape: "cape_basit_lacivert"
    }
  }
];

function createBotOpponent(student) {
  const persona = BOT_PROFILES[Math.floor(Math.random() * BOT_PROFILES.length)];
  const jitter = Math.floor((Math.random() - 0.35) * 1400);
  const botXp = Math.max(0, student.xp + jitter);
  const equipped = {};
  for (const slot of VALID_SLOTS) {
    const id = persona.equipped[slot];
    equipped[slot] = id && CATALOG_MAP.has(id) ? id : DEFAULT_EQUIPPED[slot];
  }
  return {
    name: persona.name,
    grade: student.grade,
    rankInfo: getRankInfo(botXp),
    equipped,
    isBot: true
  };
}

// ==================== EXPRESS APP & API ROUTES ====================
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST", "PUT", "DELETE"] }
});

const PORT = Number(process.env.PORT) || 3000;
const TEACHER_PASS = process.env.TEACHER_PASS || "cevher2026";

app.use(cors());
app.use(express.json({ limit: "4mb" }));

function getStudentOr404(code, res) {
  const cleanCode = String(code || "").trim();
  if (!cleanCode || !db.students[cleanCode]) {
    res.status(404).json({
      ok: false,
      error: "Öğrenci kodu bulunamadı. Lütfen kodunuzu kontrol edin."
    });
    return null;
  }
  const student = db.students[cleanCode];
  if (syncStudentPeriods(student)) saveDb();
  return student;
}

// 1. POST /api/login
app.post("/api/login", (req, res) => {
  const student = getStudentOr404(req.body?.code, res);
  if (!student) return;

  const today = getIstanbulKeys().daily;
  const rankInfo = getRankInfo(student.xp);
  const dailyReward = getDailyRewardInfo(student);
  const dq = getTodayDailyQuestion();
  const dailyQuestion = dq
    ? {
        doneToday: student.lastDailyQuestionDate === today,
        id: dq.id,
        date: dq.date,
        infoTitle: dq.infoTitle,
        infoBody: dq.infoBody,
        infoIcon: dq.infoIcon,
        question: dq.question
      }
    : null;

  const now = Date.now();
  const dueWrongsCount = student.wrongs.filter((w) => w.unlockedAt <= now).length;
  const totalWrongsPending = student.wrongs.length;

  return res.json({
    ok: true,
    student: sanitizeStudent(student),
    rankInfo,
    dailyReward,
    dailyQuestion,
    dueWrongsCount,
    totalWrongsPending
  });
});

// 2. POST /api/daily-login
app.post("/api/daily-login", (req, res) => {
  const student = getStudentOr404(req.body?.code, res);
  if (!student) return;

  const today = getIstanbulKeys().daily;
  if (student.lastLoginRewardDate === today) {
    return res.status(400).json({
      ok: false,
      error: "Bugünkü günlük giriş ödülünüzü zaten aldınız."
    });
  }

  const dayIndex = ((Number(student.loginCycleDay) || 0) % 7 + 7) % 7;
  const claimedAmount = DAILY_CALENDAR[dayIndex];

  student.coins += claimedAmount;
  student.lastLoginRewardDate = today;
  student.lastClaimedDayIndex = dayIndex;
  student.loginCycleDay = (dayIndex + 1) % 7;

  saveDb();

  return res.json({
    ok: true,
    claimedAmount,
    dayIndex,
    student: sanitizeStudent(student),
    rankInfo: getRankInfo(student.xp)
  });
});

// 3. GET /api/questions/weekly?code=...
app.get("/api/questions/weekly", (req, res) => {
  const code = String(req.query.code || "").trim();
  let series = "elmas";
  if (code) {
    const student = getStudentOr404(code, res);
    if (!student) return;
    series = getSeriesForGrade(student.grade);
  }
  const category = getCategoryLabel(series);
  const weekTitle =
    db.weekTitles?.[series] ||
    db.weekTitle ||
    `Haftalık ${category} Yarışması`;
  const questions = db.questions[series] || [];

  return res.json({
    ok: true,
    category,
    series,
    weekTitle,
    questions
  });
});

// 4. POST /api/quiz/submit
app.post("/api/quiz/submit", (req, res) => {
  const { code, answers, score, correctCount, totalCount } = req.body || {};
  const student = getStudentOr404(code, res);
  if (!student) return;

  const series = getSeriesForGrade(student.grade);
  const category = getCategoryLabel(series);
  const seriesQuestions = db.questions[series] || [];
  const ansList = Array.isArray(answers) ? answers : [];

  const safeTotal = Math.max(
    0,
    Number.isFinite(Number(totalCount))
      ? Math.round(Number(totalCount))
      : ansList.length || seriesQuestions.length
  );
  const safeCorrect = Math.min(
    safeTotal || Infinity,
    Math.max(
      0,
      Number.isFinite(Number(correctCount))
        ? Math.round(Number(correctCount))
        : ansList.filter((a) => a && a.ok).length
    )
  );

  // Fixed XP per correct answer (+12 XP) + completion bonus (+20 XP), NO rank XP bonus!
  const prevRankInfo = getRankInfo(student.xp);
  const xpGain = safeCorrect * 12 + (safeTotal > 0 ? 20 : 0);
  student.xp += xpGain;
  const rankInfo = getRankInfo(student.xp);
  const leveledUp = rankInfo.name !== prevRankInfo.name;
  const prevRank = prevRankInfo.name;

  const baseCoins =
    safeCorrect * 5 + (safeCorrect === safeTotal && safeTotal > 0 ? 25 : 0);
  const rankCoinBonus = rankInfo.coinBonus;
  const totalCoinsGain = baseCoins + rankCoinBonus;
  student.coins += totalCoinsGain;

  const rawScore = Number.isFinite(Number(score))
    ? Number(score)
    : safeCorrect * 20;
  const periodScoreGain = Math.min(2500, Math.max(0, Math.round(rawScore)));
  addPeriodScore(student, periodScoreGain);

  student.stats.quizzesDone = (student.stats.quizzesDone || 0) + 1;
  recordActivity(student);

  // Save wrong answers with 3-day lock (avoiding duplicate pending question text)
  const now = Date.now();
  let wrongSavedCount = 0;
  for (const a of ansList) {
    if (!a || a.ok) continue;
    const qObj = a.question || seriesQuestions[a.qIndex];
    if (!qObj || !qObj.text) continue;
    const alreadyPending = student.wrongs.some(
      (w) => w.question && w.question.text === qObj.text
    );
    if (!alreadyPending) {
      student.wrongs.push({
        id: `w_${crypto.randomBytes(6).toString("hex")}`,
        question: JSON.parse(JSON.stringify(qObj)),
        series,
        category,
        wrongAt: now,
        unlockedAt: now + 3 * DAY_MS,
        normalXp: 12,
        normalCoins: 5
      });
      wrongSavedCount++;
    }
  }

  const dueWrongsCount = student.wrongs.filter((w) => w.unlockedAt <= now).length;
  saveDb();

  return res.json({
    ok: true,
    xpGain,
    baseCoins,
    rankCoinBonus,
    totalCoinsGain,
    student: sanitizeStudent(student),
    rankInfo,
    leveledUp,
    prevRank,
    prevRankInfo,
    wrongSavedCount,
    dueWrongsCount
  });
});

// 5. GET /api/daily-question?code=...
app.get("/api/daily-question", (req, res) => {
  const code = String(req.query.code || "").trim();
  let student = null;
  if (code) {
    student = getStudentOr404(code, res);
    if (!student) return;
  }

  const dq = getTodayDailyQuestion();
  if (!dq) {
    return res.json({
      ok: true,
      doneToday: false,
      daily: null
    });
  }

  const today = getIstanbulKeys().daily;
  const doneToday = student ? student.lastDailyQuestionDate === today : false;

  return res.json({
    ok: true,
    doneToday,
    daily: dq
  });
});

// 6. POST /api/daily-question/submit
app.post("/api/daily-question/submit", (req, res) => {
  const { code, answerIndex } = req.body || {};
  const student = getStudentOr404(code, res);
  if (!student) return;

  const dq = getTodayDailyQuestion();
  if (!dq || !dq.question) {
    return res.status(400).json({
      ok: false,
      error: "Henüz günün sorusu eklenmedi."
    });
  }

  const today = getIstanbulKeys().daily;
  if (student.lastDailyQuestionDate === today) {
    return res.status(400).json({
      ok: false,
      error: "Günün sorusunu bugün zaten cevapladınız."
    });
  }

  const rightIndex = resolveDailyRightIndex(dq.question);
  const correct = Number(answerIndex) === Number(rightIndex);

  const prevRankInfo = getRankInfo(student.xp);
  const xpGain = correct ? 30 : 5;
  const baseCoins = correct ? 20 : 5;

  student.xp += xpGain;
  const rankInfo = getRankInfo(student.xp);
  const leveledUp = rankInfo.name !== prevRankInfo.name;
  const prevRank = prevRankInfo.name;

  const rankCoinBonus = rankInfo.coinBonus;
  const totalCoinsGain = baseCoins + rankCoinBonus;
  student.coins += totalCoinsGain;

  student.lastDailyQuestionDate = today;
  student.lastDailyAnswer = Number(answerIndex);

  if (correct) {
    addPeriodScore(student, 50);
  }
  recordActivity(student);
  saveDb();

  return res.json({
    ok: true,
    correct,
    rightIndex,
    xpGain,
    baseCoins,
    rankCoinBonus,
    totalCoinsGain,
    student: sanitizeStudent(student),
    rankInfo,
    leveledUp,
    prevRank,
    prevRankInfo
  });
});

// 7. GET /api/wrongs/due?code=...
app.get("/api/wrongs/due", (req, res) => {
  const student = getStudentOr404(req.query.code, res);
  if (!student) return;

  const now = Date.now();
  const due = student.wrongs.filter((w) => w.unlockedAt <= now);
  const upcoming = student.wrongs.filter((w) => w.unlockedAt > now);
  const nextUnlockAt =
    upcoming.length > 0
      ? Math.min(...upcoming.map((w) => w.unlockedAt))
      : null;

  return res.json({
    ok: true,
    due,
    upcomingCount: upcoming.length,
    nextUnlockAt
  });
});

// 8. POST /api/wrongs/solve
app.post("/api/wrongs/solve", (req, res) => {
  const { code, wrongId, ok: solvedOk } = req.body || {};
  const student = getStudentOr404(code, res);
  if (!student) return;

  const idx = student.wrongs.findIndex((w) => w.id === wrongId);
  if (idx === -1) {
    return res.status(404).json({
      ok: false,
      error: "Yanlış soru kaydı bulunamadı."
    });
  }

  const now = Date.now();
  const w = student.wrongs[idx];
  if (w.unlockedAt > now) {
    return res.status(400).json({
      ok: false,
      error: "Bu sorunun 3 günlük bekleme süresi henüz dolmadı."
    });
  }

  const prevRankInfo = getRankInfo(student.xp);
  const solved = Boolean(solvedOk);
  let xpGain = 0;
  let baseCoins = 0;
  let rankCoinBonus = 0;
  let coinsGain = 0;

  if (solved) {
    student.wrongs.splice(idx, 1);
    xpGain = Math.round((w.normalXp || 12) / 2);
    baseCoins = Math.round((w.normalCoins || 5) / 2);
    student.xp += xpGain;
    const updatedRank = getRankInfo(student.xp);
    rankCoinBonus = updatedRank.coinBonus;
    coinsGain = baseCoins + rankCoinBonus;
    student.coins += coinsGain;
    addPeriodScore(student, 25);
  } else {
    w.unlockedAt = now + DAY_MS;
  }

  recordActivity(student);
  const rankInfo = getRankInfo(student.xp);
  const remainingDue = student.wrongs.filter((item) => item.unlockedAt <= now).length;
  saveDb();

  return res.json({
    ok: true,
    solved,
    xpGain,
    baseCoins,
    rankCoinBonus,
    coinsGain,
    totalCoinsGain: coinsGain,
    student: sanitizeStudent(student),
    rankInfo,
    leveledUp: rankInfo.name !== prevRankInfo.name,
    prevRank: prevRankInfo.name,
    remainingDue
  });
});

// 9. GET /api/shop?code=...
app.get("/api/shop", (req, res) => {
  const code = String(req.query.code || "").trim();
  if (!code) {
    return res.json({
      ok: true,
      catalog: CATALOG_LIST,
      rarities: RARITIES,
      slots: SLOTS,
      owned: STARTER_OWNED_IDS,
      equipped: DEFAULT_EQUIPPED,
      coins: 0
    });
  }
  const student = getStudentOr404(code, res);
  if (!student) return;

  return res.json({
    ok: true,
    catalog: CATALOG_LIST,
    rarities: RARITIES,
    slots: SLOTS,
    owned: student.owned,
    equipped: student.equipped,
    coins: student.coins
  });
});

// 10. POST /api/shop/buy
app.post("/api/shop/buy", (req, res) => {
  const { code, itemId } = req.body || {};
  const student = getStudentOr404(code, res);
  if (!student) return;

  const item = CATALOG_MAP.get(itemId);
  if (!item) {
    return res.status(404).json({
      ok: false,
      error: "Ürün mağaza kataloğunda bulunamadı."
    });
  }

  if (student.owned.includes(item.id)) {
    return res.status(400).json({
      ok: false,
      error: "Bu ürüne zaten sahipsiniz."
    });
  }

  if (student.coins < item.price) {
    return res.status(400).json({
      ok: false,
      error: "Yeterli altınınız bulunmuyor."
    });
  }

  student.coins -= item.price;
  student.owned.push(item.id);
  saveDb();

  return res.json({
    ok: true,
    owned: student.owned,
    coins: student.coins,
    student: sanitizeStudent(student)
  });
});

// 11. POST /api/shop/equip
app.post("/api/shop/equip", (req, res) => {
  const { code, itemId } = req.body || {};
  let { slot } = req.body || {};
  const student = getStudentOr404(code, res);
  if (!student) return;

  if (!slot && itemId && CATALOG_MAP.has(itemId)) {
    slot = CATALOG_MAP.get(itemId).slot;
  }

  if (!VALID_SLOTS.includes(slot)) {
    return res.status(400).json({
      ok: false,
      error: "Geçersiz kıyafet yuvası (slot)."
    });
  }

  if (itemId === null || itemId === "" || itemId === "none") {
    if (REQUIRED_SLOTS.includes(slot)) {
      student.equipped[slot] = DEFAULT_EQUIPPED[slot];
    } else {
      student.equipped[slot] = null;
    }
    saveDb();
    return res.json({
      ok: true,
      equipped: student.equipped,
      student: sanitizeStudent(student)
    });
  }

  const item = CATALOG_MAP.get(itemId);
  if (!item || item.slot !== slot) {
    return res.status(400).json({
      ok: false,
      error: "Seçilen ürün bu yuvaya uygun değil."
    });
  }

  if (!student.owned.includes(item.id)) {
    if (item.price === 0) {
      student.owned.push(item.id);
    } else {
      return res.status(400).json({
        ok: false,
        error: "Önce bu ürünü mağazadan satın almalısınız."
      });
    }
  }

  student.equipped[slot] = item.id;
  saveDb();

  return res.json({
    ok: true,
    equipped: student.equipped,
    student: sanitizeStudent(student)
  });
});

// 12. GET /api/leaderboard?period=daily|weekly|monthly
app.get("/api/leaderboard", (req, res) => {
  const rawPeriod = String(req.query.period || "weekly").toLowerCase();
  const period = ["daily", "weekly", "monthly"].includes(rawPeriod)
    ? rawPeriod
    : "weekly";

  syncAllStudents();

  const list = Object.values(db.students)
    .map((s) => ({
      code: s.code,
      name: s.name,
      grade: s.grade,
      rankInfo: getRankInfo(s.xp),
      streak: s.streak || 0,
      periodScore: s.periodScores?.[period] || 0,
      xp: s.xp,
      coins: s.coins,
      equipped: s.equipped
    }))
    .sort((a, b) => {
      if (b.periodScore !== a.periodScore) return b.periodScore - a.periodScore;
      if (b.xp !== a.xp) return b.xp - a.xp;
      return a.name.localeCompare(b.name, "tr");
    });

  return res.json({
    ok: true,
    period,
    list
  });
});

// 13. GET /api/profile/:code
app.get("/api/profile/:code", (req, res) => {
  const student = getStudentOr404(req.params.code, res);
  if (!student) return;

  return res.json({
    ok: true,
    profile: {
      code: student.code,
      name: student.name,
      grade: student.grade,
      rankInfo: getRankInfo(student.xp),
      streak: student.streak || 0,
      xp: student.xp,
      coins: student.coins,
      scores: {
        daily: student.periodScores.daily || 0,
        weekly: student.periodScores.weekly || 0,
        monthly: student.periodScores.monthly || 0
      },
      stats: {
        quizzesDone: student.stats?.quizzesDone || 0,
        vsWins: student.stats?.vsWins || 0,
        vsPlayed: student.stats?.vsPlayed || 0
      },
      equipped: student.equipped
    }
  });
});

// 14. BOT VS (UNLIMITED MATCHES!)
const finishedBotMatches = new Set();

app.post("/api/vs/bot-start", (req, res) => {
  const student = getStudentOr404(req.body?.code, res);
  if (!student) return;

  const series = getSeriesForGrade(student.grade);
  const questions = buildVsQuestionPool([series]);
  if (questions.length === 0) {
    return res.status(400).json({
      ok: false,
      error: "VS için yeterli soru yok. Öğretmen panelinden soru ekleyin."
    });
  }

  const matchId = `bot_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const opponent = createBotOpponent(student);

  return res.json({
    ok: true,
    matchId,
    opponent,
    questions
  });
});

app.post("/api/vs/bot-finish", (req, res) => {
  const { code, matchId, playerScore, botScore } = req.body || {};
  const student = getStudentOr404(code, res);
  if (!student) return;

  if (matchId && finishedBotMatches.has(matchId)) {
    return res.status(400).json({
      ok: false,
      error: "Bu karşılaşma sonucu zaten kaydedildi."
    });
  }
  if (matchId) {
    finishedBotMatches.add(matchId);
    if (finishedBotMatches.size > 5000) {
      const first = finishedBotMatches.values().next().value;
      finishedBotMatches.delete(first);
    }
  }

  const pScore = Math.max(0, Math.round(Number(playerScore) || 0));
  const bScore = Math.max(0, Math.round(Number(botScore) || 0));
  const won = pScore > bScore;
  const draw = pScore === bScore;

  const xpGain = won ? 80 : draw ? 50 : 30;
  const baseCoins = won ? 50 : draw ? 30 : 15;

  const prevRankInfo = getRankInfo(student.xp);
  student.xp += xpGain;
  const rankInfo = getRankInfo(student.xp);
  const leveledUp = rankInfo.name !== prevRankInfo.name;
  const prevRank = prevRankInfo.name;

  const rankCoinBonus = rankInfo.coinBonus;
  const totalCoinsGain = baseCoins + rankCoinBonus;
  student.coins += totalCoinsGain;

  const lbPoints = Math.max(10, Math.min(500, Math.round(pScore / 10)));
  addPeriodScore(student, lbPoints);

  student.stats.vsPlayed = (student.stats.vsPlayed || 0) + 1;
  if (won) student.stats.vsWins = (student.stats.vsWins || 0) + 1;
  recordActivity(student);
  saveDb();

  return res.json({
    ok: true,
    won,
    draw,
    xpGain,
    baseCoins,
    rankCoinBonus,
    totalCoinsGain,
    student: sanitizeStudent(student),
    rankInfo,
    leveledUp,
    prevRank,
    prevRankInfo
  });
});

// ==================== TEACHER API ENDPOINTS ====================
function requireTeacher(req, res, next) {
  const pass = req.headers["x-teacher-pass"];
  if (!pass || pass !== TEACHER_PASS) {
    return res.status(401).json({
      ok: false,
      error: "Yetkisiz erişim: Öğretmen şifresi hatalı."
    });
  }
  return next();
}

app.get("/api/teacher/overview", requireTeacher, (req, res) => {
  syncAllStudents();
  const today = getIstanbulKeys().daily;
  const allStudents = Object.values(db.students)
    .map((s) => sanitizeStudent(s))
    .sort((a, b) => a.code.localeCompare(b.code, "tr"));

  const stats = {
    totalStudents: allStudents.length,
    activeToday: allStudents.filter((s) => s.lastActiveDate === today).length,
    totalQuizzesDone: allStudents.reduce((acc, s) => acc + (s.stats.quizzesDone || 0), 0),
    totalVsPlayed: allStudents.reduce((acc, s) => acc + (s.stats.vsPlayed || 0), 0),
    totalPendingWrongs: allStudents.reduce((acc, s) => acc + (s.totalWrongsPending || 0), 0),
    elmasQuestionsCount: (db.questions.elmas || []).length,
    cevherQuestionsCount: (db.questions.cevher || []).length,
    dailyQuestionsCount: (db.dailyQuestions || []).length
  };

  const questionsCounts = {
    elmas: (db.questions.elmas || []).length,
    cevher: (db.questions.cevher || []).length,
    daily: (db.dailyQuestions || []).length
  };

  return res.json({
    ok: true,
    stats,
    students: allStudents,
    questionsCounts,
    questions: {
      elmas: db.questions.elmas || [],
      cevher: db.questions.cevher || []
    },
    dailyQuestions: db.dailyQuestions || [],
    currentDailyQuestion: getTodayDailyQuestion(),
    weekTitle: db.weekTitle,
    weekTitles: db.weekTitles
  });
});

app.get("/api/teacher/questions", requireTeacher, (req, res) => {
  return res.json({
    ok: true,
    questionsCounts: {
      elmas: (db.questions.elmas || []).length,
      cevher: (db.questions.cevher || []).length,
      daily: (db.dailyQuestions || []).length
    },
    questions: {
      elmas: db.questions.elmas || [],
      cevher: db.questions.cevher || []
    },
    dailyQuestions: db.dailyQuestions || [],
    currentDailyQuestion: getTodayDailyQuestion(),
    weekTitle: db.weekTitle,
    weekTitles: db.weekTitles
  });
});

app.post("/api/teacher/students", requireTeacher, (req, res) => {
  const code = String(req.body?.code || "").trim();
  const name = String(req.body?.name || "").trim();
  const grade = String(req.body?.grade || "5. Sınıf").trim();

  if (!code || !name) {
    return res.status(400).json({
      ok: false,
      error: "Öğrenci kodu ve ad-soyad alanları zorunludur."
    });
  }

  const keys = getIstanbulKeys();
  const existing = db.students[code];
  if (existing) {
    existing.name = name;
    existing.grade = grade || existing.grade;
    saveDb();
    return res.json({
      ok: true,
      updated: true,
      student: sanitizeStudent(existing)
    });
  }

  const created = {
    code,
    name,
    grade: grade || "5. Sınıf",
    xp: 0,
    coins: 100,
    streak: 0,
    lastActiveDate: null,
    loginCycleDay: 0,
    lastClaimedDayIndex: 0,
    lastLoginRewardDate: null,
    lastDailyQuestionDate: null,
    lastDailyAnswer: null,
    periodScores: { daily: 0, weekly: 0, monthly: 0 },
    periodKeys: {
      daily: keys.daily,
      weekly: keys.weekly,
      monthly: keys.monthly
    },
    stats: { quizzesDone: 0, vsWins: 0, vsPlayed: 0 },
    owned: [...STARTER_OWNED_IDS],
    equipped: { ...DEFAULT_EQUIPPED },
    wrongs: []
  };
  normalizeStudentOutfit(created);
  db.students[code] = created;
  saveDb();

  return res.json({
    ok: true,
    created: true,
    student: sanitizeStudent(created)
  });
});

app.delete("/api/teacher/students/:code", requireTeacher, (req, res) => {
  const code = String(req.params.code || "").trim();
  if (!code || !db.students[code]) {
    return res.status(404).json({
      ok: false,
      error: "Silinecek öğrenci bulunamadı."
    });
  }
  delete db.students[code];
  saveDb();
  return res.json({ ok: true, deletedCode: code });
});

app.post("/api/teacher/questions", requireTeacher, (req, res) => {
  const { series, question, weekTitle } = req.body || {};
  if (series !== "elmas" && series !== "cevher") {
    return res.status(400).json({
      ok: false,
      error: "Geçersiz seri. 'elmas' veya 'cevher' seçilmelidir."
    });
  }

  if (typeof weekTitle === "string" && weekTitle.trim()) {
    db.weekTitle = weekTitle.trim();
    if (!db.weekTitles) db.weekTitles = {};
    db.weekTitles[series] = weekTitle.trim();
  }

  let addedQuestion = null;
  if (question) {
    const norm = normalizeQuestion(question);
    if (!norm.ok) {
      return res.status(400).json({ ok: false, error: norm.error });
    }
    if (!Array.isArray(db.questions[series])) db.questions[series] = [];
    db.questions[series].push(norm.question);
    addedQuestion = norm.question;
  }

  saveDb();
  return res.json({
    ok: true,
    series,
    weekTitle: db.weekTitles?.[series] || db.weekTitle,
    count: (db.questions[series] || []).length,
    question: addedQuestion,
    questions: db.questions[series]
  });
});

app.put("/api/teacher/questions/bulk", requireTeacher, (req, res) => {
  const { series, weekTitle, mode = "replace", questions } = req.body || {};
  if (series !== "elmas" && series !== "cevher") {
    return res.status(400).json({
      ok: false,
      error: "Geçersiz seri. 'elmas' veya 'cevher' seçilmelidir."
    });
  }
  if (!Array.isArray(questions)) {
    return res.status(400).json({
      ok: false,
      error: "Sorular (questions) bir JSON dizisi (array) olmalıdır."
    });
  }

  const normalizedList = [];
  for (let i = 0; i < questions.length; i++) {
    const norm = normalizeQuestion(questions[i], i);
    if (!norm.ok) {
      return res.status(400).json({ ok: false, error: norm.error });
    }
    normalizedList.push(norm.question);
  }

  if (typeof weekTitle === "string" && weekTitle.trim()) {
    db.weekTitle = weekTitle.trim();
    if (!db.weekTitles) db.weekTitles = {};
    db.weekTitles[series] = weekTitle.trim();
  }

  const cleanMode = mode === "append" ? "append" : "replace";
  if (cleanMode === "append") {
    db.questions[series] = [...(db.questions[series] || []), ...normalizedList];
  } else {
    db.questions[series] = normalizedList;
  }

  saveDb();
  return res.json({
    ok: true,
    series,
    mode: cleanMode,
    addedCount: normalizedList.length,
    totalCount: db.questions[series].length,
    weekTitle: db.weekTitles?.[series] || db.weekTitle,
    questions: db.questions[series]
  });
});

app.delete("/api/teacher/questions/:series/:index", requireTeacher, (req, res) => {
  const { series } = req.params;
  const idx = Number(req.params.index);
  if (series !== "elmas" && series !== "cevher") {
    return res.status(400).json({
      ok: false,
      error: "Geçersiz seri. 'elmas' veya 'cevher' olmalıdır."
    });
  }
  const list = db.questions[series] || [];
  if (!Number.isInteger(idx) || idx < 0 || idx >= list.length) {
    return res.status(404).json({
      ok: false,
      error: "Silinecek soru indeksi bulunamadı."
    });
  }
  const [removed] = list.splice(idx, 1);
  saveDb();
  return res.json({
    ok: true,
    series,
    deletedIndex: idx,
    removed,
    count: list.length,
    questions: list
  });
});

app.post("/api/teacher/daily-question", requireTeacher, (req, res) => {
  const { infoTitle, infoBody, infoIcon, question } = req.body || {};
  const cleanTitle = String(infoTitle || "").trim();
  const cleanBody = String(infoBody || "").trim();

  if (!cleanTitle || !cleanBody) {
    return res.status(400).json({
      ok: false,
      error: "Bilgi başlığı (infoTitle) ve bilgi metni (infoBody) zorunludur."
    });
  }

  const norm = normalizeQuestion({ ...(question || {}), type: question?.type || "mcq" });
  if (!norm.ok) {
    return res.status(400).json({ ok: false, error: norm.error });
  }
  if (norm.question.type !== "mcq" && norm.question.type !== "tf") {
    return res.status(400).json({
      ok: false,
      error: "Günün sorusu çoktan seçmeli (mcq) veya doğru/yanlış (tf) olmalıdır."
    });
  }

  const today = getIstanbulKeys().daily;
  const newDaily = {
    id: `dq_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
    infoTitle: cleanTitle,
    infoBody: cleanBody,
    infoIcon: String(infoIcon || "🕌").trim() || "🕌",
    question: norm.question
  };

  if (!Array.isArray(db.dailyQuestions)) db.dailyQuestions = [];
  db.dailyQuestions.push(newDaily);
  if (!db.customDailyByDate) db.customDailyByDate = {};
  db.customDailyByDate[today] = newDaily;

  saveDb();
  return res.json({
    ok: true,
    daily: { ...newDaily, date: today },
    dailyQuestions: db.dailyQuestions
  });
});

app.delete("/api/teacher/daily-question/:id", requireTeacher, (req, res) => {
  const targetId = String(req.params.id || "").trim();
  if (!targetId) {
    return res.status(400).json({ ok: false, error: "Soru ID belirtilmedi." });
  }
  const prevLen = (db.dailyQuestions || []).length;
  db.dailyQuestions = (db.dailyQuestions || []).filter((d) => d.id !== targetId);

  let clearedOverride = false;
  if (db.customDailyByDate) {
    for (const [dateKey, item] of Object.entries(db.customDailyByDate)) {
      if (item && item.id === targetId) {
        delete db.customDailyByDate[dateKey];
        clearedOverride = true;
      }
    }
  }

  if (db.dailyQuestions.length === prevLen && !clearedOverride) {
    return res.status(404).json({
      ok: false,
      error: "Silinecek günün sorusu bulunamadı."
    });
  }

  saveDb();
  return res.json({
    ok: true,
    deletedId: targetId,
    dailyQuestions: db.dailyQuestions,
    currentDailyQuestion: getTodayDailyQuestion()
  });
});

app.post("/api/teacher/unlock-wrongs", requireTeacher, (req, res) => {
  const code = String(req.body?.code || "").trim();
  const unlockAt = Date.now() - 1000;
  let unlockedCount = 0;

  if (code) {
    const student = db.students[code];
    if (!student) {
      return res.status(404).json({ ok: false, error: "Öğrenci bulunamadı." });
    }
    for (const w of student.wrongs || []) {
      if (w.unlockedAt > unlockAt) unlockedCount++;
      w.unlockedAt = unlockAt;
    }
  } else {
    for (const s of Object.values(db.students)) {
      for (const w of s.wrongs || []) {
        if (w.unlockedAt > unlockAt) unlockedCount++;
        w.unlockedAt = unlockAt;
      }
    }
  }

  saveDb();
  return res.json({ ok: true, unlockedCount });
});

app.post("/api/teacher/reset-period", requireTeacher, (req, res) => {
  const { period } = req.body || {};
  if (!["daily", "weekly", "monthly"].includes(period)) {
    return res.status(400).json({
      ok: false,
      error: "Geçersiz dönem. 'daily', 'weekly' veya 'monthly' olmalıdır."
    });
  }
  const keys = getIstanbulKeys();
  for (const s of Object.values(db.students)) {
    syncStudentPeriods(s);
    s.periodScores[period] = 0;
    s.periodKeys[period] = keys[period];
  }
  saveDb();
  return res.json({ ok: true, period });
});

// ==================== STATIC FILES & SPA FALLBACK ====================
const PUBLIC_DIR = path.join(__dirname, "public");
app.use(express.static(PUBLIC_DIR));

app.use("/api", (req, res) => {
  res.status(404).json({ ok: false, error: "API uç noktası bulunamadı." });
});

app.use((req, res, next) => {
  if (req.method !== "GET" && req.method !== "HEAD") return next();
  const pubIndex = path.join(PUBLIC_DIR, "index.html");
  if (fs.existsSync(pubIndex)) {
    return res.sendFile(pubIndex);
  }
  return res.status(404).send("Cevher Akademi yükleniyor...");
});

// ==================== SOCKET.IO REAL-TIME 1v1 VS ====================
const vsRooms = new Map(); // roomCode -> room object
const socketToRooms = new Map(); // socket.id -> Set<roomCode>

function generateRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  for (let attempt = 0; attempt < 20; attempt++) {
    let code = "";
    for (let i = 0; i < 6; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    if (!vsRooms.has(code)) return code;
  }
  return crypto.randomBytes(3).toString("hex").toUpperCase();
}

function trackSocketRoom(socketId, roomCode) {
  if (!socketToRooms.has(socketId)) socketToRooms.set(socketId, new Set());
  socketToRooms.get(socketId).add(roomCode);
}

function untrackSocketRoom(socketId, roomCode) {
  const set = socketToRooms.get(socketId);
  if (!set) return;
  set.delete(roomCode);
  if (set.size === 0) socketToRooms.delete(socketId);
}

function formatVsPlayer(p) {
  const s = db.students[p.code];
  return {
    code: p.code,
    name: s ? s.name : p.name,
    grade: s ? s.grade : p.grade,
    rankInfo: getRankInfo(s ? s.xp : p.xp),
    equipped: s ? s.equipped : p.equipped
  };
}

function finishVsRoom(room, options = {}) {
  if (!room || room.finished) return;
  room.finished = true;
  room.status = "finished";

  const { forfeitCode = null } = options;
  const [p1, p2] = room.players;
  const s1 = p1 ? room.scores[p1.code] || 0 : 0;
  const s2 = p2 ? room.scores[p2.code] || 0 : 0;

  let winnerCode = null;
  let draw = false;

  if (forfeitCode && p1 && p2) {
    winnerCode = p1.code === forfeitCode ? p2.code : p1.code;
    draw = false;
  } else if (p1 && p2) {
    if (s1 > s2) winnerCode = p1.code;
    else if (s2 > s1) winnerCode = p2.code;
    else draw = true;
  }

  const rewardsByCode = {};
  const results = [];

  for (const p of room.players) {
    const student = db.students[p.code];
    const score = room.scores[p.code] || 0;
    const playerAnswers = Object.values(room.answers[p.code] || {});
    const correctCount = playerAnswers.filter((a) => a.ok).length;
    const answeredCount = playerAnswers.length;
    const forfeited = forfeitCode === p.code;

    results.push({
      code: p.code,
      name: student ? student.name : p.name,
      grade: student ? student.grade : p.grade,
      equipped: student ? student.equipped : p.equipped,
      score,
      correctCount,
      answeredCount,
      forfeited
    });

    if (!student) continue;

    const won = winnerCode === p.code;
    const prevRankInfo = getRankInfo(student.xp);

    let xpGain = 0;
    let baseCoins = 0;
    let rankCoinBonus = 0;
    let totalCoinsGain = 0;

    if (forfeited) {
      // Forfeiting player gets 0 reward to prevent disconnect farming
      student.stats.vsPlayed = (student.stats.vsPlayed || 0) + 1;
    } else {
      xpGain = won ? 80 : draw ? 50 : 30;
      baseCoins = won ? 50 : draw ? 30 : 15;
      student.xp += xpGain;
      const updatedRank = getRankInfo(student.xp);
      rankCoinBonus = updatedRank.coinBonus;
      totalCoinsGain = baseCoins + rankCoinBonus;
      student.coins += totalCoinsGain;

      const lbPts = Math.max(10, Math.min(500, Math.round(score / 10)));
      addPeriodScore(student, lbPts);

      student.stats.vsPlayed = (student.stats.vsPlayed || 0) + 1;
      if (won) student.stats.vsWins = (student.stats.vsWins || 0) + 1;
      recordActivity(student);
    }

    const rankInfo = getRankInfo(student.xp);
    rewardsByCode[p.code] = {
      won,
      draw: !forfeited && draw,
      forfeited,
      xpGain,
      baseCoins,
      rankCoinBonus,
      totalCoinsGain,
      student: sanitizeStudent(student),
      rankInfo,
      leveledUp: rankInfo.name !== prevRankInfo.name,
      prevRank: prevRankInfo.name,
      prevRankInfo
    };
  }

  saveDb();

  io.to(room.roomCode).emit("vs:finish", {
    roomCode: room.roomCode,
    winnerCode,
    draw,
    forfeitCode,
    results,
    rewardsByCode
  });

  for (const p of room.players) {
    untrackSocketRoom(p.socketId, room.roomCode);
  }
  vsRooms.delete(room.roomCode);
}

function removeSocketFromRoom(socket, roomCode) {
  const cleanCode = String(roomCode || "").trim().toUpperCase();
  const room = vsRooms.get(cleanCode);
  untrackSocketRoom(socket.id, cleanCode);
  try {
    socket.leave(cleanCode);
  } catch (_) {}
  if (!room) return;

  if (room.status === "waiting") {
    vsRooms.delete(cleanCode);
    return;
  }

  if (room.status === "playing" && !room.finished) {
    const leavingPlayer = room.players.find((p) => p.socketId === socket.id);
    if (leavingPlayer) {
      finishVsRoom(room, { forfeitCode: leavingPlayer.code });
    }
  }
}

function cleanupExistingSocketRooms(socket) {
  const existing = socketToRooms.get(socket.id);
  if (!existing) return;
  for (const rCode of Array.from(existing)) {
    removeSocketFromRoom(socket, rCode);
  }
}

function startVsMatch(room, joiningSocket) {
  const s1 = getSeriesForGrade(room.players[0].grade);
  const s2 = getSeriesForGrade(room.players[1].grade);
  const seriesList = s1 === s2 ? [s1] : [s1, s2];
  const questions = buildVsQuestionPool(seriesList);

  if (questions.length === 0) {
    io.to(room.roomCode).emit("vs:error", {
      message: "VS için yeterli soru yok. Öğretmen panelinden soru ekleyin."
    });
    if (joiningSocket) {
      joiningSocket.emit("vs:error", {
        message: "VS için yeterli soru yok. Öğretmen panelinden soru ekleyin."
      });
    }
    for (const p of room.players) untrackSocketRoom(p.socketId, room.roomCode);
    vsRooms.delete(room.roomCode);
    return false;
  }

  room.status = "playing";
  room.startedAt = Date.now();
  room.questions = questions;
  room.scores = {};
  room.answeredCount = {};
  room.answers = {};
  for (const p of room.players) {
    room.scores[p.code] = 0;
    room.answeredCount[p.code] = 0;
    room.answers[p.code] = {};
  }

  io.to(room.roomCode).emit("vs:start", {
    roomCode: room.roomCode,
    players: room.players.map(formatVsPlayer),
    questions: room.questions
  });
  return true;
}

io.on("connection", (socket) => {
  socket.on("vs:create", (payload = {}) => {
    const code = String(payload.code || "").trim();
    const student = db.students[code];
    if (!student) {
      return socket.emit("vs:error", { message: "Geçersiz öğrenci kodu." });
    }

    cleanupExistingSocketRooms(socket);

    const roomCode = generateRoomCode();
    const room = {
      roomCode,
      createdAt: Date.now(),
      status: "waiting",
      isQuick: false,
      finished: false,
      players: [
        {
          code: student.code,
          name: student.name,
          grade: student.grade,
          xp: student.xp,
          equipped: student.equipped,
          socketId: socket.id
        }
      ],
      questions: [],
      scores: {},
      answeredCount: {},
      answers: {}
    };

    vsRooms.set(roomCode, room);
    trackSocketRoom(socket.id, roomCode);
    socket.join(roomCode);
    socket.emit("vs:waiting", { roomCode });
  });

  socket.on("vs:join", (payload = {}) => {
    const code = String(payload.code || "").trim();
    const roomCode = String(payload.roomCode || "").trim().toUpperCase();
    const student = db.students[code];
    if (!student) {
      return socket.emit("vs:error", { message: "Geçersiz öğrenci kodu." });
    }
    if (!roomCode) {
      return socket.emit("vs:error", { message: "Lütfen oda kodunu girin." });
    }

    const room = vsRooms.get(roomCode);
    if (!room || room.status !== "waiting" || room.players.length !== 1) {
      return socket.emit("vs:error", {
        message: "Oda bulunamadı veya karşılaşma çoktan başladı."
      });
    }
    if (room.players[0].code === student.code) {
      return socket.emit("vs:error", {
        message: "Kendi oluşturduğunuz odaya aynı öğrenci koduyla katılamazsınız."
      });
    }

    cleanupExistingSocketRooms(socket);

    room.players.push({
      code: student.code,
      name: student.name,
      grade: student.grade,
      xp: student.xp,
      equipped: student.equipped,
      socketId: socket.id
    });
    trackSocketRoom(socket.id, roomCode);
    socket.join(roomCode);

    startVsMatch(room, socket);
  });

  socket.on("vs:quick", (payload = {}) => {
    const code = String(payload.code || "").trim();
    const student = db.students[code];
    if (!student) {
      return socket.emit("vs:error", { message: "Geçersiz öğrenci kodu." });
    }

    cleanupExistingSocketRooms(socket);

    let candidateRoom = null;
    for (const r of vsRooms.values()) {
      if (
        r.status === "waiting" &&
        r.isQuick &&
        r.players.length === 1 &&
        r.players[0].code !== student.code &&
        r.players[0].socketId !== socket.id
      ) {
        candidateRoom = r;
        break;
      }
    }

    if (candidateRoom) {
      candidateRoom.players.push({
        code: student.code,
        name: student.name,
        grade: student.grade,
        xp: student.xp,
        equipped: student.equipped,
        socketId: socket.id
      });
      trackSocketRoom(socket.id, candidateRoom.roomCode);
      socket.join(candidateRoom.roomCode);
      startVsMatch(candidateRoom, socket);
      return;
    }

    const roomCode = generateRoomCode();
    const room = {
      roomCode,
      createdAt: Date.now(),
      status: "waiting",
      isQuick: true,
      finished: false,
      players: [
        {
          code: student.code,
          name: student.name,
          grade: student.grade,
          xp: student.xp,
          equipped: student.equipped,
          socketId: socket.id
        }
      ],
      questions: [],
      scores: {},
      answeredCount: {},
      answers: {}
    };

    vsRooms.set(roomCode, room);
    trackSocketRoom(socket.id, roomCode);
    socket.join(roomCode);
    socket.emit("vs:waiting", { roomCode });
  });

  socket.on("vs:answer", (payload = {}) => {
    const roomCode = String(payload.roomCode || "").trim().toUpperCase();
    const code = String(payload.code || "").trim();
    const qIndex = Number(payload.qIndex);
    const ok = Boolean(payload.ok);
    const elapsedMs = Math.max(0, Number(payload.elapsedMs) || 0);

    const room = vsRooms.get(roomCode);
    if (!room || room.status !== "playing" || room.finished) return;

    const player = room.players.find((p) => p.code === code);
    if (!player) return;

    const totalQ = room.questions.length;
    if (!Number.isInteger(qIndex) || qIndex < 0 || qIndex >= totalQ) return;
    if (room.answers[code][qIndex]) return; // Ignore duplicate answer for same question

    let earnedPoints = 0;
    if (ok) {
      if (Number.isFinite(Number(payload.points)) && Number(payload.points) > 0) {
        earnedPoints = Math.min(300, Math.max(10, Math.round(Number(payload.points))));
      } else {
        const speedBonus = Math.max(0, Math.round((25000 - Math.min(25000, elapsedMs)) / 500));
        earnedPoints = 100 + speedBonus;
      }
    }

    const lastAnswer = {
      code,
      qIndex,
      ok,
      points: earnedPoints,
      elapsedMs
    };
    room.answers[code][qIndex] = lastAnswer;
    room.scores[code] = (room.scores[code] || 0) + earnedPoints;
    room.answeredCount[code] = Object.keys(room.answers[code]).length;

    io.to(roomCode).emit("vs:progress", {
      scores: room.scores,
      answeredCount: room.answeredCount,
      lastAnswer
    });

    const allDone = room.players.every(
      (p) => (room.answeredCount[p.code] || 0) >= totalQ
    );
    if (allDone) {
      finishVsRoom(room);
    }
  });

  socket.on("vs:leave", (payload = {}) => {
    if (payload && payload.roomCode) {
      removeSocketFromRoom(socket, payload.roomCode);
    } else {
      cleanupExistingSocketRooms(socket);
    }
  });

  socket.on("disconnect", () => {
    cleanupExistingSocketRooms(socket);
  });
});

// Periodic cleanup of abandoned VS rooms
const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [roomCode, room] of vsRooms.entries()) {
    if (room.status === "waiting" && now - room.createdAt > 15 * 60 * 1000) {
      for (const p of room.players) untrackSocketRoom(p.socketId, roomCode);
      vsRooms.delete(roomCode);
    } else if (room.status === "playing" && now - (room.startedAt || room.createdAt) > 20 * 60 * 1000) {
      finishVsRoom(room);
    }
  }
}, 60 * 1000);
if (typeof cleanupTimer.unref === "function") cleanupTimer.unref();

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[Cevher Akademi] Sunucu aktif: http://0.0.0.0:${PORT}`);
});

module.exports = { app, server, io, getRankInfo, RANK_TIERS, DAILY_CALENDAR };
