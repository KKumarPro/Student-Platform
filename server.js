"use strict";

const app = require("./src/app");
const env = require("./src/env");
const db = require("./src/db");

const start = async () => {
  await db.init();
  // Without a real database this is for this computer only, so other machines can't reach it
  const server = app.listen(env.PORT, env.local ? "127.0.0.1" : undefined, () => console.log(`Ready: http://localhost:${env.PORT}`));
  const stop = () => server.close(() => db.close().finally(() => process.exit(0))) && server.closeIdleConnections();
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, stop);
  return server;
};

if (require.main === module) {
  start().catch((err) => {
    console.error("Could not start:", err.message);
    process.exit(1);
  });
}
module.exports = app;
module.exports.start = start;
