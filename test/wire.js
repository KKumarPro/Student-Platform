"use strict";

// A Postgres server for the tests: PGlite behind the real network protocol, so that the app uses the same driver (pg)
// as online. The app signs in without superuser rights, as on Neon. Prints its port. Started by scripts/test-postgres.js
const net = require("net");
const { PGlite } = require("@electric-sql/pglite");

(async () => {
  const db = new PGlite();
  await db.exec(`CREATE ROLE app_login LOGIN CREATEROLE BYPASSRLS; GRANT ALL ON SCHEMA public TO app_login; SET SESSION AUTHORIZATION app_login;`);

  // One database session for everyone: a connection keeps it until its transaction is over
  let last = Promise.resolve();
  const take = () => { let release; const before = last; last = new Promise((r) => (release = r)); return before.then(() => release); };

  const serve = (socket) => {
    let waiting = Buffer.alloc(0), started = false, release = null, work = Promise.resolve();
    const message = async (bytes) => {
      release ||= await take();
      const answer = Buffer.from(await db.execProtocolRaw(new Uint8Array(bytes)));
      if (!socket.destroyed) socket.write(answer);
      for (let at = 0; at + 5 <= answer.length; at += 1 + answer.readInt32BE(at + 1)) {
        if (answer[at] === 90 && answer[at + 5] === 73) { release?.(); release = null; } // ready, and not in a transaction
      }
    };
    socket.on("data", (data) => {
      waiting = Buffer.concat([waiting, data]);
      for (;;) {
        const head = started ? 1 : 0;
        if (waiting.length < head + 4) return;
        const size = head + waiting.readInt32BE(head);
        if (waiting.length < size) return;
        const bytes = Buffer.from(waiting.subarray(0, size));
        waiting = waiting.subarray(size);
        if (!started) {
          started = true;
          socket.write(Buffer.from([82, 0, 0, 0, 8, 0, 0, 0, 0, 90, 0, 0, 0, 5, 73])); // signed in, ready
        } else if (bytes[0] === 88) socket.end();
        else work = work.then(() => message(bytes)).catch((err) => socket.destroy(err));
      }
    });
    socket.on("error", () => {});
    socket.on("close", () => (work = work.then(async () => { if (release) { await db.exec("ROLLBACK"); release(); release = null; } })));
  };
  const server = net.createServer(serve).listen(0, "127.0.0.1", () => process.send(server.address().port));
  process.on("disconnect", () => process.exit(0));
})();
