"use strict";

// npm run create-owner -- "Your Name"
const db = require("../src/db");
const { createOwner } = require("../src/people");

(async () => {
  const name = process.argv.slice(2).join(" ").trim();
  if (!name) throw new Error('Add your name: npm run create-owner -- "Your Name"');
  await db.init();
  const card = await createOwner(name);
  console.log(`\nOwner account for ${card.name}\n  Sign-in ID: ${card.sign_in_id}\n  First password: ${card.password}\n\nWrite these down. The password is shown only once and is changed at the first sign-in.`);
  await db.close();
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
