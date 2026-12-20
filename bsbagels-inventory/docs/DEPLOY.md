# Putting the app online at inventory.bsbagelskitchen.com

This is a one-time setup. It takes about an hour, most of it waiting for Cloudflare to take over your domain. You'll type a few commands into a terminal window. Each one is shown exactly, so copy and paste it.

If you get stuck on any step, stop there. Nothing you do here can damage your existing website or email, **as long as you check the DNS records in step 1** before switching.

---

## What it costs

| What | Cost | Notes |
|---|---|---|
| Cloudflare Workers Paid plan | **$5 / month** | Hosting, database and photo storage, with plenty of room for two stores. The free plan might work, but its limits are tight; see the note in step 7. |
| Cloudflare R2 (invoice photos, nightly backups) | $0 at your size | First 10 GB free. Cloudflare still asks for a card to turn it on. |
| Anthropic API (reading invoice photos) | about **5–15¢ per page** | About $5–15/month at 15 invoices a week. Optional; you can type invoices in instead. You set a spending limit. |
| bsbagelskitchen.com | what you already pay | The domain stays registered where it is now. |

There is no ChatGPT account, no app store and no per-user fee.

---

## What you need before starting

- A computer (Mac or Windows) you can install things on.
- Access to the account where **bsbagelskitchen.com** is registered, such as GoDaddy, Squarespace or Namecheap, to change its "nameservers" in step 1.
- A credit card for Cloudflare and, if you want invoice reading, for Anthropic.
- A password manager or other safe place to keep two secret phrases you'll create in step 6.

---

## Step 1: Put bsbagelskitchen.com on Cloudflare

Cloudflare needs to manage your domain's settings (its "DNS") so it can create the address `inventory.bsbagelskitchen.com`.

1. Go to **dash.cloudflare.com** and create an account. Use an email the business will keep.
2. Click **Add a domain**, type `bsbagelskitchen.com`, and choose the **Free** plan for the domain. (The $5 plan in step 7 is for the app, not the domain.)
3. Cloudflare scans your domain and lists the records it found. **Check this list carefully.** It must include:
   - the records for your current website (often `A` or `CNAME` records for `bsbagelskitchen.com` and `www`), and
   - your **email** records (`MX`, and often `TXT` records mentioning `spf`, `dkim` or `google`/`outlook`).

   Compare it with the DNS page at your registrar. Add anything that's missing before you continue. If someone else runs your website or email, send them this step and ask them to check it.
4. Cloudflare shows two **nameservers** (names like `xxx.ns.cloudflare.com`). Sign in to your registrar, find the domain's **Nameservers** setting, choose "custom", and replace what's there with Cloudflare's two.
5. Wait. Cloudflare emails you when the domain is **Active**. This usually takes under an hour but can take up to a day. You can do steps 2–7 while you wait.

> Don't want to move the domain? You can skip this step and step 8 and use the free address Cloudflare gives you in step 7 (it ends in `.workers.dev`). Everything else works the same.

---

## Step 2: Install the tools

1. Install **Node.js** (the "LTS" version) from **nodejs.org**. Accept the defaults.
2. Open a terminal window:
   - **Mac:** open **Terminal** (press ⌘-Space and type "Terminal").
   - **Windows:** open **PowerShell** from the Start menu.
3. Check that it worked by typing this and pressing Enter:

   ```
   node --version
   ```

   You should see a version number such as `v22…` or higher.

---

## Step 3: Get the code onto the computer

1. On GitHub, open the repository that holds the app. Switch to the branch that has it, then click **Code → Download ZIP**.
2. Unzip it. The app is the **`bsbagels-inventory`** folder inside.
3. In the terminal, go into that folder. Type `cd`, then a space, then drag the `bsbagels-inventory` folder onto the terminal window and press Enter.
4. Install the app's building blocks (this takes a minute):

   ```
   npm install
   ```

---

## Step 4: Connect the terminal to your Cloudflare account

```
npx wrangler login
```

A browser window opens. Click **Allow**, then come back to the terminal.

---

## Step 5: Create the database and photo storage

1. **Turn on R2** (photo storage): in the Cloudflare dashboard, click **R2 Object Storage** in the left menu and follow the prompts. It asks for a card, but the first 10 GB are free.
2. Create the database:

   ```
   npx wrangler d1 create bsbagels
   ```

   It prints a few lines including `database_id = "…"` with a long code inside the quotes. **If it asks whether to add this to your config for you, answer `n`.** Then:
   - Open the file **`wrangler.toml`** in the `bsbagels-inventory` folder with a plain text editor (TextEdit on Mac or Notepad on Windows).
   - Find `REPLACE-WITH-YOUR-DATABASE-ID` and replace it with the long code. Keep the quotes.
   - Save the file.
3. Create the photo storage:

   ```
   npx wrangler r2 bucket create bsbagels-files
   ```

---

## Step 6: Create the two secret phrases

The app needs two secret settings. They live on Cloudflare, never in the code.

| Setting | What it's for |
|---|---|
| `SESSION_SECRET` | Signs every login. Nobody ever types it; it just has to be long and random. |
| `SETUP_KEY` | A password you type **once** to set up the store, and again only if the last manager forgets their PIN ("Forgot PIN?" on the sign-in screen). **Save it in your password manager.** |

1. Make a long random phrase for `SESSION_SECRET` with this command, then copy what it prints:

   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

2. Save it on Cloudflare:

   ```
   npx wrangler secret put SESSION_SECRET
   ```

   Paste the phrase when asked, then press Enter. If it asks whether to create a new Worker called `bsbagels-inventory`, answer `y`.
3. Make up a setup key (or run the command from part 1 again), **save it in your password manager**, then run:

   ```
   npx wrangler secret put SETUP_KEY
   ```

> Changing `SESSION_SECRET` later signs everyone out, and every phone has to be added again with the setup code. Only change it if you think it leaked.

---

## Step 7: Put the app online

1. Upgrade to the **Workers Paid** plan ($5/month): in the Cloudflare dashboard, go to **Workers & Pages → Plans**.
   *Why:* the free plan gives each request very little computing time. PIN checks are deliberately slow so a stolen phone can't guess PINs quickly, and on the free plan sign-ins could fail at busy times.
2. Back in the terminal:

   ```
   npm run deploy
   ```

   This builds the app, creates the database tables (answer `y` if asked), and uploads everything. At the end it prints an address ending in **`.workers.dev`**. Open it on your phone. You should see the **Kitchen Inventory** setup page.

---

## Step 8: Use your own address (inventory.bsbagelskitchen.com)

Do this once Cloudflare says bsbagelskitchen.com is **Active** (step 1).

1. Open `wrangler.toml` again. At the very bottom, find this line:

   ```
   # routes = [{ pattern = "inventory.bsbagelskitchen.com", custom_domain = true }]
   ```

   Delete the `#` and the space after it, then save the file.
2. Run:

   ```
   npm run deploy
   ```

   Cloudflare creates the address and its security certificate. After a minute or two, **https://inventory.bsbagelskitchen.com** opens the app.

Your main website is not affected. This only adds the `inventory.` address.

---

## Step 9: Set up the store (in the app)

On **https://inventory.bsbagelskitchen.com**, fill in:

- **Setup key:** the `SETUP_KEY` from step 6.
- **Store name:** for example "Westfield".
- **You (first manager):** your name and a 4-digit PIN.
- **Phone setup code:** something staff type once on each new phone, for example `POPPY-SEED-42`. You can change it later in Settings.
- **Load sample data:** turn this **on** if you want to explore first. Everything sample is clearly labeled "sample" and is removed with one tap (Settings → Remove sample data) when you're ready for real data.

---

## Step 10: Staff and phones

1. **Settings → Staff & PINs:** add each person with their role (Manager, Counter, or Owner, which is view-only) and a 4-digit PIN. Two managers are better than one.
2. On each phone, open **inventory.bsbagelskitchen.com** and add it to the home screen so it opens like an app:
   - **iPhone:** in Safari, tap the Share button, then **Add to Home Screen**.
   - **Android:** in Chrome, tap the **⋮** menu, then **Add to Home screen** (or **Install app**).
3. The first time, each phone asks for the **phone setup code**. After that, people just tap their name and enter their PIN.
4. **Settings → Phones & setup code** lists every phone. Remove a lost phone there.

---

## Step 11 (optional): Turn on invoice reading

Without this, you type invoices in. With it, you snap a photo and the app fills in a draft for you to check.

1. Go to **console.anthropic.com** and create an account for the business.
2. Under **Billing**, add credit (for example $20) and **set a monthly spending limit** (for example $25).
3. Under **API keys**, create a key named "B's Bagels inventory" and copy it. It is shown only once.
4. In the terminal:

   ```
   npx wrangler secret put ANTHROPIC_API_KEY
   ```

   Paste the key. Reading turns on within a minute. **Settings** in the app shows whether invoice reading is on.

Good to know:

- The app reads at most **150 pages a day**, as a guard against surprise bills. Your Anthropic spending limit is a second guard.
- Photos are sent to Anthropic only to be read. Under Anthropic's API terms, they aren't used to train its models by default.
- **Automatic fallback is turned on.** If Claude can't answer a request (for example it's overloaded, or it declines a page), Anthropic's servers retry it on a backup model, so you still get a reading. Every reading is a **Draft** until a person checks it against the photo and approves it.

---

## Updating the app later

When there's a new version of the code:

1. Download it again (step 3). Copy your edited `wrangler.toml` (the one with your database ID and address) into the new folder, replacing the one there.
2. In that folder, run:

   ```
   npm install
   npm run deploy
   ```

Database changes are applied automatically. Your data is untouched. Download a backup first anyway (see [BACKUP.md](BACKUP.md)); it takes one tap.

---

## Opening the second store (early 2027)

You don't need to change any of the hosting. In the app, go to **Settings → Stores → + Add a store**. The new store gets its own storage areas, counts, invoices and phone setup code, and shares the item catalog. Staff can be limited to one store or allowed in both.

---

## If something goes wrong

| What you see | What to do |
|---|---|
| "The server isn't finished being set up. The SESSION_SECRET setting is missing." | Do step 6, part 2. |
| "That setup key is not right." | Run `npx wrangler secret put SETUP_KEY` again with a key you know, then retry. |
| "Automatic reading is off" on invoices | Step 11 isn't done, or the key was mistyped. Run that step again. |
| A manager forgot their PIN | Another manager sets a new one in **Settings → Staff & PINs**. If no manager can sign in, tap **Forgot PIN?** on the PIN screen and use the setup key. |
| A phone says it "needs to be set up again" | It was removed, or `SESSION_SECRET` changed. Enter the phone setup code again. |
| Something looks wrong with the data | **Settings → Change log** shows every change, who made it and when. Restoring a backup is described in [BACKUP.md](BACKUP.md). |
| The terminal says "command not found: npm" | Node.js isn't installed or the terminal was open before installing. Close the terminal, open a new one, and retry. |

Cloudflare logs every request the app handles. To see recent errors, open the Cloudflare dashboard, go to **Workers & Pages → bsbagels-inventory**, and open its **Logs**.
