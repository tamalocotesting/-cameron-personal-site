# B’s Bagels Kitchen Inventory: design system

**The idea: the black menu board.** Black menu boards in light-wood frames hang against white subway tile, with light-wood counters and cream walls. In the app:

- **Navigation** looks like the menu board: a pine-green header and a charcoal tab bar (or sidebar on a computer), each with a thin wood rail.
- **Content** sits on clean paper "line cards" on a cream page.
- **Decoration** (subway tile, the wood counter edge, little framed boards) appears only on the sign-in screens and empty states. Counting screens stay plain.

All styles live in `src/app/styles.css`. Colors and sizes are CSS variables at the top of that file, so a change made there applies everywhere.

## Logo

- The file is `public/brand/logo.jpg`. It is the shop’s own file, used as-is: never redrawn, traced or recolored.
- **Where it appears:** the phone header, the desktop sidebar, every sign-in screen, the printed owner summary and the staff guide. The home-screen icons and favicon (`public/icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png`, `favicon-32.png`) are made from it.
- **How it's shown:** always on white, cropped to a circle. The badge is already round, so the circle only hides the white corners of the file.
- **To swap in a sharper file:** replace `public/brand/logo.jpg`, then run `node scripts/make-icons.mjs` to remake every icon. The current file is 224 px, so the large icons are slightly soft.

## Colors

### Brand colors

| Name | Hex | Used for |
|---|---|---|
| Menu-board charcoal | `#181613` | Tab bar, sidebar, area tiles, toasts, body text |
| Pine green | `#15392B` | Header, primary buttons, links, active input border |
| Cream | `#F3ECDC` | Page background; text on charcoal and pine |
| Paper | `#FBF8F0` | Cards, line cards, inputs, keypad keys |
| Light wood | `#B8895A` | Frame rails and dividers only (header rail, tab-bar rail, tile frames, sheet top, sign-in counter edge) |
| Honey | `#C8861B` | The one accent: active tab, active sidebar link, "Done" badges and buttons, the counted check disc, the offline pill, tile progress bars |

### Contrast rules (WCAG AA)

**Honey and wood are only about 2.6:1 on cream, so they never carry text or thin lines on a light background.** They are used two ways only:

- as a **fill with charcoal on top** (charcoal on honey is 5.9:1, charcoal on wood is 5.8:1);
- as **decoration**: frames, rails and bars on charcoal.

### Working colors

| Role | Light | Dark | Contrast (light / dark) |
|---|---|---|---|
| Page | `#F3ECDC` cream | `#12110F` | |
| Card / paper | `#FBF8F0` | `#1E1B17` | |
| Main text | `#181613` | `#F3ECDC` | 15.3 / 15+ |
| Second text | `#4D463C` | `#D2C8B4` | 7.9 / 11+ |
| Third text (hints) | `#655D50` | `#A89E8B` | 5.5 / 6.5 |
| Links, plain buttons | `#15392B` pine | `#8DCBA8` | 10.8 / 9.2 |
| Primary button | `#15392B` + cream text | `#2E7356` + cream text | 10.8 / 4.8 |
| Input and checkbox edges | `#857A64` | `#7E7464` | 4.0 / 3.7 (3:1 needed) |
| Good / "Entered" | `#1F6B43` | `#7CCB98` | 5.5 / AA |
| Problem | `#A3201A` | `#FF8F85` | 6.4 / AA |
| Warning | `#8A4B00` | `#F0B45E` | 5.8 / AA |
| Info | `#22528A` | `#93BDF2` | 6.75 / AA |
| Owner role | `#5A3FB0` | `#B3A4F5` | 6.4 / AA |
| Chart line | `#1E7A4E` | `#4BAE7C` | checked with the chart-palette validator against the card color |

The header and the sidebar keep the same pine and charcoal in dark mode. Dark mode is chosen in **Settings** or follows the phone’s setting.

## Type

All fonts are stored in the app (`public/fonts/`), so they work with no signal. All three are free (SIL Open Font License; the licenses are in the same folder).

| Font | Used for | Notes |
|---|---|---|
| **Archivo** | Headings, labels, buttons, tabs, section titles, badges | Page titles are 32 px, weight 800, slightly condensed (94%). Section titles are 13.5 px, uppercase, spaced out. |
| **DM Sans** | Everything else: body, row titles, hints | Body text is 17 px. Hints are at least 13 px. |
| **IBM Plex Mono** | Numbers, units, money, percents, item codes | Keypad digits, counted quantities, tile counts "11 / 19", table numbers, chart labels. Add the class `num` or `mono`. Rows add `num` automatically when the value is a number. |

**Never shrink text for looks.** Count rows use 18 px names, keypad digits are 30 px, and an entered quantity is 30 px.

## Spacing and sizes

| Thing | Size |
|---|---|
| Smallest tap target | **48 px** (`--tap`): buttons, inputs, chips, filter buttons, the save-status pill, sidebar links |
| Big buttons ("Continue counting", "Save & next") | 60 px tall |
| Keypad keys | 64 px tall |
| Count item rows | 72 px tall |
| Area tiles | 132 px tall; 2 across on a phone, 3 on wider screens; 10 px gaps |
| Tab bar | 62 px tall plus the phone’s safe area |
| Page side padding | 16 px; max width 760 px (1120 px for wide pages) |
| Space between sections | 22 px |
| Corners | cards 12 px, buttons 10 px, keypad keys 14 px, tiles 10 px |
| Wood rails | 3 px under the header, 4 px over the tab bar, 5 px tile frame, 6 px sidebar edge |

## Components

- **Header (`.topbar`)**
  - Pine, with the logo on the left (phone only), the page name once you scroll, and the save status on the right.
  - "Back" buttons and icons are cream.
- **Tab bar (`.tabbar`)**
  - Charcoal with a wood rail on top.
  - The active tab gets a honey pill behind its icon and a bold cream label. Inactive labels are 8.7:1.
  - Red count dots have white numbers.
- **Sidebar (desktop, `.sidebar`)**
  - Charcoal with a wood edge, and the logo plus "Kitchen Inventory" at the top.
  - The active link is a honey fill with charcoal text.
- **Area tiles (`.area-tiles`, `components/AreaTiles.tsx`)**
  - Little menu boards: the area name in cream Archivo, the status in words, the count in Plex Mono, and a honey progress bar.
  - **Status words:** Done (honey label with a check), In progress, Not started, All counted, No items.
  - If someone else counted there in the last half hour, the tile shows their name and when.
  - They appear on Home and the Count screen. Owners get tiles they can look at but not tap.
- **Line cards (`.line-cards .count-item`)**
  - Each item is its own paper card.
  - **Counted:** a honey disc with a charcoal check, and the amount in Plex Mono.
  - **Not counted:** an empty ring and the words "To count".
- **Cards and rows (`.card`, `.row`)**
  - Paper with a thin outline.
  - Row icons sit in a tinted square in the row’s color.
- **Buttons**
  - **Primary** is pine with cream text. **"Done" actions** (`.btn.green`, such as Mark … done and Approve) are honey with charcoal text. **Plain** is pine text. **Danger** is red.
- **Badges**
  - Archivo with 6 px corners.
  - "Sample" badges have a dashed charcoal border and uppercase text, so they're never mistaken for real data.
- **Banners**
  - A tinted panel with a 5 px left bar and an icon. Text color comes from the tone.
- **Save status (`.sync-pill`)**
  - Always an icon plus words: "Saved", "Offline · 3 to sync", "Sync problem".
  - **Offline** is a honey fill with charcoal text. **A problem** is a red fill with white text.
- **Keypad (`.keypad`)**
  - Paper keys like a register, with Plex Mono digits.
  - "Save & next" is pine.
- **Sheets (pop-ups from the bottom)**
  - Cream, with a wood rail on top (a full wood frame on a computer).
  - The title is in Archivo.
- **Toasts**
  - Charcoal with cream text and a honey edge. Errors are red with white text.
- **Empty states (`.empty`)**
  - White subway tile, with a small framed menu board holding a line icon.
- **Sign-in screens (`.auth`)**
  - White subway tile with a wood counter edge along the bottom, and a paper card with the logo.
- **Owner summary (print)**
  - Black ink on white, with the logo, Archivo headings and Plex Mono numbers. It must fit one letter page; the e2e test checks this.

## Icons

- Line icons from `lucide-react`, one stroke weight, sized 18–22 px in rows and tabs.
- **No emoji anywhere**, including the staff guide.

## Rules

1. **Status is never color alone.** Every status has a word or an icon: "Done" with a check, "To count", "Counted twice", "Offline · 3 to sync", "Important", "Sample".
2. **Honey and wood are never text or thin lines on light backgrounds.** Use them as fills with charcoal on top, or as decoration on charcoal.
3. **Keep decoration out of the counting screens.** Tile, wood counters and framed boards belong only on sign-in and empty states.
4. **Nothing smaller than 48 px to tap, and no shrinking text for looks.**
5. **Numbers go in Plex Mono.** That covers quantities, money, percents and item codes.
6. **One accent.** Honey means "active" or "done", and nothing else.
7. **Words:** short, plain and friendly, in kitchen words people already use: "count", "area", "shelf", "case", "Save", "Mark … done", "To count". No tech or office jargon.
8. **Fast and offline:**
   - The fonts and logo are stored on the phone with the app (the service worker precaches them).
   - The fonts are 172 KB in total, and the logo is 11 KB.

## Screenshots

Everything is in `design-review/`.

| What | Where |
|---|---|
| Before, every main screen | `before/phone-light/`, `before/phone-dark/`, `before/desktop-light/`, `before/desktop-dark/` |
| After, every main screen | `after/phone-light/`, `after/phone-dark/`, `after/desktop-light/`, `after/desktop-dark/` |
| Contact sheets, after | `contact-sheet-after-phone-light.png`, `contact-sheet-after-phone-dark.png` |
| Contact sheets, before → after | `contact-sheet-before-after-phone-light.png`, `contact-sheet-before-after-phone-dark.png` |
| Contact sheets, before | `contact-sheet-before-phone-light.png`, `contact-sheet-before-phone-dark.png` |

**To retake them:**

1. Start the app on a fresh local database (`npm run dev`).
2. Run `node design-review/capture.mjs after`.
3. Run `node design-review/contact-sheet.mjs after phone-light` (or `compare phone-light`).
