"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
require("dotenv").config({ quiet: true });

const production = process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);
const DATABASE_URL = process.env.DATABASE_URL || "";
if (production && !DATABASE_URL) throw new Error("DATABASE_URL is required in production.");

// Without DATABASE_URL the data lives in a folder on this computer ("memory" in the tests)
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", ".data");
const local = !DATABASE_URL;

/** Protects the two-step secrets in the database. */
const readSecret = () => {
  const given = process.env.APP_SECRET || "";
  if (given.length >= 32) return given;
  if (!local) throw new Error("APP_SECRET must be a private random value of at least 32 characters.");
  if (DATA_DIR === "memory") return crypto.randomBytes(32).toString("hex");
  const file = path.join(DATA_DIR, "secret");
  if (!fs.existsSync(file)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(file, crypto.randomBytes(32).toString("hex"));
  }
  return fs.readFileSync(file, "utf8");
};

module.exports = {
  production,
  local,
  DATABASE_URL,
  DATA_DIR,
  APP_SECRET: readSecret(),
  PORT: Number(process.env.PORT) || 4100,
  // Owners and school admins need two-step sign-in. Only the practice database of `npm run demo` may skip it.
  TWO_STEP_REQUIRED: !(local && !production && process.env.DEMO_WITHOUT_TWO_STEP === "1"),
};
