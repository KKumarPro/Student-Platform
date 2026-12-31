"use strict";

const crypto = require("crypto");
const argon2 = require("@node-rs/argon2");
const { createLimiter } = require("./utils/limiter");
const { fail } = require("./errors");

// OWASP baseline for Argon2id. The limit keeps a rush of sign-ins from using up all memory.
const OPTIONS = { memoryCost: 19456, timeCost: 2, parallelism: 1 };
const limited = createLimiter({ running: 4, waiting: 60 });
const hashPassword = (text) => limited(() => argon2.hash(String(text), OPTIONS));
/** For many people at once: a few at a time, so sign-ins still get their turn. */
const hashAll = async (texts) => {
  const hashes = [];
  for (let i = 0; i < texts.length; i += 3) hashes.push(...await Promise.all(texts.slice(i, i + 3).map(hashPassword)));
  return hashes;
};

// Checked when the ID does not exist, so that takes as long as a wrong password
const nobody = argon2.hash(crypto.randomBytes(24).toString("hex"), OPTIONS);
const verifyPassword = async (text, hash) => {
  const other = hash || await nobody;
  const ok = await limited(() => argon2.verify(other, String(text)));
  return Boolean(hash) && ok;
};

const WORDS = ("Apple Arrow Bamboo Banana Bridge Bright Brook Button Cactus Candle Canyon Carrot Castle Cedar Cherry Circle Cloud Clover Coast Comet Copper Coral Cotton Crane "
  + "Daisy Desert Dolphin Eagle Falcon Feather Fern Finch Forest Garden Ginger Glacier Golden Grape Guitar Harbor Hazel Honey Island Jasmine Jungle Kite Lagoon Lantern Lemon Lily "
  + "Lotus Mango Maple Marble Meadow Melon Mint Mirror Moon Mountain Ocean Olive Orange Orchid Otter Owl Palm Panda Papaya Parrot Peach Pebble Pepper Piano Planet Plum Pocket Pumpkin "
  + "Rainbow Raven Ribbon River Robin Rocket Rose Saffron Sailor Shell Silver Sparrow Spring Star Stone Summer Sunny Tiger Tulip Turtle Valley Velvet Violet Walnut Water Willow Winter Zebra").split(" ");
const word = () => WORDS[crypto.randomInt(WORDS.length)];
/** Easy to read from a card and type. Must be changed at the first sign-in. */
const makePassword = () => `${word()}-${word()}-${crypto.randomInt(1000, 10000)}`;

const LETTERS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // without 0/O and 1/I
/** Random, so an ID doesn't tell how many students there are or what the next one is. */
const makeSignInId = (code) => `${code}-${Array.from({ length: 5 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join("")}`;

let estimator; // loaded when first needed: its word lists are large
const guesses = (password, known) => {
  if (!estimator) {
    const { ZxcvbnFactory } = require("@zxcvbn-ts/core");
    const common = require("@zxcvbn-ts/language-common");
    const english = require("@zxcvbn-ts/language-en");
    estimator = new ZxcvbnFactory({
      graphs: common.adjacencyGraphs, translations: english.translations,
      dictionary: { ...common.dictionary, ...english.dictionary },
    });
  }
  return estimator.check(password, known).guesses;
};

const checkNewPassword = (password, { name, sign_in_id, role }) => {
  const child = role === "student";
  const min = child ? 8 : 12;
  if (typeof password !== "string" || password.length < min) throw fail(400, `Use at least ${min} characters.`, "password");
  if (password.length > 100) throw fail(400, "Use at most 100 characters.", "password");
  const known = `${name} ${sign_in_id}`.split(/[\s-]+/).filter((w) => w.length > 2);
  if (known.some((w) => password.toLowerCase().includes(w.toLowerCase()))) throw fail(400, "Leave your name and sign-in ID out of the password.", "password");
  if (guesses(password, known) < (child ? 1e6 : 1e9)) throw fail(400, "That is easy to guess. Try three words that don't belong together.", "password");
};

module.exports = { hashPassword, hashAll, verifyPassword, makePassword, makeSignInId, checkNewPassword };
