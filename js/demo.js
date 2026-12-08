// Sample book shown when the library is empty: the opening of Moby-Dick (public domain),
// narrated on-device with the iPhone's built-in voice so Immersive mode can be tried right away.
const CH = [
  { title: 'Loomings', paras: [
    ['Call me Ishmael.', 'Some years ago—never mind how long precisely—having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world.', 'It is a way I have of driving off the spleen and regulating the circulation.', 'Whenever I find myself growing grim about the mouth; whenever it is a damp, drizzly November in my soul; whenever I find myself involuntarily pausing before coffin warehouses, and bringing up the rear of every funeral I meet; and especially whenever my hypos get such an upper hand of me, that it requires a strong moral principle to prevent me from deliberately stepping into the street, and methodically knocking people’s hats off—then, I account it high time to get to sea as soon as I can.', 'This is my substitute for pistol and ball.', 'With a philosophical flourish Cato throws himself upon his sword; I quietly take to the ship.', 'There is nothing surprising in this.', 'If they but knew it, almost all men in their degree, some time or other, cherish very nearly the same feelings towards the ocean with me.'],
    ['There now is your insular city of the Manhattoes, belted round by wharves as Indian isles by coral reefs—commerce surrounds it with her surf.', 'Right and left, the streets take you waterward.', 'Its extreme downtown is the battery, where that noble mole is washed by waves, and cooled by breezes, which a few hours previous were out of sight of land.', 'Look at the crowds of water-gazers there.'],
    ['Circumambulate the city of a dreamy Sabbath afternoon.', 'Go from Corlears Hook to Coenties Slip, and from thence, by Whitehall, northward.', 'What do you see?—Posted like silent sentinels all around the town, stand thousands upon thousands of mortal men fixed in ocean reveries.', 'Some leaning against the spiles; some seated upon the pier-heads; some looking over the bulwarks of ships from China; some high aloft in the rigging, as if striving to get a still better seaward peep.', 'But these are all landsmen; of week days pent up in lath and plaster—tied to counters, nailed to benches, clinched to desks.', 'How then is this?', 'Are the green fields gone?', 'What do they here?'],
    ['But look! here come more crowds, pacing straight for the water, and seemingly bound for a dive.', 'Strange!', 'Nothing will content them but the extremest limit of the land; loitering under the shady lee of yonder warehouses will not suffice.', 'No.', 'They must get just as nigh the water as they possibly can without falling in.', 'And there they stand—miles of them—leagues.', 'Inlanders all, they come from lanes and alleys, streets and avenues—north, east, south, and west.', 'Yet here they all unite.', 'Tell me, does the magnetic virtue of the needles of the compasses of all those ships attract them thither?']
  ]},
  { title: 'The Carpet-Bag', paras: [
    ['I stuffed a shirt or two into my old carpet-bag, tucked it under my arm, and started for Cape Horn and the Pacific.', 'Quitting the good city of old Manhatto, I duly arrived in New Bedford.', 'It was a Saturday night in December.', 'Much was I disappointed upon learning that the little packet for Nantucket had already sailed, and that no way of reaching that place would offer, till the following Monday.'],
    ['As most young candidates for the pains and penalties of whaling stop at this same New Bedford, thence to embark on their voyage, it may as well be related that I, for one, had no idea of so doing.', 'For my mind was made up to sail in no other than a Nantucket craft, because there was a fine, boisterous something about everything connected with that famous old island, which amazingly pleased me.']
  ]}
];

export const DEMO_ID = 'demo-moby-dick';
export const DEMO_SEC_PER_CHAR = 0.066; // timeline for the device voice at 1×

export function demoBook() {
  const sents = [], chapters = [];
  CH.forEach((c, n) => {
    const s0 = sents.length, blocks = [];
    c.paras.forEach(p => { const a = sents.length; p.forEach(x => sents.push(x)); blocks.push({ t: 'p', a, b: sents.length }); });
    chapters.push({ title: c.title, label: 'Chapter ' + (n + 1), toc: true, s0, s1: sents.length, blocks });
  });
  const chars = sents.reduce((t, s) => t + s.length + 1, 0);
  const duration = chars * DEMO_SEC_PER_CHAR;
  return {
    id: DEMO_ID, demo: true, title: 'Moby-Dick', author: 'Herman Melville', narrator: 'iPhone voice',
    kind: 'immersive', added: 0, opened: 0,
    text: { chapters, sents },
    audio: { name: 'Device voice', duration, tts: true, chapters: [] },
    anchors: [[0, 0], [chars, duration]], userAnchors: [],
    pos: { t: 0, s: 0 }, bookmarks: [], highlights: []
  };
}
export const DEMO_COVER = 'radial-gradient(circle at 50% 50%,#fde6c8 0 15%,transparent 15.6%),linear-gradient(180deg,#f2d6bd 0%,#e9b08f 42%,#cf8f76 50%,#3a5d7e 50.4%,#1b344f 100%)';
