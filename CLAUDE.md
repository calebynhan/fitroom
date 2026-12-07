# FitRoom — personalised outfit photos

## Rules for every change
- **Done means evidence.** No change is done until `cd web && npm run verify` and `npm run eval` (repo root) pass, you
  have read verify's screenshots and the eval's table and fixed what failed, and the PR lists both evidence folders
  (`web/evidence/<time>/`, `evals/evidence/<time>/`). How: [.claude/skills/verify-fitroom/SKILL.md](.claude/skills/verify-fitroom/SKILL.md).
- **No code comments.** Not in TypeScript/JavaScript, Python (docstrings included), CSS, HTML, shell, TLA+ or JSON
  (`"//"` keys); explanations go in docs/ or CLAUDE.md, names carry the rest. Only tool directives are allowed, bare
  (`// @ts-expect-error`, `/* @vite-ignore */`, `# noqa: E402`, `# type: ignore`, `# shellcheck disable=...`).
  `npm run no-comments` lists them (`-- --fix` removes them); scripts/no-comments.test.ts fails `npm test` and
  `npm run eval` on any comment in a tracked or new file (fixtures/ and evidence/ excepted). How:
  scripts/no-comments/ (the TypeScript parser's comment ranges, Python's tokenize + ast, small scanners for the rest).
  Directives it knows: `@ts-*`, `/// <reference>`, `eslint-disable/enable`, `@vite-ignore`, `#__PURE__`,
  `@vitest-environment`; Python `type: ignore`, `noqa`, `pragma: no cover` (several on a line are kept); `shellcheck`.
  Anything else (licence headers, `prettier-ignore`, `v8 ignore`, JSDoc types, `pylint`, `fmt: off`) counts as a comment
  and `--fix` removes it: add the directive to scan.ts / python.py first.
- **Before fixing a bug**, restate it in your own words (what the shopper sees, what should happen instead, where in
  the code), then check whether it has come up before: `git log` (`git log --oneline -- <file>`,
  `git log --oneline -S '<code>'`), past PRs (`gh pr list --state all --search '<words>'`), docs/quality-audit.md
  (numbered findings, what was tried) and the Pitfalls table below.
- **In a cloud session (claude.ai/code):** never run `npm run verify:live`: the Space isn't on the environment's allowed
  hosts, the anonymous ZeroGPU allowance belongs to a network the session shares, and it uploads the fixture photo to a
  public Space. `npm run verify` (Space mocked, no network) is the check there; the real Space is checked from a home
  connection. Finish the change with a pull request opened from the session: the container and both evidence folders
  go when it ends, so push the branch and put the Evidence block in the PR. `gh pr` is refused there; use `gh api`
  (`gh api repos/<owner>/<repo>/pulls -f title=... -f head=<branch> -f base=main -F body=@<file>`; past PRs:
  `gh api -X GET search/issues -f q='repo:<owner>/<repo> is:pr <words>'`).

**What it is:** Shoppers upload three photos of themselves (front, side, left face profile) and their height and weight,
pick real UNIQLO pieces, get the size to buy, and receive four photoreal shots of themselves wearing the outfit in that
size (front, three-quarter, side, back), like the model photos on a product page, but of them.
**Why:** People return clothes because they looked different on the model. FitRoom shows the clothes on *you*.
**Status:** The SideQuest Sunday hackathon (Nov 8, 2026) produced a 3D proof of concept, live at fitroom-woad.vercel.app.
On 2026-11-09 the app moved from the 3D mannequin to generating the photos directly from the shopper's own photos;
the Blender pipeline is kept in the repo but no longer used (see Legacy). On 2026-11-10 generated photos (OpenAI) were
found not to keep the shopper's likeness, so the default engine became free virtual try-on: the shopper's own photo,
re-dressed by FASHN VTON v1.5 on its free Hugging Face Space (see Photo engines). Quality over speed, and nothing ships
broken.

## Product principles
- **Honest fit beats flattering.** The size chart decides how the garment sits (ease and hem length) and the prompt says
  so; never slim, bulk up or idealise the person. A size up must look roomier in the shots.
- **Their photos are theirs.** Photos stay in browser memory (never localStorage) and are never stored or logged by
  FitRoom. Try-on engine: they go from the browser straight to the public FASHN Space, which keeps uploads on its
  server for a while (Gradio's file cache, outside our control); the UI says so. Only the part being dressed is sent
  (a crop found by a pose model that runs in the browser, photos/body.ts; nothing is sent for that). OpenAI engine: they pass through
  /api/photoreal to OpenAI. ChatGPT plugin: the shopper attaches the photo in ChatGPT (OpenAI holds it under its
  terms); /api/mcp downloads it into memory, sends it to the FASHN API as base64 with `return_base64` (FASHN keeps no
  image copy past the request), and returns the result to the widget only (`_meta`, never to the model); nothing is
  stored or logged. Only photos of yourself (the UI and the tool description say so). Paid try-ons (when on) keep a
  Google account id, email and look counts in the ledger; never photos or outfits.
- **Every feature works on the live URL, on desktop and mobile**, with real error messages instead of silent failures.
- **Black-and-white, Banana Republic-style design.** Use the FitRoom design system:
  paper #FFFFFF, bone #F4F1EC, stone #E4DFD6, hairline #D6D1C8, ink #111111, graphite #3A3835, muted #6F6A63,
  khaki #8B7E66 (accent, never text), sale #8E2A21. Cormorant Garamond for display, Inter for UI.
  Radii 0 / 2px / pill. Spacing 4/8/16/24/48/80.

## v1 platform: done means
Rewritten 2026-11-11 for the free try-on engine (the default). Ticked = built and checked in a browser on a local build;
the last step for every item is the same check on the live URL, on desktop and a phone.

**Core loop**
- [x] Onboarding: a full-body front photo (side optional), downscaled in the browser; height + weight (required), chest /
      waist / hips / inseam (optional; estimated from height + weight via the ANSUR II regression when blank). Unit toggle
      in/lb <-> cm/kg. Measurements saved to localStorage, photos never. Pose tips under the front photo (2026-12-06,
      photos/poseCheck.ts): what the pose keeps the photo from showing in their size (turned, sitting, hands over the
      hem, arms against the sides, feet cut off), read from the landmarks before any GPU time is spent; never a refusal.
- [x] The try-on photo: the shopper's own front photo wearing the top and the bottoms (the side photo on request), face,
      body, pose and background kept, ~30-60 s, with progress, Cancel, Retry and Download; what it costs in free GPU time
      said before it runs out (tryon/allowance.ts). Fabric texture (2026-11-14): the model is shown only the part it
      dresses and a garment photo cropped to the garment (tryon/frame.ts); each pass goes back into the full photo and the
      next starts from that (tryon/pass.ts). Checked in a browser with real Space results and the real pose model; the
      two-pass run on the Space itself was made on 2026-12-02 (black tee, then beige trousers: Photo engines, "Two
      garments").
- [x] Size recommendation per item ("You're an M; L if you want it roomier"), from UNIQLO size charts vs. the user's
      measurements, honest about estimates (borderline sizes).
- [x] Fit confidence: a fit card per item (the chosen size vs one other, in numbers: chest/hip room, where the hem lands,
      shoulders/thigh, sleeve/inseam) and fit preferences (Close / Regular / Relaxed per slot, or a top / pants of their
      own measured flat) that drive the pick. The model draws the garment as photographed, so the photo's top hem, and a
      tee's sleeve ends, are moved to the size's length on the shopper (hem lock 2026-12-01, sleeve lock 2026-12-02,
      below), and its sides to the size's width where background shows between them and the arms (width lock
      2026-12-04, below); the rest of size lives in numbers, said under the photo.

**Catalog**
- [x] UNIQLO men's tees, sweaters and pants (34 items), with real names, prices, colors, swatches, product photos and
      size charts, refreshed by a script (`npm run catalog`, from a home connection).
- [x] Paste any UNIQLO US product link and it loads. Unsupported categories get a clear message.
- [x] Other brands' links (2026-12-06, M1 of docs/any-brand-roadmap.md): Banana Republic, Gap, Old Navy, Athleta (Gap Inc.
      pages + their body charts) and Brandy Melville (Shopify, one size measured in the description) load, size (Gap Inc.)
      and try on; checked in a local build with live links and our try-on server. Not yet: Tommy Hilfiger (403 to the cloud
      session). Garment types (M3, 2026-12-06, below): tanks, shirts,
      dresses (one try-on pass, category one-pieces), shorts and skirts. Women's sizing and one-size fit: M2 (2026-12-06,
      below): "Size me as Men's | Women's" in Measurements (women's ANSUR II estimates, "Bust"), and one-size pieces
      measured on the garment are judged by how far that garment gives (Size recommendation). Since 2026-12-06 also:
      the ChatGPT plugin sizes and tries on the same links and garment types with women's sizing (Contracts, "ChatGPT
      plugin"), and a
      schema.org JSON-LD fallback reads stores with no adapter of their own (Quince, Nike: name, price, colours,
      photos, sizes; a size only when the page gives size data, which neither does, so "can't recommend a size"), tested
      on saved pages (api/_lib/brands/jsonld.test.ts) and loaded from live links in a local build (desktop and Pixel 7);
      not yet tried on in a browser, nor checked on the live URL.
- [x] Brand catalogues (2026-12-06): every supported brand has a browsable catalogue like UNIQLO's, for a
      "choose a brand" screen next to paste-a-link: web/public/catalogs/<key>.json (Banana Republic 107, Gap 105, Old
      Navy 99, Athleta 57, Brandy Melville 51 items; up to 8 per gender and garment type, men's and women's, every item
      with a size chart) and web/public/catalogs/index.json (UNIQLO first), built by `npm run catalog:brands` from the
      brands' own listings (Brand listings, below; all five answer a cloud session). The ChatGPT plugin's find_clothes
      searches all six (brand, gender, every garment type; tested over MCP with the committed files, not yet in ChatGPT).
      Not yet: a screen in the app that offers them (parseBrandIndex is ready for it), Quince and Nike (no size data to
      keep).

**Experience**
- [x] Mix tops and bottoms.
- [x] Save outfits; share an outfit by link (state encoded in the URL; never the photos).
- [x] Mobile layout: photos on top, controls below (bottom sheet later).
- [x] The rack (2026-12-06, docs/design/rack/: the approved design; behind VITE_RACK=1, which needs VITE_TRYON_URL):
      pick a store, add up to 12 pieces, each tried on alone in the size to buy, one at a time on our own server,
      results as they finish; keep, compare, share. Four steps, one PR each: (1) done means: the journey and its gates
      in `npm run verify`, the flag, the store list read from data; (2) rack and queue (built 2026-12-06: a store's
      grid with tabs and colours, the rack, You, the line on the wall: Stop, Resume, Next, Retry, results as they
      finish, a failure in a hidden tab retried when it is back, the photo changed = the line dropped; checked by
      verify's journey to "results one by one" on three devices with the mocked server, and `npm run formal`'s queue
      model); (3) results wall, piece view, kept list, `?rack=` (built 2026-12-06: a done card opens its piece: the
      photo at the size to buy, size chips, fit rows, Buy, Compare, "Wear with" / "Wear under" (a top and bottoms as
      one look, first in line, reusing the top's finished pass), Keep; the kept list with Buy, Total, Share (the
      `?rack=` link) and Save photos; checked by verify's journey to "keep one" on three devices, and `npm run formal`
      with Wear with in the queue model); (4) paid try-ons per piece, 8 free (built 2026-12-06: a piece or a Wear with
      look is one look, charged as its try-on starts and given back if it makes no photo; "Uses 3 of your 8 free
      try-ons" under Try on; a refused charge stops the line, the piece back at the front, never "Didn't work": "No
      try-ons left" + "20 for $4.99", or "Sign in", and the line carries on once the account can pay; checked by
      verify's journey to "out of try-ons" on three devices with billing mocked, and `npm run formal` with
      StopOnRefusal; also on a real gradio server, `verify --server` with tryon-server/server.py `--fake --no-cache`,
      Pixel 7). Not yet: the rack with the real model, nor on the live URL.

**Production**
- [x] Error handling on every API call and Space call (deadlines, Cancel, shopper-facing messages); loading states.
- [x] OG image + metadata (web/index.html, web/public/og.png 1200x630, favicon.svg), Vercel Analytics (web/src/analytics.ts:
      page views without cookies, URLs stripped of query/hash; a `tryon` event per photo { outcome ok|partial|quota|busy|
      timeout|unreachable|cancelled|photo|error, reason, view, garments, reused, seconds } and a `hemlock` event per hem lock
      worked out { outcome moved|skipped, reason (tucked, hands, no hem, too far, redrawn, no landmarks, error), cm, sleeves, width (cm a side, 0.5 steps) } (custom events need Vercel
      Pro; on Hobby only page views count); Web Analytics must be enabled in the Vercel project), About / how-it-works
      (ui/AboutSection).
- [x] Installable web app (PWA): web/public/manifest.webmanifest (standalone, white) + icons rendered from favicon.svg by
      `npm run icons` (scripts/app-icons.mjs: apple-touch-icon.png 180 px opaque, icons/icon-192.png and icon-512.png; the
      512 doubles as the maskable icon, the F sits inside the safe zone); scripts/app-icons.test.ts checks them. The F is a
      path (Cormorant Garamond 500), so the favicon no longer falls back to Georgia. No service worker: nothing works
      offline (try-on needs the Space) and a cached shell would serve an old build after a deploy; Chromium installs
      without one (no installability errors, 2026-11-11). iOS gives a home-screen app its own storage, so measurements and
      saved outfits from Safari don't carry over. Phone check: Add to Home Screen, then a try-on and Download inside it.
- [ ] Capacity: about 3 free passes per visitor per day on a Space we don't control. Done: passes reused, side photo on
      request, the allowance shown (Phase 6). Next: our own duplicate of the Space (VITE_TRYON_SPACE), a week of outcome
      counts, then maybe "Sign in with Hugging Face" (5 GPU-min instead of 2).

**Paid try-ons** (2026-11-11; off until configured, see Paid try-ons below)
- [x] 8 free looks per person (Google account; 5 until 2026-12-06), then a pack (default 20 for $4.99) on Stripe Checkout; the owner's account
      and BILLING_EXEMPT_EMAILS never pay. Built and checked in a browser on a local build (in-memory ledger, Stripe and
      Google faked); not yet configured on Vercel, so not checked on the live URL.

**FitRoom accounts in the ChatGPT plugin** (2026-11-11; see Accounts in the ChatGPT plugin below)
- [x] With paid try-ons on, ChatGPT links the shopper's FitRoom account (OAuth, Google sign-in) and the plugin's try_on
      spends the same try-ons as the website (8 free, then bought ones; the owner never pays). Built and tested locally
      (OAuth end to end, try_on against a fake FASHN API); not yet deployed or connected in ChatGPT.

**Paid generator only** (VITE_PHOTO_ENGINE=openai): four shots per look (front, three-quarter, side, back) with settings
(Studio / City / Night) and a free size-comparison front shot; /api/photoreal rate-limited (3 looks per visitor cookie, 48
photos per IP and 200 per instance per day, in memory per warm instance, so best effort; shared counters and a hard
monthly OpenAI budget before it is ever turned on for the public).

## Default body (Caleb)
5'10" (178 cm), 143 lb (65 kg), chest 92 cm, waist 75 cm (29"), hips 90 cm, inseam 84 cm. Slim, slight V-taper.
Recommended sizes: Milano Ribbed Sweater S, Crew Neck T-Shirt S, Ultra Stretch Pants S, Slim Chino 30inch.

## UNIQLO data
All under `https://www.uniqlo.com/us/api/commerce/v5/en`. They answer plain server-side `fetch` (verified from the
live Vercel function and from Node, 2026-11-08; don't spoof browser headers). Code: api/_lib/uniqloClient.ts.
- Details: `/products/<ID>/price-groups/00/details?includeModelSize=false&httpFailure=true` -> result.name,
  prices.base/promo.value, sizes[].name, colors[].{displayCode,name}, breadcrumbs.class/category/subcategory.locale,
  images.main[<code>].image, representative.color, tags[] (`top-fit`/`bottom-fit` -> fit, `sleeve` -> short|long),
  rating.count, sizeGender (MEN|WOMEN).
- Size charts: `/products/size-charts?productIdsWithColorCode=<ID>,<ID>&includeBodyMeasurements=true` (batch up to
  ~10) -> result[].sizeChart (garment) and .bodyMeasurements (body ranges like "96 - 104"). The `sizeChartUrl`
  pages (/us/en/size/<num>_size.html) return S3 AccessDenied; don't use them.
- Listing: `/products?path=<gender>,<class>,<category>,&offset=0&limit=100` (Men 22211; T-Shirts class 23305 >
  category 23386; Sweaters 95668 > 95670; Bottoms 23306). IDs come from result.aggregations.tree.
Swatch: `https://image.uniqlo.com/UQ/ST3/WesternCommon/imagesgoods/<num>/chip/goods_<code>_<num>_chip.jpg`
(<num> = ID without E and -000). Product URL: /us/en/products/E453754-000/00 -> ID = E453754-000.
Shape mapping (api/_lib/uniqlo.ts `kindOf`, for UNIQLO and other brands alike; the name first, then the category): dresses
-> dress (slot top, a one-piece: `isOnePiece`), skirts -> skirt, shorts -> shorts, pants/jeans/chinos/bottoms -> pants,
tanks/camis (or the `sleeveless` tag) -> tank, tees/knits/sweatshirts -> top, button-ups/blouses -> shirt; a name that
says only "Top", "Polo" or "Tunic" is a top (a tank when sleeveless) unless the category names a top kind, which then
decides (Banana Republic files tops under women's shorts: `GENERIC_TOP`); for a top the sleeve decides: short -> tee, long -> sweater (size chart's garment sleeve length < 65 cm from centre back = short, else
the sleeve tag, else the name). Fabric: corduroy -> twill before denim/chambray -> denim; shirts woven or jersey; dresses,
skirts and shorts rib_knit / jersey / twill / woven. Tights, leggings, underwear, socks, bras, swimwear, jackets, coats,
parkas, blazers, shackets, puffers, vests, hoodies, full-zips and cardigans -> "not supported yet"; jumpsuits, rompers
and overalls are judged on the name only (a "Dresses & Jumpsuits" category holds dresses). The ChatGPT plugin sizes and
tries on every shape from a link or a catalogue ID, finds UNIQLO's tees, sweaters and pants by name, and browses every
shape in the catalogues (find_clothes).

Current hero items: SUPIMA Cotton T-Shirt E455365-000 (tee), Crew Neck T-Shirt E422992-000 (tee), Washable Milano
Ribbed Sweater E453754-000 (sweater), Cashmere Sweater E450543-000 (sweater), Ultra Stretch Pants E475598-000
(pants), Slim Chino Pants E450251-000 (pants). Items with `sizeGender` WOMEN load since 2026-12-06 (M2) with `gender:
"women"` (they were refused before women's sizing existed); catalog.json stays men's (Barrel Jeans E479000-000 was
removed from it by hand on 2026-11-10).

## Brand listings
Where `npm run catalog:brands` finds each brand's pieces (api/_lib/brands/listing.ts). Checked 2026-12-06: all five
answer plain server-side `fetch` from a cloud session, with no key and no browser headers. The listing only names and
ranks styles; each item is then built by the same importProduct a pasted link uses (page, size chart, swatch colours),
so a catalogue item and the pasted link give the same item.
- Gap Inc. (Banana Republic, Gap, Old Navy, Athleta): the sites' own search API, `https://api.gap.com/commerce/search/
  products/v2/cc?brand=<br|gap|on|at>&market=us&cid=<category id>&locale=en_US&pageSize=200&pageNumber=<0..>` ->
  products[] { styleId, styleName (HTML entities, `&#124` without its semicolon too), webProductType, reviewCount,
  styleColors[] }, pagination.pageNumberTotal; pageSize counts colours, not styles; no sizes or charts. Category ids per
  brand and gender: scripts/catalog/brands.ts GAP_SOURCES (the `cid` in a category page's link). Third-party styles
  (webProductType "Dropship") are left out. Every women's webProductType reads "petite ..." whatever the line, so tall,
  petite, maternity and plus copies are judged on the name only. Athleta sells women's only.
- Shopify (Brandy Melville, women's only): `/products.json?limit=250&page=<1..>` until an empty page. The same product
  as /products/<handle>.js, but prices are dollar strings (the .js has cents), the description is `body_html`, the type
  `product_type` and images are objects: `fromShopifyListing` turns one into the other (equal on saved pages).
A brand that doesn't answer keeps its catalogue as it was, and the script prints the command for a home connection.

## Architecture
    web/       Vite + React + TS + zustand. No 3D.
      photos/prepare.ts   decode (EXIF-aware), downscale (front 1536 px, side 1024 px, face 768 px), JPEG data URL;
                          memory only; photoWarning flags body photos that make poor try-ons: landscape (person
                          small), under 1000 px tall (soft: the model outputs 864), mean luma < 60 (dark)
      body/profile.ts     measurements, ANSUR estimates (men's or women's: `sizing`), units, fit preferences +
                          reference garment, localStorage
      fit/sizing.ts       size pick (chart, preference or reference garment), ease/length, comparison size + deltas
      fit/fitCard.ts      the fit card: two sizes on this body in numbers (cm or in)
                          (these three and catalog/types.ts are re-export stubs: the code lives in api/_lib/fit/, shared
                          with the ChatGPT plugin; Vercel compiles api/ as CommonJS and web/ as ESM, so a function
                          can't load web/src. Edit api/_lib/fit/*.ts)
      look/engine.ts      which engine makes the photos (VITE_PHOTO_ENGINE): useShotInput / makeShots / retryShot
      tryon/space.ts      free engine: @gradio/client (lazy chunk) -> FASHN VTON v1.5 Space (ours, then FASHN's); errors in
                          shopper words
      tryon/garment.ts    garment photo: UNIQLO's garment-only shot (goods_*) when it exists, else the catalogue photo;
                          flat-lay vs model judged from the top-centre backdrop and skin in the upper third (light or
                          deep tones; on the photo as the shop framed it); a model shot gives way to the first of the
                          colour's other photos (`alts`) with no person in it (nothing in the top-centre band, skin
                          <= 0.2%), sent as flat-lay; failing that, a dark top on a deep-skinned model (`unpeople`:
                          every channel <= 70, >= 60% of the upper skin deep, >= 85% of the rest the garment) has the
                          skin painted into the backdrop and goes as flat-lay (the model had taken the arms for the
                          tee: tattoos); then cropped to the garment (frame.ts)
      photos/body.ts      body landmarks on the device: MediaPipe Pose Landmarker lite (Apache-2.0), WASM from
                          @mediapipe/tasks-vision (lazy chunk, `?url` assets), model web/public/pose/ (5.8 MB); loaded
                          after a front photo is added (not with Save-Data), cached per photo; any failure = null
      photos/poseCheck.ts pose tips for the front photo, from the landmarks and the body's own breadth (widthLock's
                          bodyBreadthCm): `turned` (shoulders < 0.55 torso lengths apart) or `seated` (hips to knees
                          < 0.55 torso lengths) alone; else `hands` (a wrist in front of the body, waist to hips), `arms`
                          (under 6 cm of side, both sides together, with >= 4 cm between the body's edge and the arm's:
                          the width lock would read `hidden`), `feet` (ankles unseen or feet past the frame); at most 2
      tryon/frame.ts      what the model is shown, at its 2:3: the photo cropped to the part being dressed (personBox:
                          tops head to mid-thigh, bottoms chest to below the feet, hands in; null = whole photo, also
                          when the gain is < 1.15x) and the garment photo cropped to the garment on its backdrop
      tryon/pass.ts       one pass, shared with the eval page: crop, run, put back (dressPass)
      tryon/keepTop.ts    the trousers pass of a front photo leaves the top alone: where the photo wearing the top is
                          kept (above the top's hem, across its width, out to the arms) instead of the pass's output
      tryon/prime.ts      a dark top over trousers of its colour: the top pass runs on the photo with the trousers
                          lifted to grey (primeMask, applyPrime; shading kept), the shopper sees their trousers back
                          (restorePrimed), the locks and keepTop read the top on the primed pair (done.topBefore)
      tryon/presetHem.ts  before a front photo's top pass, the shopper's own top is set to one length (prepareTop, then
                          priming): its hem read where the centre columns stop matching the mid-torso colour, moved
                          to 0.47 of shoulders -> ankles (hips + 0.12 torso without ankles) by the hem lock's row warp,
                          clear of every hand landmark; skips: no top, tucked, hands, close (< 0.02 torso), too far
                          (> 0.3); the model's drawn hem then barely follows the own top (N16); VITE_PRESET_HEM=0 = off
      tryon/composite.ts  sharper results: the model's output only where the clothes changed (solid per-row region,
                          feathered, sharpened by how much it is enlarged), put back into its crop box (fading to the
                          photo at inner edges), the photo everywhere else (compositePass)
      tryon/hemLock.ts    the hem lock (docs/accuracy-research.md N2): where a size's hem ends on this body (TAU, EPS from
                          UNIQLO's model photos), where the try-on drew it, the remap between; fail-safe (tucked, hands in
                          front, no hem, > 8 cm, hem redrawn by the trousers pass) = the photo as drawn; the garment's
                          pixels (garmentParts): its one colour, grown along the fabric (lit sides, a hem band)
      tryon/sleeveLock.ts short sleeves at the size's length (called from hemLock.lockTopHem): where a sleeve ends along
                          the upper arm (KAPPA from UNIQLO's model photos), where the try-on drew it, the remap along the
                          arm; only facing the camera with the arm down, both sleeves or neither, long sleeves never
      tryon/widthLock.ts  the width lock (docs/accuracy-research.md W1): how wide a size sits on this body from the front
                          (KAPPA_W from physics + UNIQLO's model photos), only the difference from the chart size (taken
                          as what the try-on drew), each side moved row by row into or out of the background beside it;
                          only where that background can be seen (arms away from the body), never the arms or hands
      tryon/shoulderLock.ts the shoulder lock (docs/accuracy-research.md N17): with the arms down a size's width shows
                          at the sleeves; each sleeve's outer edge moved by half the chart's shoulder difference from the
                          chart size, from the shoulder landmark down the sleeve, into background only (never skin or the
                          garment's colour, shadows included); a sleeve cut by the photo's edge is out of frame; applied
                          last in lockTopHem, also when the hem is left as drawn; caption "width" (VITE_WIDTH_LOCK=0 off)
      tryon/hemlineLock.ts a dress, skirt or shorts hem at the size's length (docs/any-brand-roadmap.md M4): one scale
                          from the torso and the legs, the hem read along both legs, longer = the fabric stretched
                          down, shorter = the shopper's own bare legs shown (<= 15 cm) or the legs stretched (<= 8 cm)
      tryon/hemShown.ts   the photo as shown: front try-on photos with the top's hem at the size the shopper would buy
                          (hand-picked or recommended) and their height; worked out when shown (cached per photo, length
                          and height; warmed in shoot.ts before a new photo appears), so a size change re-locks in ~0.2 s
                          with no GPU; frame, lightbox, Download and Download all use it; `useHemAt` = the same photo at
                          any size of that top (the side-by-side comparison in the size panel); VITE_HEM_LOCK=0 turns it
                          off, VITE_SLEEVE_LOCK=0 only the sleeves, VITE_WIDTH_LOCK=0 only the width (sides and shoulders)
      tryon/shoot.ts      the front: top, then bottoms on that result (side photo on request); each pass starts from
                          the previous composite; finished passes (composites) reused; partial photo kept; quota stops
                          the rest
      tryon/allowance.ts  estimate of the free GPU allowance (passes today, used up, when it's back), localStorage
      outfit/             share links (share.ts), saved outfits (saved.ts), wearing either (load.ts)
      rack/               the rack (being built, docs/design/rack/): flag.ts (RACK_ON = VITE_RACK=1 and an own server;
                          main.tsx shows RackApp instead of App), stores.ts (the stores from /catalogs/index.json, else
                          UNIQLO's catalog.json, then the link-only brands of BRAND_NAMES: new ones show with no code
                          change), RackApp.tsx (`.rk-app[data-view][data-run]`; phone: one screen + its bar; desktop:
                          main + aside "Your fitting room"), line.ts (the line, pure: cur, line, fin, failed, stopped;
                          Stop puts cur back at the front, Next reorders, Retry only a failed piece), rack.ts (useRack:
                          pieces in localStorage `fitroom.rack.v1`, max 12, the line, piece -> look key, errors; a
                          photo change drops the line), runner.ts (one try-on at a time: each piece alone through
                          tryOnInput + makeTryOnLook, the try-on itself untouched; a cancelled run is waited for and
                          its result ignored; a failure in a hidden tab waits for the tab), Shop.tsx (stores, a
                          store's grid, a link store), You.tsx (rack list, photo + height/weight, Try on bar),
                          Wall.tsx (cards: done / cur / queued / failed / not tried, the clock; a done card opens its
                          piece), Piece.tsx (the piece view: photo via useShown / useHemAt at the size to buy, size
                          chips (a hand-picked size is the piece's `size`), fit rows, Buy, Compare, Wear with, Keep;
                          CompareView; KeptList: Buy, Total, Share, Save photos), link.ts (`?rack=`: rackQuery,
                          parseRackQuery, openRackLink), time.ts (23 s a piece). A line key is a piece
                          (`<id>.<colour>`) or a look (`<top key>+<bottom key>`, line.ts lookKey; runner.ts targetOf
                          resolves it to its pieces; removing a piece removes its looks). Kept keys in localStorage
                          `fitroom.kept.v1` (dropped with the photo). pay.ts (paid try-ons in the rack: the free line
                          under Try on, the paywall's words, canGoOn); a charge refused by account/gate.ts (its dialog
                          opened) comes back from runner.ts as `paywall`: the line stops with the piece at the front,
                          rack.ts `paywall` = signin | buy (the wall's heading and its one button; the buy dialog is
                          closed for it), and an account view that can pay resumes it (useAccount.subscribe)
      look/request.ts     app state -> the request every view shares + a key (same key = same photos)
      look/shoot.ts       front first, then three-quarter / side / back in parallel with the front shot attached;
                          shootCompare = the front again with one item in its comparison size
      state/looks.ts      photos per look key (revisiting an outfit costs nothing), each look's views (`order`),
                          busy flag, looks left
      account/            paid try-ons: store.ts (AccountView, dialog, sign in/out), gate.ts (charge a look before a try-on,
                          give it back if it made no photo), google.ts (Google Sign-In, lazy), checkout.ts (Stripe in a
                          new tab, return tab, BroadcastChannel), api.ts
      analytics.ts        Vercel Web Analytics (production builds only) + try-on outcome and account step events; never
                          photos, outfits or emails
      ui/                 Header (Make my shots, How it works), Lookbook (4 frames + Lightbox + Compare sizes), FitTable,
                          BeforeAfter (lightbox: drag between the shopper's photo and the try-on; done.before),
                          LooksStrip ("Your try-ons": every outfit tried on these photos; one tap goes back, free),
                          Photo/Measure/Fit/Outfit/Scene/About sections, SavedOutfits,
                          TryOnBudget (allowance note, credit note, "Try your side photo too"), AccountSection (rail),
                          AccountDialog (sign in / buy / waiting / thanks), GoogleButton
    api/       Vercel functions: /api/product, /api/photoreal (shared contract: api/_lib/look.ts), /api/mcp (ChatGPT plugin),
               /api/account, /api/credits, /api/checkout, /api/stripe (paid try-ons), /api/oauth (FitRoom accounts in
               the plugin)
      _lib/fit/           profile, sizing, fitCard, catalogItem, garmentPhoto: pure code shared by web (via @api) and api
      _lib/productLookup.ts  UNIQLO product by ID (cache, dedupe), used by /api/product and the plugin
      _lib/brands/        other brands' links -> catalog items (/api/product and the plugin): hosts.ts (the allowlist, ids
                          <key>:<id>, productUrlForId, brandColorUrl, linkColorCode, BRAND_IMAGE_ORIGINS; no I/O, web
                          imports it), gapinc.ts (Banana Republic, Gap, Old Navy,
                          Athleta: the page's Next.js payload + the brand's size-chart files), shopify.ts (any store's
                          /products/<handle>.js; Brandy Melville), jsonld.ts (the fallback for allowlisted stores with no
                          adapter: the page's schema.org Product / ProductGroup JSON-LD; Quince, Nike), toCatalogItem.ts
                          (mapShape, fit words, colour hex), listing.ts (the brands' listings for the catalogues:
                          Gap Inc.'s search API, Shopify's /products.json; Brand listings),
                          importProduct.ts (fetch: only allowlisted hosts, the URL rebuilt from the parsed id; every
                          request (page, product JSON, size charts, swatches) follows redirects by hand, same host and
                          https only, at most 4; bodies capped at 8 MB a page, 2 MB of JSON, 500 KB a swatch; cached
                          per link, so a Gap Inc. colour link keeps its colour first)
      _lib/mcp/           the plugin: server.ts (tools, widget resource), catalog.ts (products by name, link or ID; the
                          catalogues find_clothes searches), sizing.ts (body input -> advice),
                          tryOn.ts (FASHN API), quota.ts (free photos per ChatGPT user; the daily cap), store.ts
                          (Upstash or memory), metrics.ts (usage counts), fitReports.ts (did-it-fit tallies), accounts.ts
                          (paid try-ons on: the linked FitRoom account's try-ons), widget.html (the card)
      _lib/               paid try-ons: billing.ts (config, owner exemption), account.ts (charge / give back), ledger.ts
                          (Upstash + Lua), session.ts, googleToken.ts, stripe.ts, accountTypes.ts (browser-facing types);
                          oauth.ts (FitRoom as the plugin's OAuth server)
    web/public/privacy.html, terms.html (+ legal.css), try-ons.html: privacy policy and terms (served as /privacy and
                          /terms too, cleanUrls; required for plugin submission), the informational page the plugin links to
    scripts/   Node/TS data scripts: catalog ingest, size-chart parsing -> web/public/catalog.json; build-brand-catalogs.ts
               (catalog/brands.ts: the plan per brand, garment buckets, item checks; catalog/brandIngest.ts: listing ->
               items through importProduct) -> web/public/catalogs/
    tryon-server/  our own try-on server (Python + gradio, not deployed): the Space's model on our hardware, no allowance
    research/  accuracy research tools (Python + Node, not deployed): BodyM body/size evals, garment geometry, shape lock,
               Space runs (research/accuracy/README.md)
    pipeline/  LEGACY (unused by the app): Python + bpy 3D mannequin and garments. See Legacy below.

Env (Vercel + .env.local): VITE_TRYON_URL (build time, in web/.env.local: our own try-on server, e.g.
http://localhost:7860; set = every try-on goes there and to no Space, no allowance counted; Photo engines, "Own
server"), VITE_RACK (build time: `1` = the rack instead of today's flow, only with VITE_TRYON_URL; unset = today's
flow), VITE_TRYON_SPACE (build time: `owner/name` of our own duplicate of the FASHN Space; unset =
FASHN's), VITE_HEM_LOCK (build time: `0` = photos as the model drew them, no hem lock), VITE_SLEEVE_LOCK (build time:
`0` = sleeves as drawn, the hem lock stays), VITE_HEMLINE_LOCK (build time: `0` = dress, skirt and shorts hems as drawn), VITE_WIDTH_LOCK (build time: `0` = width as drawn, the hem and sleeve locks
stay), VITE_PRESET_HEM (build time: `0` = the top pass sees the shopper's own top at its own length), VITE_PHOTO_ENGINE (build time: unset = free try-on Space, `openai` = the paid generator
below), OPENAI_API_KEY (only for the openai engine), OPENAI_IMAGE_MODEL (default gpt-image-1.5),
OPENAI_IMAGE_QUALITY (default medium), PHOTOREAL_DAILY_CAP (photos per warm instance per day, default 200),
PHOTOREAL_DISABLED=1 (kill switch).
ChatGPT plugin (/api/mcp): FASHN_API_KEY (try-on photos; unset = try_on says it's not switched on), TRYON_FREE_PER_MONTH
(default 5 per ChatGPT user; only while paid try-ons are off), TRYON_DAILY_CAP (default 100 photos a day for everyone),
TRYON_DISABLED=1 (kill switch), UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN or KV_REST_API_URL + KV_REST_API_TOKEN
(shared counters; unset = in memory per warm instance, best effort; report_fit is only offered with a shared store),
AFFILIATE_URL_TEMPLATE (wraps UNIQLO product links only, `{url}` = the encoded UNIQLO URL; turning it on means updating "Buying
clothes" in terms.html), MCP_STATS_TOKEN (opens GET /api/mcp?stats=<token>), MCP_EVENT_LOGS=0 (no per-call log lines),
VITE_CHATGPT_PLUGIN_URL (build time: the Plugin Directory listing; set = About shows "Use FitRoom in ChatGPT").
Paid try-ons (server, runtime; .env.example): GOOGLE_CLIENT_ID, SESSION_SECRET (32+ chars), KV_REST_API_URL +
KV_REST_API_TOKEN (or UPSTASH_REDIS_REST_URL/_TOKEN; the same store as the plugin's counters), STRIPE_SECRET_KEY,
STRIPE_WEBHOOK_SECRET, FREE_LOOKS (8), PACK_LOOKS (20), PACK_PRICE_CENTS (499), PACK_CURRENCY (usd), STRIPE_PRICE_ID
(optional), BILLING_EXEMPT_EMAILS (comma-separated), APP_URL (one exact origin: Stripe return links, the OAuth issuer
and the plugin's resource; default the request's host), OAUTH_CLIENT_HOSTS (CIMD client hosts, default
chatgpt.com,openai.com), BILLING_DISABLED=1 (kill switch). vite dev reads these from ../.env.local.

## Photo engines
**Try-on (default, free)**: FASHN VTON v1.5 (Apache-2.0) on https://huggingface.co/spaces/fashn-ai/fashn-vton-1.5,
called from the shopper's browser with @gradio/client, connected by URL (https://fashn-ai-fashn-vton-1-5.hf.space/;
by name it first asks huggingface.co for metadata). Endpoint `/try_on`: { person_image, garment_image, category:
tops|bottoms|one-pieces, garment_photo_type: flat-lay|model (garment.ts decides per photo), num_timesteps (we use 30,
default 50), guidance_scale 1.5, seed 42, segmentation_free true } -> one image (at most 576x864, lossy WebP at PIL's
default quality 80). The Space sends CORS for any origin. The front photo gets the top, then the bottoms on that result:
~26 s a pass. What the model is shown (2026-11-14, tryon/frame.ts): the model works at a fixed 576x864 in 12 px patches
(fashn_vton TryOnModel input_shape (864, 576), patch_size 12; the Space resizes inputs to fit, Lanczos up / area down,
and pads to 2:3), so a full-length 9:16 photo used 486x864 of it and left the chest ~150 px wide: knit, waffle and
denim came out smooth or wrong. Now each pass gets a 2:3 crop of the part being dressed, from body landmarks found in
the browser (photos/body.ts; tops ~1.55x the pixels on the body, bottoms ~1.7x on the test photo), and the garment
photo cropped to the garment and padded with its backdrop (~1.35x). The result goes back into the full-resolution
photo (composite.ts, compositePass) and the next pass starts from that composite: before, the bottoms pass got the top
pass's raw 486x864 WebP and redrew the top from it (-14% fine detail, and once a strip of the old pants at the waist).
No landmarks (model can't load, no clear body, 15 s on a first visit) = the whole photo, as before. The side photo (optional) is
tried only when the shopper asks, after the front ("Try your side photo too"; also only then uploaded). No face
close-up, no setting. Finished passes (the photo wearing them, at full resolution) are kept in memory per (photo version,
view, garments so far), last 16: the same
photo in the same top is reused when only the bottoms change, Try On Again costs nothing (the seed is fixed, so it
would be the same photo anyway), and a retry after a partial photo starts from the part that worked. Order stays top
then bottoms (a bottoms-first order would make the same outfit depend on the path taken). The photo keeps their face, body, pose and background; it shows the
garment as photographed, not in their size, so size lives in the fit card (and, for a top's length and width, the hem and width locks). Its length also
follows what the shopper is wearing (2026-12-01, docs/accuracy-research.md I1: their own tee 12 cm shorter/longer moved
the product's hem 5.7 cm; over rolled khakis the trousers stopped high and got an invented turn-up), hence the photo
tip "trousers full length with cuffs down, a top that isn't cropped". The hem lock fixes it for tops (on for shoppers
since 2026-12-01): the hem the model drew is read on the photo wearing only the top (shoot.ts keeps it as the done
state's `top`) and moved to where the top's size ends on the shopper (tryon/hemLock.ts, hemShown.ts), stretching or
compressing only the strip below it; 0.1-1.3 cm from target on the test photos, every size from one pass. Front photos
only. The own top's length barely steers the drawn one any more (2026-12-06, presetHem.ts, docs/accuracy-research.md
N16): the top pass is shown the photo with the shopper's own top moved to one neutral row; on our server the drawn hem
followed the own hem at 0.65 as photographed and 0.11 with the preset (drawn hems 9.0 cm apart over 13 cm of own top ->
1.7 cm; three of four within 0.2 cm), identity and colour unchanged off the garment; the shopper sees that photo under
the new top (the hem lock, keepTop and topBefore read it). Tucked hems, hands in front, no readable hem (also: a top over trousers of its own colour in the shopper's photo)
or a move > 8 cm leave the photo as drawn; the frame and lightbox
caption say "hem at size S" when it moved, and "hem as drawn: <brand> gives no length" for a tee or sweater whose size
has no length (Banana Republic: 0 of 77 live tops state one, 2026-12-06; docs/any-brand-roadmap.md). Width: the width lock (below).
Sleeve lock (2026-12-02, tryon/sleeveLock.ts, docs/accuracy-research.md G3): a tee's sleeve ends are moved the same way,
along the upper arm, to (sleeve length from the centre back - 0.129 x stature) below the shoulder landmark (KAPPA: 31
arms of 18 front-on, arms-down UNIQLO model photos; typical error 1.7 cm, 2.6 cm on average; a size step is 1-2 cm).
Only in that pose (shoulders >= 0.55 of the torso length apart, upper arm within 30 degrees of straight down, no hand
on the arm), only short sleeves (< 65 cm; long sleeves end at the wrist in every size), moves <= 6 cm and not past the
elbow, the two sleeves reading within 3 cm of each other, and both or neither. The sleeve is read as the last garment
pixel along the arm (no gap rule: in shadow the change detection has holes; a gap rule read 8 cm for a 21 cm sleeve).
The band runs past the sleeve's outer edge and 9 cm towards the body, so the whole sleeve edge moves together. Away
from the body it fades into the photo only past the sleeve's edge (2026-12-05, found by the standing fixture: fading
across the sleeve left a pale grey band along each lengthened sleeve, a dark ghost where one got shorter), and that
edge is followed down the fabric (`sleeveEdge`, followFabric): a sleeve lit from the side drifts out of the top's one
colour, which read the edge 1.4 cm in from the real one; a fold up to 0.5 cm wide is stepped over.
Sleeves are set first (their readings are of the photo as drawn) and the hem's remap then starts under the sleeve ends
(`applyTopLock`): started at 25% of the torso it dragged the sleeves' inner edges 1-2 cm with the hem and slanted them
where the arms hang against the body. Sleeves stay as drawn when that would leave the hem under 12 cm (or 3x its move)
of garment to remap. On the test try-on every size XS-XL landed within 0.3 cm of target (~0.1 s); the caption then
reads "hem and sleeves at size S". In the comparison both photos show sleeves at their sizes or neither does (else the
hem alone for both).
Width lock (2026-12-04, tryon/widthLock.ts, docs/accuracy-research.md W1): from the front, a top is the body's width
(ANSUR II depth regressions, a stadium section) plus KAPPA_W (0.9) of half its slack round the body; below the chest it
hangs straight, narrowed by the cut's taper, unless the body there is wider; never wider than laid flat. The absolute
width is ~2.7 cm a side off on UNIQLO's photos, more than a size step (1.3-1.8 cm), so only differences reach the
photo: the try-on is taken as the chart size (pickSize's `chart`), and another size moves each side by half the
model's difference on this body (Crew Neck T M -> L: 1.8 cm out a side). A side is read per row where background shows
between it and the arm (>= 1.5 cm; the arm's line runs on over the hand; skin within 7 cm of it, and new pixels darker
in the garment's hue, end the gap), smoothed (jumps > 0.8 cm, edges flatter than 45 degrees = a tucked top's edge,
runs < 2 cm dropped); the garment stretches or squeezes from the centre to the side and the gap takes the rest (in:
at most half the gap; out: 0.3 cm kept), arms untouched: each row stays within its own gap (a row where the side is
hidden, e.g. the arm brushing the body, has none, and its neighbours ease to it). Rows stop at the hem as read on the top-only photo (below it
are trousers). Order: sleeves, sides, then the hem across the widened garment. Skips (`widthSkip`): no landmarks,
turned, hidden (no side visible: arms against the body, the e2e fixture), same width (the chart size, or within 0.3 cm
of it: counted as set), too far (> 4 cm), no room (the gaps can't take it: under 0.3 cm or half the move would show),
no hem / redrawn (the hem lock's own reasons, when it can't bound the rows). A tucked top or hands in front still get
the width when the sides can be seen (analytics: a `hemlock` skipped with the hem's reason and `width`). Caption "hem,
sleeves and width at size S". Not covered: the absolute width
(only differences), KAPPA_W from catalogue photos with the body width assumed (N6: same-person photos in two sizes),
arms hanging close to the body: on the eval's real standing try-on (2026-12-05) background shows beside the tee on
~3 cm of one side only (the other forearm drawn darker by the model ends the gap), under the 4 cm it needs, so `hidden`.
Shoulder lock (2026-12-06, tryon/shoulderLock.ts, docs/accuracy-research.md N17; shipped on the owner's call although
its gate of 3 of 5 photos wasn't met): where the sides are hidden, the sleeves still show a size's width. Each sleeve's
outer edge moves out (in) by half the chart's shoulder difference from the chart size (Crew Neck T: 0.75-1 cm a side a
size), row by row from the shoulder landmark down the sleeve, through the width lock's remap (the garment stretched from
the torso line, the background beside the sleeve squeezed within 6 cm). The sleeve is the garment's colour or its
shadow (`shadowOf`); the background starts 3 px past its edge and ends at skin or the garment's colour. A sleeve whose
edge touches the photo's edge in half its rows is out of frame (its extra width would be too) and only the other side
moves; otherwise both sides must show background for 3 cm and 60% of the sleeve in one run, else `hidden`. Moves over
2.5 cm are `too far`; the chart size is `same width` only once the sleeves were read. Applied last, on the photo after
the hem, sleeve and side locks, also when they leave it as drawn; the caption then says "width". The size comparison
shows "the sleeves' outer edges" when the sides weren't set. On the eval's real standing try-on roomier 0.27 -> 0.89
(our server's pass 0.96); on the owner's four photos only one sets it at one size up (me4: tight crops, hands, a
backpack, a curtain the tee's colour). Trousers are drawn to the shoe top at every size, 3-10 cm longer than the size; no lock without drawing ankles (N18).
Hands (2026-12-02, a defect in the first hem lock): the band's columns are the garment's own run through the body's
centre near the hem (`measureHem`), it fades out over 1% of the width (was 4%), and it stops 3.5 cm from each wrist
landmark (`handLimits`). Before, any garment-coloured pixel in reach set the band: a few stray ones beside the arms
widened it from the tee's 221-389 px to 176-423 px, over both wrists, and hands beside the hem were stretched or
squashed with it. Now they are pixel-identical at every size.
Lit from one side (2026-12-02, found by the two-garment test below, in the live hem lock): the band's ends follow the
fabric itself (`sameFabric` / `followFabric`: each pixel within 24 of the colour just before it, at most 12 of that a
change of hue). One colour +-40 for the whole garment left out the lit 4.6 cm of a tee that ran from 62 at one edge to
21 at the other, and that strip stayed behind when the hem moved: a step in the hem at every size. Now XS-XL land within
0.1 cm on that photo, read independently (research/accuracy/hue_hem.py).
Two garments (2026-12-02, docs/accuracy-research.md I4; the app's own two passes on the Space, black Crew Neck T then
beige Ultra Stretch Pants): shown its chest-to-feet crop, the trousers pass redrew the boundary and put the trousers
3.4 cm up over the tee's hem. The hem lock then read the finished photo 2.7 cm too low (the tee's shadow on the light
trousers passed for tee) and moved every size from the wrong row under a caption saying "hem at size S". Two changes:
(1) the trousers pass of a front photo keeps the top (tryon/keepTop.ts, `PassGarment.keepTop`, compositePass's `keep`):
the photo wearing the top stays wherever the top is, i.e. above its hem (followed down the fabric per column, so not
the shadow under it), across the hem's columns and out to the top's own edge or the dark strip beside an arm (never
skin); a long sleeve hanging against the body (fabric that runs on 4 cm past the hem at either end of its columns) is
kept whole, down to where its fabric ends (2026-12-06: left to the pass, the trousers were drawn up over it), and above
the hem a column's walk steps over up to 5% of the torso of background (a waist that curves in above a flared hip); tucked tops (a hem more than 0.17 torso lengths above the hip
landmarks, `TUCK_SHARE`, also the hem lock's `tucked`) and unreadable hems keep nothing, nor does a base that
no longer has the photo's framing. The same saved Space output composited again: the finished hem is the top pass's
(row 518 = 518) and XS-XL land within 0.1 cm. (2) `pickHem` is gone: the hem is read only on the photo wearing the
top, and `sameHem` checks that the finished photo still has it: above the hem, the garment's own pixels in the 3 cm
over it are at most 10% changed (the garment's, so a hem that isn't level doesn't count the new trousers beside it);
below it, no new strip in the garment's colour (the top drawn longer), unless that colour goes on 8-11 cm below, which
is trousers in the top's colour. If not, the photo stays as drawn (`redrawn`), which is what a finished photo made
without (1) now gets. With the old rule the shipped code read 7.9 cm into dark trousers (the Python tool 27 cm).
(3) No hem is read where what lies under it in the try-on is the garment's own colour and hue (`measureHem`, more than
half of the 0.5-3 cm under it): over black or navy trousers in the shopper's photo, a black top's reading was where
their own top ended, not where the new one does (review, 2026-12-02: 3 cm under the hem, and the kept area then left
a 2.8 cm band of the old trousers under the tee). Those looks now show the photo as drawn (`no hem`), single-garment
ones too; the shadow a dark top casts on khaki or beige trousers is warm and doesn't count. All saved try-on results
(khaki trousers) read as before.
(4) Priming (2026-12-06, tryon/prime.ts, docs/accuracy-research.md N10, N12): for those looks the top pass of a front
photo runs on the photo with the trousers lifted to mid grey (v -> 125 + v, only below the hips, only pixels near the
trousers' colour, only when the top's catalog hex and the trousers are both dark (max channel <= 90) and of one hue:
within 30 once their own brightness is taken out (`sameDarkHue`; within 70 of each other missed real black trousers,
5,5,10, under the catalog's black #2f2d34)). The locks read the hem there: `top` = the pass on the primed photo, `topBefore` = the primed photo (the
done state; hemRequest's `photo`), the trousers pass finds the top on the same pair (PassGarment.keepFrom), and the
shopper sees `restorePrimed`: the photo's own trousers wherever the composite is bright and not skin, and every lifted
pixel the model left alone (within 24). Never over bare legs (more than 30% of the thigh strips skin: denim shorts were
primed once and the legs came out pink-white), and skin is never lifted. Lifted to near
white instead, the model drew the tee 2-4 cm longer (the length leak, I1). On our server: a black tee over charcoal
trousers locked within 0.1-0.3 cm of the same person over khaki at every size, navy too; a black belt or skirt under
a black top, or a top the shopper's own colour (white over white), still reads `no hem`.
(5) The garment's pixels (2026-12-06, `garmentParts`, N12): the changed pixels within 40 of the top's one colour, then
grown along the fabric to changed neighbours (each `followFabric` from the one it came through, the garment's hue,
or for a clearly coloured top its colour mixed with white: a lit side). On 16 try-ons one colour left a lit sleeve at
12 cm of 22 and half a red tee out. keepTop takes the grown pixels too (never the one-colour ones, among which a dark
top's shadow on trousers can fall): a hem band the model drew lighter than the tee was left to the trousers pass,
which removed it, so the finished tee was 2.8 cm shorter and read `redrawn`. Above the hem as read, keepTop's walk
follows the fabric whether or not it changed (a dark print on the shopper's own tee, matched by a navy one, was
unchanged and left a step in the kept top); below it only changed pixels count.
(6) Dark over dark, on the owner's own photos (2026-12-06, our server, docs/accuracy-research.md N13): a black tee
drawn over the shopper's own dark sweatshirt, sweater or jacket barely changes those pixels (under 24), so the
reading stopped mid-torso and keepTop kept nothing: the trousers pass then drew the trousers 8-9 cm up over the tee.
Now the hem walk and the hem's width also take unchanged pixels of the garment's colour and hue (`shadeOf`), bridging
0.5% of the height (a sweater's flecks the model left in the tee); the garment's colour leaves skin out (a hand
holding a phone in front of the torso), and where under 50 changed pixels are left, a dark torso that matches them is
the colour (`darkOnDark`: in the trousers crop, scaled down, the flecks smooth away); the fabric grown along changed
pixels stops 64 levels from the garment's own brightness (it climbed a black tee's soft hem into the lifted grey).
keepTop follows the same colour above the hem, and below it stops at the first pixel the photo already had in the
garment's colour (the shopper's own dark waistband). A hem that falls on an edge the photo itself had (dark above,
not below, in more than half its columns: the line where priming starts lifting) is not read (`ownEdge`). Read by hand
on the three dark-over-dark photos: 534 vs 533-536, 497 vs 497-502 and (before `ownEdge` dropped it) 745 vs 747 px,
all within 1 cm.
Not covered: one photo and one outfit only, light tops, a real sweater or patterned top (the fabric walk stops at a
stripe and the band falls back to the single-colour run), the live URL. The trousers pass still redraws hands when the
trousers are skin-coloured (beige: skin keeping is off for them).
Hemline lock (2026-12-06, M4, tryon/hemlineLock.ts, docs/any-brand-roadmap.md): a dress, skirt or shorts in a front
photo is moved to where the size ends on the shopper: a dress from the shoulder landmarks (EPS, as a top's body length),
a skirt from the waist (0.615 x stature; the hip landmark sits at 0.476), shorts from the floor (body inseam - garment
inseam), at the ankle at most (caption "at the ankle"). cm per px = the geometric mean of the torso's (TAU) and the
legs'; the two must agree within 0.8-1.18 (else `pose`). The hem is read per leg (fabric = changed and near the
garment's colour or not skin, gaps up to 9 cm: a sash). Longer: the fabric stretches down (<= 30 cm); shorter: where the
shopper's own photo shows bare legs (>= 70% skin) those rows become their photo (<= 15 cm, cut faded over 0.4% of the
width), else the legs below are stretched (<= 8 cm). Skips: no landmarks, pose, no hem (also over their own skirt of the
garment's colour), uneven (> 3 cm between the legs), hands at the hem, too far. A chart length that contradicts the name
(Brandy's "Midi" at 32 cm; `lengthMatchesName`) is not used; Banana Republic skirts give no length ("Midi length."), so
they show as drawn. Not locked: trousers length (the model invents turn-ups) and long sleeves (they end at the wrist in
every size). The compositor, for bottoms and one-pieces: the new garment's colour never counts as skin to keep (a brown
skirt is not skin), bare legs under the new hem keep the photo (`photoBelow`; the hem read only inside the body and legs, `limbMask`: dark background the model redrew beside the legs had read as the dress, down to the feet), and a skin-coloured skirt or dress is
read by the fabric across the centre line between the legs (`centreHemRow`: the model drew the legs in its colour).
A bottoms pass with no top pass first keeps the shopper's own top, found by colour in the photo (keepTop.ts
`ownTopKeep`). Eval: a drawn scene (web/src/eval/hemlineScene.ts: 3 shapes x longer / shorter / shorter over covered
legs), gated: all 9 locked, worst 0.64 cm, no pixel changed off the legs.
Size comparison from the one pass (2026-12-02): under the photos, the top's size panel shows the same photo twice,
cropped from under the chin to mid-thigh (`torsoCrop`), with the hem at the size on screen ("Size S · yours") and at
the fit card's other size ("Size M · 3 cm longer, 4 cm wider"); no GPU; hidden when neither the length (both hems
locked, >= 1 cm apart) nor the width (both photos width-locked, >= 0.5 cm apart) differs. The caption's size comes from the request, not the cached result (XL and XXL share a length). Where the chart's hem lands is
calibrated on UNIQLO's catalogue photos, which print "Height:6'/183cm Size:L" in the image (research/accuracy/
ocr_captions.py, calibrate_models.py): from pose landmarks and stature, cm per px = 0.304 x stature / shoulder-to-hip
landmark distance, and a top's body length starts 0.062 x stature above the shoulder landmarks (24 photos, hem MAE
2.8 cm). Sizes are not in
the look key: changing a size keeps the photo and only moves the hem.
Limits: the Space runs one job at a time for everyone (queue max 30). ZeroGPU daily quota (docs, 2026-11-10):
unauthenticated 2 GPU-minutes, free account 5, PRO 40; it resets 24 h after the first use. Anonymous visitors get a few
passes a day, then "You have exceeded your ZeroGPU runs limit". tryon/allowance.ts estimates it (3 passes a day from the
first pass, 0 after a quota error, back 24 h after the first pass; localStorage `fitroom.gpu.v1`) and says what a try-on
costs before it starts; it is shared by everyone on the network, so only ever "about". The Space belongs to FASHN (no SLA; they can pause or
remove it). Free accounts in good standing (verified email, > 30 days old) can host 2 ZeroGPU Spaces, so a duplicate
under our own account is the free way to control availability and get our own queue (visitors still use their quota).
Own Space: on the FASHN Space page, menu (three dots) > Duplicate this Space, keep ZeroGPU and Public (the browser calls
it without a token). In the duplicate's app.py, give the result image a lossless format: `result_image = gr.Image(
label="Try-On Result", type="pil", format="png", interactive=False, ...)` (the default WebP at quality 80 keeps ~87% of
a knit's fine detail; the client takes any image type; a PNG result is ~0.6 MB). Then set VITE_TRYON_SPACE=<you>/<name>
in Vercel (Production + Preview) and redeploy (FASHN's Space, the fallback, stays WebP). The app tries
ours first and falls back to FASHN's when ours doesn't connect within 20 s (sleeping, building, paused); a quota or busy
error is not a reason to switch (the quota is the visitor's, on every Space).
A quota error keeps any finished pass as a partial photo with a note and stops the remaining photos.
Deadlines (tryon/space.ts): connect 20 s per Space; a job is given up when there is no progress (no new queue position or stage)
for 120 s or after 10 min in all, then `job.cancel()` and a retryable "taking too long"; result download 30 s; garment
photo 15 s. A Cancel link on the developing frame aborts the run and frees the app. Changing or removing a photo drops
every cached input holding the old one (tryon/shoot.ts, and the OpenAI `sessions`) and stops a run still using it;
out-of-date looks have no Retry. A retry that makes nothing keeps the photo already there. gradio's own messages
("This application is currently busy", "GPU task aborted", "No GPU was available") read as busy. Garment photos fall
back to the catalogue photo only on 403/404/410 or a non-image; network errors and 5xx fail (and aren't cached).
UNIQLO's image CDN sends no CORS headers: product photos load from the same site via `/uniqlo/*` (vercel.json rewrite to
https://image.uniqlo.com, vite.config.ts proxy in dev); Gap Inc.'s the same via `/brand-img/<br|gap|oldnavy|athleta>/*`
(-> <host>/webcontent/*); Shopify's CDN sends `Access-Control-Allow-Origin: *` and loads directly (space.ts garmentUrl).
Accuracy (tested 2026-11-10 on the owner's photos, 8 passes): identity, pose and background always kept; garment type
and colour right. Fixed since: (1) the catalogue photo (usgoods_*) is worn by a model and the model copied its styling
(undershirt under a sweater, tucked tee, a jacket over pants) -> use the garment-only shot
`/UQ/ST3/WesternCommon/imagesgoods/<num>/item/goods_<code>_<num>_3x4.jpg` when it exists (some are model shots too:
garment.ts: model = something in the top-centre band (> 5%) AND skin tones in the upper third (> 1%); coverage alone
misread tall flat pants whose waistband reaches the band; 68/68 on the catalog's photos), which also gave
truer colour; (2) output is ~486x864 -> composite.ts uses the model's output only in the region the try-on changed and
the shopper's photo (at its own resolution, 864x1536 for the front) everywhere else: changed = 3x3 mean of the largest
channel difference > 24 (40 left holes in the garment, 16 caught sand and wall texture); per row, leftmost to rightmost
dense change, smoothed over 3% of the height (widest wins, which also fills rows inside the garment), widened 3% of the
width, between the first and last garment rows +-1.2%, feathered 1.2%; unsharp mask on the enlarged output inside that
box, 0.5 (radius 2 px) at the ~1.8x of a whole full-length photo, scaled down to 0 at 1x for a crop (1.0 haloed; at 1x
it only exaggerates the model's grain and WebP blocks). A cropped pass fades to the photo over 2.5% of the result's
height at the crop's inner edges (never at the photo's own edges), so it can't leave a seam. Inside the region, where both images show skin in the same place (YCbCr skin box,
light to very dark tones alike; largest channel difference < 48; eroded 1 px, softened) the shopper's own skin is kept:
sharper hands, forearms and neck. Off when a new garment's colour is itself skin-like (catalog hex; 54/237 colourways),
so an old beige garment can never pass for skin under a new beige one. The shopper's own tone (2026-12-06, M3, found on
our server: a skirt over bare legs came out with the legs redrawn pale pink over deep, shaded brown ones and the
shopper's ankles left below them, a "sock" line): `dressPass` reads the shopper's skin tone from the pose landmarks
(nose, wrists, hands; patches 1.2% of the width; skin-like pixels only, so a phone in the hand is ignored; median), and
the compositor then also keeps the photo's own pixel wherever it is skin-like down to luma 15 (`isSkinLike`: shaded
and deep skin the strict box misses), the output there is skin too, both hues are within 10 / 15 degrees of the tone,
its saturation is at least 0.6 of the tone's (a warm-lit white tee is not), neither image is textured there (a 13 px
majority of 5 px luma spreads > 14: a plaid skirt, a patterned rug) and it lies within capsules round the visible
limbs, torso and neck (`limbMask`); a 5 px majority filter, twice, drops specks. Skin the model invents (trousers to
shorts) is recoloured towards the tone (`toneGains`, per channel 0.3-2x, only when that skin is smooth, inside the
limbs and at least 1.5% of the crop; only for shapes that show the legs (shorts, skirts, dresses: pass.ts `revealsLegs`; on full-length trousers it took the model's lighter beige for skin and painted salmon patches on a real person, docs/accuracy-research.md N15), and a pixel pushed past 255 is scaled down whole, keeping its hue and shading: on a tee pass it had recoloured the model's lit neck into a flat pink patch; never pixels of the new garment's colour: beige trousers had been recoloured salmon). The same saturation guard applies to the same-place rule when a tone is known
(it had kept the old white tee in a V-neck). Off with skin keeping (skin-coloured new garments). Checked on our server
with a FASHN example photo (scratch only): a tank + plaid skirt and a shirt + shorts keep her legs, the skirt and the
room clean; the dress keeps her arms. On the owner's photos the model's output now covers 13-31% of the image (was
everything below the collar): legs under a new top, shoes, floor and the wall beside the person stay sharp. Per-pixel
blending was tried and mixed old and new garments (dark pants over dark jeans barely differ); a solid per-row region
can't leave holes in the garment. Not fixable in the model, handled in the UI: no size (the "Your size" panel under the photos shows
UNIQLO's photo for colour, the size and the fit card); blurry hands get redrawn and bags/straps removed, and dark pants
over dark jeans barely show (photo tips). Settings tested 2026-11-11 on the Space (owner's front photo; changed area,
leak = change outside the garment's area, above-garment difference, colour dE): 30 vs 50 steps looked the same (sweater
dE 1.6 vs 3.8) and 50 takes 1.6x the GPU (15.4 vs 9.7 s); segmentation_free false was no better (leak 0% either way,
same identity scores, same look); a model-shot product photo cropped to the garment and sent as flat-lay was no better
(tee dE 7.4 vs 4.1 as a model shot); and the model-shot photos of the Crew Neck T (cargo pants) and Slim Chino (jacket,
shirt) were NOT copied with category tops / bottoms. So: 30 steps, segmentation_free true, model shots as `model`.
Beige chinos come out ~15 L lighter than UNIQLO's photo (both settings). A free account's 5 GPU-minutes covered 8
passes (~37 s each), so an anonymous visitor's 2 minutes is ~3 passes. A blur detector (Laplacian variance) couldn't tell a motion-blurred selfie
(472) from a sharp photo (530), so there is none.
Texture tested 2026-11-14 on the Space (FASHN's example person2, full length, cut to 9:16 at 720x1280; seed 42; fine
detail = mean |luma - 2 px blur| in the same body patch at the same display scale): Milano Ribbed Sweater 0.15 whole
photo -> 0.20 garment cropped -> 0.35 photo cropped too (the rib hem, cuffs and collar band appear; the fine rib on the
body never does: below what 576x864 can draw); Waffle T 0.59 -> 0.96 (drawn as vertical ribs, not a waffle grid);
Baggy Jeans 0.41 -> 0.85; 50 steps 0.35 -> 0.41 (no visible change); WebP q80 keeps ~87% of a knit's fine detail.
The eval page (/eval.html) has a framing switch (crop / whole photo) and a detail score to repeat this on real photos.
Real knit texture needs a higher-resolution model (FASHN API: tryon-v1.6 at 864x1296, Try-On Max up to 4K; open
models on our own GPU: Other models below, docs/accuracy-research.md N14).
Own server (2026-12-06, tryon-server/, not deployed): the daily limit is Hugging Face's ZeroGPU allowance, not the
model's. `tryon-server/server.py` serves the same open model (pip `fashn-vton` from GitHub, weights from Hugging Face,
~2.3 GB) with the Space's `/try_on` endpoint on our own hardware (NVIDIA GPU, else Apple Silicon `mps`, else CPU, which
is too slow to use; `--share` for a gradio.live address from a free Kaggle GPU; `--fake` = no model, a tinted photo;
results cached on disk by request). No NVIDIA code (2026-12-06, docs/accuracy-research.md N17, licence table in
docs/tryon-hosting-costs.md Risks): FASHN's pipeline runs FASHN's human parser on every pass, and its weights carry
NVIDIA's SegFormer licence (research or evaluation only); the pipeline uses that parse only with segmentation_free false
(the person) and for a garment photo worn by a person (`model`: all but the garment greyed). `tryon-server/parser_free.py`
stands in for the parser's module: nothing for the person and flat-lays (the same photo, byte for byte), SAM 2.1
(Apache-2.0) prompted at DWPose's keypoints for model shots (on the A10G no worse on the eval's gates), an error for segmentation_free false; `--parser fashn`
keeps FASHN's for evaluation; fashn-vton is pinned to the commit the stand-in follows. VITE_TRYON_URL (space.ts `ownServer`, `OWN_SERVER`, `METERED`) points the app at
it: no other Space is tried (no silent fallback that spends the allowance or sends the photo elsewhere), the allowance
is neither counted nor shown, and the deadlines are 30 min without progress / 60 min a pass. First real run 2026-12-06 on AWS (g5.xlarge,
A10G 24 GB, ~$1/h; "Deep Learning OSS Nvidia Driver AMI GPU PyTorch", its /opt/pytorch environment; bfloat16): 30
steps sample in ~24 s, a pass is ~23 s end to end once warm (the first request after a start took 67 s); the pose
model runs on the CPU (onnxruntime without CUDA), which is fine. From the owner's computer: `ssh -L 7860:localhost:7860`
and VITE_TRYON_URL=http://localhost:7860. From a cloud session (no SSH): start the server with `--share` inside tmux,
add the printed `<id>.gradio.live` host to the cloud environment's allowed hosts (it changes on every server start and
lasts about a week; never commit it: anyone who has it can use the GPU), then VITE_TRYON_URL=https://<id>.gradio.live
for the app (Playwright: `proxy: { server: HTTPS_PROXY, bypass: 'localhost' }`), `NODE_USE_ENV_PROXY=1
NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt` for Node, `SPACE_URL` for research/accuracy/space_run.py; checked from a
cloud session with the app's gradio client (standing fixture + the drawn black tee: 23.2 s, PNG 576x864). The
instance bills while it is on, used or not: stop it (not terminate) after a session. The app's own two passes through
it in a browser: `VITE_TRYON_URL=<server> node web/e2e/verify.mjs --server --devices desktop` (2026-12-06, both
fixtures, ~45 s; the address never reaches the evidence). Its results are not the Space's pixels (other GPU, other
noise for seed 42): the same person and framing, a differently drawn tee (docs/accuracy-research.md N11).
Tested on it the same day (N8-N10): masking the clothes first does not stop the length leak (0.64 as the app runs
it, 0.72 masked); trousers come out full length even over shorts; painting the shopper's clothes to steer the length
is unreliable and once left the paint in the photo (not shipped); lifting dark trousers to grey before a dark top's
pass makes its hem readable (feasible, not built).
Other models (2026-12-06, docs/accuracy-research.md N14, tryon-server/README.md):
`server.py --model fashn|flux2-klein|qwen-edit` (and `--size` for FASHN) behind the same `/try_on`, plus `/stats` (the
last pass's seconds and GPU memory), so the app needs no change. Only Apache-2.0 models: FLUX.2 [klein] 4B (a general
image editor; 832x1232, 4 steps, 10.3 s a pass, 9.8 GB) draws rib, waffle and denim that FASHN can't (fine-detail score
on its own grid: rib 3x, jeans 5x), but turned a crew neck into a V-neck and drifted colours (navy to mid blue); FASHN
at 864x1296 (untrained there) drew garments skin-tight over a sculpted chest, at 3x the time; Qwen-Image-Edit-2511 (20B,
~17 GB in 4-bit) doesn't fit beside another server on the A10G (not run). FASHN v1.5 at 576x864 stays; klein's gate is
in N14. Measured with research/accuracy/texture/ (drawn stand-ins, the app's own pass via
web/e2e/research/texturePass.ts, metrics.ts).
**Generated (openai, paid)**: four views from /api/photoreal (below), size comparison shots, settings, 3 looks per visitor.

## Paid try-ons
Every person gets FREE_LOOKS (8) free looks, then buys a pack (PACK_LOOKS for PACK_PRICE_CENTS) on Stripe Checkout.
**A look** = a new outfit on your photo, or the same outfit with one piece changed: one charge per look id. Free: the same
look again (Try On Again, Retry, a reshoot), the side photo of a look, and any try-on whose passes are all already made
(passesNeeded = 0). A look that makes no photo (failed, cancelled, out of GPU time) is given back; a partial photo keeps
the charge and its retry is free. In the rack a look is a piece, or a top and bottoms worn together (Wear with): the same
gate, one charge each; a refusal stops the line instead of failing the piece (Experience, "The rack"). **A person** = a Google account (Sign in with Google; the session is a signed HttpOnly
cookie, `fr_session`, Path=/api, 30 days). **Never pays**: the owner's account (built in as a SHA-256 of the email in
api/_lib/billing.ts, so the address isn't in the repo) and BILLING_EXEMPT_EMAILS; they see "Unlimited", no buy button.
**Off unless configured**: GOOGLE_CLIENT_ID + SESSION_SECRET + a ledger (Upstash on Vercel; in memory off Vercel, i.e. vite
dev and tests). Off = the app as before: no sign-in, no counts, /api/credits always ok. Without STRIPE_SECRET_KEY the free
looks still count and the paywall says buying isn't open yet.
**Enforcement**: the free try-on runs in the browser against a public Space, so the gate (web/src/account/gate.ts) is an
honest shopper's gate, not a lock (devtools or the Space's own page get around it). /api/photoreal enforces it on the
server: every new front shot is a paid OpenAI image, so each one (Shoot Again included) costs a look, charged before the
call and given back if it fails; its angles and size comparisons ride on its token; the visitor cookie limit is off while
billing is on. Paying does not buy GPU time: try-ons still run on the visitor's Hugging Face allowance
(a few a day), and the buy dialog says so. Real capacity for paying shoppers needs our own GPU (a paid Space or FASHN's
API) before the price is worth it.
**Ledger** (api/_lib/ledger.ts, Upstash REST + one Lua script per change; tested against a real redis-server when one is
installed): per Google `sub`, hash `fr:{sub}:user` { free (used), credits (paid left), bought, email }, hash
`fr:{sub}:looks` { look id -> "free|paid:<ms>" } (90 days), `fr:{sub}:paid:<checkout session id>` (one credit per
payment, 400 days). Refunds only within 30 min of the charge (a two-photo try-on can take ~23 min to fail). A look whose
photo is replaced or removed while it is being charged is given back and nothing is sent. Browser look ids = base64url SHA-256 of the front photo +
garment images (43 chars); /api/photoreal's are `p:<lookDigest>`, which /api/credits can't name.
**Buying**: Checkout opens in a new tab (photos live only in this tab); Stripe returns that tab to
`/?checkout=done&session_id=...`, which confirms the session (POST /api/checkout confirm) and tells the first tab over
BroadcastChannel `fitroom-account`; the first tab also polls GET /api/account every 4 s while its dialog waits, and on
focus. The webhook (/api/stripe) credits the same session if nobody comes back; a session counts once either way.
Pop-ups blocked: Checkout opens in the same tab (the leave warning fires; on return the dialog says to add the photos
again). The webhook answers 503 (Stripe retries) when no shared ledger is configured, rather than credit memory.
**Same-site only**: POST /api/account, /api/credits and /api/checkout need `Content-Type: application/json` and no
cross-site `Sec-Fetch-Site` (403 otherwise): a cross-site form could sign the shopper in as someone else. A 503 from the
ledger carries no `account` (an empty one would make a signed-in shopper look signed out).
Set up (owner): (1) Google Cloud console > APIs & Services > Credentials > OAuth client ID (Web); Authorized JavaScript
origins: https://fitroom-woad.vercel.app, http://localhost:5173, http://localhost (preview URLs need adding to sign in
there) -> GOOGLE_CLIENT_ID. (2) Vercel > Storage / Marketplace > Upstash for Redis, connect to the project (sets
KV_REST_API_*). (3) SESSION_SECRET = `openssl rand -base64 32`. (4) Stripe: STRIPE_SECRET_KEY (test key first); Developers
> Webhooks > https://fitroom-woad.vercel.app/api/stripe, events checkout.session.completed +
checkout.session.async_payment_succeeded -> STRIPE_WEBHOOK_SECRET. (5) Set them for Production (+ Preview), redeploy,
then check sign-in, a free look, the paywall and a test-card purchase (4242 4242 4242 4242) on the live URL, desktop
and phone. UNIQLO's content is used for a non-commercial demo (Conventions): charging makes it commercial, so settle that
first (the About section drops "non-commercial demo" while billing is on).

## Accounts in the ChatGPT plugin
The plugin itself is /api/mcp (Contracts, "ChatGPT plugin: /api/mcp"; docs/chatgpt-plugin.md). While paid try-ons are
off it needs no sign-in and counts free photos per ChatGPT user per month (quota.ts). While they are on, the shopper links
their FitRoom account and try_on spends the website's try-ons (api/_lib/mcp/accounts.ts):
- **Plugin rules, Commerce** (developers.openai.com/plugins/plugin-guidelines): no selling digital goods, credits or
  subscriptions in ChatGPT, directly or through freemium upsells; no checkout links, plans or upgrade prompts. Allowed:
  sign in to an existing account and use what it has; say a feature needs more credits and link an informational page.
  So: with none left, try_on says so and links /try-ons.html (which describes the packs; buying happens on the website).
- **try_on**: `securitySchemes` oauth2 (`tryon`); no linked account = isError with `_meta["mcp/www_authenticate"]`
  before any work, which makes ChatGPT offer to link FitRoom. Then today's shared cap (reserveDaily; still bounds FASHN
  spend), then one look from the ledger (`m:<uuid>`: every photo is a new paid image, as with the paid generator; free
  ones first, then bought ones; BILLING_EXEMPT_EMAILS and the owner are never charged). Nothing made = given back.
  Empty account = status `limit`, the reason and the informational link, never a price. The in-flight lock is per
  account. The monthly allowance per ChatGPT user is off.
- **OAuth** (api/oauth.ts + api/_lib/oauth.ts): FitRoom is the authorization server. `/.well-known/oauth-protected-resource`
  (+ `/api/mcp`) -> `{ resource: APP_URL/api/mcp, authorization_servers: [APP_URL] }`;
  `/.well-known/oauth-authorization-server` -> issuer APP_URL, `/api/oauth/authorize`, `/api/oauth/token`, S256 only,
  `token_endpoint_auth_methods_supported: ["none"]`, `client_id_metadata_document_supported: true` (CIMD: client_id = an
  https URL on OAUTH_CLIENT_HOSTS whose JSON lists redirect_uris), `authorization_response_iss_parameter_supported: true`
  (every authorization response carries `iss`, so ChatGPT uses its stable redirect
  https://chatgpt.com/connector_platform_oauth_redirect). The authorize page (under /api so the website's session cookie
  works) offers "Continue as <email>" (POST + signed CSRF token bound to the request) or Google sign-in (also signs in
  on the website); framing denied; approvals only from our own page (Origin / Sec-Fetch-Site). Codes (5 min, single use
  via the ledger), access tokens (1 h, aud = APP_URL/api/mcp) and refresh tokens (60 days) are HMAC-signed with
  SESSION_SECRET, not stored (rotating SESSION_SECRET signs everyone out of ChatGPT too). /api/mcp answers a
  present-but-invalid bearer token with 401 + WWW-Authenticate. All of it 404s while paid try-ons are off.
- **Connect (owner)**: deploy with paid try-ons configured, FASHN_API_KEY and APP_URL=https://fitroom-woad.vercel.app;
  in ChatGPT add https://fitroom-woad.vercel.app/api/mcp with OAuth authentication (it discovers the rest from the
  metadata). Publishing in the directory needs a verified organisation on platform.openai.com and the privacy page's
  contact address filled in.

## Contracts
**Catalog item** (web/public/catalog.json `{ source, generatedAt, items }` and the /api/product response):
`{ id, name, price, salePrice|null, slot: "top"|"bottom", shape: "tee"|"sweater"|"tank"|"shirt"|"dress" (slot top) |
"pants"|"shorts"|"skirt" (slot bottom), fabric: "jersey"|"rib_knit"|"cashmere"|"twill"|"denim"|"woven", fit: "slim"|"regular"|"relaxed", url, image, colors: [{ code,
name, hex, swatch, image? }], sizes: [..], sizeChart: { [size]: SizeSpec } | null }`
SizeSpec (api/_lib/sizeChart.ts), all cm: `chestCm? waistCm? hipsCm?` = BODY measurement the size fits (upper end
of UNIQLO's range); `inseamCm? lengthCm?` = GARMENT inseam (pants) / body length (tops); `body?: { chestCm?,
waistCm?, hipsCm?: [min, max] }`; `garment?: { chestCm, waistCm, hipsCm, lengthCm, shoulderCm, sleeveCm,
inseamCm, riseCm, thighCm, hemCm }` (all optional; circumferences are full, not flat). Keys match `sizes` exactly
("M", "33inch"). Pants charts carry no chest. Men's tops usually give body chest (+ often waist); pants give body
waist only. Garment chest minus the user's chest = real ease, if you want to drive fit morphs from data.
`colors[].image` = product photo in that colour when UNIQLO has one; `colors[].alts?` = that colour's other photos (Gap
Inc.: up to 6, from the page's own image list), tried when `image` is worn by a model. Other brands (api/_lib/brands) add `brand` (e.g.
"Banana Republic"; absent = UNIQLO) and `gender` (men|women|unisex); their ids are `<key>:<id>` ("br:811426",
"brandy:imogen-top"), colour codes the brand's ("811427002") or a slug of the name ("dark-navy-blue"). Gap Inc. charts are
body ranges per size (`body`, + the page's one measured size's `lengthCm`); Brandy Melville's are one size with `garment`
only, and `stretches: true` when the description says the garment stretches (sizing judges them on the garment: Size
recommendation, "Garment-only sizes"). Brandy writes a bust flat or all the way round without saying which
(shopify.ts parseMeasurements): under 60 cm, or narrower than the garment is long, it is flat and doubled (Erica
Sweatshirt: 28" length, 25" bust = 126 cm round; Athelia Top: 21" length, 32" bust = 82 cm round). Shopify photos reach
the item only as https URLs.
JSON-LD stores (api/_lib/brands/jsonld.ts; JSONLD_STORES in hosts.ts, each with the product paths it accepts and the
image hosts it may name): ids are the path's segments joined by `_` ("quince:men_100-organic-cotton-crewneck-sweater",
"nike:t_acg-short-sleeve-t-shirt-7HdJMp_DC5356-010"), rebuilt into the link only through the store's path pattern
(productUrlForId). The page's Product, or ProductGroup and its hasVariant Products: name, the lowest USD offer (a
StrikethroughPrice / ListPrice above it = `salePrice`), colours as slugs of `color` (photo from the variant's `image`,
only on the store's image hosts), sizes from `size` (a name or a SizeSpecification's `name`), gender from
`audience.suggestedGender` or the first breadcrumb, category from the breadcrumbs. A size chart only from
SizeSpecification measurements: `suggestedMeasurement` ranges = `body`, `hasMeasurement` values = `garment` (cm, mm or
inches by unitCode / unitText; chest under 60 cm or waist / hips under 45 cm read as laid flat and doubled); a label
such as "30X32" is a size name, not a chart. No chart = `sizeChart: null`, and every size answer says so ("FitRoom can't
recommend a size: Quince's page gives no size chart it can read. Check the size guide on the product page.";
catalogItem.ts noChartText). Same fetch rules as the other adapters: allowlisted hosts only, `Accept: text/html`, redirects
followed by hand on the same host and https only, pages up to 8 MB.

**Brand catalogues** (web/public/catalogs/, written by scripts/build-brand-catalogs.ts; types and `parseBrandIndex` in
api/_lib/fit/catalogItem.ts, which web reads via @api): `index.json` = `{ generatedAt, brands: [{ key, brand, file,
items, counts: { men|women|unisex: { <shape>: n } }, generatedAt }] }`, UNIQLO first (`file: "/catalog.json"`, counted
as men's), then one entry per brand file (`/catalogs/<key>.json`); parseBrandIndex keeps only entries whose file is one
of those paths and that have items. A brand file = `{ source, generatedAt, key, brand, items }`, each item exactly what
/api/product returns for that product's link (Catalog item: `brand`, `gender`, ids `<key>:<id>`, `url` the brand's
product page, photos and swatches as URLs on BRAND_IMAGE_ORIGINS, never files), so `parseCatalog` reads it as it reads
catalog.json and a share link to one loads through /api/product. Every item passes `validateBrandItem` (its brand's id,
host and image hosts, slot matching shape, a size chart for at least half its sizes, chart keys among its sizes). Up to
`--per-shape` (8) items per gender and garment type: women tee, tank, sweater, shirt, dress, pants, shorts, skirt; men
tee, tank, sweater, shirt, pants, shorts. Gap Inc. takes the most reviewed styles first, Brandy the store's own order
(newest first) with pieces in stock first; one name once per gender and type (a tall copy, the same piece in two
categories). Long-sleeve tees are `sweater`, as everywhere (UNIQLO data, shape mapping). Read by the plugin's find_clothes
(api/_lib/mcp/catalog.ts `catalogues()`: index.json, then each file, in index order) from web/public on Vercel
(includeFiles) and in tests.

**POST /api/product** `{ url }` -> catalog item (with fit + sizeChart), or `{ error, code }`: 400 bad_input,
404 not_found, 422 unsupported, 429 rate_limited (30/min per IP, `Retry-After`), 500 internal, 502 blocked
(UNIQLO unreachable: show the paste-JSON fallback). A failed size-chart call still returns the item with
`sizeChart: null`. Links on a brand host (api/_lib/brands/hosts.ts) go to importProduct with the same codes (502 = the
brand didn't answer; no JSON fallback); any other host is 400 and never fetched.

**POST /api/photoreal** (one photo of one view; types and validation in api/_lib/look.ts)
`{ view: "front"|"three_quarter"|"side"|"back", scene: "studio"|"city"|"night", body: { heightCm, weightKg, chestCm,
waistCm, hipsCm, inseamCm }, items: [{ slot, name, color, fabric, size?, ease?, length?, image? }], photos: { front,
side, face }, reference?, lookToken?, compare? }` -> `{ image, view, lookToken?, compare?, remaining }` or `{ error,
detail?, retryable, remaining? }`.
- photos / reference: JPEG/PNG/WebP data URLs, ≤ 1.5 M chars each and ≤ 4 M together (Vercel rejects bodies over
  4.5 MB). The browser budgets front/side 900 K, face 450 K and the finished front shot 900 K (photos/prepare.ts,
  look/shoot.ts), lowering JPEG quality, then size, to fit. `body` is complete (the client fills estimates). `ease` = close|regular|relaxed|oversized,
  `length` = cropped|regular|long (tops) or cropped|ankle|full|long (bottoms). `image` = UNIQLO product photo, accepted
  only from https://image.uniqlo.com/ and fetched server-side without redirects; if it fails the garment is described
  in words. Item text is sanitised to letters, digits and plain punctuation before it reaches the prompt.
- Front: costs one look (signed HttpOnly cookie `fr_looks`, LOOK_LIMIT 3) when it succeeds, and returns `lookToken`
  (HMAC, 30 min, bound to a digest of photos + body + items + scene). A front is refused unless all 4 photos of the
  look still fit under today's IP and instance caps. Other views need `lookToken` + `reference` (the finished front
  shot, ≤ 1024 px) and cost no look; each angle is claimed while it develops (a duplicate gets 409), succeeds once per
  token (409 after), and gets at most 3 billed attempts. 403 = expired/forged token or a different look.
  `remaining` = looks left.
- Size comparison: `view: "front"` + `lookToken` + `reference` + `compare: { slot, size, ease?, length?, delta?: {
  chestCm?, lengthCm?, hipsCm?, inseamCm? } }` (delta = garment cm of `size` minus the size shot, |d| ≤ 40). `items`
  stay exactly as shot (the token is checked against them); the server swaps in `compare` for that one slot
  (`comparedItems`). Costs no look; at most 2 per token (`MAX_COMPARES`, a free failure doesn't count), each
  size once (409 after); 400 if the size equals the one shot or the slot isn't worn. Echoes `compare: { slot, size }`.
  Images: [finished front shot] first (the photo to edit), then front, side, face, products; the prompt says
  "Edit Image 1 ... change only the top: size M instead of S ... measures 6 cm more around the chest, 3 cm longer".
- 400 bad input (message is shopper-facing); 429 limits (the "already developing on your
  network" one is `retryable` with `Retry-After`); 503 not configured / paused. The OpenAI call gets what is left of a
  112 s budget (vercel.json maxDuration 120); the product-photo fetch times out at 4 s.
- OpenAI images.edit, multipart `image[]` in this order: front photo, side photo, face profile, [front shot],
  [top product photo], [bottoms product photo]; the prompt names them "Image 1..n" (high input fidelity favours the
  first, so the front photo leads). input_fidelity high, 1024x1536, JPEG. Prompt (api/_lib/photorealPrompt.ts): the
  front shot is an EDIT of the shopper's front photo (FRONT_EDIT: same face, hair, glasses, skin, build and stance;
  replace every garment, the shoes and the background), the other angles take the face from the finished front shot
  and the profile; every view gets KEEP_IDENTITY (a real person, not a model: exact features, skin texture and
  blemishes, hair not restyled, no beautifying) and the body numbers (never slimmer/taller/younger); each garment
  exactly as its product photo with size and fit on this body; plain white sneakers; per-view direction; setting; no
  logos or text. Never call the person a "model" or the shot a "product page": it pulls the face toward a generic one.

**GET /api/account** -> AccountView (api/_lib/accountTypes.ts): `{ billing, googleClientId, freeLooks, pack: { looks,
price: "$4.99" } | null, user: { email, exempt, freeUsed, credits, left: number | null (unlimited) } | null }`.
**POST /api/account** `{ action: "signin", credential }` (Google ID token: RS256 against Google's JWKS, aud =
GOOGLE_CLIENT_ID, verified email) -> AccountView + `fr_session` cookie; `{ action: "signout" }` clears it.
**POST /api/credits** `{ action: "charge" | "refund", look }` -> `{ ok, charged, account }`; 401 `code: signin`, 402
`code: payment` (with `account`), 400 bad_input, 429, 503 unavailable. Billing off: always `{ ok: true }`.
**POST /api/checkout** `{ action: "start" }` -> `{ url }` (Stripe Checkout, mode payment, client_reference_id = sub,
metadata { looks, email }, priced on the server); `{ action: "confirm", sessionId }` -> `{ added, account }` (403 another
account's, 409 not paid). **POST /api/stripe**: Stripe webhook (signature checked, 5 min tolerance).
/api/photoreal with billing on: 401/402 with `code` and `account`; successes carry `account`; `remaining` is the old
cookie count, ignored by the client.

**ChatGPT plugin: /api/mcp** (api/mcp.ts, api/_lib/mcp/; plan and rules: docs/chatgpt-plugin.md)
MCP over Streamable HTTP, stateless (a server per request, `enableJsonResponse`, no sessions); POST JSON-RPC; GET from a
browser = a JSON description (tools, catalogItems, catalogues { brand: items }, widgetBytes, tryOn on/off); GET ?stats=<MCP_STATS_TOKEN> = usage
(per day: distinct users, calls by tool:outcome, mean ms, top products; week: users, active days per user; 404 without
the token); GET with `Accept: text/event-stream` and
DELETE = 405; CORS `*`; 600 req/min per IP (ChatGPT calls from OpenAI's IPs). vercel.json: maxDuration 60, includeFiles
catalog.json + catalogs/*.json + widget.html (read from disk; the brand files only when find_clothes runs). Connect (ChatGPT web, Nov 2026; no Developer mode toggle any more): Plugins >
Add > Add custom MCP server > https://<host>/api/mcp; no authentication while paid try-ons are off, OAuth while they are
on (Accounts in the ChatGPT plugin, below); @FitRoom tags one message; previews sit behind Vercel Authentication, so use
production or a bypass. First run in ChatGPT: docs/plugin-kit/test-run-2026-11-11.md. Tools are listed only when they
can work: try_on needs FASHN_API_KEY, report_fit a shared store (Upstash); the model instructions follow the same list.
Every call is counted (metrics.ts): a `[mcp-event] {tool, outcome, ms, product}` log line plus daily counters, and the
hashed user in a per-day HyperLogLog (a linked account is hashed too: `acct:` + SHA-256 of the Google sub); never
measurements, sizes, photos, emails or conversation text. Listing, test cases and submission steps: docs/plugin-kit/;
launch plan and drafts: docs/launch-kit.md. Data handling is public in web/public/privacy.html: change it in the same
commit as any change to what the plugin or site keeps.
- Products (every tool that takes one; catalog.ts resolveProduct): a link on a brand host (hosts.ts: Banana Republic,
  Gap, Old Navy, Athleta, Brandy Melville, Quince, Nike) or a brand id (`br:811426`) goes through the website's
  importProduct (same allowlist and fetch rules; its 422 = not covered, its 404 / 502 messages as they are); any other
  host is never fetched. Then UNIQLO IDs, links and catalog names as before. The catalog by name stays UNIQLO men's
  tees, sweaters and pants; every M3 shape (tank, shirt, dress, shorts, skirt) is sized and tried on from a link, or
  from the ID find_clothes lists (a brand id goes through importProduct like its link: live price and chart).
- `recommend_size` { product (ID, link or catalog name), color?, units? imperial|metric, sizing? men|women, height (in
  or cm), weight (lb or kg), chest?, bust? (= chest), waist?, hips?, inseam?, fit? close|regular|relaxed, size? (one
  they're considering), ownGarment? { chestFlat, length, hipsFlat, inseam } } -> text for the model (advice, fit card
  lines, buy link) + structuredContent
  `{ kind: "size", product: ProductCard, size, sizeLabel, asked, askedLabel, askedSummary, pick, text, summary, compare,
  borderline, card, estimated, units, sizing, buyUrl, reports, reportText, reportsOn, tryOn: { available, message? } }`.
  `size` is
  always the size to buy; a different size they asked about is `asked` (card: recommended first, then the asked one). Same code as the website (parity test over
  every catalog item and the saved brand pages, men's and women's sizing: api/mcp.brands.test.ts). `sizing` = the
  shopper's choice (Profile `sizing`: women's ANSUR estimates, "Bust", "your bust is estimated", "Bust room"); omitted =
  the item's line (`gender` women = women's, else men's), and a women's piece sized from estimates says it was sized
  as women's and how to ask for men's. One-size garment-only pieces (Brandy Melville) are judged on the garment, with
  no second size on the card. No chart = no size (noChartText), never a guess. Names: an exact catalog name wins; else a unique close match; else "Which one: ..." with IDs. A
  pasted link's colour (linkColorCode: UNIQLO `colorDisplayCode`, a Gap Inc. `pid` of 9+ digits, Quince's `color`) is
  the colour unless `color` says otherwise. Buy line: "Buy at <brand>: <url>". `reports` = buyer tallies for the sizes
  on the card that have >= 5 (`reportText`: "Shoppers who bought the S: 3 of 5 say it fits; 2 say it runs small (chest).").
- `size_chart` { product?, kind? top|bottom, size?, chest?, bust?, waist?, hips?, units? } -> the brand's chart without
  the shopper's body: `{ kind: "chart", product: ProductCard|null, fitLabel ("UNIQLO calls it a slim fit"; null for
  other brands), general,
  charts: [{ title, columns, rows: [{ size, label, cells }], cut: { ease, roomText }|null, match: { size, label, fits,
  text }|null }], askedSize, reportTexts, note }`. Columns: tops Chest (body), Chest (garment), Length, Sleeve,
  Shoulders; pants Waist (body), Waist (garment), Hips (garment), Inseam, Thigh, Rise (empty columns dropped). A women's
  item: tops Bust (body), Natural waist (body), Hips (body), Bust (garment), ...; pants Natural waist (body), Hips (body),
  .... A dress: Bust, Natural waist and Hips (body), Bust, Waist and Hips (garment), Length, Sleeve, Shoulders; skirts and
  shorts: Waist and Hips (body), Waist and Hips (garment), Length, Inseam. A garment-only one size: "fits the one size (S), going by the garment's own measurements" or "is more than the
  one size fits". No chart: "<brand>'s page gives no size chart FitRoom can read". `cut` = median over sizes of
  garment chest (pants: hips) minus the size's largest body measurement, read with easeOfRoom. `match` = recommend() on
  just the given chest (tops) / waist (pants). Without a product: every catalog item of that slot voted per size (the
  most common body range), pants as two charts (letter sizes, inch sizes). For "true to size / runs small / size up /
  what does a medium measure / which size for a 32 waist"; the routing probes that missed in the first run.
- `find_clothes` { query?, kind? tee|sweater|tank|shirt|dress|pants|shorts|skirt|top|bottom (top = any top but a dress,
  bottom = pants, shorts, skirts), brand?, gender? men|women, color?, maxPrice?, limit? (1-12, default 8) } ->
  `{ kind: "catalog", items: [ProductCard + gender (men|women|unisex; UNIQLO's catalog.json = men) + colors[]], brand,
  gender }` (catalog.ts searchCatalog). Searches catalog.json and every brand file in web/public/catalogs/index.json
  (UNIQLO, Banana Republic, Gap, Old Navy, Athleta, Brandy Melville). `brand` matches a name ("banana republic",
  "Brandy"); without it a brand named in the query narrows the search and leaves the words ("Old Navy dresses"; "navy
  tee" is a colour). A gender in the query does the same ("women's linen shorts"); unisex pieces come with either.
  Scoring as before (name, shape, fabric, fit, slot words 1, a colour word 0.5), plus 0.5 when the word is the item's
  own shape ("dresses" puts dresses before a dress shirt). Ties are interleaved: each brand's first match (per gender)
  before any brand's second. A brand FitRoom knows without a catalogue (Quince, Nike) or doesn't know (Zara) = `status:
  "no_catalogue"` and noCatalogueMessage, never another brand's pieces. Text lines: `<id> <brand> <name> (women's
  dress), price, colours, fit`; the IDs go to recommend_size and try_on.
- Not covered (catalog.ts notCoveredMessage, on recommend_size / size_chart names; find_clothes queries only the
  unsupported and kids' half, `browseNotCovered`): jackets,
  coats, puffers, parkas, hoodies, cardigans, vests, jumpsuits, swimwear, underwear, accessories (uniqlo.ts
  unsupportedGarmentText + a few words), and kids' items -> "FitRoom sizes men's and women's T-shirts, tanks, ... It
  can't size that item yet, so don't guess a size". The model made up a puffer size before this. A women's item, or a
  shirt, dress, shorts, skirt or tank, by name (not in the catalog) gets "paste the product link (UNIQLO, Banana
  Republic, ...) or pick one with find_clothes", not a refusal.
- `try_on` { photo: { download_url, file_id?, ... } (`openai/fileParams`), top?: { product, color? }, bottom?: {...} } ->
  `{ kind: "tryon", status: ok|partial|limit|unavailable|photo|busy|error, message, items, remaining, resetsAt }`, the
  image in `_meta["fitroom/photo"]` (data URI). A dress (`top`) goes on alone, one pass with category `one-pieces`;
  with bottoms too it is refused ("it's the whole outfit"). Top first, then bottoms on that result (FASHN tryon-v1.6, mode quality
  while the time left covers 20 s for every pass still to run, else balanced (same 1 credit; fashnMode),
  jpeg, conservative moderation, garment-only goods_* shot fetched by the server, else the catalogue photo, which for
  other brands is the colour's photo on the brand's own image host); a failed
  second pass keeps the first (partial, counted). Budget 48 s. Photo links: https only, no IP literals or internal
  names, each redirect checked, <= 10 MB, JPEG/PNG/WebP sniffed. Quota: per hashed `openai/subject` (then
  `openai/session`, then IP), per calendar month (UTC); taken before the run, given back when nothing was made; the
  daily cap is for everyone; a store error fails closed. Messages never mention paying (plugin rules: no upsells).
  Paid try-ons on: the linked FitRoom account replaces the monthly allowance (accounts.ts; below); the result also
  carries `remainingText` (what the widget shows: "4 try-ons left on your FitRoom account.", or null for unlimited).
- Paid try-ons on, also: `my_try_ons` (try-ons left) and `get_profile` (`openai/profile`, opaque id `fr_` + SHA-256 of
  the Google sub), both oauth2.
- `report_fit` { product, size (as they said it: "M", "30"), fit: too_small|just_right|too_big, where?: overall|chest|
  shoulders|waist|hips|thighs|length|sleeves|inseam } -> a thank-you (no card). Keeps only tallies: hash
  `fr:fit:<productId>` fields "<size>|<verdict>[|<where>]" (2 years) and one report per person per product
  (`fr:fitby:<productId>:<hashed user>`, 180 days; a second is `duplicate`). Only when the user says how an item they
  bought fits; never prompted by the model.
- ProductCard `{ id, name, brand ("UNIQLO" or the item's brand), price, salePrice, slot, shape, fit, color: { code,
  name, hex }, image, url (colour link: UNIQLO's with AFFILIATE_URL_TEMPLATE applied; other brands' via brandColorUrl,
  never wrapped), sizes }`.
- Widget `ui://fitroom/fitting-room-v3.html` (v2: chart view, recommended size as headline; v3, 2026-12-06: the brand's
  name on every link and label, its photo hosts in the CSP; catalogue cards also show "Brand · Women's" over the name,
  and Gap Inc. photos are asked at card size with Akamai's `?imwidth=` (480 cards, 240 the size card's thumb: 15-560 KB
  instead of 2-9 MB; a size's first request takes up to 4 s, then the CDN keeps it): compatible changes), `text/html;profile=mcp-app` (MCP Apps), tools point at it with
  `_meta.ui.resourceUri` and `openai/outputTemplate`; CSP resourceDomains image.uniqlo.com + BRAND_IMAGE_ORIGINS (hosts.ts:
  the Gap Inc. sites, cdn.shopify.com and the Shopify stores, the JSON-LD stores' image hosts) + Google Fonts, no
  connectDomains, no `ui.domain`. Talks MCP Apps postMessage (ui/initialize, tool-input/result, size-changed, open-link,
  message, tools/call), falls back to `window.openai` (toolOutput, toolResponseMetadata, openExternal,
  sendFollowUpMessage, callTool, uploadFile for the in-card "Try it on with your photo" in ChatGPT). The try-on block
  shows only when `tryOn.available`, the "Bought it? Tell ChatGPT how it fits" line only when `reportsOn`. Fonts load
  from a <link> the script adds (never a CSS @import: it blocks the script and the handshake). Renders with
  textContent only. Change the widget's behaviour incompatibly = bump the URI (hosts cache it).

**Share link / saved outfits** (web/src/outfit/): `/?top=<ID>.<colour code>[.<size>]&bottom=...&scene=studio|city|night`,
e.g. `?top=E453754-000.67.S&bottom=E475598-000.09` (other brands: `?top=br:811426.811427002.M`, `brandy:imogen-top.navy-blue`,
`quince:men_100-organic-cotton-crewneck-sweater.charcoal`; ids `[a-z]{2,8}:[A-Za-z0-9_-]{1,200}`;
their items load from productUrlForId); the size only when hand-picked (the recipient gets their own). Never
photos or measurements. On load (after the catalog) items outside catalog.json are fetched via /api/product, unknown
colours fall back to the item's first, unknown sizes are dropped, and the params are stripped from the URL. Saved
outfits: localStorage `fitroom.saved.v1`, newest first, max 20, `{ id, name, outfit, scene, savedAt }`. Share uses the
native share sheet on touch devices, else the clipboard.
**Rack link** (web/src/rack/link.ts; the rack only, VITE_RACK=1): `/?rack=<id>.<colour code>[.<size>]~<id>.<colour
code>[.<size>]~...`, e.g. `?rack=E422992-000.09~E475598-000.32.M~br:811426.811427002`: the kept pieces (or the rack's),
in order, at most 12, repeats dropped; each part is the share link's `<ID>.<colour>[.<size>]` (same ids, URI-encoded
but for `:` and `/`), the size only when hand-picked. Never photos, measurements, try-ons or what was kept. On load
(once, after the stores) the pieces are added to the rack (UNIQLO's from its shelf, others via /api/product; unknown
colours fall back to the item's first, unknown sizes dropped), the params stripped (`rack`, and `top`, `bottom`,
`scene`: an outfit share link opens in the rack as its pieces), and the rack screen shows "N pieces from a link"
("; M didn't load", "Already on your rack", "Couldn't load this link").

**Size recommendation** (api/_lib/fit/sizing.ts, re-exported at web/src/fit/sizing.ts): the chart size is the smallest size whose body ranges cover the user's. Tops go by
chest, plus waist only when the user typed one (an ANSUR estimate, SD 4.4 cm, must not push a size up), and then judged
against the garment, not the body chart's waist column (2026-12-01, docs/accuracy-research.md S2: that column assumes a
20 cm chest-to-waist drop and sized 39% of typed waists up while the garment had a median 22 cm of room): room at the
waist = garment chest - taper (regular 4, relaxed 0, slim 8) - body waist, and the size goes up only while that is
< 6 cm (`topWaistRoomCm`, WAIST_MIN_ROOM_CM; the body range only for a top without garment numbers); bottoms go
by waist (estimated if blank), plus hips only when typed. If no size covers the body, the largest is shown as "Runs
small for you" and rendered tight. Ease of the chosen size: more than 4 cm over its body range = close; otherwise
garment circumference - body (tops chest: <8 close, <16 regular, <25 relaxed, else oversized; bottoms hips: <6, <14,
<24); without garment numbers, steps from the recommended size. Length: tops vs 0.39 x height (±5 cm), pants vs
inseam - 4 cm (≤ -10 cropped, ≤ -4 ankle, ≤ +5 full, else long). Both go into the prompt.
The pick (`pickSize`) moves the chart size by the shopper's preference: Regular = the chart size (default, so the
documented sizes hold); Relaxed = size up until the garment reads relaxed (≤ 2 sizes; +1 without garment numbers);
Close = one size down only if the body is ≤ 2 cm over that size's range and its garment chest still clears the body.
A reference garment (top chest / pants hips laid flat, ×2 = circumference; optional length / inseam) beats the
preference: the size whose garment chest (+0.5 × length diff) or hips (+0.3 × inseam diff) is closest. Never applied
when no size covers the body. Comparison size (`sizePair`): a hand-picked size vs the pick; the pick vs the chart size
when they differ, else the next size up (or down at the top). Profile keys (localStorage `fitroom.profile.v1`):
fitTop, fitBottom, refTopChestFlatCm, refTopLengthCm, refBottomHipsFlatCm, refBottomInseamCm.
Honesty rules (Phase 2, 2026-11-10): (1) Borderline: when the deciding measurement (tops chest, pants waist) is an
estimate and the pick changes within +-1 SD of it (3.2 / 4.4 cm, the ANSUR residuals), the advice says "Between S and M:
your chest is estimated. Likely an S; measure your chest to be sure" (more than three sizes: "Anywhere from 28" waist to
32" waist"), compares with the other likely size, and links to the field (`borderline` on SizeAdvice; 78% of tops and
84% of pants for height + weight only). Never for typed measurements or a measured garment. (2) Stretch: a garment
smaller than a body inside the size's own range is "stretches 2 cm / snug by design", "N cm tight" only when the body is
over the range. (3) A measured garment more than 10 cm beyond every size of the item is ignored for the pick (measured
all the way round instead of flat), and the Fit section says so for > 50 cm of room. (4) Range hints round inward so
every value they offer is accepted. (5) Colourways sharing a name show UNIQLO's code: "Blue (67)".
Women's sizing (M2, 2026-12-06): Profile `sizing: "men" | "women"` (localStorage, default men; "Size me as" in
Measurements), carried to sizing as SizingBody.sizing. Women's blanks come from regressions fitted on ANSUR II's 1,986
women (profile.ts ESTIMATE.women; residual SD chest 4.3, waist 4.9, hips 3.0, inseam 2.3 cm), and the borderline rule
uses those SDs (`estimateSd`). The UI says Bust (fullest part) and Waist (narrowest part), the fit card "Bust room" and
"±4 cm", the borderline advice "your bust is estimated" (the plugin the same, its size chart "Natural waist"). The sizing follows the person, not the item: a man may pick a women's tee and the other way round.
Garment-only sizes (Brandy Melville: one size measured on the garment, no body chart): the largest body a size fits is
`garmentFitsUpTo` = garment x (1 + give) when the description says it stretches (chest/waist 20%, hips 12%), a knit
(jersey, rib, cashmere) x (1 + 12% chest, 10% waist, 8% hips), a woven garment minus the room a body needs (chest 6,
waist 1, hips 4 cm); pants are judged on waist and hips. One size: "One size (XS/S), made to stretch: it fits you." or
"Runs small for you: one size (XS/S), 72 cm round the bust (stretches to about 80.5 cm); your bust is about 88 cm." The
give is an assumption from typical knit stretch, not measured (docs/any-brand-roadmap.md M6). A knit or stretch piece is
also judged by its size label (M3, `labelFitsUpTo`): the largest bust (waist, hips) of that letter on a standard women's
or men's chart (LETTER_BODY_CM), accepted up to 30% past the garment (MAX_LABEL_STRETCH); "XS/S" reads as S, "One Size"
as nothing; garment-only tops skip the waist rule. Hemlines (M3, `hemline`): a dress from 0.83 x stature (the neck), a
skirt from 0.615 x stature (the waist), shorts as inseam - garment inseam, against the knee at 0.285, mid-calf 0.17 and
ankle 0.045 x stature; a size without its own length is graded 1.25 cm a size from the nearest measured one (shorts keep
the inseam), and the fit card says "about". Brand sweep (npm run
eval): the saved Banana Republic and Brandy pages x 100 women and 100 men sampled from ANSUR II (web/src/eval/
ansurSample.json, brandSweep.ts): how often height + weight alone give the size the measured bust (pants: waist, hips)
gives. Truth leaves ANSUR's waist out of tops: it is taken at the navel, the charts' "natural waist" at the narrowest.

## Pitfalls (learned so far)
| Symptom | Cause | Fix |
|---|---|---|
| "Photos are paused: … no image credit" (was "could not make this image") | OpenAI org has 0 TPM for gpt-image (429 "Limit 0"): Free tier / no prepaid credit | add credit on platform.openai.com (Tier 1+), verify the org; `vercel logs` shows the full upstream error |
| vercel dev: "Photoreal is not configured" | this CLI's `vercel dev` does not load .env.local into functions | `set -a; . ./.env.local; set +a; vercel dev --listen 3100` |
| UNIQLO sizeChartUrl returns S3 AccessDenied | those HTML pages are not public | use the size-charts API (see UNIQLO data) |
| Sweatshirts/hoodies mapped to tees | "Sweatshirts" contains "tshirt"; class "T-Shirts, Sweats & Fleece" | word-boundary patterns; judge hoods on the name |
| Vercel build looks for web/web/package.json ("Vercel – web" check red on every push) | a second Vercel project "web" had Root Directory = web while the install cmd already cds into web; deleted 2026-11-09 | one project only ("fitroom", Root Directory = repo root); deploy from the repo root (`vercel --prod`) |
| `rib_knit` reached the prompt as "ribknit" | the text cleaner stripped `_` before it was turned into a space | replace `_` first, then clean (api/_lib/look.ts parsePieces) |
| Parallel angles under-count the visitor's looks | each response sets the cookie to the count it read + 1 | one look = the front shot; the angles ride on the signed look token and never touch the cookie |
| App freezes / "getSnapshot should be cached" | a zustand selector returned a new object every render | select slices, derive with useMemo (look/useLookInput.ts) |
| Imperial value drifts on blur (178 cm -> 177.8) | re-committing a rounded display value | commit only when the typed text differs from the stored value (MeasureSection NumberBox) |
| A paid front whose angles then hit "a lot of photos today" | the cap check only made room for 1 photo | a new look needs room for all 4 (rateLimit.check) |
| Shoot Again wiped 4 paid photos when the new front failed | the look was reset before the front succeeded | restore the earlier look with a notice (look/shoot.ts) |
| Shots "look nothing like me" (generic, younger, smoother face) | the front photo was sent at 1024 px (face ~60 px wide), no frontal close-up, and the prompt composed a new "clothing model" shot instead of editing the photo | front shot edits the front photo (FRONT_EDIT), front sent at 1536 px, KEEP_IDENTITY in every view, landscape-photo warning; verify on the live URL with a well-lit upright front photo |
| Generated shots still didn't look like the shopper after the likeness fixes | a general image model redraws the whole person | free try-on engine: repaint only the clothes in their own photo (Photo engines) |
| "Space metadata could not be loaded" from @gradio/client | `Client.connect("owner/name")` asks huggingface.co first (rate limits, blocked hosts) | connect by the Space URL (tryon/space.ts SPACE_URL) |
| Node scripts can't reach the Space or Hugging Face from a cloud session | Node's fetch ignores HTTPS_PROXY | `NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt node ...`; Playwright: `proxy: { server: HTTPS_PROXY, bypass: 'localhost' }` |
| Try-on copied the product photo's undershirt / tuck / jacket | the catalogue photo is worn by a model with styling | garment-only goods_* shot when it exists (tryon/garment.ts) |
| Knit, waffle, denim come out smooth or wrong | the model works at 576x864 (12 px patches): a full-length photo left the chest ~150 px wide; the bottoms pass redrew the top from a 486 px lossy WebP | crop to the part being dressed + crop the garment photo (tryon/frame.ts); each pass starts from the full-resolution composite (tryon/pass.ts) |
| Try-on tests from a cloud session stop with "exceeded your ZeroGPU runs limit" | the session's IP has the anonymous ZeroGPU allowance (~9 passes at 30 steps on 2026-11-14) | test compositing with saved Space results and a fake runner (`makeTryOnLook(run)`); run the Space again the next day |
| Only ~3 try-ons a day while testing | Hugging Face's ZeroGPU allowance per network, on every Space | our own server: tryon-server/ + VITE_TRYON_URL (needs a GPU: a PC's, a Mac's, or Kaggle's free one) |
| Try-on trousers stop mid-shin with a plaid turn-up | shape leakage: FASHN copies the rolled cuffs of the trousers in the photo (length alone did not leak: full length even over shorts, N9) | photo tip (cuffs down, full length); trousers can't be hem-locked (the turn-up is invented fabric) |
| Hands beside the hem look stretched (hem up) or squashed (hem down) after the hem lock | the remap's band took its columns from every garment-coloured pixel in reach, and stray ones beside the arms put both hands inside it | the garment's own run through the centre, a 1% fade, and a stop at each wrist (hemLock.ts measureHem, handLimits) |
| A strip at one side of the top stays behind when the hem moves (a step in the hem) | the band's columns came from one colour +-40 for the whole garment; a top lit from one side falls partly outside it | the band's ends follow the fabric pixel to pixel (hemLock.ts sameFabric) |
| Top comes out ~3 cm shorter once trousers are added, and the hem lock is ~3 cm off | the trousers pass redraws the top's hem inside its crop; the top's shadow on light trousers then read as the hem | the trousers pass keeps the top (keepTop.ts); the hem is read only on the top-only photo, `redrawn` = as drawn (hemLock.ts sameHem) |
| Hem lock off by the gap between the shopper's own top and the new one (dark top, dark trousers in the photo) | the reading is the lower edge of what changed in the top's colour: over trousers of that colour it is where their own top ended | no hem is read when what lies under it is the garment's own colour (hemLock.ts measureHem) |
| Sleeve ends 1-2 cm off and slanted when the hem also moves | the hem's remap started above the sleeve ends and moved their inner halves | sleeves first, then the hem from under the sleeve ends (hemLock.ts applyTopLock) |
| A pale grey band along each lengthened sleeve's outer edge (a dark ghost of the old edge when shorter) | the band's fade into the photo started inside the sleeve, and the edge was read where the top's one colour stopped (a sleeve lit from the side) | fade only past the edge; the edge followed down the fabric (sleeveLock.ts sleeveEdge) |
| UNIQLO model photos read one size off (size data says L, the photo prints "Size:M") | `images.main[].model` size codes are Japan's, one step off the US names (Japan's chart for the code = the US chart of the size below) | map codes through Japan's chart by measurements (research/accuracy/width/jp_charts.mts) |
| Width lock widened a seated, tucked tee at its lower corners | the tucked edge over the trousers slants: it read as a side | edges flatter than 45 degrees are dropped (widthLock.ts MAX_SLOPE); the fixture is now `hidden` |
| One image generation on another Space, then the try-on refused ("exceeded your ZeroGPU runs limit") | ZeroGPU charged about the GPU time a Space asks for (FLUX.1-schnell asks 70 s, ran 5 s), not what it used; the anonymous allowance is ~2 min per network | spend the network's allowance only on try-on passes; research photos from elsewhere, or after the passes that matter |
| Width lock squeezed what closed a side's gap for a row (review, before shipping) | a hidden row inside a run took its gap end from its neighbours (interpolated, smoothed), past the arm | each row keeps its own gap end, none when hidden; moves are eroded over the smoothing window (widthLock.ts ownGaps) |
| A lit sleeve or a lit side of a coloured top read short, no sleeve set (16-try-on panel, server) | the garment was its one colour +-40, and light from one side takes fabric outside it | garmentParts grows the mask along the fabric (hemLock.ts growFabric: followFabric, hue, colour + white for coloured tops) |
| Finished tee 2.8 cm shorter than the top pass drew it, hem lock `redrawn` (server, two passes) | keepTop's walk down each column stopped at a lighter hem band the model drew; the trousers pass then removed it | keepTop also keeps the pixels grown along the fabric (garmentParts `grown`) |
| A step bitten out of a navy tee just above its hem once trousers are added | the shopper's own tee had a dark print the new tee matched: unchanged pixels, so keepTop's columns stopped there | above the hem as read, the walk follows the fabric changed or not (keepTop.ts) |
| Pink-white legs and feet after a dark top over denim shorts | priming took the thigh strips' mixed denim and skin for dark trousers, lifted the legs, and kept the lifted skin as "skin" | no priming over bare legs, skin never lifted, pixels the model left alone given back (prime.ts) |
| Dark top over dark trousers: `no hem`; primed, still none at first | the hem was read against the shopper's photo, where the model's dark shadow under the tee on grey trousers counted as unchanged | read the primed pass against the primed photo (done.topBefore), never the original |
| Bare legs under a new skirt or shorts redrawn pale over the shopper's darker skin, their own ankles left below (a "sock" line) | the model repaints skin; the strict skin box stops at luma 40 and the same-place rule at a difference of 48 | the shopper's tone from the landmarks; their own skin kept near the limbs by hue, saturation and smoothness; invented skin recoloured (composite.ts ownSkin, limbMask, toneGains) |
| Dark top over their own dark top and dark trousers: trousers drawn 8-9 cm up over the new tee, `no hem` | the tee barely changed the dark pixels under it, so the hem read mid-torso (or not at all) and keepTop kept nothing; priming had missed black trousers 72 from the catalog's black | read the garment's colour on unchanged pixels too, priming by hue, keepTop down to the hem (hemLock.ts measureHem, darkOnDark, ownEdge; keepTop.ts; prime.ts sameDarkHue) |
| Desktop page scrolls past the app into blank space once a fit table shows | `.sr-only` captions (position: absolute) in the scroll panes had the page as containing block, so the panes didn't clip them | `position: relative` on .rail and .lookbook-pane; `npm run verify` checks the page doesn't scroll at 1440 px |
| Try-on photo cropped (feet cut off) | frames were fixed at 2:3, results are the shopper's 9:16 | finished frames take the photo's own shape (.frame-done) |
| Brandy Melville oversized sweatshirt or sweater: "Runs small for you: one size, 63 cm round the bust" | a bust of 60 cm or more was read as all the way round; Brandy measures those flat too | flat when under 60 cm or narrower than the garment is long (brands/shopify.ts parseMeasurements) |
| Banana Republic tee tried on with invented tattoos and a jacket the model wore | the colour's first photo (P01) is a model shot, and the model copies its styling and skin | try the colour's other photos (`alts`) for one with no person in it (tryon/garment.ts garmentOnlyAlt); deep skin counts as a person too |
| A Banana Republic colour link (pid 811427012) "not found" | that colour's id starts with another style's digits (the page is style 811426) | take the page's own style id when the asked one isn't on it (brands/gapinc.ts) |
| A Gap Inc. link to one colour opens in another (and "View on" links to it) | imports were cached per style, with the first requester's colour first | cached per link (brands/importProduct.ts cacheKey) |
| ChatGPT plugin sized a women's UNIQLO item with men's estimates | M2 let women's items load everywhere; only names were checked for "women's" | the plugin sizes by `sizing` (men / women), and when the shopper doesn't say, by the item's line (mcp/sizing.ts sizingFor; refused for a while before the plugin had women's sizing) |
| UNIQLO API: HTTP/2 INTERNAL_ERROR / timeouts from a cloud session | UNIQLO blocks those IPs (it answers Vercel and home connections) | run `npm run catalog` locally |
| Banana Republic link: "That Banana Republic page has no product FitRoom can read." (curl reads it fine) | Gap Inc. answers a request that doesn't ask for HTML with a cookie and a 302 to itself; fetch follows it without the cookie and lands on /CookieFailure.do | ask for `text/html` and carry the cookies through same-host redirects (brands/importProduct.ts getPage) |
| /uniqlo/ and /brand-img/ images 500 in `npm run dev` from a cloud session | vite's dev proxy doesn't use HTTPS_PROXY (Vercel's rewrites are unaffected) | in Playwright, `page.route` those paths and `route.fetch` the upstream (the browser goes through the proxy) |
| Every deploy uploads 57 MB of unused 3D assets | web/public is copied into dist | .vercelignore excludes web/public/{hdri,models,garments} |
| /api/mcp FUNCTION_INVOCATION_FAILED, ERR_REQUIRE_ESM for web/src/... | Vercel compiles api/ as CommonJS, web/ as ESM (web/package.json "type": "module") | code a function needs lives in api/_lib (web imports it via @api); never import web/src from api/ |
| Try-on photo missing from the widget in ChatGPT | ChatGPT's MCP Apps bridge can drop `_meta` from ui/notifications/tool-result (forum reports, 2026) | widget falls back to window.openai.toolResponseMetadata |
| Widget test page: SyntaxError "Invalid or unexpected token" | the widget's `</script>` ends the host page's inline script | escape `<` as \u003c when embedding HTML in a script |
| ChatGPT: "Couldn't open Find my size" / "Find my size timed out" | the card's Google Fonts `@import` blocked its script (and the MCP Apps handshake) until the font CSS arrived | fonts via a `<link>` the script adds |
| ChatGPT answers UNIQLO sizing from web search (routing 2/10) | the only sizing tool required height and weight; item questions had no tool | size_chart (no body needed) + descriptions that claim those questions |
| Card said "YOUR SIZE: M" over "You're an S" | `size` was the size asked about | `size` = recommended, `asked` labelled separately |
| ChatGPT routing probes skewed | ChatGPT memory carries earlier test answers into new chats | run probes in temporary chats / memory off |
| Legs pale under a dark brown skirt; the skirt's hem read at the ankles | the garment's colour was skin-like, so skin keeping went off; the model drew the legs brown | exclude the garment's colour from the skin masks, keep the photo under the hem, read a skin-coloured skirt between the legs (composite.ts dropGarment, photoBelow, centreHemRow) |
| Shorts or a dress with a sash read `no hem` | the walk down the leg stopped at the sash's gap | walk over gaps up to 9 cm (hemlineLock.ts WALK_GAP_CM) |
| Shortened shorts stretch the legs 19% | shortening always stretched the rows below | show the shopper's own bare legs in the rows given up (hemlineLock.ts revealHemline) |
| A shorts pass cropped the shopper's own sweater | keepTop only knew a top from FitRoom's top pass | find their own top by colour (keepTop.ts ownTopKeep) |
| Brandy "Midi" skirt locked to a mini | the description's length (32 cm) contradicted the name | `lengthMatchesName` drops it (fit/sizing.ts) |
| Flat pink or orange patch on the neck (and flecks along a sleeve) after a top pass | the invented-skin recolour (toneGains) ran on tops and clipped bright skin at 255 | recolour only for bottoms and one-pieces; scale a pixel down whole instead of clipping (composite.ts matchSkin) |
| Dress over bare legs: the model's redrawn bed and rug below the hem | the hem was read wherever changed dark pixels were, including background beside the legs | read the hem only inside the body and legs (composite.ts hemRowOf with limbMask) |
| Beige trousers come out salmon (real model only; the mock Space can't show it) | the leg recolour sampled and recoloured the new trousers as invented skin once skin keeping stayed on for skin-coloured garments | leave the garment's colour out of toneGains and matchSkin; no recolour at all under full-length trousers (`revealsLegs`; the model's beige is lighter than the catalog's and passed for skin on a real person); check bottoms with `verify --server` |
| A step in a long-sleeved top's hem beside the arm once trousers are added | keepTop left a hanging sleeve to the pass, and its column walk stopped at the background between a curved-in waist and the hip | keep hanging sleeves whole; above the hem, walk over gaps up to 5% of the torso (keepTop.ts sleeveEnd, WAIST_GAP) |
| Banana Republic black tee tried on with tattoos on the arms and chest | its only photo is worn by a deep-skinned model; the model took the dark arms for part of the black tee | paint that skin into the backdrop and send it as flat-lay, only for dark tops on deep skin (tryon/garment.ts unpeople); everywhere, it broke UNIQLO model shots (flat-lay = the whole photo is the garment) |
| Dark steps of the shopper's own waistband under a dark tee once trousers are added (primed look) | keepTop's columns reached rows the primed pass's restore had put back to the photo | keep only what the photo shown has from the primed pass (pass.ts `dropRestored`) |
| The new top's drawn hem follows how long the shopper's own top is (0.65 of it) | FASHN copies the length of the clothes in the photo (I1, N8) | set the own top to one neutral row before the top pass (tryon/presetHem.ts, N16) |
| Own top set to a "neutral" row that still moved with its length (sent rows 699-713) | the hip landmarks slide down as a longer tee covers the hips (6-8 px), and the row was hips + 0.12 torso | anchor the row on shoulders and ankles (0.47 of the span); hips only without ankles |
| Fingers stretched or doubled beside the hem after an own-top warp | the band stopped only at the wrist landmarks; curled fingers reach in towards the thighs | stop 2.5 cm from every hand landmark, `hands` when that leaves under 60% of the band (presetHem.ts handBand) |
| Test files in api/ deployed as functions (Hobby allows 12 per deployment) | Vercel makes every file in api/ a function | .vercelignore excludes api/**/*.test.ts |
| An Old Navy link loads another product, or none | the page holds several style maps (its own groups sibling styles under a `primary_style_id`); the asked style was only looked for as a map's first key, else the page's first map was taken | the map that holds the asked style or names it primary; in it, the asked style, else its group's primary (brands/gapinc.ts styleMapFor, styleIn) |
| Athleta bottoms sized 0-2 / 4-6 had no chart; women's 24 and 26 read as a 24" and 26" waist; Gap women's denim 23-35 unsized | the charts label columns with ranges ("0 - 2") or two names ("00/24"), and the inch-waist fallback took any two-digit size | a range or a pair names each size in it; the inch fallback only when every numeric size is 24 or more (brands/gapinc.ts labelKeys, soldByWaist) |
| Gap women's catalogue empty | every women's webProductType in the search API reads "petite ..." | tall / petite / maternity / plus judged on the name only (scripts/catalog/brands.ts listedShape) |
| Athleta "Legging" sized as pants; "Halter Top" not supported | the unsupported list said "leggings" only; tanks had no halter | `leggings?`, `halter tops?` (uniqlo.ts; Shopify type "Halter" too) |
| Brand cards in the plugin's widget blank for seconds, a grid of 8 about 25 MB | Gap Inc.'s product photos are 2-9 MB full-size images | the widget asks for `?imwidth=480` (widget.html photoAt); the server and try-on keep the full photo |
| Banana Republic "Ribbed Boatneck Top", "Elbow-Sleeve Polo" and a tunic loaded as shorts (4 of the women's shorts catalogue) | their names hold no garment word FitRoom knew, so the category (women's shorts) decided | a name that says only top, polo or tunic is a top unless the category names a top kind (uniqlo.ts `GENERIC_TOP`) |
| A paid product on our own try-on server would run NVIDIA-licensed weights (research or evaluation only) although FASHN v1.5 is Apache-2.0 | fashn_vton's pipeline loads FASHN's human parser (SegFormer-B4 fine-tuned from nvidia/mit-b4) and runs it on the person and the garment in every pass, segmentation_free or not | tryon-server/parser_free.py stands in for it (nothing where the parse is dropped, SAM 2.1 for model shots); `--parser fashn` only to evaluate; re-check a newer fashn-vton with research/accuracy/parser/check.py --inputs-only |

## Commands
    cd web && npm run dev          # frontend + /api (vite serves api/*.ts; reads OPENAI_API_KEY from ../.env.local)
    cd web && npm test && npm run typecheck && npm run build
    npm test && npm run typecheck  # api/ + scripts/ tests and types (root); api/mcp.test.ts = the plugin over MCP
    curl -s https://<host>/api/mcp # plugin self-description (tools, catalog size, widget bytes, try-on on/off)
    curl -s "https://<host>/api/mcp?stats=$MCP_STATS_TOKEN"   # plugin usage (needs Upstash for real numbers)
    vercel dev                     # Vercel's own dev server (needs .env.local loaded, see Pitfalls)
    vercel --prod                  # deploy from the REPO ROOT, never from web/
    vercel logs <deployment-url>   # function errors
    python tryon-server/server.py  # our own try-on server on :7860 (tryon-server/README.md); with VITE_TRYON_URL=
                                   # http://localhost:7860 in web/.env.local, `npm run dev` tries on with no daily limit
    npm run catalog                # rebuild web/public/catalog.json from UNIQLO (~20 s; --dry-run, --per-shape N)
    npm run catalog:brands         # rebuild web/public/catalogs/ (every brand + index.json; ~2 min, works from a cloud
                                   # session): --brand br,gap,on,at,brandy, --per-shape N (8), --concurrency N (2),
                                   # --dry-run, --index-only; a brand that doesn't answer is left as it was and the
                                   # command for a home connection is printed (exit 1)
    npm run icons                  # re-render the home-screen icons from web/public/favicon.svg (needs Playwright)
    scripts/cloud-setup.sh         # not run here: the claude.ai/code environment's Setup script (paste it there; Playwright's
                                   # Chromium + WebKit and their libraries, TLC; npm ci is the SessionStart hook's). Allowed
                                   # domains: cdn.playwright.dev, playwright.download.prss.microsoft.com (+ package managers)
    npm run model-sizes            # UNIQLO's model captions per catalog item -> research/accuracy/data (home connection)
    cd web && npm run dev          # then /eval.html: try-on eval (dev only) on your photos, scored by src/eval/metrics.ts
    cd web && npm run verify       # E2E in real browsers (1440 px Chromium, iPhone 13 WebKit, Pixel 7 Chromium), each with
                                   # every fixture (e2e/lib/fixtures.mjs: seated, standing and dark (standing in charcoal
                                   # trousers: a primed top pass), whose captions must say "hem and sleeves at size M" (since the shoulder lock: "hem, sleeves and width at size M");
                                   # `--fixtures`, runs named <device>-standing-NN-...): photo
                                   # (its pose tips: "Stand up" seated, "Hold your arms a hand's width away" standing),
                                   # 178 cm / 72 kg, black Crew Neck T + beige Ultra Stretch Pants, try-on, Download, axe,
                                   # then (standing, mock) a pasted dress link (e2e/fixtures/dress-item.json, a drawn
                                   # stand-in): the dress is the whole outfit, one one-pieces pass, no size caption, then a pasted Banana Republic
                                   # tee with no length (e2e/fixtures/br-tee-item.json): "hem as drawn: Banana Republic gives no length",
                                   # console errors; the Space mocked (e2e/lib/space-mock.mjs, gradio protocol recorded
                                   # 2026-12-04) and no network: Google Fonts and drawn stand-ins for UNIQLO's product
                                   # photos (e2e/lib/stand-ins.mjs; never UNIQLO's own, the repo is public) from
                                   # e2e/fixtures/network/, anything else outside localhost refused and failed
                                   # (e2e/lib/network-fixtures.mjs; `-- --record-network` saves them again); then the
                                   # rack journey (e2e/lib/rack.mjs; a second vite with VITE_RACK=1 and a mocked own server,
                                   # runs <device>-rack-NN-...; `--journeys shopper|rack`): choose a brand, add three
                                   # pieces, try on, results one by one in rack order, open a piece (its caption names
                                   # what the locks set: "Hem, sleeves and width at M", as today's flow), keep one, out of
                                   # try-ons (billing mocked, e2e/lib/billing-mock.mjs: 8 free, "Uses 3 of your 8 free
                                   # try-ons", one charge a piece and none given back, then a refused charge (its 402 the
                                   # one expected failed request) stops the line: "No try-ons left", "20 for $4.99", no
                                   # "Didn't work"); gated: taps
                                   # to the first photo <= the design's 9, first result <= 10 s (mocked), at most one pass
                                   # at once, a way forward on every screen, words per screen <= the design's + 10%
                                   # (e2e/lib/words.mjs; the design's numbers in e2e/fixtures/rack-design.json, measured on
                                   # docs/design/rack/ by `node e2e/rack-design.mjs`); steps not in RACK_REQUIRED
                                   # (e2e/lib/rack-journey.mjs) are reported "pending", never passed; evidence
                                   # (screenshots, downloads, report.json) in web/evidence/<time>/
    VITE_TRYON_URL=<server> node web/e2e/verify.mjs --server --devices desktop   # (from web/) the same path with the real
                                   # model on our own try-on server (tryon-server/): no Space, no allowance; fonts and
                                   # drawn product photos still from the fixtures, the server's address kept out of
                                   # the evidence; fine in a cloud session (the browser goes through HTTPS_PROXY)
    cd web && npm run verify:live  # the same, the first device with the seated photo on the real Space (2 of the
                                   # network's ~3 free passes a day); never in a cloud session (Rules for every change)
    npm run eval                   # (repo root, ~10 s) vitest web + api/scripts/evals, the sizing sweep (shipped pickSize /
                                   # sizeAdvice / fitCard, 34 items x the audit's 100 bodies) and metrics.ts on verify's
                                   # fixtures (seated; standing: identity, colour, hem and sleeves locked at 2 sizes),
                                   # vs evals/baseline.json: a table; exit 1 if a gated metric is worse. The
                                   # width lock on a drawn standing photo (web/src/eval/widthScene.ts) is gated (side
                                   # error, stray pixels), and the own-top preset on the standing photo warped to 4 lengths
                                   # (web/src/eval/presetScene.ts: set, read error, spread). Capabilities are recorded and never fail: size up looks
                                   # roomier (seated; drawn photo; real standing try-on), the width lock setting the
                                   # standing try-on's sides (of 2 sizes). How often a 1-SD error in the estimate changes the size
                                   # is shown as information, no target (only a measurement lowers it; "Between S and M" is gated). Evidence in evals/evidence/<time>/. `-- --update-baseline` rewrites the baseline,
                                   # only for a change that is meant: refused while a failure count isn't 0 or a gate is
                                   # worse, unless named (`--accept-worse <id>,<id>`)
    cd web && VITE_TRYON_URL=<server> npm run truth -- --collect   # ground truth (docs/ground-truth.md): real photos of
                                   # a person in two sizes, in a private folder (../fitroom-truth or FITROOM_TRUTH, never
                                   # the repo); try-ons only on our own server; then `npm run eval` scores it per brand
                                   # (size right, hem, size-step errors) against fitroom-truth/baseline.json; no folder
                                   # (a cloud session) = "Ground truth: none", nothing gated
    npm run no-comments            # (repo root, ~2 s) every code comment in the repo; `-- --fix` removes them
    npm run formal                 # (repo root, ~1 min, Java 11+) TLA+ model checks (TLC, pinned, downloaded once,
                                   # formal/tlc.sh): the try-on run (formal/tryon/: every order of photo changes, Cancel and
                                   # retries against each await of a run; a replaced photo is never sent or shown, a
                                   # charged look made a photo) and the rack's queue (formal/rack/: Stop, Resume, Next,
                                   # Retry, Remove, a hidden tab, photo changes against each run's charge, pass and settle;
                                   # one try-on at a time, a cancelled one never "Didn't work", no result of an old
                                   # photo, no stall). When to run it and how to keep the models in step:
                                   # .claude/skills/verify-tryon-run/SKILL.md

Feature map: docs/feature-map.md (2026-12-05) lists every shopper-facing feature: how to reach it (route and clicks), how
to control it (selectors, flags, fixtures, storage keys) and its traps, each checked against the running app. Update the
entry in the same change as the feature (verify-fitroom skill).
Quality: docs/quality-audit.md (2026-11-10) has the test results, open findings by priority and the phased plan with
measurable gates; web/src/fit/sizing.population.test.ts holds the sizing invariants over 3,400 body x item cases, and
`npm run eval` tracks them with the rest as numbers (evals/metrics.mjs: what is measured and which way is better;
web/src/eval/sizingSweep.ts, photoEval.ts in a browser page via web/e2e/eval.mjs, roomier.ts). Three fixtures
(web/e2e/lib/fixtures.mjs; the eval scores seated and standing; dark, the standing person in charcoal trousers with a
top pass on its primed photo from our server, is verify's). The seated photo's own tee is tucked and sat with the arms over its sides, so the hem and
width locks leave it as drawn at every size and "size up looks roomier" reads 0 on it; its trousers are already beige,
so the bottoms' colour dE reads folds (shown, not compared). The standing one (2026-12-05, docs/accuracy-research.md
N6): a generated person (FLUX.1-schnell), and the app's own top pass on the real Space (standing_pass.mjs): hem moved
1.6 cm at M and 4.6 cm at L, sleeves too, but the width lock reads `hidden` (arms close to the body), so roomier is 0.14
(from the hem alone); the drawn standing photo still measures the width lock itself (1.27 of the chart's gain).
Accuracy: docs/accuracy-research.md (2026-12-01) tests the "physics decides the shape" design stage by stage against
real data (BodyM: 2,505 people with scan measurements; the shipped sizing code; the Space): size right from height +
weight 63% tops / 46% pants, 81% / 76% with one tape measurement; photo silhouettes not shipped (clothing-sensitive,
CC BY-NC data); chart-predicted hem +-2 cm absolute, exact between sizes; next steps N1-N5 with gates. Tools in
research/accuracy/ (not deployed).
Distribution: docs/chatgpt-plugin.md (2026-11-11) covers FitRoom as a ChatGPT plugin: the rules (no selling credits or
upsells inside ChatGPT), ChatGPT's own Try On, and a phased plan that leads with size and fit; the endpoint itself is
/api/mcp (Contracts, "ChatGPT plugin"), live since 2026-11-11; first tried inside ChatGPT the same day
(docs/plugin-kit/test-run-2026-11-11.md). docs/plugin-kit/ has
the listing (copy, logo, screenshots, test cases with real expected answers, submission steps); docs/launch-kit.md the
distribution plan and drafts.

## Conventions
- Small commits with clear messages; pull before committing. Run `npm run build` before every deploy.
- A contract change = edit CLAUDE.md in the same commit and say so.
- Never commit .env*, .venv, node_modules, assets/, or user photos. Never print API keys.
- UNIQLO content is used for a non-commercial demo; link back to uniqlo.com on every item.

## Legacy: 3D pipeline (unused by the app since 2026-11-09)
The web app no longer loads any of this; it is kept until the photo flow is proven on the live URL, then can be
deleted (pipeline/, web/public/models, web/public/garments, web/public/hdri; .vercelignore already keeps the last
three out of deploys). The 3D viewer code lives in git history
(before the photo pivot commit). web/src/body/profile.ts copies the ANSUR `estimate` block from fit_model.json.
Fitted morph weights for the default body (lod1 mannequin): body_0 -1.62, body_1 -1.28, body_2 0.74, body_3 0.16,
body_4 0.12, body_5 -0.18. body_1 positive adds a bust (female direction); keep it ≤ 0 for men.

**Body GLB** web/public/models/body.glb: one SkinnedMesh (MHR lod1, ~18k verts), MHR skeleton (root, c_spine0..3,
c_neck, l_/r_upleg, l_/r_lowleg, l_/r_uparm, l_/r_lowarm ...), metres, Y-up, A-pose. Morph targets body_0..body_5
= MHR shape_0..5. Store mannequin: no texture (the viewer colours it), smooth scalp, no nipples. COLOR_0 =
(0, AO, 0): baked self-occlusion in the Relaxed clip (1 = open, raw linear); it is not paint.
Clips relaxed / pocket / walk stand the feet 1.8 cm up (poses.SOLE_LIFT) so shoes.glb's soles touch y = 0.
Relaxed = mannequin stance, arms a little away from the waist, palms toward the thighs.
body_measure.json: tape measurements + jacobian at the default weights.

**Garment GLB** web/public/garments/<shape>.glb, shape = tee | sweater | pants | shoes: one SkinnedMesh skinned to
the SAME bone names, same rest pose, morph targets body_0..body_5 (each vertex follows the body point it was cut
from). Clothes add fit_tight / fit_loose: at weight 1 = -/+3 cm of garment circumference ease (a size down / up;
partial weights interpolate), plus fit_boxy (tee) and fit_barrel (pants) set per item by fits.json. Material
"fabric", white base (the viewer tints). shoes.glb: material "shoe", body morphs only, always worn. Clothes are
single-sided cloth with turned-back hems: render DoubleSide. UVs in metres (u around the body/limb, v along it).
COLOR_0 = (rib mask, AO, 0): .r = 1 on crew collars and sweater cuffs/hem band (rib normal map), .g = baked
ambient occlusion by the body + the garment itself in Relaxed (1 = open, raw linear). Not a tint.
All GLBs are meshopt-compressed (EXT_meshopt_compression, drei's useGLTF decodes it); POSITION and TEXCOORD stay
float32, so raw attribute values are metres / UV metres. Rebind by bone name:

    const bones = garment.skeleton.bones.map(b => avatarBonesByName.get(b.name)!);
    garment.bind(new THREE.Skeleton(bones, garment.skeleton.boneInverses), garment.bindMatrix);
    avatarArmature.add(garment);

**fit_model.json** (web/public/models/): maps {heightCm, weightKg, chestCm?, waistCm?, hipsCm?, inseamCm?} ->
{body_0..body_5, scale}. Least-squares model fitted offline on 200 ANSUR II men by tape-measuring the mesh
(pipeline/fit_model.py). The browser evaluates it, no server round trip (`how_to` in the file says the same):
1. A blank measurement n = estimate[nCm].intercept + heightCm * estimate[nCm].heightCm + weightKg * .weightKg.
2. x_n = cm * ref_height_cm / heightCm for n in chest, waist, hips, inseam.
3. body_i = clamp(weights.intercept[i] + sum_n (weights.coef[nCm][i] * x_n + weights.quad[nCm][i] *
   ((x_n - quad_center) / quad_scale)^2), weights.min[i], weights.max[i]).
4. scale = heightCm / (height.intercept_cm + sum_i height.per_weight_cm[i] * body_i); use it instead of
   heightCm / 178. Held-out check (`validation`): chest/waist/hips mean 0.2-0.4 cm, max 1.4 cm; inseam mean 3 cm
   (one uniform scale can't change leg proportion).

### Pitfalls (3D)
| Symptom | Cause | Fix |
|---|---|---|
| import bmesh fails | bpy-as-module must load first | import bpy before bmesh |
| Wrong sizes / remesh OOM | rigged meshes in cm under a scaled armature | unparent copies, keep world matrix, transform_apply -> metres |
| Sleeves don't follow arms | removing vertex groups one by one renumbers the rest | collect used NAMES first, remove by name |
| Limb weights wrong | several weight transfers mixed with ADD | one Data Transfer from a single source |
| Spikes on garments | solidify use_even_offset divides by fold angle | use_even_offset=False, thickness_clamp=1.0, drop faces with edges > 4x median |
| Body pokes through cloth | smoothing shrinks fabric over hips/chest | anti-clip: BVH nearest body point, push verts closer than the gap back out |
| Holes at hips | x cutoff meant for hands also cuts thighs | pants: select by height; exclude verts with high arm skin weight |
| Garment invisible/offset in three.js | added to scene root | add to the avatar SkinnedMesh's parent |
| neutral_bone in GLB | verts with zero weights | check every vertex has a weight before export |
| Morph targets lost on export | modifiers applied after shape keys | bake geometry first, add shape keys last, export_morph=True |
| Men's avatars have a bust | body_1 positive is the female direction | lock body_1 ≤ 0 for male bodies |
| Clothes look painted on | inflate offset too small, no drape | real ease per garment + longer cloth relax with gravity |
| Hem rides up 5-8 cm in the cloth sim | pattern cut in the A-pose has a sleeve cap sized for raised arms; lowering them hauls the shirt up | drape with arms 65% lowered (poses.DRAPE); skinning covers the rest |
| Crease line / crumples in the sim | isotropic slack (negative shrink) buckles sideways; skinned-into-pose rest shapes pinch | no slack; skinned garment + animated rest -> pose; excess via hem flare |
| Neckline far too wide, notches at its corners | neck width sliced at c_neck caught the trapezius; head-clear plane cut the collar | neck slice at 72% c_neck -> c_head; HEAD_CLEAR 0.07 |
| Top pushed above the pants | pants as a cloth collider: the top starts inside its margin, the rim pushes it up | drape tops on the body only; clear the pants after (rest + every pose) |
| Pants show through a top at the waistband | turned-back strips face the body; as a collider they flip the inside test | layer over the outer shell only (GarmentMesh.outer) |
| Ragged turned hems | a straight offset strip cuts across wavy fabric | strip rows follow the outer fabric (nearest vertex - normal x thickness) |
| Turntable renders all frontal | glTF import leaves objects in quaternion rotation mode | rotation_mode = "XYZ" before rotation_euler |
| Blender can't import body.glb | web GLBs are meshopt-compressed | later steps read assets/build/body.glb (body.py keeps an uncompressed copy) |
| gltfpack drops UVs / custom attributes | it strips unused and `_*` attributes | -kv; rib mask lives in COLOR_0 |
| Garments "full of holes" when welded | turned-back strip rows snapped to the nearest vertex stack on one spot (zero-area faces) | project strip rows onto the fabric surface; drop degenerate faces; glb_tools.mesh_report |
| Shirt side panels torn by the forearms | arms skinned into the shirt after the drape | Relaxed with arms off the waist; forearms push side fabric inward (below the chest only) |
| Shoulders shredded after a collision pass | sleeve verts vs torso faces / torso fabric vs deltoid read as "inside" | sleeves collide with arm faces only; inward push only for forearms/hands below the chest |
| Pants legs crumpled to capri length | clearance vs the shoes tested every vertex: a thigh 40 cm up read as "behind" a collar face and was thrown onto the shoe | test only verts within 3 cm of a lower garment (UNDER_REACH) |
| Texture squashed in one strip of triangles | cylindrical UV angle wraps from +pi to -pi inside a triangle | per-corner UVs, shift the wrapped corners one circumference |

### Garment recipe (per shape; pipeline/garments.py, order shoes -> pants -> tops)
1. Body = MHR lod1 mannequin, voxel-remeshed to even ~1 cm cloth edges. Each garment vertex keeps its origin on
   the body: skin weights and body_0..5 deltas are interpolated from it.
2. Cut by skeleton landmarks: tee hem hips-0.02 m, sleeves to mid upper arm; sweater hem hips-0.035 m, sleeves to
   the wrist; crew neck = ellipse at the neck base; pants waist hips+0.06 m, hem draped 4 mm above the shoe
   collar line, then dropped 1.2 cm over it after the drape (draping it overlapped catches the hem on the shoes).
3. Ease along normals (tee 8 mm, sweater 15 mm, pants 12 mm; 4-6 mm over the shoulders) + the fit's silhouette
   (chest ease, hem flare, sleeve flare, leg taper / barrel) -> smooth -> anti-clip.
4. Gravity drape (cloth_sim.py): garment skinned (Armature before Cloth), skeleton animates from the A-pose into
   the Relaxed stance with arms 65% down while the cloth settles on the body (pants also on the shoes). Pins:
   collar/shoulders, waistband, cuffs; knit rib bands drawn in by per-vertex shrink. Back to rest by inverse LBS.
5. Relax hems -> anti-clip at rest and in every clip (sleeves vs arm, body vs torso/legs, hands tent fabric only
   when under it, forearms push side-panel fabric inward, tops clear the pants' outer shell by 4 mm) -> unfold
   folded faces -> fit_tight / fit_loose -> turned-back hem strips (projected onto the fabric) -> UVs split at the
   wrap, rib mask + baked AO (bake_ao.py) -> GLB (degenerate faces dropped, sharp folds) -> mesh check -> 4-angle
   renders in pipeline/renders/ -> compress_glb.mjs.

Commands (legacy):

    .venv/bin/python pipeline/body.py --fbx assets/mhr/assets/lod1.fbx --height 178 --out web/public/models/body.glb
    .venv/bin/python pipeline/garments.py --body assets/build/body.glb --out web/public/garments   # ~10 min + renders
    .venv/bin/python pipeline/fit_model.py --body assets/build/body.glb \
        --ansur assets/ansur/ANSUR_II_MALE_Public.csv --out web/public/models/fit_model.json   # data: openlab.psu.edu/ansur2
    (cd pipeline && npm ci) && node pipeline/compress_glb.mjs web/public/models/body.glb web/public/garments/*.glb
    .venv/bin/python -m pytest pipeline/tests   # pipeline unit tests
