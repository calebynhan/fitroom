# Any brand, any shopper: roadmap (2026-12-06)

**The goal.** Paste a product link from any favourite brand (UNIQLO, Banana Republic, Tommy Hilfiger, Brandy Melville,
men's or women's) and get (1) the size to buy and (2) photos of yourself wearing it in that size, as true as standing
in a fitting room.

**Where FitRoom is today.** UNIQLO men's tees, sweaters and pants only (34 items + pasted UNIQLO links). Size from
UNIQLO's garment charts against a men's body (ANSUR II estimates). One try-on photo of the shopper's own front photo
(FASHN VTON v1.5, 576x864, ~3 free passes a day on a Space we don't control), with the top's hem, short sleeves and
width moved to the size (calibrated on UNIQLO's model photos). Everything else about size lives in numbers.

## What the brands actually give us (checked 2026-12-06 from a cloud session)

| Brand | Platform | Product data | Size data | Reachable |
|---|---|---|---|---|
| UNIQLO | own commerce API | JSON API | **garment** chart per item and size + body ranges | Vercel and home only (refuses cloud IPs) |
| Banana Republic (also Gap, Old Navy, Athleta) | Gap Inc. Next.js | JSON-LD + the page's embedded style object (colours, images, sizes, merchandise hierarchy WOMENS/WOVEN DRESSES, fit and fabric bullets, `size_chart_id`) | **body** chart per category (bust, natural waist, hip per size; regular and petite), JSON at /Asset_Archive/AllBrands/sizeChart/v3/data/br/ | yes |
| Brandy Melville | Shopify | /products/<handle>.js (any Shopify store) | mostly **one size** ("XS/S"), with the **garment's** measurements in the description: "24.5" length, 15" bust" (flat) | yes |
| Tommy Hilfiger | Salesforce Commerce Cloud (PVH) | JSON-LD expected | body charts expected | 403 (bot protection) from the cloud session; untested from Vercel |
| Quince | Next.js, schema.org JSON-LD | ProductGroup with hasVariant Products (colour, size, image, offer per variant), BreadcrumbList with gender | none in the JSON-LD (the size guide is a separate widget); chinos are named "30X32" | yes |
| Nike | Next.js, schema.org JSON-LD | Product per colourway (`/t/<slug>/<style-colour>`): name, colour, image, offers, sizes, audience | none in the JSON-LD | yes |
| Everlane, J.Crew, Madewell, Abercrombie, Levi's, Lululemon, COS, H&M, Zara, Mango | various | | | 403 / bot challenge from the cloud session (2026-12-06); untested from Vercel |

Three kinds of size data, so the sizing core must take all three: a garment chart per size (UNIQLO), a body chart per
size (most brands), and one size with garment measurements (Brandy Melville and much of fast fashion).

## The stages, and what each needs

1. **Import any link.** Adapters per platform, not per brand: UNIQLO (have), Shopify (one adapter = thousands of
   stores), Gap Inc. (four brands, one chart system), Salesforce Commerce Cloud (Tommy, Calvin Klein; may need a home or
   residential fetch), and a schema.org JSON-LD fallback for the rest. Output one `ImportedProduct` (brand, gender,
   category text, fit text, fabric content, colours with photos, sizes, size data of any of the three kinds). Only
   allowlisted hosts are fetched (no SSRF); product photos through our proxy (brand CDNs send no CORS).
2. **Women's bodies.** Profile: gender, bust, waist, hips (plus the men's chest), ANSUR II female regressions for
   estimates from height and weight, women's numeric (00-20), petite and tall lines.
3. **Sizing on any size data.** Body charts: the existing range logic, bust for women's tops, bust/waist/hip for
   dresses, waist/hip for skirts. Garment-only (one size): fits / snug / loose from the garment against the body with a
   stretch allowance (elastane in the fabric content, "stretches" in the text). Garment numbers for body-chart brands:
   estimated from the body chart plus ease for the cut word (slim / regular / relaxed / oversized / trapeze), with the
   priors measured on UNIQLO, where we have both.
4. **More garment types in the photo.** FASHN takes tops, bottoms and one-pieces: add tanks, long-sleeve tops, shirts,
   polos, hoodies, shorts, skirts, dresses and jumpsuits. Locks skip new shapes honestly at first (the photo as
   drawn, the size in numbers), then: dress and skirt hem, trousers and shorts length, long sleeves. Outerwear is a
   third pass over the outfit.
5. **Size in the photo for every brand.** The locks' constants (where a hem lands for a chart length) come from UNIQLO's
   model photos with printed captions; repeat for each new garment type, and check that brand charts measure the same
   way (body length from the high shoulder point, flat or round).
6. **Photo quality.** 576x864 can't draw knit, rib or lace texture: a higher-resolution model (FASHN API
   tryon-v1.6 at 864x1296, or a newer open model on our own server), garment photos picked per brand (flat-lay or
   ghost mannequin over model shots), more than the front view.
7. **Capacity.** ~3 free passes a day can't carry the goal. Our own GPU in production (serverless GPU or an always-on
   instance) with a cost per look, or FASHN's paid API; then paid try-ons make sense.
8. **Ground truth.** The owner (and a few volunteers, men and women) photographed in two sizes of the same garment
   from several brands; size bought vs. how it fit. The eval gates each brand and garment type on it.
9. **Rules and upkeep.** Each brand's terms on using its product data and photos; "non-commercial demo" until settled;
   adapters break when sites change, so a nightly check per adapter on saved and live pages.

## Order of work

| Milestone | What ships | Done means |
|---|---|---|
| M1 Import | /api/product takes UNIQLO, Banana Republic (+ Gap, Old Navy, Athleta) and Shopify links; items of the supported shapes load with their size data; others get a clear "not supported yet" | parser tests on saved pages; a live link of each loads in the app (local build); verify + eval |
| M2 Women | profile gender + bust/hips, female estimates, women's charts and one-size garments sized | sizing tests on women's charts; the population test extended to women's bodies |
| M3 Garment types (done) | tanks, long-sleeve tops, shirts, shorts, skirts, dresses through the try-on (one-pieces in one pass) | verify fixtures per new type (drawn stand-ins); results checked on our server |
| M4 Size in the photo | dress/skirt hem, trousers length, long sleeves; calibration per type | eval: hem error per type on captioned model photos |
| M5 Capacity + resolution | own GPU in production, higher-resolution model | cost per look; texture score on knit and lace |
| M6 Ground truth | real two-size photos across brands | per-brand gates in `npm run eval` |

Started 2026-12-06 with M1.

**M1 done** (2026-12-06, calebynhan/fitroom PR 27). **M2 done** (2026-12-06): "Size me as Men's | Women's"; women's
ANSUR II regressions and residuals; one-size garments judged on the garment (stretch said, knit, woven); the fit card
says bust, and shows a measured waist; the population test runs over a women's grid as well (BR women's tee, Brandy
top and sweatpants, every UNIQLO item); `npm run eval` gains a brand sweep over 100 ANSUR II women and 100 men (height
+ weight alone vs the size their measured bust gives; women's estimates beat men's on women's pieces). Open: the
stretch give per fabric is assumed (M6 measures it).

**M3 done** (2026-12-06): tanks, shirts, dresses, shorts and skirts load from any supported brand (`kindOf`), size
(dresses by bust, waist and hips; skirts and shorts by waist and hips), and try on: a dress is one pass with category
`one-pieces` (framed head to feet) and replaces the bottoms; shorts and skirts are the bottoms pass. The fit card says
where a dress, skirt or shorts end on the body (`hemline`: upper thigh ... to the floor, from stature ratios and the
garment length; sizes without a measured length graded 1.25 cm a size, "about"). A knit or stretch one-size piece is
also judged by its size label against a standard chart (at most 30% stretch). The locks (hem, sleeves, width) and
priming run only on tees and sweaters until M4 calibrates the other shapes; their photos are shown as drawn, with no
size caption. Checked on our server (FASHN example photo, scratch only): the BR maxi dress, a Brandy tank + plaid
skirt and shirt + shorts; it found bare legs redrawn pale, fixed by keeping the shopper's own skin tone (CLAUDE.md,
Photo engines). `npm run verify` pastes a dress (drawn stand-in) and checks one one-pieces pass. Open: shorts and
skirts over trousers in a dark or khaki colour (keeping and recolouring trust hue near the shopper's tone; brown
trousers can pass).

**Plugin and JSON-LD fallback** (2026-12-06): the ChatGPT plugin's recommend_size, size_chart and try_on take the same
brand links as the website (importProduct, same allowlist), with the shopper's choice of men's or women's sizing
(`sizing`; omitted = the item's line), bust and natural-waist wording, one-size garments judged on the garment, and
M3's garment types (a dress tried on alone as one piece); the
parity test runs the plugin against the website's sizeAdvice / fitCard for 4 women and 3 men on every catalog item and
the saved brand pages (api/mcp.brands.test.ts). The schema.org JSON-LD fallback (api/_lib/brands/jsonld.ts) reads
allowlisted stores with no adapter of their own: name, price (sale price from a strikethrough or list price), colours
with photos, sizes, gender and category; a size chart only from SizeSpecification measurements (body ranges or garment
measurements). Quince and Nike, the two reachable JSON-LD stores, publish no size data in it, so FitRoom loads and tries
on their pieces and says plainly that it can't recommend a size. Parser tests on saved pages (two Quince men's, two
Quince women's, one Nike). Open: a store whose JSON-LD carries SizeSpecification measurements (the parser handles them,
tested on a synthetic page; none found yet), the stores that refuse cloud requests (try from Vercel), the live URL.

**M4: dress, skirt and shorts hems** (2026-12-06): the try-on photo of a front view shows a dress, skirt or shorts
ending where the size the shopper would buy ends on their body (web/src/tryon/hemlineLock.ts, hemShown.ts; caption
"dress hem at size S", or "at the ankle (size S reaches the floor)"). Where it ends: a dress from the shoulder landmarks
like a top's body length (EPS), a skirt from the waist (0.615 x stature, measured from the hip landmark at 0.476 x
stature, calibrated on the owner's four photos: 0.472-0.480), shorts from the floor (body inseam - garment inseam). The
scale is the geometric mean of the torso's (TAU) and the legs' (hip to ankle landmarks); a pose where they disagree
(outside 0.8-1.18: seated, foreshortened) is not locked. The hem the model drew is read along both legs (fabric =
changed and near the garment's colour or not skin, walking over gaps up to 9 cm: a sash or a fold). Longer: the
fabric is stretched down; shorter: where the shopper's own photo shows bare legs in the rows given up, those rows are
their photo (up to 15 cm, nothing stretched), else the legs below are stretched (up to 8 cm). Skips: no landmarks, pose,
no hem (also a dark hem over their own dark skirt), legs more than 3 cm uneven, hands at the hem, too far. Measured on
the server (FASHN example person3, 165 cm, size S; scratch only): BR mini dress -1.3 cm, denim mini +4.1, crochet maxi
+2.3, maxi at the ankle, BR 5" shorts -9.4 by reveal; sequin midi drawn 23 cm long, Brandy Dana and Rosalyn skirts drawn
13.6 and 30.6 cm off: too far, as drawn; wrap midi and a black mini over her own black dress: no hem. Found on the way
and fixed: a dark brown garment counted as skin-like turned skin keeping off and her legs came out pale (now the
garment's colour is excluded from the skin masks instead, and bare legs under a new hem keep the photo); legs the model
drew in a brown skirt's own colour read as the skirt (a skin-coloured skirt or dress is now read by the fabric across
the centre line between the legs); a shorts pass over a blue sweater on her own blue top cropped the sweater (keepTop
now falls back to the top found by colour in the photo wearing it); Banana Republic's ten-digit pids, the "Paperbag
Short" / "Pull-On Short" names, and Gap Inc.'s measured inseam. `npm run eval` gains a drawn-scene gate (a dress, a
skirt and shorts, each a size longer, shorter over bare legs and shorter over covered legs: 9 of 9 locked, worst 0.64
cm, nothing changed off the legs). Not done: hem error on captioned model photos (Banana Republic's model photos
give the model's size but its skirts give no length at all: "Mini length.", "Midi length."; so skirts there show as
drawn), trousers length (the model invents turn-ups: no hem to move), long sleeves (they end at the wrist in every size:
nothing to move), a Brandy length that contradicts its name ("Midi" at 32 cm) is not used.

**M5: capacity and resolution** (started 2026-12-06): measured on our server (AWS g5.xlarge, A10G, about $1 an hour):
a pass takes about 23 s warm, so a two-pass look costs about $0.013 of GPU time when the GPU is busy, and one GPU
makes about 78 looks an hour. An always-on GPU costs about $24 a day whether used or not, the price of about 1,850 busy
looks. Texture (the eval page's detail score on FASHN's example person2, the app's crop): Milano Ribbed Sweater 1.11,
Waffle T 3.24, Milano rib tee 0.83, 3D Knit Sweater 5.65. A closer crop (chin to hips, head out) was tried: plain tees
gained 11-19% and the sweater 8%, but the waffle lost 26% and the 3D knit 17%, and the model drew the waffle's sleeves
differently, so it was not shipped. The model's output is fixed at 576x864 (fashn_vton TryOnModel input_shape); our
server already returns it lossless (PNG). Found and fixed on the way (the same day): a flat pink patch on the neck
after a top pass (the leg recolour ran on tops and clipped), and a dress over bare legs keeping the model's redrawn
background below the hem (the hem read on dark background beside the legs). Lace (Brandy Melville, on FASHN's person3, our
server): the Jenna Lace Top's lace yoke and sheer body came through (with a bralette the model copied from the
product photo); the Ronnie Lace Tank came out as plain fabric, its lace lost at 576x864. Also found and fixed with
`verify --server` (the real model): beige trousers came out salmon (the leg recolour, M4's regression), and a long
sleeve beside the arm got trousers drawn over it (keepTop). Garment photos for other brands: Banana Republic's first
photo of a colour is often worn by a model, and the try-on copied its styling (a jacket, and tattoos on the owner's arms);
the colour's other photos are now searched for one with no person in it (charcoal Luxury-Touch T: clean, on the owner's
photo, our server). Where a colour has none (the green Cashmere Crew-Neck), the model shot stays, typed as one, and a
shirt collar it shows can still be copied. Resolution with open models on our GPU (docs/accuracy-research.md N14,
`server.py --model`): FLUX.2 [klein] 4B (Apache-2.0) draws rib, waffle and denim at 832x1232 in 10 s a pass, but changes
the neckline and the colour; FASHN at 864x1296 draws garments skin-tight; Qwen-Image-Edit-2511 needs a card of its own.
FASHN v1.5 stays; klein has a gate to pass first. Open, and the owner's call: a GPU in production (a standing cost, or a
paid Space) and a higher-resolution model (the FASHN API's tryon-v1.6 at 864x1296 needs a paid key; klein if it passes
its gate).
Under load (the same server, three try-ons sent at once, 2026-12-06): it runs one job at a time, so they finished at
25, 48 and 71 s (23 s a pass, queued). One GPU serves about one shopper every 23 s per pass; a second shopper at the
same moment waits a pass. A production GPU therefore needs the queue position shown (the Space's progress messages
already carry it) and, past about 150 passes an hour, a second GPU. Tattoos again (2026-12-06, found by the M6
harness on Banana Republic's black Luxury-Touch T, whose only photo is worn by a deep-skinned model): the model took
the arms and V-neck, close to the tee's black, for part of the garment and drew dark patterns on the shopper's arms
and chest. Painting the model's skin into the backdrop and sending the photo as flat-lay made it clean (our server,
through the app's own code). Done everywhere it broke three of UNIQLO's model shots, because `flat-lay` means the
whole photo is the garment: crossed arms left a white band across a V-neck, and the model's shirt and jacket came out
as part of the trousers. So it is done only where the defect was (tryon/garment.ts `unpeople`): a top, a dark garment
(every channel <= 70), most of the skin in the photo's upper 55% deep (>= 60%; Banana Republic black 89%, the other
seven checked 21-33%: shadows), and what is left after painting the garment's own colour (>= 85%; a model in jeans
stays a model shot). Banana Republic's white and navy model shots, sent as model shots, were clean already. Of
UNIQLO's 38 dark top colourways none qualify. Not tried: a deep-skinned model in a light or coloured top.

**M6: ground truth** (started 2026-12-06): the harness is built (docs/ground-truth.md): a private folder of real
photos (a person in two or more sizes of one garment, and the same person in their own clothes), a manifest
(truth.json), `npm run truth -- --collect` to make FitRoom's try-on of each item on our own server (never the public
Space), and `npm run eval` scoring every brand from then on with no GPU: recommended size vs the size that fit, hem
error, and the error in the step between two sizes for the hem and the width, each gated against a baseline kept in
the folder. Measured the same way on the real photo and on FitRoom's (a flood fill of the garment from the torso, the
hem below the shoulder line in cm), so the method's own bias cancels. Checked end to end on a stand-in folder (a
generated person, a UNIQLO and a Banana Republic tee); it found the tattoos above, and that Banana Republic tops state
no garment length (not on the page, not in the brand's chart files), so their hem is never moved: they show as drawn,
with no "hem at size" caption. A fixed length step per size would be a guess: UNIQLO's own steps run 0-3 cm by size.
Checked again on 2026-12-06 against 108 live Banana Republic pages (77 tops, from the men's and women's sweaters,
tops, polos, shirts, new arrivals and best sellers listings): 0 tops state a body length ("Measurements (from size X)"
appears on some dresses and pants only), 62 name the model's size ("Model wears size M."), and 3 give the model's
height. Measuring the hem on the model photo would need that height for its scale (3 of 77) and is calibrated to a hem
error of 2.8 cm on UNIQLO's photos, more than a size step (1.3-2 cm), with no published Banana Republic top length to
check it against. So tops from a brand with no length stay as drawn, and the frame and lightbox now say why: "hem as
drawn: Banana Republic gives no length" (hemShown.ts `topLengthUnknown`, `drawnCaption`).
Not done: the photos themselves (the owner and volunteers, Stage 8).

**Brand catalogues** (2026-12-06): every supported brand has a browsable catalogue like UNIQLO's catalog.json, so the
app can offer "choose a brand" as well as paste-a-link (web/public/catalogs/<key>.json + index.json; contract in
CLAUDE.md, "Brand catalogues"). Sources: Gap Inc.'s own search API (api.gap.com, one category id per garment type and
gender; no key) and Shopify's /products.json; each listed style is then built by importProduct, as a pasted link is.
All five brands answered from a cloud session. Built: Banana Republic 107, Gap 105, Old Navy 99, Athleta 57 (women's
only) and Brandy Melville 51 (women's only), up to 8 per gender and garment type, every item with a size chart; short of
8: men's tanks at the Gap Inc. brands (3, 1, 1: they sell few), women's shirts at Old Navy (2) and Athleta (1), and
Brandy's shirts (3), dresses (2) and shorts (6) with a chart. Found on the way and fixed in the adapter (live links hit
them too): an Old Navy page groups sibling styles (`primary_style_id`) and the link could load another product;
Athleta's and Gap's women's bottoms charts label sizes as ranges ("0 - 2") and pairs ("00/24"), and the inch-waist
fallback had read women's 24 and 26 as inches; "Legging" (singular) passed as pants and halter tops weren't tanks. Open:
the "choose a brand" screen itself, Quince and Nike (no size data), a nightly re-run (stock and prices move; the files
say when they were pulled). The plugin's find_clothes searches these catalogues since 2026-12-06 (brand and gender read
from the arguments or the query, every garment type, brands interleaved); building it showed four Banana Republic tops
("Ribbed Boatneck Top", "Ribbed Elbow-Sleeve Polo", "Stretch-Cotton Volume-Sleeve Top", a tunic) filed as shorts, because
their names held no garment word FitRoom knew and the category was women's shorts. A name that says only top, polo or
tunic is now a top unless the category names a top kind, and the Banana Republic file was rebuilt (women's shorts now 8
real shorts).
