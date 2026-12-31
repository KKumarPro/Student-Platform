# Deploying the platform

The setup:

```
Cloudflare  (DNS + CDN + free WAF/DDoS, in front of everything)
    |
   Fly.io   (the Node/Express backend, always on — never sleeps)
    |
   Neon     (Postgres; one database now, one per school later)
```

The backend runs unchanged on Fly: no rewrite of the password hashing, the
privacy rules, or the database layer. Cloudflare Pages is not used — Express
serves the pages itself, so everything stays on one origin and the sign-in
cookie stays simple.

You create the accounts and run the deploy commands (nobody but you should hold
the secrets). Everything below is done on your own computer with `flyctl`.

---

## What you need first

- A **Neon** account — https://neon.tech
- A **Fly.io** account and `flyctl` — https://fly.io/docs/flyctl/install/
- A **Cloudflare** account with a domain (for DNS and the CDN)
- This repository on your computer

---

## 1. Neon database

1. Create a project in the **Singapore (ap-southeast-1)** region, to sit next to Fly's `sin` region.
2. Open **Connection details** and copy the **direct** connection string — the host **without** `-pooler` in it, e.g. `postgres://user:pass@ep-xxxx.ap-southeast-1.aws.neon.tech/neondb`.
   - Use the direct string, not the pooled one: the Node server keeps its own small pool of long-lived connections, and the direct endpoint gives full transaction and role support with no pooler quirks. With only a few schools this stays well under Neon's connection limit.
3. You do **not** need to create any tables. The app builds its schema, its privacy rules and the `school_app` role on first start, and refuses to run if any table is unprotected.

## 2. Create the Fly app

From the repository root (the `fly.toml` here is ready):

```
fly launch --no-deploy
```

- Accept the existing `fly.toml`.
- Pick a unique app name and set `primary_region = sin`. Update the `app` line in `fly.toml` to match.

## 3. Set the secrets

Generate a 64-character app secret and set all three (these never go in the repo):

```
fly secrets set \
  DATABASE_URL="<your Neon direct connection string>" \
  APP_SECRET="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")" \
  NODE_ENV="production"
```

`APP_SECRET` protects the two-step sign-in secrets in the database. Keep it safe; changing it later invalidates existing two-step setups.

## 4. Deploy

```
fly deploy
```

The Docker image is Debian-based on purpose (the argon2 password library ships
prebuilt glibc binaries; Alpine would fail). First boot builds the database.

Check it is healthy:

```
fly status
fly logs
```

## 5. Create the owner account

Run once, inside a machine (so it uses the production database):

```
fly ssh console -C "npm run create-owner -- 'Your Name'"
```

It prints a sign-in ID and a one-time password. Write them down — the password
is shown only once and must be changed at first sign-in. Owner and school-admin
accounts require two-step sign-in.

## 6. Point your domain through Cloudflare

1. In Fly, add your domain: `fly certs add app.yourschool.org`. Fly shows the DNS target.
2. In Cloudflare DNS, add the record Fly asks for (usually a `CNAME` to `<app>.fly.dev`), **Proxied** (orange cloud).
3. Set Cloudflare SSL/TLS mode to **Full (strict)**.
4. The security headers (CSP, HSTS, etc.) are sent by the app itself, so they apply through Cloudflare automatically. Leave Cloudflare's "Rocket Loader" and script minification **off** — the strict CSP forbids injected/inline scripts.

## 7. Backups

The platform has encrypted backups with a tested restore:

```
fly ssh console -C "npm run backup"      # writes an encrypted copy
```

Schedule this (a Fly cron machine or your own scheduler) and copy the files off
Fly. To restore: make a new empty database, set its `DATABASE_URL`, and
`npm run restore -- <file>`.

---

## Later: separate database per school

The data is isolated **today** by row-level security on `school_id`, so one
database is safe for several schools. When real schools join and you want
physical separation, the migration is: create a Neon database per school, route
each request to its school's connection, and run the schema on each. Note that
the owner's cross-school growth view and the shared question bank query across
schools, so those become cross-database work — plan them before splitting.

## Later: Neon object storage for notes and pictures

Pictures of student work are stored in the database for now. Neon's object
storage allowance is the place for notes, PDFs and images at scale: upload from
the backend, keep only the object key in the database. This is additive and does
not change the hosting above.
