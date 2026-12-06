# FitRoom feature map

For every feature a shopper can see: how to reach it (route and clicks), how to control it (selectors, flags,
fixtures) and its traps. Built from CLAUDE.md, the code in `web/src/ui/` and the verify flow (`web/e2e/lib/flow.mjs`),
then each entry was tried in the running app (vite dev, Chromium 1440 px unless said, 2026-12-05).

**Keep it current:** a change that adds, removes, renames or moves a feature updates its entry here in the same
change (the verify-fitroom skill says so).

How each entry was checked:

- **[verify]** `cd web && npm run verify` does it on three devices at every run.
- **[browser]** driven by hand-written Playwright against vite dev on 2026-12-05, with verify's mocks (the Space mocked,
  no network). Not repeated by any script: check again when you change it.
- **[not checked]** could not be tried here; the entry says why and what covers it instead.

## Ground rules for driving the app

| What | How |
|---|---|
| Start it | `cd web && npm run dev` (http://localhost:5173, serves `/api/*` too). verify starts its own vite on 5180. |
| One route | Everything is `/`. Sections are anchors: `#you` (photos), `#measure`, `#fit`, `#outfit`, `#account` (paid try-ons on), `#about`. Other pages: `/privacy.html`, `/terms.html`, `/try-ons.html`, `/eval.html` (dev only), `/api/mcp`. |
| Layout | Wider than 900 px: one screen, two panes that scroll on their own (`.lookbook-pane` left, `.rail` right, 380 px); the page itself must not scroll. 900 px and under: photos on top, the rail below, the page scrolls. "How it works" in the header is hidden at 520 px and under. |
| Prefer roles | Buttons, radios and textboxes have exact accessible names (below). Verify uses `getByRole(..., { exact: true })`; copy that. |
| Radios | Units, fit preferences, colours, sizes and settings are `role="radiogroup"` with `role="radio"` buttons and `aria-checked`, not `<input type=radio>`. |
| Numbers commit on blur or Enter | `fill()` alone changes nothing: `fill()`, then `press('Enter')`. |
| Fixture path | `web/e2e/fixtures/person.png` (seated), `person-standing.png`, `person-standing-dark.png` (the standing person in charcoal trousers: the top pass runs primed, `tryon/prime.ts`); `e2e/lib/fixtures.mjs`, `--fixtures seated,standing,dark`. 178 cm / 72 kg, black Crew Neck T-Shirt + beige Ultra Stretch Pants. Product photos exist as fixtures only for that outfit (`e2e/fixtures/network/`). |
| The Space | Mocked at the network by `e2e/lib/space-mock.mjs` (answers `*.hf.space`, refuses huggingface.co). `--pass-ms <ms>` sets how long a pass takes. |
| No network | `e2e/lib/network-fixtures.mjs` serves Google Fonts and drawn product photos and refuses everything else outside localhost. |

Build-time flags (set in the shell before `npm run dev` / `npm run build`, or in Vercel): `VITE_PHOTO_ENGINE=openai`
(paid generator; unset = free try-on), `VITE_TRYON_SPACE=<owner>/<name>` (our Space first), `VITE_HEM_LOCK=0`,
`VITE_SLEEVE_LOCK=0`, `VITE_WIDTH_LOCK=0`, `VITE_PRESET_HEM=0` (the top pass sees the own top at its own length),
`VITE_CHATGPT_PLUGIN_URL=https://...`, `VITE_RACK=1` (the rack, only with `VITE_TRYON_URL`). Server flags are read at runtime from
`../.env.local` by vite dev (list: CLAUDE.md, Env).

What the browser keeps (checked after a full session: no image data in localStorage, sessionStorage or IndexedDB):

| Key (localStorage) | Holds | Written by |
|---|---|---|
| `fitroom.profile.v1` | units, measurements, fit preferences, reference garment | `api/_lib/fit/profile.ts` |
| `fitroom.outfit.v1` | the outfit on screen (item, colour, hand-picked size) and setting | `state/store.ts` |
| `fitroom.saved.v1` | saved outfits (max 20) | `outfit/saved.ts` |
| `fitroom.gpu.v1` | `{ windowStart, startKnown, passes, exhausted }`: the free GPU estimate | `tryon/allowance.ts` |
| `gradio:run-history:v2:<app id>` | **written by @gradio/client 2.7.2, not by FitRoom**: one entry per pass (up to 100) with the Space's server paths of the uploaded crop and garment photo and the URL of the result on the Space | the library's run history (`record_history`, on by default) |

Photos themselves are only in memory: a reload drops them (and every try-on), keeps measurements and the outfit.

## Traps that cut across features

1. **Free Space quota.** The real Space gives a network about 3 passes a day (2 GPU-minutes, anonymous), shared by
   everyone behind the same IP and by every ZeroGPU Space. One outfit = 2 passes. `npm run verify:live` spends 2. Use
   the mock for everything else; after "exceeded your ZeroGPU runs limit" nothing works until 24 h after the first
   pass. The app's own estimate (`fitroom.gpu.v1`) counts mocked passes too: clear it between runs or the notes read
   "You've probably used today's free GPU time".
2. **Photos never in localStorage.** Photos live in zustand memory only. A test that reloads loses the photo, every
   look and "Your try-ons"; a `beforeunload` prompt fires when photos are loaded (Playwright: handle the `dialog`).
   Never add persistence for photos or results. One thing does get written: the gradio client's run history (table
   above) keeps links to results on the Space, which FitRoom's privacy text doesn't mention; see Open findings.
3. **iOS home-screen storage.** An app added to the Home Screen on iOS has its own storage: measurements, saved
   outfits and the GPU estimate from Safari don't carry over, and a share link opened from another app lands in
   Safari, not the installed app. Playwright's iPhone 13 is WebKit in a tab, so verify never sees this; it needs a
   real phone.
4. **Custom analytics need Vercel Pro.** `tryon`, `hemlock` and `account` events are sent only by production builds
   (`import.meta.env.PROD`) and are dropped on the Hobby plan: only page views count there. In dev and in verify
   nothing is sent, so analytics can't be checked locally at all.
5. **UNIQLO is unreachable from cloud sessions.** `/api/product` answers 502 `blocked` ("UNIQLO did not respond to
   the server.") and product photos don't load except from fixtures. Paste-a-link and share links to items outside
   `catalog.json` can only be checked from a home connection or the live URL, or by mocking `/api/product`.
6. **Product photos outside the fixture outfit.** With verify's network fixtures, any other item or colour has no
   photo: thumbnails fall back, and a try-on of it fails with "Couldn't load the product photo." (a partial photo if
   the other garment worked). Record fixtures (`npm run verify -- --record-network`) or route `/uniqlo/**` yourself.
7. **The seated fixture has a tucked tee.** The hem, sleeve and width locks leave it as drawn at every size, so its
   caption stays "Front" and the side-by-side size comparison never appears on it. Use `standing` or `dark` (their
   captions name the locks); the mocked Space answers every pass with the same top-only result, so on `dark` the
   "beige" trousers come out grey.
8. **The Space mock's event stream is one-shot.** Pressing Retry within `--pass-ms` of Cancel leaves the frame at
   "Waiting for the free GPU…" (the cancelled pass's stream is still open and never carries the new job); wait
   longer than a pass before Retry. Seen with the mock only; not tried on the real Space.
9. **vite dev is not Vercel.** `/privacy` and `/terms` (cleanUrls) return the app in dev; use `.html`. `/eval.html`
   exists only in dev.

## Start page and header

**Reach:** open `/`. Left: "Your fitting room / See it on you." with a three-step checklist and one empty frame
("Front"). Right: the rail. Header: wordmark, "How it works", the main button.

**Control:**
- Main button: `getByRole('button', { name: 'Try It On', exact: true })`; reads "Developing…" while busy, "Try On
  Again" when the outfit on screen has a photo (outline style).
- Not ready: the button is not disabled. It scrolls to the first thing missing and focuses it (front photo ->
  `#you .photo-drop`); `#shoot-missing` (screen-reader text) reads "First add your front photo."
- Checklist: `.intro .checklist li.done`. "Add Your Photos" (`a.intro-start`) and the skip link go to `#you`.
- "How it works": `getByRole('link', { name: 'How it works' })` -> `#about`.
- Default outfit on a first visit: Washable Milano Ribbed Sweater (Blue) + Ultra Stretch Pants (Black).

**Traps:** only a front photo and an outfit are needed to try on; height and weight are needed only for sizes, so
"Ready. Press Try It On." shows with the third checklist step still open. The outfit comes back from
`fitroom.outfit.v1`, so a second visit doesn't start on the default. Wait for `#outfit .product-name` before acting
(the catalog loads after the page).

**Checked:** [verify] open, axe, screenshot. [browser] the missing-photo focus, links, checklist, defaults.

## Your photos (`#you`)

**Reach:** rail, first section. Two tiles: Front, Side (optional). Click a tile or drop a file on it.

**Control:**
- Add: `page.locator('#you .photo-tile input[type=file]').nth(0 | 1).setInputFiles(path)`; done when
  `#you .photo-drop.filled img` shows. The tile's name changes from "Add front photo: …" to "Replace front photo: …".
- Remove: the "Remove" link in the tile (`.photo-label button`).
- Errors: `#you .msg.error` ("That file is not a photo.", "Couldn't open that photo. Try a JPEG or PNG.", "That photo
  is too small…"). Warnings: `#you .msg.warn` (landscape, under 1000 px tall, dark); the try-on still runs.
- Photos are downscaled in the browser (front 1536 px, side 1024 px) to JPEG data URLs.
- Pose tips: `#you .pose-tips li` (a box under the tiles, "For your size to show in this photo:", at most 2), for the
  front photo once the pose model has read it; none when the pose is fine, with Save-Data, or on the paid generator.
  verify's fixtures: seated "Stand up for this photo…", standing "Hold your arms a hand's width away from your body…".
  The other three ("Face the camera straight on…", "Keep your hands at your sides…", "Fit your feet in the frame…")
  need a photo in that pose. The tips use the typed height and weight (175 cm / 75 kg before they are typed).

**Traps:** changing or removing a photo makes every look made from it out of date: "You changed something since these
were shot", no Retry, "Your try-ons" disappears, and a run still using it is stopped. The pose model (5.8 MB + WASM)
loads after the front photo is added; MediaPipe logs an info line through `console.error` (ignored by verify, listed
in `IGNORED_CONSOLE`). The side photo is not uploaded or tried until asked for. The file input is `hidden`: use
`setInputFiles`, not a click.

**Checked:** [verify] add the front photo, the pose tips of both fixtures. [browser] remove, replace, a non-image file,
the side tile, the leave prompt on reload. [not checked] drag and drop, the three warnings (unit tests:
`photos/prepare.test.ts`), the turned / hands / feet tips on a real photo (unit tests on the fixtures' landmarks moved
into those poses: `photos/poseCheck.test.ts`).

## Measurements (`#measure`)

**Reach:** rail, second section. Units toggle top right, "Size me as" (Men's | Women's) under it; Height and Weight
required, Chest (Bust for Women's) / Waist / Hips / Inseam optional.

**Control:**
- Units: `getByRole('radiogroup', { name: 'Units', exact: true }).getByRole('radio', { name: 'cm · kg' })` or
  `'in · lb'`. A first visit starts in in · lb.
- Fields (`getByRole('textbox', { name, exact: true })`, then `fill` + `press('Enter')`): metric "Height in cm",
  "Weight in kg", "Chest in cm", "Waist in cm", "Hips in cm", "Inseam in cm"; imperial "Height, feet", "Height,
  inches", "Weight in lb", "Chest in in", … Or by `input[name=heightCm|weightKg|chestCm|waistCm|hipsCm|inseamCm]`
  (imperial height: `heightFt`, `heightIn`).
- Sizing: `getByRole('radiogroup', { name: 'Size me as' }).getByRole('radio', { name: "Women's" })`; stored as
  `sizing` in `fitroom.profile.v1` (default men). Women's: the chest box is "Bust in cm" / "Bust in in", the estimates
  are women's (165 cm / 60 kg: ≈ 88.3 bust, 78 waist, 96.4 hips), the fit card says "Bust room" and "±4 cm".
- Out of range: `aria-invalid="true"` and `.field-error` ("Height: 140–215 cm"); the old value stays.
- Blank optional fields show the estimate as a placeholder ("≈ 96.7").

**Traps:** values are stored in cm/kg and saved to `fitroom.profile.v1` at once, so a later test inherits them:
clear storage or use a new context. Imperial height is two boxes read together. Re-committing an unchanged rounded
value must not change the stored one (CLAUDE.md Pitfalls, "Imperial value drifts").

**Checked:** [verify] metric, 178 / 72. [browser] both unit systems, range error, estimates, a typed chest changing
the advice from "Between S and M" to "You're an S".

## How you like it to fit (`#fit`)

**Reach:** rail, third section. Tops and Bottoms: Close / Regular / Relaxed. Below: "Measure clothes that fit you
well" (closed until opened).

**Control:**
- `getByRole('radiogroup', { name: 'How you like tops to fit' })` / `'How you like bottoms to fit'`, radios "Close",
  "Regular" (default), "Relaxed".
- Reference garment: click `#fit details.ref-garment > summary`, then textboxes "Chest, flat in cm", "Length in cm",
  "Hips, flat in cm", "Inseam in cm" (names `refTopChestFlatCm`, `refTopLengthCm`, `refBottomHipsFlatCm`,
  `refBottomInseamCm`). Feedback: `#fit .ref-feedback`; the preference row then says "Matched to the top you
  measured instead".

**Traps:** a measured garment beats the preference; clear its fields to test preferences. "Inseam in cm" is the
name of two textboxes (Measurements and the pants here): scope to `#fit` or use the `name`. Preferences change
sizes, never the photo.

**Checked:** [browser] Relaxed moves the Crew Neck T from M to L ("L for the relaxed fit you like; M by UNIQLO's
chart."); a 54 cm flat chest gives "11.5 cm of room … a regular fit" and "the closest to the top you measured".

## Outfit: items, colours, sizes (`#outfit`)

**Reach:** rail, fourth section. One card for the top, one for the bottoms; under each, "Other tops (22)" / "Other
bottoms (10)".

**Control:**
- Slot: `page.locator('#outfit .slot-group').nth(0)` (top) / `.nth(1)` (bottoms). Worn item: `.product
  .product-name`.
- Another item: click `details.alternates > summary`, then the `ul button` whose `.alt-name` is the item's name.
- Colour: `getByRole('radiogroup', { name: '<Item name> colour', exact: true }).getByRole('radio', { name: 'Black',
  exact: true })`.
- Size: `getByRole('radiogroup', { name: '<Item name> size' })`, radios by short name ("M", "30"). The recommended
  one has class `.size-chip.yours`; clicking it clears a hand-picked size.
- Advice: `#outfit .size-note` (first = top). The fit card: `#outfit .fit-card` (table, two sizes). "Measure my
  chest" (`.measure-link`) focuses that field. "View on UNIQLO": `a.uniqlo-link`.

A dress (shape `dress`, slot top) is the whole outfit: its card says "Dress", the bottoms slot shows
`.size-note.slot-covered` ("Bottoms aren't worn with <name>: a dress is the whole outfit. …") and wearing any bottoms
drops the dress. Dresses, skirts and shorts have a Length / Inseam row saying where the hem lands ("at the knee").

**Traps:** changing item or colour makes the photo on screen out of date and needs a new try-on (1 pass when only the
bottoms change, 2 for a new top); changing a size does not: the photo stays and only the numbers (and, where a lock
applies, the hem) move. Two items can share words: match names exactly. With height + weight only, most advice reads
"Between S and M …" by design.

**Checked:** [verify] item and colour for both slots, the cards in screenshots. [browser] size chips, the fit card,
the measure link, a size change keeping the photo.

## Paste a product link (UNIQLO and other brands)

**Reach:** the text box at the top of Outfit. Paste a product link (it submits on paste) or type and press Enter. UNIQLO,
Banana Republic, Gap, Old Navy, Athleta (`/browse/product.do?pid=…`) and Brandy Melville (`/products/<handle>`) links;
Quince (`/men/<slug>`, `/women/<slug>`) and Nike (`/t/<slug>/<style-colour>`) through the schema.org JSON-LD fallback.

**Control:** `getByRole('textbox', { name: 'Product link' })`; status in `#outfit .paste .msg` ("Fetching the product…",
"Added <name> — now wearing", or the error; idle it lists the brands). On `blocked` for a UNIQLO link only,
`details.fallback` opens with the console snippet, a "UNIQLO product JSON" textbox and "Add Item". A UNIQLO link's
`colorDisplayCode=NN` picks the colour, a Gap Inc. `pid` of 9+ digits and Quince's `?color=<slug>` the same.
Other brands' items show "View on <brand>" and "<brand>'s colour".

**Traps:** trap 5: from a cloud session every real UNIQLO link ends in "UNIQLO did not respond to the server." and the
JSON fallback; Banana Republic and Brandy Melville answer it (2026-12-06), Tommy Hilfiger doesn't (403, not supported).
`npm run dev` needs `NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt` for /api/product to reach them,
and its image proxies fail there (route `/brand-img/**` and `/uniqlo/**` in Playwright). Mock it:
`page.route('**/api/product', …)`. 30 requests a minute per IP. Sizes follow "Size me as" (M2), not the item: a
women's item with Men's sizing uses men's estimates. A one-size Brandy Melville piece says whether it fits ("One size
(S), made to stretch: it fits you." / "Runs small for you: one size (XS/S), 72 cm round the bust (stretches to about
80.5 cm); your bust is about 88 cm."). A Brandy bust under 60 cm, or narrower than the garment is long, is
read as measured flat (an oversized sweatshirt's 25" is 126 cm round). A Gap Inc. link to a colour opens in that
colour, also when the style was loaded before in another. The server follows a brand's redirects only on the same
host and reads at most 8 MB of a page. [unit] for these three (api/_lib/brands tests, 2026-12-06).
Quince and Nike pages carry no size data in their JSON-LD: the item loads and
tries on, and the size panel says "FitRoom can't recommend a size: Quince's page gives no size chart it can read. Check
the size guide on the product page." Their photos load straight from images.quince.com / static.nike.com (CORS `*`).

**Checked:** [browser] a non-link, the blocked fallback, a mocked 422; 2026-12-06 with live links and our try-on server:
Banana Republic Luxury-Touch T-Shirt (sized "Between S and M", tried on, 52 s), Brandy Melville Imogen Top (one size
note, tried on); M3 (2026-12-06, our server): the BR maxi dress (one one-pieces pass), Brandy tank + Cara skirt, Salome
top + Patricia shorts, all loaded and tried on. [verify] a mocked dress link (standing fixture) and its one pass. [browser]
2026-12-06, local dev server with live pages: a Quince women's cashmere sweater (`?color=rich-burgundy` kept), Quince
men's chinos (desktop) and a Nike ACG tee (Pixel 7) load with their colours and photos and the "can't recommend a size"
line; no console errors. [not checked] a real UNIQLO item loading; a Quince or Nike piece tried on in a browser (no
Space or GPU server used).

## Save and share outfits

**Reach:** bottom of Outfit: "Save outfit", "Share link", then "Saved outfits (n)" with Wear / Share / Remove per row.

**Control:**
- `getByRole('button', { name: 'Save outfit', exact: true })`, `'Share link'`. Message: `#outfit .saved > .size-note`.
- Rows: `#outfit .saved-row`; "Wear", `getByRole('button', { name: 'Share <name>' })`, `'Remove <name>'`.
- Link format: `/?top=E422992-000.09[.L]&bottom=E475598-000.32&scene=studio` (the size only when hand-picked).
  Opening one wears the outfit, shows "Outfit from a shared link: …" and strips the query from the URL.
- Clipboard in Playwright: `context.grantPermissions(['clipboard-read', 'clipboard-write'])`, then
  `navigator.clipboard.readText()`.

**Traps:** on touch devices Share opens the native share sheet instead of the clipboard (Playwright can't see it);
without clipboard permission it falls back to `window.prompt` (a dialog). Items outside `catalog.json` are fetched
through `/api/product` (trap 5): "Couldn't load the top from this link: …". Unknown colours fall back to the item's
first, unknown sizes are dropped. Links and saved outfits never hold photos or measurements. Saved outfits don't
follow the shopper to an installed iOS app (trap 3).

**Checked:** [browser] save, the copied URL with and without a size, loading a link (size L applied, URL stripped),
an unknown item and colour, Wear and Remove. [not checked] the native share sheet.

## Try it on

**Reach:** with a front photo and an outfit, press "Try It On" (header). The frame shows "Developing…" with a bar, a
status line ("Sending your photo…", "Waiting for the free GPU…") and "Cancel"; then the photo with "Front" and
"Download". Top first, then the bottoms on that result: 2 passes, ~30-60 s on the real Space.

**Control:**
- Frames: `.frames figure.frame` with `frame-empty | frame-working | frame-done | frame-error`. Settled when a
  `frame-done` or `frame-error` shows and the header button reads "Try On Again".
- Before pressing: the cost note `.allowance` ("Uses 2 passes of about 3 free a day.", `.warn` when it may not work).
- Title: `.lookbook-title` ("Crew Neck T-Shirt in Black, with Ultra Stretch Pants in Beige").
- Mock: `mockSpace(context, { passMs, … })` returns `{ passes, requests, problems }`; `passes[].category` is `tops` /
  `bottoms`.
- "Try On Again" on a finished look costs nothing (0 new passes): finished passes are reused, also the top's pass
  when only the bottoms change.

**Traps:** traps 1, 6 and 8. The photo is sent from the browser straight to a public Space that keeps uploads; never
use a real person's photo in tests other than the fixture. The mock returns the saved result cut to the crop it was
sent, so it can't show a different garment: any outfit comes out as the black tee and beige trousers. The app waits
up to 120 s without progress and 10 min in all before "taking too long".

**Checked:** [verify] the whole path, three devices. [browser] pass counts and reuse (new top: tops + bottoms; new
bottoms: bottoms only; Try On Again: none).

## Cancel, Retry and failures

**Reach:** "Cancel" on a developing frame; "Retry" on a failed frame or under a partial photo.

**Control:**
- Cancel: `page.locator('.frames').getByRole('button', { name: 'Cancel' })` -> `frame-error` "Cancelled." with Retry.
- Failed frame: `.frames figure.frame-error` (`role="alert"`): the message, the Space's own words
  (`.error-detail`), Retry when retryable.
- Partial photo: `frame-done` with `.frame-note` ("Without the Ultra Stretch Pants: <reason>") and Retry; the retry
  runs only the missing pass.
- Quota: answer the Space's `queue/data` with `{ msg: 'process_completed', success: false, output: { error: 'You
  have exceeded your ZeroGPU runs limit' } }` (route it after `mockSpace`, later routes win). Shows "Hugging Face's
  free GPU time for your connection is used up for now…" and sets `exhausted: true` in `fitroom.gpu.v1`.
- Used-up note without a failure: set `localStorage['fitroom.gpu.v1']` to `{"windowStart":<ms>,"startKnown":true,
  "passes":3,"exhausted":true}` before the page loads -> "Today's free GPU time looks used up; it should be back
  around 9:19 PM."

**Traps:** trap 8 (Retry right after Cancel on the mock). A quota error stops the remaining photos and keeps finished
passes. Out-of-date looks have no Retry. With paid try-ons on, a look that made no photo is given back (model:
`npm run formal`, skill verify-tryon-run, when you touch the run).

**Checked:** [browser] Cancel, Retry 6 s later (works), a partial photo and its Retry, the quota error and both
notes. [not checked] busy, timeout and unreachable messages (unit tests: `tryon/space.test.ts`).

## The result: caption, Download, lightbox

**Reach:** after a try-on. Click the photo for the lightbox; "Download" under the frame or in the lightbox.

**Control:**
- Download: `figure.frame a.frame-dl` (`download="fitroom-front.jpg"`; `fitroom-side.jpg` for the side). Wait for
  the `download` event; the file has the photo's own size.
- Lightbox: `getByRole('button', { name: 'Open the front photo' })` -> `getByRole('dialog', { name: 'Front photo'
  })`. Inside: `getByRole('slider', { name: 'Compare with your photo' })` (0 = try-on only, 100 = the shopper's
  photo; tags "Your photo" / "Try-on"), "Download", "Close"; with two photos "Previous photo" / "Next photo" and the
  arrow keys. Escape closes. `#root` is `inert` while it is open.
- Caption: `figcaption .eyebrow`: "Front", plus " · hem at size M" / "hem and sleeves …" / "hem, sleeves and width …" / " · hem as drawn: Banana Republic gives no length" (a tee or sweater whose size has no length; hemShown.ts topLengthUnknown)
  when a lock moved something (`.frame-hem`). "width" covers the sides and, where those are hidden (arms down), the
  sleeves' outer edges (tryon/shoulderLock.ts, 2026-12-06): a sleeve against skin or cut by the photo's edge is left alone.
- "Download All": only with two or more finished photos; downloads 300 ms apart.

**Traps:** trap 7: on the seated fixture the caption is always just "Front". While the lightbox is open nothing behind it can
be clicked. The arrow keys move the slider when it has focus, not the photo. Downloads are the photo as shown (with
any lock applied). Photos are gone on reload: "download the ones you want to keep".

**Checked:** [verify] Download (name, type, size, the black tee in it). [browser] lightbox, slider at 50, Escape,
previous / next, Download All (two files). [verify] the lock caption on `standing` and `dark` (mocked Space, "hem, sleeves and width at size M" since the shoulder lock; with
`--server`, the real model on our own server, 2026-12-06: "hem and width at size M" on both).

## Side photo

**Reach:** add a Side photo, try on the front, then "Try Your Side Photo Too" under the frames. A second frame
("Side") develops.

**Control:** `getByRole('button', { name: 'Try Your Side Photo Too' })` (in `.add-side`, with its own cost note).
Gone once the side is tried. Two more passes (top, bottoms).

**Traps:** load the side photo before the front try-on: any photo change (the side tile too) bumps `photoVersion`,
which makes the look on screen out of date (read from `state/store.ts` setPhoto; seen in a browser for the front
photo only). Front + side of one outfit is 4 passes:
more than a day's free allowance on the real Space. No locks on the side photo. With paid try-ons on it is free.

**Checked:** [browser] with the fixture photo used as the side photo: two frames, 4 passes in all, Download All.

## Your size (under the photos) and the size comparison

**Reach:** scroll the left pane below a finished try-on: "Your size", one block per item with UNIQLO's photo
("UNIQLO's colour"), the advice and the fit card (`· yours` on the first column).

**Control:** `section.compare` (heading `#tryon-size-title`), blocks `.tryon-size`, note `.tryon-size .size-note`
("Showing size XL (your pick). …" for a hand-picked size), card `.compare-card`. The side-by-side comparison of the
top at two sizes is `.hem-compare` (two `.hem-tile`, "Size S · yours" and "Size M · 3 cm longer, 4 cm wider").
`VITE_HEM_LOCK=0` changes the notes to "it looks the same in every size" / "not in your size" and removes the
comparison; `VITE_SLEEVE_LOCK=0` and `VITE_WIDTH_LOCK=0` drop those parts. Without the sides, the width in "4 cm wider" is the sleeves' (twice the shoulder move), and the
note says "the sleeves' outer edges" differ.

**Traps:** trap 7: `.hem-compare` never renders on the fixture; it needs a front photo where the hem can be read
(standing, untucked, hands clear) and two sizes whose length differs by 1 cm or width by 0.5 cm. The section is
hidden while the look on screen is out of date. Sizes are not part of the look: a size change re-locks in ~0.2 s
with no pass.

**Checked:** [browser] the panel, both items' cards, a hand-picked size, the `VITE_HEM_LOCK=0` wording. [not checked]
`.hem-compare` and lock captions in a browser (as above).

## Your try-ons (going back to an outfit)

**Reach:** once two outfits have a photo on the same photos, a strip "Your try-ons (2)" appears under the notes.
Click a thumbnail to go back; it costs nothing.

**Control:** `.looks-strip`, buttons `.look-thumb` (`aria-pressed="true"` = on screen; the others are named "Back to
<colour item> <colour item>"). Clicking re-applies that outfit, keeping a size picked since.

**Traps:** needs a second outfit, so product photos beyond the fixture outfit (trap 6). Disabled while a try-on runs.
Emptied by changing or removing a photo and by a reload.

**Checked:** [browser] three looks, going back (0 new passes, outfit and both frames restored), the strip gone after
replacing the photo.

## Out-of-date photos

**Reach:** change an item or colour (or a photo) after a try-on. The last look stays with "You changed something
since these were shot. Make new shots to see it."; the header button goes back to "Try It On".

**Control:** `.stale-note`; the cost note for the new outfit sits under the foot note. No Retry, no side button, no
"Your size" while out of date.

**Checked:** [browser].

## How it works, privacy and terms

**Reach:** header "How it works" or the last rail section (`#about`). Links: "Privacy policy" (`/privacy.html`),
"Terms" (`/terms.html`), the Space, uniqlo.com. `/try-ons.html` is the page the ChatGPT plugin links to.

**Control:** `VITE_CHATGPT_PLUGIN_URL=https://…` adds "Use FitRoom in ChatGPT". With paid try-ons on, the data
paragraph adds the Google / Stripe sentence and drops "used for a non-commercial demo".

**Traps:** trap 9. privacy.html is the public statement of what is kept: change it in the same commit as any change
to what the site or plugin stores.

**Checked:** [browser] the section in both states; the three pages answer 200 with their titles.

## Install as an app (PWA), link previews

**Reach:** browser menu > Install / Add to Home Screen. Link previews use `og.png`.

**Control:** `/manifest.webmanifest` (standalone, white, icons 192 / 512 / maskable), `/apple-touch-icon.png`,
`/og.png`, tags in `web/index.html`; `npm run icons` re-renders the icons (test: `scripts/app-icons.test.ts`).

**Traps:** trap 3. No service worker on purpose: nothing works offline, and installability must be checked in a real
browser (Chromium installs without one).

**Checked:** [browser] the manifest, icons and og.png are served. [not checked] installing, anything on a real phone.

## Analytics

**Reach:** nothing to see; page views and events go to Vercel from production builds.

**Control:** `web/src/analytics.ts`: page views (query and hash stripped), `tryon`, `hemlock`, `account` events.
Tests: `analytics.test.ts`.

**Traps:** trap 4. Web Analytics must also be enabled in the Vercel project.

**Checked:** [not checked] dev and verify send nothing; only the unit tests cover it.

## Paid try-ons (off unless configured)

**Reach:** only when the server has `GOOGLE_CLIENT_ID` and `SESSION_SECRET` (32+ chars) and a ledger (in memory under
vite dev). Then: a "Sign in" chip in the header (`a.account-chip` -> `#account`), a "Your account" rail section, a
line under the checklist ("Sign in to try it on. Your first 8 try-ons are free."), and pressing "Try It On" signed
out opens the dialog "Sign in to try it on" instead of running.

**Control:**
- Turn on locally: `GOOGLE_CLIENT_ID=<id> SESSION_SECRET=<32+ chars> npm run dev` (or `../.env.local`). `GET
  /api/account` then answers `"billing": true`. `STRIPE_SECRET_KEY` adds the pack and the buy button;
  `BILLING_DISABLED=1` turns it all off; `FREE_LOOKS`, `PACK_LOOKS`, `PACK_PRICE_CENTS` set the numbers.
- Dialog: `.account-dialog` (`role="dialog"`, title `#account-dialog-title`: "Sign in to try it on", "More try-ons",
  "Finish paying in the new tab", "Thank you", "Payment cancelled"); "Close" or Escape.
- Rail: `#account` ("Buy 20 · $4.99", "Signed in as …", "Sign out"). Notes: `CreditNote` ("Uses 1 of your 8 free
  try-ons.").
- Stripe's return: `/?checkout=done&session_id=…` (confirmed, then stripped).
- State-changing POSTs need `Content-Type: application/json` and no cross-site `Sec-Fetch-Site` (403 otherwise).

**Traps:** Google's button is their script in an iframe: offline it reads "Couldn't load Google sign-in…", and it
can't be clicked through in a test (the unit tests fake Google and Stripe: `api/billing.test.ts`,
`web/src/account/store.test.ts`).
Checkout opens in a new tab and the two tabs talk over BroadcastChannel `fitroom-account`; with pop-ups blocked it
uses the same tab and the photos are lost on return. Paying doesn't buy GPU time (trap 1 still applies). The gate
runs in the browser against a public Space: an honest shopper's gate, not a lock. Not configured on the live URL
yet.

**Checked:** [browser] billing on with a dummy client id: chip, section, credit line, the sign-in dialog on Try It
On (no pass run), Escape, the cross-site 403, About's wording. [not checked] signing in, buying, the return tab
(Google and Stripe can't be reached here; `api/billing.test.ts`, `api/oauth.test.ts`, `web/src/account/store.test.ts`).

## Paid generator (`VITE_PHOTO_ENGINE=openai`)

**Reach:** a build with that flag. Three photo tiles (Front, Side, Face), a "Setting" section (Studio / City /
Night), four frames (Front, Three-quarter, Side, Back), the button "Make My Shots" / "Shoot Again", and "Compare
sizes" under a finished front shot ("See It in M").

**Control:** `VITE_PHOTO_ENGINE=openai npm run dev` plus `OPENAI_API_KEY` for real shots. Settings:
`getByRole('radiogroup', { name: 'Setting' })`. All three photos and height + weight are required ("First add your
front photo, side photo, face profile, height and weight."). `PHOTOREAL_DISABLED=1` pauses it.

**Traps:** every front shot is a paid OpenAI image; 3 looks per visitor cookie. No Cancel. Not the default and not
on the live URL.

**Checked:** [browser] the start page with the flag (tiles, Setting, frames, button, missing text). [not checked]
any shot (no key here; `api/photoreal.test.ts`).

## ChatGPT plugin (`/api/mcp`)

**Reach:** in ChatGPT: Plugins > Add > Add custom MCP server > `https://<host>/api/mcp`. In a browser, `GET
/api/mcp` describes it.

**Control:** POST JSON-RPC with `Accept: application/json, text/event-stream`: `tools/list`, `tools/call`. Tools
without configuration: `recommend_size`, `size_chart`, `find_clothes`; `try_on` needs `FASHN_API_KEY`, `report_fit`
a shared store, `my_try_ons` / `get_profile` paid try-ons. `GET /api/mcp?stats=<MCP_STATS_TOKEN>` = usage (404
without the token). With paid try-ons on, `/.well-known/oauth-authorization-server` answers (404 while off).

**Traps:** the widget is cached by its URI (`ui://fitroom/fitting-room-v3.html` since 2026-12-06: brand names and
brand photo hosts in its CSP): an incompatible change needs a new one. Brand links reach `recommend_size`, `size_chart`
and `try_on` through the website's importProduct (same allowlist); `sizing: "women"` sizes as women's (omitted = the
item's line). M3 shapes come through links too; a dress is tried on alone (`one-pieces`), with bottoms it is refused.
The catalog by name stays UNIQLO men's tees, sweaters and pants; `find_clothes` searches it and the brand catalogues
(web/public/catalogs/index.json, read from disk: vercel.json includeFiles), by `brand` / `gender` or those words in the
query, and a brand without a catalogue (Nike, Quince, or one FitRoom doesn't read) answers `no_catalogue`, never other
brands' pieces. Never import `web/src` from `api/`. ChatGPT's memory skews routing probes: use temporary chats. Preview
deployments sit behind Vercel Authentication. No selling or upsell wording in anything the plugin says.

**Checked:** [browser/HTTP] against vite dev: GET, `tools/list` (three tools), `recommend_size` for the Crew Neck T
at 178 cm / 72 kg (M, same advice as the website), stats 404, OAuth metadata 404 off and 200 on. [not checked]
inside ChatGPT, `try_on` (no FASHN key; `api/mcp.test.ts`).

## The rack (behind `VITE_RACK=1`)

**Reach:** a build with `VITE_RACK=1` and `VITE_TRYON_URL` set (our own try-on server; without one the flag stays off and
today's flow shows). `/` opens "Pick a store" instead of today's page. Design: docs/design/rack/ (copies of the
approved Claude Design canvas: phone and desktop prototypes, states, flow spec, decisions). Built so far (steps 1-2 of
4): the store list; a store's grid (tabs by kind when it has two or more, colour swatches, + adds a piece in that
colour, a tick takes it off; "Not yet" on a piece with no photo); a link-only store (paste a product link, Add); the
rack (up to 12, × removes); You (photo, height, weight, chest or bust, units, "Size me as"); "Try on n · time" (it
goes to You and focuses what is missing until the photo and height + weight are in); the wall: one try-on at a time,
each piece alone, results as they finish (the likely size on each), Stop / Resume, Next on a queued piece, Retry on
one that didn't work, + to add more (added pieces join the line). Step 3: a done card opens its piece (the photo at
the size to buy, hem-locked for tees and sweaters; "Your size: M" or "Likely M"; size chips; three fit rows; "Buy M ·
$price"; Compare when two or more are done; "Wear with" / "Wear under": the other slot's done pieces, one tap puts
that look first in line and the top's finished pass is reused, so it costs one pass; ♡ Keep; Remove), Compare (two
photos side by side, the first fit row of each), the kept list (Buy per piece, Total, Share = the `?rack=` link, Save
photos, "Photos go when you close this tab."). Step 4, paid try-ons (when they are on): each piece, and each Wear with
look, is one look, charged as its try-on starts and given back if it makes no photo; under "Try on n · time" the line
"Uses 3 of your 8 free try-ons" (or "Uses your 2 free try-ons + 1 from a pack", "Enough try-ons for 2 of 3", "No
try-ons left", "Sign in for 8 free try-ons"); a refused charge stops the line with that piece back at the front: the
wall reads "No try-ons left" with the pack's button ("20 for $4.99", Stripe Checkout as on today's page) or "Sign in",
the toast says so, and the line carries on by itself once the account can pay.

**Control:**
- Which screen: `.rk-app[data-view]` = `stores`, `store` (a store with a catalogue), `links` (a link-only store),
  `rack`, `you`, `wall`, `piece`, `compare`, `kept`; `data-run` = `none` / `running` / `stopped` / `done`; `data-wide`
  (900 px and up: main + aside "Your fitting room", no rack or You screens of their own).
- Store grid: add `getByRole('button', { name: /^Add <name>, <colour> to the rack$/ })` (then `Take ... off the
  rack`), colours `getByRole('radio', { name: '<colour>' })` in the radiogroup "<name> colour", tabs `role=tab` in
  "Kind". The grid is `ul.rk-grid`; every card's photo loads at once (no lazy loading), so the network fixtures hold
  them all.
- Rack: the header's `Rack, n pieces`; rows `Remove <name>`. Stored in localStorage `fitroom.rack.v1` (pieces with
  their catalog item; photos never). A fresh profile (no height or weight) starts in cm · kg.
- You: `#rk-photo-input` (file), `[data-photo=ready|loading|none]`, textboxes `Height`, `Weight`, `Chest`/`Bust`;
  radios `cm · kg` / `in · lb`, `Men's` / `Women's`.
- Wall: `li[data-card=<item id>.<colour code>][data-name][data-state=done|cur|queued|failed|notTried]`; a done card's
  `img` is the hem-locked photo at the likely size (`useShown`). Buttons `Stop`, `Resume`, `Next`, `Retry`,
  `Add pieces`; the header pill `n/N · time` while running, `On you` after.
- Piece (web/src/rack/Piece.tsx): open from the wall with `getByRole('button', { name: 'Open <name>' })` (a look: `Open
  <first two words> + <first two words>`); the title is `#rk-piece-title` (h1 on phones, h2 in the desktop rail, which
  closes with `Close`); `Keep` / `Kept` (aria-pressed), `Save photo` (a download), the radiogroup `Size` (radios
  `<size>` and `<size>, your size`; a pick is stored as the piece's `size`), `Buy <size> · $<price>` links, `Compare`,
  `Wear with <name>, <colour>` thumbnails, `Remove`. Back on phones: `[data-back]`.
- Kept: the wall's `Kept · n` (phones) or the desktop rail when no piece is open; rows `li[data-kept=<key>]` with
  `Open <name>`, `Buy <size>`; `Share` (clipboard or the share sheet; toast "Link copied"), `Save photos` (one download
  per photo, 300 ms apart). Kept keys in localStorage `fitroom.kept.v1`, dropped with the photo.
- Links: `/?rack=<id>.<colour>[.<size>]~...` (CLAUDE.md, Contracts, "Rack link"); an outfit link `?top=&bottom=` opens as
  its pieces. Toast "N pieces from a link" on the rack screen.
- The line (web/src/rack/line.ts) and the runner (runner.ts): `runnerState()` (the active piece, whether it was
  cancelled, whether it waits for the tab), `setPieceRunner` (tests). Each piece runs as the outfit of that piece
  alone through `makeTryOnLook`, so its look key, cache and charge are the try-on's own.
- Stores: `getByRole('button', { name: 'UNIQLO', exact: true })`. The list is data: `/catalogs/index.json`
  (`{ brands: [{ key, brand, file, items }] }`, from the catalogue work in another branch), else UNIQLO's
  `/catalog.json`; then every link-only brand in `BRAND_NAMES` (api/_lib/brands/hosts.ts). A new catalogue file or
  brand shows without code changes.
- Paid try-ons: the free line is `.rk-bar-note` under the Try on button (web/src/rack/pay.ts `freeLineFor`); the
  paywall is `.rk-app[data-run="stopped"]` with the heading "No try-ons left" (or "Sign in") and the button "20 for
  $4.99" (or "Sign in"); `useRack.getState().paywall` = `buy` | `signin` | null. The sign-in, waiting and thanks
  dialogs are today's `.account-dialog` ("Your try-ons carry on." in the rack). In verify, billing is mocked per
  context (web/e2e/lib/billing-mock.mjs: `GET /api/account`, `POST /api/credits`; `out = true` refuses the next charge).
- Back: `[data-back]`. Product and brand names carry `data-catalog` (not counted as words).

**Traps:** vite dev serves index.html for a missing `/catalogs/index.json`, so the list checks the content type and
falls back to UNIQLO. verify starts a second vite (port 5181, `node_modules/.vite-rack`) with the flag on and a mocked
try-on server at `https://tryon.fitroom.test/`. The mock answers every tops pass with its one recorded result (a black
tee, whatever the garment) and, for the rack only (`bottomsUnchanged`), every bottoms pass with the photo unchanged:
the recorded result would put a black tee on a trousers-only try-on. So the wall's photos show the flow, not the
garments; the real model is `verify --server`. Stop, Next-away or Remove while a try-on is still being charged can't
cancel it (the try-on's `cancelTryOn` only aborts a running pass): it finishes, makes its photo (and keeps its
charge), the rack ignores its result, and the piece's next run reuses that photo for free. Changing or removing the
photo drops the line ("Photo removed, and its try-ons") and the kept list. Line keys are pieces (`<id>.<colour>`) or
looks (`<top key>+<bottom key>`); a wall card's `data-card` is that key. Removing a piece removes the looks made with
it. The mock answers a look's bottoms pass with the photo unchanged, so a mocked look shows the top only. A try-on that fails while the tab is hidden is tried again
when the tab is back, not shown as "Didn't work". The wake lock (screen stays on) is held only while the line runs.
A refused charge (gate.ts `admit` opens the account dialog and makeTryOnLook returns with no photo) is read by the runner
from that dialog, so a piece that fails for another reason while a dialog happens to open would read as the paywall:
the line stops instead of "Didn't work", and Resume / the account changing carries on. The buy dialog is closed in the
rack (the wall carries the pack's button); the sign-in dialog stays, since signing in is in it. The "Out of free GPU"
caveats of today's page are hidden with our own server (`METERED` false), there and in the rack.

**Checked:** [verify] the rack journey on three devices (`<device>-rack-NN-*.png`): stores, a store's grid with three
pieces added, You, the first result (9 taps, ~3 s mocked), all three in rack order one pass apart and never two at
once, open a piece (its caption "Hem, sleeves and width at M": what the locks set, as in today's flow; the
shoulder lock's width counts too, `RACK_GATES.pieceCaption`), keep it, the kept list; words and a way forward on every screen (web/e2e/lib/rack-journey.mjs
`RACK_REQUIRED`: all eight steps; billing mocked: "Uses 3 of your 8 free try-ons", three charges, none given back,
then "out of try-ons": a Wear with refused, the line stopped, "No try-ons left" in view, "20 for $4.99", no "Didn't
work", the dialog closed). [verify --server] the same on Pixel 7 against tryon-server/server.py `--fake --no-cache` (a real
gradio server). [formal] `npm run formal`, formal/rack/RackQueue.tla. [unit] web/src/rack/line.test.ts,
runner.test.ts (order, Stop/Resume, a cancelled run waited for, Next, a photo change, a hidden tab, a look, a key whose
pieces are gone, a refused charge stops the line, carrying on once the account can pay), pay.test.ts (the free line), rack.test.ts (Wear with, remove with its looks, keep, sizes), link.test.ts (`?rack=` round trip).

## Try-on eval page (dev only)

**Reach:** `npm run dev`, then `/eval.html`.

**Control:** `#people` (photos), `#framing` (crop / whole photo), `#height`, `#run`, `#json`.

**Traps:** every pass is a real Space pass (trap 1) and uploads the photo to the public Space.

**Checked:** [browser] the page loads with its controls. [not checked] a run (it would spend the network's passes).

## Open findings from building this map (2026-12-05)

1. **@gradio/client writes a run history to localStorage** (`gradio:run-history:v2:<app id>`, ~5 KB a pass, up to
   100 runs): the Space's paths of what was uploaded and the URL of each result on the Space. No image bytes, but a
   link to the shopper's try-on photo outlives the tab, which "photos stay in your browser tab and are gone when you
   close it" (privacy.html) doesn't cover. The client has a `record_history: false` option. Not changed here.
2. **The Space mock can't take a Retry straight after Cancel** (trap 8).
