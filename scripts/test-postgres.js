"use strict";

// npm run test:postgres. All tests again, but over a network connection with the driver used online and without superuser rights
const { fork, spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const dir = path.join(__dirname, "..", "test");

const run = (file) => new Promise((resolve) => {
  const database = fork(path.join(dir, "wire.js"));
  database.once("message", (port) => {
    const test = spawn(process.execPath, ["--test", path.join(dir, file)], { env: { ...process.env, TEST_DATABASE_URL: `postgres://app_login@127.0.0.1:${port}/postgres` } });
    let out = "";
    for (const stream of [test.stdout, test.stderr]) stream.on("data", (d) => (out += d));
    test.on("close", (code) => { database.kill(); resolve({ file, code, out }); });
  });
});

(async () => {
  const results = await Promise.all(fs.readdirSync(dir).filter((f) => f.endsWith(".test.js")).map(run));
  for (const { file, code, out } of results) console.log(code ? `FAILED ${file}\n${out}` : `good   ${file}: ${/(?:#|ℹ) pass (\d+)/.exec(out)?.[1]} tests`);
  process.exitCode = results.some((r) => r.code) ? 1 : 0;
})();
