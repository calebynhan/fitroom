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
