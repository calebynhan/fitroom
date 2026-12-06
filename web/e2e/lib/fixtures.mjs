// The try-on fixtures verify and the eval run on: a shopper's photo and a finished try-on of it from the real Space, the
// same size. The mocked Space (space-mock.mjs) answers each pass with the try-on cut to the crop the app sent.
//
// seated:   person.png, sat with the arms over the tee's sides and the tee tucked: the hem and width locks leave it as
//           drawn (nothing they can read), so it checks the path and the scores, not the size in the photo.
// standing: person-standing.png, a generated person (FLUX.1-schnell, 2026-12-04, docs/accuracy-research.md N6) standing
//           front-on, tee untucked, arms hanging close to the body; space-result-standing.jpg is the app's own top pass
//           on the real FASHN Space (research/accuracy/width/standing_pass.mjs, 2026-12-05, 30 s): the black Crew Neck T
//           only, so the trousers are the photo's own beige chinos. The hem and sleeve locks set the size on it; the
//           width lock sees background beside the tee on ~3 cm of one side only (it needs 4) and leaves it as drawn.
// dark:     person-standing-dark.png, the standing person in charcoal trousers (their beige chinos recoloured,
//           2026-12-06): a black tee over them has no hem the locks can read, so the app primes the photo
//           (tryon/prime.ts: the trousers lifted to grey for the top pass). space-result-standing-dark.jpg is that pass
//           on the primed photo, by the same model on our own server (tryon-server/, not the Space's pixels:
//           docs/accuracy-research.md N12): grey trousers, which the app gives back as the photo's own.

/**
 * `chest`: a patch on the tee's chest (shares of width / height): white in the photo, black after the try-on.
 * `lockCaption`: what the result frame's caption must say once the locks ran (null = not checked). The standing one:
 * the hem and both sleeves at the size; the width lock may join them ("hem, sleeves and width"), but on this try-on it
 * reads too little of the sides (hidden, 2026-12-05) and `npm run eval` tracks it as a capability, not a check here.
 * `poseTips`: the tips under the photo once the pose is read (photos/poseCheck.ts), one pattern per tip, in order.
 */
export const FIXTURES = {
  seated: {
    id: 'seated',
    label: 'seated, tee tucked, arms over its sides',
    person: 'person.png',
    result: 'space-result.jpg',
    chest: { x: 0.6, y: 0.3, w: 0.12, h: 0.08 },
    lockCaption: null,
    poseTips: [/^Stand up for this photo/],
  },
  standing: {
    id: 'standing',
    label: 'standing, tee untucked, arms close to the body',
    person: 'person-standing.png',
    result: 'space-result-standing.jpg',
    chest: { x: 0.44, y: 0.3, w: 0.12, h: 0.06 },
    lockCaption: /\bhem(,| and) sleeves\b.*\bat size \S+/i,
    poseTips: [/^Hold your arms a hand's width away/],
  },
  dark: {
    id: 'dark',
    label: 'standing in dark trousers (a primed top pass)',
    person: 'person-standing-dark.png',
    result: 'space-result-standing-dark.jpg',
    chest: { x: 0.44, y: 0.3, w: 0.12, h: 0.06 },
    lockCaption: /\bhem(,| and) sleeves\b.*\bat size \S+/i,
    poseTips: [/^Hold your arms a hand's width away/],
  },
};

export const FIXTURE_IDS = Object.keys(FIXTURES);
