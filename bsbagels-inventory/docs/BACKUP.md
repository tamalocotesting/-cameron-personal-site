# Backups: how your data is protected and how to get it back

All of B's Bagels' inventory data lives in **your own Cloudflare account**: the database plus invoice photos. You can download all of it at any time in one file.

## The short version

1. **The app backs itself up every night** and keeps the last 30 nights. You don't need to do anything.
2. **Right after you close each month**, tap **Settings → Backup & restore → Download a full backup**, and save the file somewhere that isn't Cloudflare (Google Drive, iCloud, Dropbox, or email it to yourself).
3. Once a month, also download that month's **invoice photos** (**Reports → Invoice photos → Download photos**).

That's it. Steps 2 and 3 take under a minute and protect you even if the Cloudflare account were lost.

---

## What's in a backup file

One file (`bsbagels-backup-<date>.json`) holding **everything**:

- every store, storage area, item, vendor and price
- every invoice and its lines (including drafts), credits and the "no delivery" notes
- every count, for every month, in every store
- month-end figures (Toast sales, labor), closed and reopened months, review notes
- the full **change log** (who changed what, and when)
- staff and their PINs (scrambled, never readable), registered phones, and settings

**Not included:** the invoice **photos** themselves. They're too big for one file and stay in Cloudflare R2 storage. Download them per month as a zip from **Reports → Invoice photos**.

Only **managers and the owner** can download backups. Only **managers** can restore.

---

## Three layers of protection

| Layer | Where it lives | How often | Kept for |
|---|---|---|---|
| Nightly automatic backup | Your Cloudflare R2 storage | Every night around 3–4 AM | Last 30 nights |
| Your downloaded backups | Your Drive / iCloud / email | You choose (at least monthly) | As long as you keep them |
| Safety copy before a restore | Your Cloudflare R2 storage | Automatically, every time someone restores | Until you delete them |

You can also tap **Back up now** (Settings → Backup & restore) to save an extra copy on the server at any moment, for example right before a big catalog import.

---

## Restoring a backup

Restoring **replaces all data with what's in the file**, on every phone. Anything entered after the backup was made is replaced. That's why the app saves a safety copy first.

1. Sign in as a **manager**.
2. Go to **Settings → Backup & restore → Restore from a backup file…**
3. Choose the backup file.
   - For a nightly backup, first tap **Download** next to the night you want under **Automatic nightly backups**, then choose that downloaded file.
4. The app checks the file and shows **what's in it**: when it was made, how many stores, items, invoices and count lines. Read it.
5. Type **RESTORE** and tap **Restore**.

Afterwards:

- Other phones load the restored data automatically the next time they sync. Nobody has to do anything.
- The phone you restored from stays set up. Phones added **after** the backup was made need the phone setup code again.
- PINs go back to what they were when the backup was made.
- The change log records the restore, who did it, and the name of the safety copy.

### Undoing a restore

Under **Settings → Backup & restore → Safety copies (made before each restore)**, download the newest one and restore it the same way. You're back where you were.

### Checking a backup without restoring it

Choose the file as in step 3 above. The app shows what's inside, then asks you to type RESTORE. **Close that box instead** and nothing changes. This is a quick way to confirm a downloaded backup is complete.

---

## Worst case: the Cloudflare account is gone

As long as you have a downloaded backup file:

1. Follow [DEPLOY.md](DEPLOY.md) to set the app up again (in a new Cloudflare account if needed).
2. In step 9, set up the store with any name, with **sample data off**.
3. Go to **Settings → Backup & restore** and restore your newest backup file.
4. Sign in with your usual name and PIN. Everything is back. The invoice photos come back only from the monthly photo zips you downloaded; the numbers are all in the backup file.

---

## Exports are not backups (but they're useful)

**Reports** also has spreadsheet (CSV) downloads: the count sheet, the invoice log and invoice lines. They open in Excel or Google Sheets and are handy for the owner or the accountant, but they can't be restored into the app. Keep the backup file for that.

The **owner summary** (Reports → One-page owner summary → Print / Save as PDF) is worth saving each month too. It's a one-page record of the month's numbers that anyone can open.
