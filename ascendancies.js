/*
 * Ascendancy classes per game, with their class icons.
 *
 * PoE 2: the class list Path of Building ships in its tree data for 0.5 (Ranger,
 * Huntress, Warrior, Mercenary, Druid, Witch, Sorceress, Monk), plus the two
 * classes added in 1.0.0 (Duelist, Shadow). The 1.0.0 patch notes name the four
 * new ascendancies: Knight and Master at Arms for the Duelist, Assassin and
 * Infiltrator for the Shadow; poe2db spells the second one "Master-at-Arms",
 * so both spellings are matched (see ascendancyClassMatch).
 *
 * The Duelist and Shadow pictures (IconStrDexFour / IconDexIntFour) were
 * added by poe2db with the 1.0.0 launch.
 *
 * PoE 1: the passive skill tree data Path of Building ships for patch 3.29,
 * which lists the seven base classes (Scion included) with their three
 * ascendancies each. On top of that the game offers the Bloodlines, an
 * alternative to the ascendancy that any class can pick instead, so they are
 * listed as their own group.
 *
 * The icons are the class pictures from poedb / poe2db.
 */
const POE2_ASCENDANCIES = [
  {
    class: 'Ranger',
    icon: 'https://cdn.poe2db.tw/image/Art/2DArt/UIImages/Common/IconDexFour.webp',
    ascendancies: ['Deadeye', 'Pathfinder'],
  },
  {
    class: 'Huntress',
    icon: 'https://cdn.poe2db.tw/image/Art/2DArt/UIImages/Common/IconDexFourb.webp',
    ascendancies: ['Amazon', 'Spirit Walker', 'Ritualist'],
  },
  {
    class: 'Warrior',
    icon: 'https://cdn.poe2db.tw/image/Art/2DArt/UIImages/Common/IconStrFour.webp',
    ascendancies: ['Titan', 'Warbringer', 'Smith of Kitava'],
  },
  {
    class: 'Mercenary',
    icon: 'https://cdn.poe2db.tw/image/Art/2DArt/UIImages/Common/IconStrDexFour.webp',
    ascendancies: ['Tactician', 'Witchhunter', 'Gemling Legionnaire'],
  },
  {
    class: 'Druid',
    icon: 'https://cdn.poe2db.tw/image/Art/2DArt/UIImages/Common/IconStrIntFour.webp',
    ascendancies: ['Oracle', 'Shaman'],
  },
  {
    class: 'Witch',
    icon: 'https://cdn.poe2db.tw/image/Art/2DArt/UIImages/Common/IconIntFour.webp',
    ascendancies: ['Infernalist', 'Blood Mage', 'Lich', 'Abyssal Lich'],
  },
  {
    class: 'Sorceress',
    icon: 'https://cdn.poe2db.tw/image/Art/2DArt/UIImages/Common/IconIntFourb.webp',
    ascendancies: ['Stormweaver', 'Chronomancer', 'Disciple of Varashta'],
  },
  {
    class: 'Monk',
    icon: 'https://cdn.poe2db.tw/image/Art/2DArt/UIImages/Common/IconDexIntFourb.webp',
    ascendancies: ['Martial Artist', 'Invoker', 'Acolyte of Chayula'],
  },
  {
    class: 'Duelist',
    icon: 'https://cdn.poe2db.tw/image/Art/2DArt/UIImages/Common/IconStrDexFour.webp',
    ascendancies: ['Knight', 'Master at Arms'],
  },
  {
    class: 'Shadow',
    icon: 'https://cdn.poe2db.tw/image/Art/2DArt/UIImages/Common/IconDexIntFour.webp',
    ascendancies: ['Assassin', 'Infiltrator'],
  },
];

const POE1_ASCENDANCIES = [
  {
    class: 'Scion',
    icon: 'https://cdn.poedb.tw/image/Art/2DArt/UIImages/Common/IconStrDexInt.webp',
    ascendancies: ['Ascendant', 'Reliquarian', 'Luminary'],
  },
  {
    class: 'Marauder',
    icon: 'https://cdn.poedb.tw/image/Art/2DArt/UIImages/Common/IconStr.webp',
    ascendancies: ['Juggernaut', 'Berserker', 'Chieftain'],
  },
  {
    class: 'Ranger',
    icon: 'https://cdn.poedb.tw/image/Art/2DArt/UIImages/Common/IconDex.webp',
    ascendancies: ['Warden', 'Deadeye', 'Pathfinder'],
  },
  {
    class: 'Witch',
    icon: 'https://cdn.poedb.tw/image/Art/2DArt/UIImages/Common/IconInt.webp',
    ascendancies: ['Occultist', 'Elementalist', 'Necromancer'],
  },
  {
    class: 'Duelist',
    icon: 'https://cdn.poedb.tw/image/Art/2DArt/UIImages/Common/IconStrDex.webp',
    ascendancies: ['Slayer', 'Gladiator', 'Champion'],
  },
  {
    class: 'Templar',
    icon: 'https://cdn.poedb.tw/image/Art/2DArt/UIImages/Common/IconStrInt.webp',
    ascendancies: ['Inquisitor', 'Hierophant', 'Guardian'],
  },
  {
    class: 'Shadow',
    icon: 'https://cdn.poedb.tw/image/Art/2DArt/UIImages/Common/IconDexInt.webp',
    ascendancies: ['Assassin', 'Trickster', 'Saboteur'],
  },
];

/*
 * The Bloodlines (patch 3.25 and later) are an alternative to the ascendancy:
 * any class can take one of them instead. They belong to no class, so they
 * are listed as a group of their own.
 */
const POE1_BLOODLINES = {
  class: 'Bloodline',
  icon: '',
  ascendancies: [
    'Chaos Bloodline',
    'Nameless Bloodline',
    'Oshabi Bloodline',
    'Catarina Bloodline',
    'Aul Bloodline',
    'Lycia Bloodline',
    'Olroth Bloodline',
    'Farrul Bloodline',
    'Delirious Bloodline',
    'Breachlord Bloodline',
    'Saresh Bloodline',
    'Velka Bloodline',
    'Abyssal Bloodline',
    'Warden of the Maji',
    'Warlock of the Mists',
    'Wildwood Primalist',
  ],
};

/* The tables are named apart from the global API on purpose: a top-level
   `const PTC_ASCENDANCIES` would shadow `globalThis.PTC_ASCENDANCIES` inside
   this script and in the console, and the plain name would resolve to the
   tables instead of the functions. */
const PTC_ASCENDANCY_TABLES = {
  poe2: POE2_ASCENDANCIES,
  poe1: POE1_ASCENDANCIES.concat([POE1_BLOODLINES]),
};

/* The ascendancy classes of one game. PoE 2 is the default so that anything
   that does not name a game keeps the behaviour it had before. */
function ascendanciesFor(game) {
  const id = String(game == null ? '' : game).toLowerCase() === 'poe1' ? 'poe1' : 'poe2';
  return PTC_ASCENDANCY_TABLES[id] || POE2_ASCENDANCIES;
}

/* Path of Building, poe2db and the patch notes do not agree on the separators:
   "Master at Arms" and "Master-at-Arms" are the same ascendancy. Compare names
   with the case, hyphens and a leading "the" ignored. */
function ascendancyClassMatch(a, b) {
  const norm = (value) => String(value == null ? '' : value)
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/[^a-z0-9]+/g, '');
  return norm(a) === norm(b);
}

if (typeof globalThis !== 'undefined') {
  globalThis.POE2_ASCENDANCIES = POE2_ASCENDANCIES;
  globalThis.POE1_ASCENDANCIES = POE1_ASCENDANCIES;
  globalThis.POE1_BLOODLINES = POE1_BLOODLINES;
  globalThis.PTC_ASCENDANCIES = {
    ascendanciesFor,
    ascendancyClassMatch,
    list: PTC_ASCENDANCY_TABLES,
  };
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    POE2_ASCENDANCIES,
    POE1_ASCENDANCIES,
    POE1_BLOODLINES,
    PTC_ASCENDANCY_TABLES,
    ascendanciesFor,
    ascendancyClassMatch,
  };
}
