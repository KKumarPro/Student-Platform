"use strict";

const { asSystem } = require("./db");
const { fail } = require("./errors");

/** Counts one try and refuses when there were more than `max` within `minutes`. */
const hit = async (key, max, minutes) => {
  const [row] = await asSystem((q) => q(`
    INSERT INTO rate_limits (key, hits, reset_at) VALUES ($1, 1, NOW() + $2 * INTERVAL '1 minute')
    ON CONFLICT (key) DO UPDATE SET
      hits = CASE WHEN rate_limits.reset_at < NOW() THEN 1 ELSE rate_limits.hits + 1 END,
      reset_at = CASE WHEN rate_limits.reset_at < NOW() THEN NOW() + $2 * INTERVAL '1 minute' ELSE rate_limits.reset_at END
    RETURNING hits`, [key, minutes]));
  if (row.hits > max) throw fail(429, `Too many tries. Wait ${minutes} minutes and try again.`);
  if (Math.random() < 0.01) await asSystem((q) => q("DELETE FROM rate_limits WHERE reset_at < NOW()"));
};
const reset = (key) => asSystem((q) => q("DELETE FROM rate_limits WHERE key = $1", [key]));

module.exports = { hit, reset };
