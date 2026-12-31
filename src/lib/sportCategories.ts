import type { Channel } from '../types/tv';

export type SportCategoryId =
  | 'cricket'
  | 'football'
  | 'tennis'
  | 'basketball'
  | 'motorsports'
  | 'combat'
  | 'rugby'
  | 'other';

export interface SportCategoryMeta {
  id: SportCategoryId;
  label: string;
  shortLabel: string;
  serverLabel: string;
  icon: string;
  description: string;
  playlistGroup?: 'cricket' | 'football' | 'other-sports';
}

export const SPORT_CATEGORIES: SportCategoryMeta[] = [
  {
    id: 'cricket',
    label: 'Cricket',
    shortLabel: 'Cricket',
    serverLabel: 'Cricket Server',
    icon: '🏏',
    description: 'Test matches, ODIs, T20 leagues, highlights, and South Asian / AU / UK / NZ / WI cricket broadcasters.',
    playlistGroup: 'cricket',
  },
  {
    id: 'football',
    label: 'Football',
    shortLabel: 'Football',
    serverLabel: 'Football Server',
    icon: '⚽',
    description: 'FIFA+, club channels, European & global leagues, Champions League, and live football networks.',
    playlistGroup: 'football',
  },
  {
    id: 'tennis',
    label: 'Tennis',
    shortLabel: 'Tennis',
    serverLabel: 'Tennis Server',
    icon: '🎾',
    description: 'Grand Slams, ATP, WTA tours, and dedicated 24/7 tennis channels.',
    playlistGroup: 'other-sports',
  },
  {
    id: 'basketball',
    label: 'Basketball',
    shortLabel: 'Basketball',
    serverLabel: 'Basketball Server',
    icon: '🏀',
    description: 'NBA TV, international basketball leagues, highlights, and game coverage.',
    playlistGroup: 'other-sports',
  },
  {
    id: 'motorsports',
    label: 'Motorsports & F1',
    shortLabel: 'Motorsports',
    serverLabel: 'Motorsports Server',
    icon: '🏎️',
    description: 'Formula 1, MotoGP, rally, extreme racing, Red Bull TV, and motorsport channels.',
    playlistGroup: 'other-sports',
  },
  {
    id: 'combat',
    label: 'Combat / UFC / Wrestling',
    shortLabel: 'Combat',
    serverLabel: 'Combat Server',
    icon: '🥊',
    description: 'UFC, MMA, boxing, WWE, wrestling, and martial arts networks.',
    playlistGroup: 'other-sports',
  },
  {
    id: 'rugby',
    label: 'Rugby & AFL',
    shortLabel: 'Rugby',
    serverLabel: 'Rugby Server',
    icon: '🏉',
    description: 'Rugby Union, Rugby League (NRL), AFL, and regional oval-ball broadcasters.',
    playlistGroup: 'other-sports',
  },
  {
    id: 'other',
    label: 'Other Sports',
    shortLabel: 'Other Sports',
    serverLabel: 'Sports Server',
    icon: '🏆',
    description: 'Kabaddi, Olympics, athletics, cycling, golf, hockey, women’s sports, and multi-sport news.',
    playlistGroup: 'other-sports',
  },
];

export const SPORT_CATEGORY_BY_ID: Record<SportCategoryId, SportCategoryMeta> =
  SPORT_CATEGORIES.reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<SportCategoryId, SportCategoryMeta>,
  );

// Word-boundary regex rules prevent false matches like "gol" matching "Cricket Gold"
const SPORT_PATTERNS: Record<Exclude<SportCategoryId, 'other'>, RegExp> = {
  cricket:
    /\b(cricket|willow|t[\s-]?sports|gtv|gazi[\s-]?tv|ptv[\s-]?sports|a[\s-]?sports|geo[\s-]?super|star[\s-]?sports|sony[\s-]?sports|sports\s?18|dd[\s-]?sports|ten[\s-]?sports|supersport|fox[\s-]?sports|kayo|seven[\s-]?sport|7plus|nine[\s-]?wide|sky[\s-]?sports?|tvnz|sportsmax|btv[\s-]?world|m[\s-]?sports|ipl|psl|bpl|bbl|cpl|ashes|icc)\b/i,
  football:
    /\b(football|soccer|fifa|futebol|futbol|fußball|calcio|bein|la\s?liga|premier[\s-]?league|serie[\s-]?a|bundesliga|ligue[\s-]?1|champions[\s-]?league|uefa|gol[\s-]?tv|gol|tnt[\s-]?sports|bbc[\s-]?sport|itv[\s-]?sport|dubai[\s-]?sports?|abu[\s-]?dhabi[\s-]?sports?|sharjah[\s-]?sports?|sabc[\s-]?sport|dazn|mutv|lfctv|real[\s-]?madrid|barca|barça|chelsea[\s-]?tv|city[\s-]?tv|arsenal|inter[\s-]?tv|juventus|milan|benfica|porto|sporting|ajax|eleven[\s-]?sports|teledeporte|spotv|w[\s-]?sport|10[\s-]?sport|ten[\s-]?sports|m[\s-]?sports|sky[\s-]?sports?|fox[\s-]?sports|sony[\s-]?sports|sports\s?18|supersport|sportsmax)\b/i,
  tennis:
    /\b(tennis|wimbledon|roland[\s-]?garros|atp|wta|eurosport|sky[\s-]?sports?|sony[\s-]?sports|sports\s?18|dubai[\s-]?sports?|supersport|kayo|nine[\s-]?wide)\b/i,
  basketball:
    /\b(basketball|nba|euroleague|fiba|espn|bein|sports\s?18|supersport|fox[\s-]?sports|sky[\s-]?sports?|dazn)\b/i,
  motorsports:
    /\b(motorsport|motorsports|motor[\s-]?tv|formula[\s-]?1|f1|motogp|nascar|indycar|rally|red[\s-]?bull|racing|supercars|sky[\s-]?sports?\s*f1|fox[\s-]?sports|tnt[\s-]?sports|kayo|abu[\s-]?dhabi[\s-]?sports?|bein|supersport|dazn)\b/i,
  combat:
    /\b(ufc|mma|boxing|fight|combat|wwe|wrestling|aew|impact|bellator|martial|kickboxing|muay[\s-]?thai|boxing[\s-]?tv|ten[\s-]?sports|dazn|tnt[\s-]?sports)\b/i,
  rugby:
    /\b(rugby|nrl|afl|super[\s-]?rugby|six[\s-]?nations|supersport|sky[\s-]?sport[\s-]?nz|tnt[\s-]?sports|bbc[\s-]?sport|itv[\s-]?sport|fox[\s-]?sports|nine[\s-]?wide|sabc[\s-]?sport)\b/i,
};

// High-confidence primary sport overrides (so dedicated channels always land in their exact section)
const PRIMARY_OVERRIDES: Array<[SportCategoryId, RegExp]> = [
  ['cricket', /\b(cricket|willow|t[\s-]?sports|gtv|gazi[\s-]?tv|ptv[\s-]?sports|a[\s-]?sports|geo[\s-]?super|star[\s-]?sports|dd[\s-]?sports|cricket[\s-]?gold)\b/i],
  ['football', /\b(fifa|football|soccer|futebol|futbol|fußball|calcio|bein|la\s?liga|mutv|lfctv|real[\s-]?madrid|barca|barça|chelsea[\s-]?tv|milan|juventus|inter[\s-]?tv|benfica|gol[\s-]?tv|gol|dubai[\s-]?sports?|abu[\s-]?dhabi[\s-]?sports?|sharjah[\s-]?sports?|tnt[\s-]?sports|dazn|10[\s-]?sport|w[\s-]?sport)\b/i],
  ['tennis', /\b(tennis|wimbledon|atp|wta)\b/i],
  ['basketball', /\b(basketball|nba|euroleague|fiba)\b/i],
  ['motorsports', /\b(formula[\s-]?1|f1|motogp|nascar|indycar|rally|red[\s-]?bull|motorsport|racing)\b/i],
  ['combat', /\b(ufc|mma|boxing|fight|combat|wwe|wrestling|aew|martial|kickboxing)\b/i],
  ['rugby', /\b(rugby|nrl|afl)\b/i],
  ['other', /\b(kabaddi|olympic|cycling|golf|hockey|baseball|mlb|nhl|nfl|snooker|darts|badminton|volleyball|handball|athletics|surfing|sailing|poker|esports?|fishing|hunting|horse)\b/i],
];

export interface SportClassification {
  primary: SportCategoryId;
  tags: SportCategoryId[];
}

export function isSportsChannel(ch: Pick<Channel, 'categoryId' | 'categoryName' | 'name' | 'broadcaster' | 'description' | 'id'>): boolean {
  if (ch.categoryId === 'sports' || ch.categoryName?.toLowerCase() === 'sports') return true;
  if (ch.id === 'btv' || ch.id === 'btv-world') return true;
  const hay = `${ch.name} ${ch.broadcaster || ''} ${ch.description || ''}`;
  return /\b(sport|sports|cricket|football|soccer|tennis|rugby|golf|nba|nfl|mlb|nhl|f1|ufc|mma|kabaddi|bein|espn|supersport|dazn|willow|fifa)\b/i.test(
    hay,
  );
}

export function classifyChannelSports(
  ch: Pick<Channel, 'name' | 'broadcaster' | 'description' | 'countryName' | 'countryCode' | 'officialWebsiteUrl'>,
): SportClassification {
  const nameAndBroadcaster = `${ch.name} ${ch.broadcaster || ''}`;
  const fullHay = `${ch.name} ${ch.broadcaster || ''} ${ch.description || ''} ${ch.officialWebsiteUrl || ''}`;

  // 1) Collect every matching sport tag using strict word-boundary checks
  const tags: SportCategoryId[] = [];
  for (const id of Object.keys(SPORT_PATTERNS) as Array<Exclude<SportCategoryId, 'other'>>) {
    if (SPORT_PATTERNS[id].test(fullHay)) {
      tags.push(id);
    }
  }

  // 2) Pick the most accurate primary sport section (check name/broadcaster first, then full metadata)
  let primary: SportCategoryId | null = null;
  for (const [id, regex] of PRIMARY_OVERRIDES) {
    if (regex.test(nameAndBroadcaster)) {
      primary = id;
      break;
    }
  }
  if (!primary) {
    for (const [id, regex] of PRIMARY_OVERRIDES) {
      if (regex.test(fullHay)) {
        primary = id;
        break;
      }
    }
  }

  // 3) Smart regional fallback for South Asian / Commonwealth general multi-sport broadcasters
  if (!primary) {
    const cc = (ch.countryCode || '').toUpperCase();
    const isCricketNation = ['BD', 'IN', 'PK', 'LK', 'NP', 'AF', 'AU', 'NZ', 'ZA', 'ZW', 'GB', 'UK', 'WI', 'JM', 'TT', 'BB'].includes(cc);
    if (isCricketNation && tags.includes('cricket')) {
      primary = 'cricket';
    } else if (tags.length > 0) {
      primary = tags[0];
    } else {
      primary = 'other';
    }
  }

  if (!tags.includes(primary)) {
    tags.unshift(primary);
  }
  return { primary, tags };
}

export function getSportServerHeading(sportId: SportCategoryId): string {
  return `${SPORT_CATEGORY_BY_ID[sportId].shortLabel} Stream Servers`;
}

export function getSportServerLabel(sportId: SportCategoryId, slot: number): string {
  return `${SPORT_CATEGORY_BY_ID[sportId].serverLabel} ${slot}`;
}
