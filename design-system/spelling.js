// The guide is in American spelling (docs/voice.md). A search typed in British spelling finds the same things.

/** Each British stem and what the guide writes. Only these words: a rule for every -ise would turn "precise" into "precize". */
const PAIRS = [[/(col|neighb|behavi)our/g, '$1or'], [/centre(?!d)/g, 'center'], [/centred/g, 'centered'], [/centring/g, 'centering'], [/grey/g, 'gray'], [/mitre(?!d)/g, 'miter'], [/mitred/g, 'mitered'], [/fibre/g, 'fiber'],
  [/(label|model)l(?=ed|ing)/g, '$1'], [/judgement/g, 'judgment'], [/licence/g, 'license'], [/(recogn|random|normal|organ)is(?=e|ing)/g, '$1iz']];

/** A search in lower case, as the guide spells it. @param {string} query */
export const inGuideSpelling = (query) => PAIRS.reduce((q, [from, to]) => q.replace(from, to), query);
