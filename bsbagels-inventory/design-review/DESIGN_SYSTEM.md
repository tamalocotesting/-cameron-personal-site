# B’s Bagels Kitchen Inventory: design system

**The idea: quiet, so the work stands out.** The app is a tool used in a busy kitchen, so it should look like a well-made tool, not a theme. White cards sit on a soft gray page. Text is near-black. Color appears only when it means something:

- **Black** is for actions (the main button on each screen).
- **Green** means "done" or "counted", and nothing else.
- **Amber** means "look at this". **Red** means a problem or a destructive action.
- **The shop’s logo carries the brand.** Nothing else imitates it.

All styles live in `src/app/styles.css`. Colors and sizes are CSS variables at the top of that file, so a change made there applies everywhere.

## Logo

- The file is `public/brand/logo.jpg`. It is the shop’s own file, used as-is: never redrawn, traced or recolored.
- **Where it appears:** the phone header (36 px), the desktop sidebar (40 px), the sign-in screens (96 px; 72 px on "Add this phone"), the printed owner summary and the staff guide. The home-screen icons and favicon (`public/icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png`, `favicon-32.png`) are made from it.
- **How it’s shown:** always on white, cropped to a circle. The badge is already round, so the circle only hides the white corners of the file.
- **To swap in a sharper file:** replace `public/brand/logo.jpg`, then run `node scripts/make-icons.mjs` to remake every icon. The current file is 224 px, so the large icons are slightly soft.

## Colors

### Light mode

| Role | Variable | Hex | Contrast |
|---|---|---|---|
| Page | `--bg` | `#F5F5F3` | |
| Cards, inputs, sheets | `--bg-elev` | `#FFFFFF` | |
| Gray fills (filter track, keypad extras) | `--bg-fill` | `#EFEEEB` | |
| Progress-bar track | `--bg-fill-2` | `#E4E2DE` | |
| Main text, primary buttons, links | `--label`, `--primary` | `#171717` | 16.4:1 on page |
| Second text | `--label-2` | `#57534E` | 7.0:1 on page |
| Hints, placeholders, "To count" | `--label-3` | `#6B665F` | 5.2:1 on page, 5.7:1 on white |
| Hairlines inside cards | `--sep` | `#E7E5E1` | decoration only |
| Card outlines | `--edge` | `#E2E0DC` | decoration only |
| Input edges, empty check rings | `--sep-strong` | `#8A847C` | 3.7:1 on white (3:1 needed) |
| Done / counted / good | `--green` | `#18794E` | 5.4:1 on white, 4.8:1 on its soft tint |
| Needs attention | `--orange` | `#8F4A07` | 6.0:1 on its soft tint |
| Problem, delete | `--red` | `#B42318` | 6.6:1 on white, 5.8:1 on its soft tint |
| Information | `--blue` | `#1F4FB8` | 6.5:1 on its soft tint |
| Keyboard focus ring | `--focus` | `#2457D6` | 5.6:1 on page |

Each status color has a soft tint (`--green-soft`, `--orange-soft`, `--red-soft`, `--blue-soft`) used behind badges and banners. White text on a red fill (`--red-fill`, `#C8281C`) is 5.6:1.

### Dark mode

Dark mode is the same design at night, not a different one. It is chosen in **Settings** or follows the phone’s setting.

| Role | Hex | Contrast |
|---|---|---|
| Page / cards | `#0F0F0E` / `#1B1B1A` | |
| Main text, primary buttons | `#F4F4F2` (button text `#111110`) | 17.4:1 |
| Second text | `#C9C6C0` | 10.1:1 on cards |
| Hints | `#A5A19A` | 6.7:1 on cards |
| Input edges, empty rings | `#77736C` | 3.7:1 on cards |
| Green / amber / red / blue | `#5CC689` / `#F0B35B` / `#FF8277` / `#8FB1FF` | 6.6:1 or better, on cards and on their tints |

Every pair above was checked against WCAG AA: 4.5:1 for text, 3:1 for input edges and icons.

### Charts

Charts use one ink line (`--chart-1`, the main text color) on white, with a light grid. There is only ever one series per chart, so no legend is needed and color carries no meaning.

## Type

One family: **Inter**, stored in the app (`public/fonts/inter-latin-var.woff2`, 48 KB) so it works with no signal. It is free (SIL Open Font License; the license is in the same folder).

Inter was chosen because its numbers are all the same width, so columns of counts and prices line up. Numbers use the class `num` (rows add it automatically when the value is a number).

| Use | Size and weight |
|---|---|
| Page titles | 30 px, bold (700), slightly tight letter spacing |
| Section titles | 15 px, semibold (600), sentence case |
| Body, row titles, inputs | 17 px, regular or medium |
| Count-item names | 17 px, medium |
| Keypad digits | 28 px, medium |
| Entered quantity | 30 px, semibold |
| Area tile counts | 22 px, semibold |
| Hints, tab labels, badges | 13–15 px (never smaller than 13 px) |

**Never shrink text for looks.** No uppercase labels, no letter-spaced capitals, no second font.

## Spacing and sizes

| Thing | Size |
|---|---|
| Smallest tap target | **48 px** (`--tap`): buttons, inputs, chips, filter buttons, the save-status pill, sidebar links |
| Big buttons ("Continue counting", "Save & next") | 56 px tall |
| Keypad keys | 64 px tall |
| List rows | at least 52 px tall |
| Count item rows | 68 px tall |
| Area tiles | at least 118 px tall; 2 across on a phone, 3 on wider screens; 10 px gaps |
| Page side padding | 16 px; max width 760 px (1120 px for wide pages) |
| Corners | cards, tiles, buttons and keypad keys 12 px; badges 6 px; sheets 16 px |
| Shadows | none on cards (a 1 px outline instead); a soft shadow only on things that float: sheets, toasts, the selected filter button |

## Components

- **Header (`.topbar`)**
  - The page color, slightly see-through, with the logo on the left (phone only) and the save status on the right.
  - A hairline appears under it only once you scroll.
- **Tab bar (`.tabbar`)**
  - White with a hairline on top.
  - The active tab is near-black, semibold, with a thicker icon. Inactive tabs are gray (5.7:1). Red count dots have white numbers.
- **Sidebar (desktop)**
  - White with a hairline edge, the logo and "Kitchen Inventory" at the top.
  - The active link has a light gray fill and dark text.
- **Area tiles (`.area-tiles`, `components/AreaTiles.tsx`)**
  - White cards: the area name, the count ("11 / 19"), a thin progress bar and a status word.
  - **Status words:** Done (green, with a check icon), In progress, Not started, All counted, No items. The bar is black, and green when done.
  - If someone else counted there in the last half hour, the tile shows their name and when.
  - They appear on Home and the Count screen. Owners get tiles they can look at but not tap.
- **Count list (`.card .count-item`)**
  - One white card with a row per item.
  - **Counted:** a green disc with a white check, and the amount on the right.
  - **Not counted:** an empty gray ring and the words "To count".
- **Cards and rows (`.card`, `.row`)**
  - White with a 1 px outline and hairlines between rows.
  - Row icons are plain 20 px line icons in the second text color. No tinted squares.
- **Buttons**
  - **Primary** (`.btn.primary`, and "done" actions like Mark … done and Approve) is near-black with white text. There is one per screen where possible.
  - **Secondary** is white with a gray outline. **Plain** is text only. **Danger** is red text.
- **Filter buttons (`.segmented`)**
  - A gray track; the selected option is a white pill with a soft shadow.
- **Badges**
  - 13 px, medium weight, sentence case, on a soft tint.
  - "Sample" badges have a dashed gray outline, so they are never mistaken for real data.
- **Banners**
  - A soft tinted panel with an icon. The text color comes from the tone (amber, red, blue or green).
- **Save status (`.sync-pill`)**
  - Always an icon plus words: "Saved", "Offline · 3 to sync", "Sync problem".
  - **Offline** sits on an amber tint. **A problem** sits on a red tint.
- **Keypad (`.keypad`)**
  - White keys with a thin outline. "Save & next" is the black primary button.
  - The line being entered gets a 2 px dark outline.
- **Sheets (pop-ups from the bottom)**
  - White, with rounded top corners and a soft shadow.
- **Toasts**
  - Near-black with white text. Errors are red with white text.
- **Empty states (`.empty`)**
  - A line icon in a light gray circle, a short title and one line of help.
- **Sign-in screens (`.auth`)**
  - The plain page color, the logo, a title and a white card. No decoration.
- **Owner summary (print)**
  - Black ink on white, with the logo. It must fit one letter page; the e2e test checks this.

## Icons

- Line icons from `lucide-react`, one stroke weight, 20 px in rows, 22 px in tabs.
- **No emoji anywhere**, including the staff guide.

## Rules

1. **Status is never color alone.** Every status has a word or an icon: "Done" with a check, "To count", "Counted twice", "Offline · 3 to sync", "Important", "Sample".
2. **Color means something or it isn’t there.** Black for actions, green for done, amber for attention, red for problems, blue for information. No decorative color.
3. **One typeface, sentence case.** No uppercase labels, no letter-spaced capitals, no monospace.
4. **No themed decoration.** No frames, patterns, textures, accent bars or tinted icon squares. The logo is the only brand mark.
5. **Nothing smaller than 48 px to tap, and no shrinking text for looks.**
6. **Words:** short, plain and friendly, in kitchen words people already use: "count", "area", "shelf", "case", "Save", "Mark … done", "To count". No tech or office jargon.
7. **Fast and offline:** the font (48 KB) and the logo (11 KB) are stored on the phone with the app (the service worker precaches them).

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
