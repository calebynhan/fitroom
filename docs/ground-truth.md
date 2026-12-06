# Ground truth: FitRoom against real photos in two sizes

Every other check in `npm run eval` compares FitRoom with itself, drawn scenes or catalogue photos. This one compares it
with what the clothes really look like: the same person photographed wearing two (or more) sizes of one garment, and
the size that fit them. It is M6 of docs/any-brand-roadmap.md.

## Privacy

The photos are of real people. They never go in the repo, in an evidence folder, in a PR or anywhere public:

- They live in a private folder outside the repo: `../fitroom-truth/` next to the checkout, or the path in
  `FITROOM_TRUTH`.
- Try-ons for it are made only on our own try-on server (tryon-server/, `VITE_TRYON_URL`). The harness refuses to
  collect without one; the public Space is never used.
- The eval's evidence keeps numbers only (`truth.json`: sizes, cm, brand and item names, the person's id). Use ids
  like `p1`, never names.

## Taking the photos

For each person:

1. **Base photo**: in their own clothes, the photo they would give FitRoom. Standing, facing the camera, full length
   (head to feet in the frame), arms a hand's width away from the body, trousers full length with the cuffs down, a
   top that isn't cropped. Plain wall, even light.
2. **One photo per size**: the same place, light, camera height and distance (mark the floor, or use a tripod), the
   same pose, wearing the garment in that size. Two sizes next to each other (S and M) are the most useful; the size
   they would buy and the one up.
3. **Which size fit**: the size they kept or would keep (`fits`), or `null` if neither.
4. **Height and weight** (and any tape measurements they know: chest or bust, waist, hips, inseam).

Tops are measured at the hem and across the chest, bottoms (shorts, trousers, skirts) at the hem. Tops tucked in, hands
in pockets or over the hem, and arms against the sides make the photo unreadable: the harness then reports no number
for it rather than a wrong one. So do a garment that runs into a background or trousers of its own colour (the fill
reaches the sides of the search box in more than 15% of its rows) and a hem read outside where that shape's hem can be
(a top's between 0.75 and 1.7 shoulder-to-hip lengths below the shoulders). Tried on the owner's everyday photos
(2026-12-06: a tucked shirt with a backpack, a mirror selfie, an open jacket, a dark sweatshirt over black jeans): none
is readable, which is the point of the capture protocol above.

## The folder

    fitroom-truth/
      truth.json
      p1/base.jpg
      p1/crew-s.jpg
      p1/crew-m.jpg
      cache/            made by the harness: product data and FitRoom's try-on of each item
      baseline.json     made by `npm run eval -- --update-baseline`

`truth.json`:

    {
      "people": [
        {
          "id": "p1", "heightCm": 178, "weightKg": 72, "sizing": "men", "chestCm": 96,
          "base": "p1/base.jpg",
          "items": [
            { "id": "E422992-000", "color": "09", "fits": "S", "photos": { "S": "p1/crew-s.jpg", "M": "p1/crew-m.jpg" } },
            { "url": "https://bananarepublic.gap.com/browse/product.do?pid=811426002", "fits": "M",
              "photos": { "M": "p1/br-m.jpg", "L": "p1/br-l.jpg" } }
          ]
        }
      ]
    }

An item is a catalog `id` (UNIQLO, web/public/catalog.json) or a product `url` from any supported brand. `color` is
the colour code or name (default: the first). Size names are the item's own ("M", "32inch", "XS/S").

## Commands

    cd web && VITE_TRYON_URL=<our server> npm run truth -- --collect   # fetch the products, try each item on the base
                                                                       # photo on our server (once; cached)
    npm run eval                                                       # repo root: scores the folder when it exists
    npm run eval -- --update-baseline                                  # also writes fitroom-truth/baseline.json

`npm run truth` alone (no `--collect`) prints the numbers from the cache. A cloud session has no folder, so its eval
prints "Ground truth: none" and gates nothing.

## What is measured

For every item and size: FitRoom's photo at that size (the try-on, with the hem, sleeve and width locks or the
hemline lock at that size, exactly as the shopper sees it) and the real photo, both measured the same way
(web/src/eval/truth.ts): the garment found by a flood fill from the torso (from the hips for bottoms), its hem in cm
below the shoulder line (`cmPerPx` from the landmarks and the person's height), and for tops the chest width. Any bias
in that method is the same on both photos. Per brand:

| Metric | Gate |
|---|---|
| recommended size = the size that fit | higher is better |
| hem: FitRoom vs the real photo, cm | lower is better (0.3 cm tolerance) |
| hem: the step between two sizes, error in cm | lower is better (0.3 cm tolerance) |
| width: the step between two sizes, error in cm | lower is better (0.3 cm tolerance) |

The step errors are the honest test of "a size up looks roomier": the real difference between the two photos minus
FitRoom's difference between its two. The absolute hem error also carries the try-on's own drawing.
