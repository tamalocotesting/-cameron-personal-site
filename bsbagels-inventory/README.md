# B’s Bagels: Kitchen Inventory

Month-end inventory counts and weekly invoices for B’s Bagels, built for a phone in a busy kitchen.

- **Count mode:** areas in walking order, items in shelf order, a big keypad, and mixed units (pallets + boxes + loose bagels). It works with no signal and syncs later. Two or three people can count at once.
- **Invoices:** snap a photo and the app reads it into a draft for a person to check and approve. It matches lines to items (and remembers the match), updates costs, flags price jumps over 10%, new items, duplicates and totals that don’t add up, and handles credits and shorts. Missing-invoice alerts come from each vendor’s delivery days.
- **Review:** before closing, the app flags skipped items, big swings, likely typos, unfinished areas, draft invoices and missing invoices. Each flag is fixed or confirmed with a note.
- **Month-end:** COGS = beginning + purchases − ending, food cost %, paper %, and prime cost. Tap any number to see the math behind it.
- **Close the month:** counts and invoices lock, and the ending inventory becomes next month’s beginning. Every change is in the change log.
- **Reports:** a one-page owner summary (print or save as PDF), CSV exports, and month-over-month history.
- **Yours:** runs on your own Cloudflare account at inventory.bsbagelskitchen.com. One-tap backup and restore, staff PINs, and light and dark mode. Ready for a second store.

> **Sample data:** the app can load clearly-labeled SAMPLE vendors, items, prices and past months so you can try every screen. None of it is B’s real data. It is all marked “sample” and is removed with one tap (Settings → Remove sample data).

## Guides

| For | Read |
|---|---|
| Putting the app online (one time, about an hour) | [docs/DEPLOY.md](docs/DEPLOY.md) |
| Backups and getting data back | [docs/BACKUP.md](docs/BACKUP.md) |
| Staff: how to count (one printable page) | [public/staff-guide.html](public/staff-guide.html), also in the app under **Settings → Staff guide**, and as [docs/staff-guide.pdf](docs/staff-guide.pdf) |
| The look: colors, fonts, logo, sizes and rules | [design-review/DESIGN_SYSTEM.md](design-review/DESIGN_SYSTEM.md), with before/after screenshots in [design-review/](design-review/) |

## How the formulas work

| Figure | Formula |
|---|---|
| COGS (each category) | beginning inventory + purchases − ending inventory |
| Purchases | approved (Entered or Checked) invoices by delivery date, less credits, returns and shorts. Fees go to the invoice’s main category; deposits, tax and non-inventory lines are left out. |
| Food cost % | food COGS ÷ food sales |
| Paper cost % | paper & packaging COGS ÷ total sales |
| Beverage cost % (optional) | beverage COGS ÷ beverage sales |
| Prime cost % | (food + beverage + paper COGS + labor) ÷ total sales. Cleaning is counted and valued but left out of food cost and prime cost. |

Sales and labor are typed in from Toast on the Month-end screen.

---

## For whoever maintains the code

**What it’s built with:** TypeScript, React and Vite for the screens; one Cloudflare Worker (Hono) for the server; Cloudflare D1 (SQLite) for data; Cloudflare R2 for invoice photos and nightly backups; and the Claude API for reading invoices.

```
src/shared/   all the business rules and math (units, money, COGS, cutoff,
              invoice checks, review flags, alerts, import/export, sample data);
              used by both the phone app and the server, and fully unit-tested
src/app/      the phone/desktop app (offline store + sync in lib/store.ts)
worker/       the server: sign-in, sync, locks, photos, backup/restore,
              invoice reading (reader.ts), nightly backup (index.ts)
tests/        unit tests (calculations) and server tests (against local SQLite)
e2e/          browser click-throughs at phone and desktop sizes
docs/         deploy and backup guides
public/brand/ the shop's logo (used as-is); run `node scripts/make-icons.mjs`
              after replacing it to remake the home-screen icons and favicon
public/fonts/ Archivo, DM Sans and IBM Plex Mono, stored in the app so they
              work offline (free fonts; licenses in the same folder)
design-review/ the design system and before/after screenshots
```

### Run it on your own computer

```
npm install
cp .dev.vars.example .dev.vars      # practice settings; invoice reading uses a mock
npm run db:migrate:local
npm run dev                         # http://127.0.0.1:8787 (setup key: local-setup-key)
```

### Checks

```
npm test               # 120 tests: every calculation, plus the server's rules
npm run build          # type-checks and builds
npm run e2e            # every screen, phone + desktop, light + dark (needs npm run dev)
npm run e2e:flows      # two counters, offline, double counts, invoices, close/reopen,
                       # import, backup/restore, view-only owner (fresh local database)
```

**How the data works:**

- Every change is a record with a version. Phones keep an offline copy plus an outbox, and sync both ways with `/api/sync`.
- The server enforces roles, closed-month locks and double-count detection, and logs every change.
- Money is stored in whole cents, and dates are local calendar dates in the store’s time zone.

Deploying is `npm run deploy` (see [docs/DEPLOY.md](docs/DEPLOY.md)).
