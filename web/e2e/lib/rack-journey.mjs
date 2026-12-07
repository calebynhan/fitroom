export const RACK_JOURNEY = {
  store: 'UNIQLO',
  pieces: ['Crew Neck T-Shirt', 'Ultra Stretch Pants', 'Washable Milano Ribbed Sweater'],
  body: { heightCm: '178', weightKg: '72' },
  screens: ['stores', 'store', 'you', 'wall-running', 'wall-done', 'piece', 'kept'],
};

export const RACK_STEPS = [
  { id: 'stores', name: 'choose a brand', screens: ['stores'] },
  { id: 'rack', name: 'add three pieces to the rack', screens: ['store'] },
  { id: 'you', name: 'go to the rack and you', screens: ['you'] },
  { id: 'try-on', name: 'try them on: the first result arrives', screens: ['wall-running'] },
  { id: 'arrivals', name: 'the results arrive one by one, in rack order', screens: ['wall-done'] },
  { id: 'piece', name: 'open a piece', screens: ['piece'] },
  { id: 'keep', name: 'keep it: the kept list', screens: ['kept'] },
  { id: 'pay', name: 'out of try-ons: the line stops for a pack', screens: [], shot: 'out of try-ons' },
];

export const RACK_REQUIRED = ['stores', 'rack', 'you', 'try-on', 'arrivals', 'piece', 'keep', 'pay'];

export const RACK_GATES = {
  firstResultS: 10,
  arrivalGapShare: 0.5,
  maxPassesAtOnce: 1,
  pieceCaption: { mock: /^Hem, sleeves and width at \S+$/, server: / at \S+$/ },
};
