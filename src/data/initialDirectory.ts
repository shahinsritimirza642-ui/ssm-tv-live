import type { AppSettings, Category, Channel, Country, StreamServer } from '../types/tv';
import { GLOBAL_COUNTRIES } from '../lib/countryFlags';

export const INITIAL_COUNTRIES: Country[] = GLOBAL_COUNTRIES;

export const INITIAL_CATEGORIES: Category[] = [
  { id: 'news', name: 'News', slug: 'news', description: 'Live domestic and global news bulletins.', sortOrder: 1, isActive: true },
  { id: 'sports', name: 'Sports', slug: 'sports', description: 'Cricket, football, and live sporting events.', sortOrder: 2, isActive: true },
  { id: 'entertainment', name: 'Entertainment', slug: 'entertainment', description: 'Drama, talk shows, and family programming.', sortOrder: 3, isActive: true },
  { id: 'movies', name: 'Movies', slug: 'movies', description: 'Feature films and cinema networks.', sortOrder: 4, isActive: true },
  { id: 'music', name: 'Music', slug: 'music', description: 'Music videos, concerts, and audio programming.', sortOrder: 5, isActive: true },
  { id: 'kids', name: 'Kids', slug: 'kids', description: 'Animation and youth-friendly broadcasts.', sortOrder: 6, isActive: true },
  { id: 'islamic', name: 'Islamic', slug: 'islamic', description: 'Islamic education and devotional programming.', sortOrder: 7, isActive: true },
  { id: 'religious', name: 'Religious', slug: 'religious', description: 'Faith and spiritual broadcasts.', sortOrder: 8, isActive: true },
  { id: 'documentary', name: 'Documentary', slug: 'documentary', description: 'Science, nature, history, and factual TV.', sortOrder: 9, isActive: true },
  { id: 'educational', name: 'Educational', slug: 'educational', description: 'Academic, parliamentary, and learning channels.', sortOrder: 10, isActive: true },
  { id: 'business', name: 'Business', slug: 'business', description: 'Markets, finance, and economic coverage.', sortOrder: 11, isActive: true },
  { id: 'general-entertainment', name: 'General Entertainment', slug: 'general-entertainment', description: 'Mixed general interest television networks.', sortOrder: 12, isActive: true },
];

function makeChannel(
  id: string,
  name: string,
  countryId: string,
  countryName: string,
  categoryId: string,
  categoryName: string,
  language: string,
  broadcaster: string,
  description: string,
  officialWebsiteUrl: string,
  sortOrder: number,
  isFeatured = false,
): Channel {
  return {
    id,
    name,
    logoUrl: '',
    countryId,
    countryName,
    language,
    categoryId,
    categoryName,
    broadcaster,
    description,
    officialWebsiteUrl,
    streamFormat: 'NONE',
    status: 'no_stream',
    isActive: true,
    isFeatured,
    sortOrder,
    activeServerCount: 0,
  };
}

// Official broadcaster directory entries — NO invented stream URLs.
// Admins configure authorized HLS (.m3u8), MP4 (.mp4), or DASH (.mpd) server URLs in the Admin Panel.
export const INITIAL_CHANNELS: Channel[] = [
  // Bangladesh (16 requested)
  makeChannel('btv', 'BTV', 'bangladesh', 'Bangladesh', 'general-entertainment', 'General Entertainment', 'Bengali', 'Bangladesh Television', 'State-owned national public television network of Bangladesh offering news, culture, education, and entertainment.', 'https://www.btv.gov.bd/', 1, true),
  makeChannel('btv-news', 'BTV News', 'bangladesh', 'Bangladesh', 'news', 'News', 'Bengali', 'Bangladesh Television', 'Dedicated 24-hour national news service operated by Bangladesh Television.', 'https://www.btv.gov.bd/', 2, true),
  makeChannel('btv-chattogram', 'BTV Chattogram', 'bangladesh', 'Bangladesh', 'general-entertainment', 'General Entertainment', 'Bengali', 'Bangladesh Television', 'Regional station of Bangladesh Television serving Chattogram and southeastern Bangladesh.', 'https://www.btv.gov.bd/', 3),
  makeChannel('sangsad-tv', 'Sangsad Television', 'bangladesh', 'Bangladesh', 'educational', 'Educational', 'Bengali', 'Jatiya Sangsad', 'Official parliamentary television channel broadcasting sessions of the National Parliament of Bangladesh and educational programs.', 'https://www.parliament.gov.bd/', 4),
  makeChannel('somoy-tv', 'Somoy TV', 'bangladesh', 'Bangladesh', 'news', 'News', 'Bengali', 'Somoy Media Limited', 'Leading 24-hour Bengali-language news and current affairs television station.', 'https://www.somoynews.tv/', 5, true),
  makeChannel('jamuna-tv', 'Jamuna TV', 'bangladesh', 'Bangladesh', 'news', 'News', 'Bengali', 'Jamuna Group', 'Bangladeshi news and current affairs broadcaster covering national, business, and sports stories.', 'https://www.jamuna.tv/', 6, true),
  makeChannel('channel-24', 'Channel 24', 'bangladesh', 'Bangladesh', 'news', 'News', 'Bengali', 'Times Media Ltd', 'Private news and current affairs television network based in Dhaka.', 'https://www.channel24bd.tv/', 7),
  makeChannel('independent-tv', 'Independent TV', 'bangladesh', 'Bangladesh', 'news', 'News', 'Bengali', 'Beximco Group', '24-hour Bengali news channel providing investigative journalism and live updates.', 'https://www.itvbd.com/', 8),
  makeChannel('ekattor-tv', 'Ekattor TV', 'bangladesh', 'Bangladesh', 'news', 'News', 'Bengali', 'Ekattor Media Limited', 'Full-HD Bengali news and talk show channel headquartered in Dhaka.', 'https://ekattor.tv/', 9),
  makeChannel('atn-news', 'ATN News', 'bangladesh', 'Bangladesh', 'news', 'News', 'Bengali', 'Multimedia Production Company', '24-hour news television channel broadcasting national and international news from Bangladesh.', 'https://www.atnnewstv.com/', 10),
  makeChannel('rtv', 'RTV', 'bangladesh', 'Bangladesh', 'entertainment', 'Entertainment', 'Bengali', 'Bengal Media Corporation', 'Popular Bangladeshi satellite channel featuring drama, music, news, and cultural shows.', 'https://www.rtvonline.com/', 11),
  makeChannel('channel-i', 'Channel i', 'bangladesh', 'Bangladesh', 'general-entertainment', 'General Entertainment', 'Bengali', 'Impress Telefilm', 'One of the oldest private satellite channels in Bangladesh delivering news, cinema, and lifestyle programming.', 'https://www.channelionline.com/', 12, true),
  makeChannel('ntv', 'NTV', 'bangladesh', 'Bangladesh', 'entertainment', 'Entertainment', 'Bengali', 'International Television Channel Ltd', 'Bangladeshi general entertainment network offering news, dramas, and musical reality shows.', 'https://www.ntvbd.com/', 13),
  makeChannel('maasranga-tv', 'Maasranga TV', 'bangladesh', 'Bangladesh', 'general-entertainment', 'General Entertainment', 'Bengali', 'Square Group', 'Private Bangladeshi channel known for sports coverage, dramas, and news bulletins.', 'https://maasranga.tv/', 14),
  makeChannel('gtv', 'GTV', 'bangladesh', 'Bangladesh', 'sports', 'Sports', 'Bengali', 'Gazi Group', 'Bangladeshi television channel widely followed for cricket broadcasts and entertainment.', 'https://www.gazitv.com/', 15),
  makeChannel('t-sports', 'T Sports', 'bangladesh', 'Bangladesh', 'sports', 'Sports', 'Bengali / English', 'Bashundhara Group', 'Bangladesh’s dedicated sports television network broadcasting domestic and international matches.', 'https://www.tsports.com/', 16, true),

  // India (15 requested)
  makeChannel('star-sports', 'Star Sports', 'india', 'India', 'sports', 'Sports', 'English / Hindi', 'JioStar', 'Major Indian sports network covering international cricket, domestic leagues, and global tournaments.', 'https://www.hotstar.com/', 17, true),
  makeChannel('sony-sports', 'Sony Sports', 'india', 'India', 'sports', 'Sports', 'English / Hindi', 'Culver Max Entertainment', 'Sports television network featuring football, tennis, cricket, and combat sports.', 'https://www.sonyliv.com/', 18),
  makeChannel('zee-news', 'Zee News', 'india', 'India', 'news', 'News', 'Hindi', 'Zee Media Corporation', 'Hindi news television network delivering national and international coverage.', 'https://zeenews.india.com/', 19),
  makeChannel('aaj-tak', 'Aaj Tak', 'india', 'India', 'news', 'News', 'Hindi', 'TV Today Network', 'Leading Hindi news channel known for live reporting and political debates.', 'https://www.aajtak.in/', 20, true),
  makeChannel('india-tv', 'India TV', 'india', 'India', 'news', 'News', 'Hindi', 'Independent News Service', 'National Hindi news channel broadcasting news bulletins and discussion programs.', 'https://www.indiatvnews.com/', 21),
  makeChannel('ndtv', 'NDTV', 'india', 'India', 'news', 'News', 'English / Hindi', 'New Delhi Television', 'Indian news network covering national affairs, technology, business, and global developments.', 'https://www.ndtv.com/', 22, true),
  makeChannel('abp-news', 'ABP News', 'india', 'India', 'news', 'News', 'Hindi', 'ABP Network', 'Free-to-air Hindi news channel delivering breaking stories and regional bureaus coverage.', 'https://www.abplive.com/', 23),
  makeChannel('republic-tv', 'Republic TV', 'india', 'India', 'news', 'News', 'English', 'ARG Outlier Media', 'English-language Indian news television channel headquartered in Mumbai.', 'https://www.republicworld.com/', 24),
  makeChannel('star-plus', 'Star Plus', 'india', 'India', 'entertainment', 'Entertainment', 'Hindi', 'JioStar', 'Flagship Hindi general entertainment channel known for serialized dramas and reality TV.', 'https://www.hotstar.com/', 25),
  makeChannel('zee-tv', 'Zee TV', 'india', 'India', 'entertainment', 'Entertainment', 'Hindi', 'Zee Entertainment Enterprises', 'Prominent Hindi entertainment network featuring family dramas, talent shows, and films.', 'https://www.zee5.com/', 26),
  makeChannel('colors-tv', 'Colors TV', 'india', 'India', 'entertainment', 'Entertainment', 'Hindi', 'Viacom18 / JioStar', 'Hindi general entertainment channel showcasing drama series and reality formats.', 'https://www.jiocinema.com/', 27),
  makeChannel('sony-entertainment-tv', 'Sony Entertainment Television', 'india', 'India', 'entertainment', 'Entertainment', 'Hindi', 'Culver Max Entertainment', 'General entertainment channel broadcasting flagship quiz shows, crime dramas, and comedy.', 'https://www.sonyliv.com/', 28),
  makeChannel('discovery', 'Discovery', 'india', 'India', 'documentary', 'Documentary', 'English / Hindi', 'Warner Bros. Discovery', 'Factual entertainment channel covering science, engineering, wildlife, and exploration.', 'https://www.discoveryplus.in/', 29),
  makeChannel('national-geographic', 'National Geographic', 'india', 'India', 'documentary', 'Documentary', 'English / Hindi', 'National Geographic Partners', 'Documentary network featuring nature, science, history, and global expedition storytelling.', 'https://www.nationalgeographic.com/', 30),
  makeChannel('cartoon-network', 'Cartoon Network', 'india', 'India', 'kids', 'Kids', 'English / Hindi', 'Warner Bros. Discovery', 'Youth and animation channel featuring classic and modern cartoon series.', 'https://www.cartoonnetworkindia.com/', 31),

  // Pakistan
  makeChannel('geo-news', 'Geo News', 'pakistan', 'Pakistan', 'news', 'News', 'Urdu', 'Jang Group', 'Pakistani Urdu news channel delivering breaking news and current affairs coverage.', 'https://www.geo.tv/', 32),
  makeChannel('ary-news', 'ARY News', 'pakistan', 'Pakistan', 'news', 'News', 'Urdu', 'ARY Digital Network', '24-hour Urdu news television channel operating from Karachi.', 'https://arynews.tv/', 33),
  makeChannel('a-sports', 'A Sports', 'pakistan', 'Pakistan', 'sports', 'Sports', 'English / Urdu', 'ARY Digital Network', 'Pakistan sports television network covering international cricket, PSL, and major sporting events.', 'https://a-sports.tv/', 34, true),

  // United Kingdom
  makeChannel('bbc-news', 'BBC News', 'united-kingdom', 'United Kingdom', 'news', 'News', 'English', 'British Broadcasting Corporation', 'Global public-service news broadcaster providing international journalism around the clock.', 'https://www.bbc.com/news', 34, true),
  makeChannel('sky-news', 'Sky News', 'united-kingdom', 'United Kingdom', 'news', 'News', 'English', 'Sky Group', 'British 24-hour rolling news network offering UK and world news coverage.', 'https://news.sky.com/', 35),

  // United States
  makeChannel('cnn', 'CNN International', 'united-states', 'United States', 'news', 'News', 'English', 'Warner Bros. Discovery', 'International news network covering world events, business, and live breaking stories.', 'https://edition.cnn.com/', 36),
  makeChannel('bloomberg-tv', 'Bloomberg Television', 'united-states', 'United States', 'business', 'Business', 'English', 'Bloomberg L.P.', 'Global business and financial news television network tracking markets live.', 'https://www.bloomberg.com/live', 37),

  // International
  makeChannel('al-jazeera', 'Al Jazeera English', 'international', 'International', 'news', 'News', 'English', 'Al Jazeera Media Network', 'International English-language news channel delivering global journalism and documentaries.', 'https://www.aljazeera.com/', 38, true),
  makeChannel('dw-english', 'DW English', 'international', 'International', 'news', 'News', 'English', 'Deutsche Welle', 'Germany’s international public broadcaster offering news, culture, and science programs.', 'https://www.dw.com/', 39),
  makeChannel('france-24', 'France 24', 'international', 'International', 'news', 'News', 'English', 'France Médias Monde', 'International news television network broadcasting worldwide perspectives from Paris.', 'https://www.france24.com/en/', 40),

  // Other Countries
  makeChannel('trt-world', 'TRT World', 'other-countries', 'Other Countries', 'news', 'News', 'English', 'Turkish Radio and Television', 'International news platform broadcasting global journalism and investigative documentaries.', 'https://www.trtworld.com/', 41),
  makeChannel('makkah-live', 'Saudi Quran TV', 'saudi-arabia', 'Saudi Arabia', 'islamic', 'Islamic', 'Arabic', 'Saudi Broadcasting Authority', 'Devotional broadcast dedicated to Quran recitation and coverage from Masjid al-Haram.', 'https://www.sba.sa/', 42),

  // Bangladesh Sports / National
  makeChannel('btv-world', 'BTV World', 'bangladesh', 'Bangladesh', 'general-entertainment', 'General Entertainment', 'Bengali', 'Bangladesh Television', 'Global satellite service of Bangladesh Television covering news, sports, and cultural programming.', 'https://www.btv.gov.bd/', 43),

  // India Regional — Kolkata & Bengali
  makeChannel('star-jalsha', 'Star Jalsha', 'india', 'India', 'entertainment', 'Entertainment', 'Bengali', 'JioStar', 'Leading Bengali general entertainment channel serving West Bengal, Kolkata, and global Bengali audiences.', 'https://www.hotstar.com/', 44),
  makeChannel('zee-bangla', 'Zee Bangla', 'india', 'India', 'entertainment', 'Entertainment', 'Bengali', 'Zee Entertainment Enterprises', 'Popular Kolkata-based Bengali drama, reality, and cultural television network.', 'https://www.zee5.com/', 45),
  makeChannel('colors-bangla', 'Colors Bangla', 'india', 'India', 'entertainment', 'Entertainment', 'Bengali', 'Viacom18 / JioStar', 'Bengali entertainment channel showcasing family dramas, films, and reality shows.', 'https://www.jiocinema.com/', 46),
  makeChannel('sun-bangla', 'Sun Bangla', 'india', 'India', 'entertainment', 'Entertainment', 'Bengali', 'Sun TV Network', 'Bengali-language entertainment channel broadcasting serials and regional movies.', 'https://www.sunnxt.com/', 47),
  makeChannel('abp-ananda', 'ABP Ananda', 'india', 'India', 'news', 'News', 'Bengali', 'ABP Network', '24-hour Bengali news channel headquartered in Kolkata covering West Bengal and national news.', 'https://bengali.abplive.com/', 48),
  makeChannel('tv9-bangla', 'TV9 Bangla', 'india', 'India', 'news', 'News', 'Bengali', 'Associated Broadcasting Company', 'Bengali news television channel offering live bulletins from Kolkata and regional bureaus.', 'https://tv9bangla.com/', 49),
  makeChannel('kolkata-tv', 'Kolkata TV', 'india', 'India', 'news', 'News', 'Bengali', 'SST Media', '24-hour Bengali news and current affairs broadcaster based in Kolkata.', 'https://kolkatatvonline.in/', 50),
  makeChannel('news18-bangla', 'News18 Bangla', 'india', 'India', 'news', 'News', 'Bengali', 'Network18', 'Bengali regional news network covering West Bengal, Tripura, and eastern India.', 'https://bengali.news18.com/', 51),
  makeChannel('dd-bangla', 'DD Bangla', 'india', 'India', 'general-entertainment', 'General Entertainment', 'Bengali', 'Prasar Bharati / Doordarshan', 'Public-service Bengali television station broadcasting cultural, educational, and news programs from Kolkata.', 'https://prasarbharati.gov.in/', 52),
  makeChannel('sports18', 'Sports18', 'india', 'India', 'sports', 'Sports', 'English / Hindi', 'Viacom18 / JioStar', 'Indian sports broadcaster covering international cricket, football, tennis, and Olympic events.', 'https://www.jiocinema.com/', 53, true),
  makeChannel('dd-sports', 'DD Sports', 'india', 'India', 'sports', 'Sports', 'English / Hindi', 'Prasar Bharati / Doordarshan', 'India’s national free-to-air public sports channel covering domestic and international sporting events.', 'https://prasarbharati.gov.in/dd-sports/', 54),

  // India Regional — South, West, North, East
  makeChannel('sun-tv', 'Sun TV', 'india', 'India', 'entertainment', 'Entertainment', 'Tamil', 'Sun TV Network', 'Flagship Tamil-language entertainment network serving Tamil Nadu and worldwide viewers.', 'https://www.sunnxt.com/', 55),
  makeChannel('star-vijay', 'Star Vijay', 'india', 'India', 'entertainment', 'Entertainment', 'Tamil', 'JioStar', 'Popular Tamil entertainment channel featuring dramas, comedy, and reality television.', 'https://www.hotstar.com/', 56),
  makeChannel('asianet', 'Asianet', 'india', 'India', 'entertainment', 'Entertainment', 'Malayalam', 'JioStar', 'Leading Malayalam general entertainment channel from Kerala.', 'https://www.hotstar.com/', 57),
  makeChannel('zee-kannada', 'Zee Kannada', 'india', 'India', 'entertainment', 'Entertainment', 'Kannada', 'Zee Entertainment Enterprises', 'Kannada-language entertainment network serving Karnataka.', 'https://www.zee5.com/', 58),
  makeChannel('etv-telugu', 'ETV Telugu', 'india', 'India', 'entertainment', 'Entertainment', 'Telugu', 'Ramoji Group', 'Telugu entertainment television network serving Andhra Pradesh and Telangana.', 'https://www.etvwin.com/', 59),
  makeChannel('zee-marathi', 'Zee Marathi', 'india', 'India', 'entertainment', 'Entertainment', 'Marathi', 'Zee Entertainment Enterprises', 'Marathi entertainment channel serving Maharashtra.', 'https://www.zee5.com/', 60),
  makeChannel('ptc-punjabi', 'PTC Punjabi', 'india', 'India', 'entertainment', 'Entertainment', 'Punjabi', 'PTC Network', 'Punjabi entertainment, music, and cultural network serving Punjab and diaspora viewers.', 'https://www.ptcplay.com/', 61),
  makeChannel('dd-odia', 'DD Odia', 'india', 'India', 'general-entertainment', 'General Entertainment', 'Odia', 'Prasar Bharati / Doordarshan', 'Public-service Odia channel broadcasting news, culture, and educational programs from Odisha.', 'https://prasarbharati.gov.in/', 62),

  // Pakistan Sports
  makeChannel('ptv-sports', 'PTV Sports', 'pakistan', 'Pakistan', 'sports', 'Sports', 'Urdu / English', 'Pakistan Television Corporation', 'National sports network of Pakistan covering international cricket, hockey, and football.', 'https://sports.ptv.com.pk/', 63, true),
  makeChannel('geo-super', 'Geo Super', 'pakistan', 'Pakistan', 'sports', 'Sports', 'Urdu / English', 'Jang Group', 'Dedicated Pakistani sports television channel covering cricket leagues and global sports.', 'https://www.geosuper.tv/', 64),

  // South Africa Sports
  makeChannel('supersport', 'SuperSport', 'south-africa', 'South Africa', 'sports', 'Sports', 'English', 'MultiChoice', 'Premier African sports network covering cricket, football, rugby, tennis, and motorsports.', 'https://supersport.com/', 65, true),
  makeChannel('sabc-sport', 'SABC Sport', 'south-africa', 'South Africa', 'sports', 'Sports', 'English', 'South African Broadcasting Corporation', 'Public-service South African sports network covering football, cricket, rugby, and athletics.', 'https://www.sabcsport.com/', 66),

  // Australia Sports
  makeChannel('fox-sports-au', 'Fox Sports Australia', 'australia', 'Australia', 'sports', 'Sports', 'English', 'Foxtel Group', 'Major Australian sports network covering cricket, rugby league, AFL, football, and motorsports.', 'https://www.foxsports.com.au/', 67, true),
  makeChannel('kayo-sports', 'Kayo Sports', 'australia', 'Australia', 'sports', 'Sports', 'English', 'Hubbl / Foxtel Group', 'Australian sports streaming service carrying live cricket, AFL, NRL, F1, and tennis.', 'https://kayosports.com.au/', 68),
  makeChannel('seven-sport', 'Seven Sport (7plus)', 'australia', 'Australia', 'sports', 'Sports', 'English', 'Seven Network', 'Australian free-to-air broadcaster covering international cricket, AFL, and Olympic events.', 'https://7plus.com.au/sport', 69),
  makeChannel('nine-wwos', 'Nine Wide World of Sports', 'australia', 'Australia', 'sports', 'Sports', 'English', 'Nine Network', 'Australian free-to-air sports broadcaster covering rugby league, tennis Grand Slams, and cricket.', 'https://wwos.nine.com.au/', 70),
  makeChannel('ten-sport-au', '10 Sport', 'australia', 'Australia', 'sports', 'Sports', 'English', 'Network 10', 'Australian network covering football, motorsports, and domestic sports programming.', 'https://10play.com.au/sport', 71),

  // United Kingdom / England Sports
  makeChannel('sky-sports', 'Sky Sports', 'united-kingdom', 'United Kingdom', 'sports', 'Sports', 'English', 'Sky Group', 'UK flagship sports broadcaster covering Premier League football, cricket, F1, golf, and tennis.', 'https://www.skysports.com/', 72, true),
  makeChannel('tnt-sports', 'TNT Sports', 'united-kingdom', 'United Kingdom', 'sports', 'Sports', 'English', 'Warner Bros. Discovery / BT', 'UK sports network covering Champions League football, rugby, cricket, and MotoGP.', 'https://www.tntsports.co.uk/', 73),
  makeChannel('bbc-sport', 'BBC Sport', 'united-kingdom', 'United Kingdom', 'sports', 'Sports', 'English', 'British Broadcasting Corporation', 'UK public-service sports portal covering football, cricket, Wimbledon, rugby, and Olympics.', 'https://www.bbc.com/sport', 74),
  makeChannel('itv-sport', 'ITV Sport', 'united-kingdom', 'United Kingdom', 'sports', 'Sports', 'English', 'ITV plc', 'UK free-to-air sports broadcaster covering international football, rugby, and racing.', 'https://www.itv.com/sport', 75),
  makeChannel('channel-4-sport', 'Channel 4 Sport', 'united-kingdom', 'United Kingdom', 'sports', 'Sports', 'English', 'Channel Four Television', 'UK public broadcaster covering Formula 1 highlights, Paralympics, and international sports.', 'https://www.channel4.com/collection/sport', 76),

  // New Zealand Sports
  makeChannel('sky-sport-nz', 'Sky Sport NZ', 'new-zealand', 'New Zealand', 'sports', 'Sports', 'English', 'Sky Network Television', 'New Zealand sports broadcaster covering rugby, cricket, football, netball, and motorsports.', 'https://www.sky.co.nz/sport', 77),
  makeChannel('tvnz-sport', 'TVNZ Sport', 'new-zealand', 'New Zealand', 'sports', 'Sports', 'English', 'Television New Zealand', 'New Zealand public broadcaster featuring free-to-air cricket and national sporting events.', 'https://www.tvnz.co.nz/shows/sport', 78),

  // West Indies & Caribbean Sports
  makeChannel('sportsmax', 'SportsMax', 'west-indies', 'West Indies & Caribbean', 'sports', 'Sports', 'English', 'Digicel Group', 'Premier Caribbean sports broadcaster covering West Indies cricket, football, and athletics.', 'https://www.sportsmax.tv/', 79, true),

  // UAE & Middle East Sports
  makeChannel('dubai-sports', 'Dubai Sports', 'united-arab-emirates', 'United Arab Emirates', 'sports', 'Sports', 'Arabic / English', 'Dubai Media Incorporated', 'Official sports television channel of Dubai covering football, tennis, and regional leagues.', 'https://www.dmi.ae/dubaisports/', 80),
  makeChannel('abu-dhabi-sports', 'Abu Dhabi Sports', 'united-arab-emirates', 'United Arab Emirates', 'sports', 'Sports', 'Arabic / English', 'Abu Dhabi Media', 'Middle East sports broadcaster covering football, motorsports, and combat sports.', 'https://adsports.ae/', 81),
  makeChannel('sharjah-sports', 'Sharjah Sports', 'united-arab-emirates', 'United Arab Emirates', 'sports', 'Sports', 'Arabic', 'Sharjah Broadcasting Authority', 'Sports channel from Sharjah broadcasting football, handball, cycling, and athletics.', 'https://sba.net.ae/en/tv/sharjah-sports/', 82),
  makeChannel('bein-sports', 'beIN Sports', 'qatar', 'Qatar', 'sports', 'Sports', 'Arabic / English', 'beIN Media Group', 'International sports network covering Champions League football, tennis, basketball, and motorsports.', 'https://www.beinsports.com/', 83, true),

  // Additional Kolkata & West Bengal (Bengali) Channels
  makeChannel('aakaash-aath', 'Aakaash Aath', 'india', 'India', 'entertainment', 'Entertainment', 'Bengali', 'Aakaash Aath', 'Popular Kolkata-based Bengali family entertainment channel featuring classic dramas, telefilms, and news.', 'http://www.aakashaath.com/', 84, true),
  makeChannel('sony-aath', 'Sony Aath', 'india', 'India', 'entertainment', 'Entertainment', 'Bengali', 'Culver Max Entertainment', 'Kolkata Bengali entertainment channel known for comedy, animation, crime shows, and movies.', 'https://www.aath.in/', 85, true),
  makeChannel('rupasi-bangla', 'Rupasi Bangla', 'india', 'India', 'entertainment', 'Entertainment', 'Bengali', 'Brand Value Communications', 'West Bengal Bengali general entertainment channel broadcasting serials, talk shows, and cultural programs.', 'https://www.ruposhibangla.in/', 86, true),
  makeChannel('enterr-10-bangla', 'Enterr 10 Bangla', 'india', 'India', 'entertainment', 'Entertainment', 'Bengali', 'Enterr10 Television', 'Bengali entertainment channel featuring dramas, reality shows, and dubbed cinema.', '', 87),
  makeChannel('khushboo-bangla', 'Khushboo Bangla', 'india', 'India', 'movies', 'Movies', 'Bengali', 'Manoranjan TV Group', 'Bengali movie and entertainment channel airing classic and popular regional films.', '', 88, true),
  makeChannel('sonar-bangla', 'Sonar Bangla', 'india', 'India', 'movies', 'Movies', 'Bengali', 'Sonar Bangla', 'Bengali-language movie and entertainment channel serving West Bengal viewers.', '', 89),
  makeChannel('tolly-tv', 'Tolly TV', 'india', 'India', 'movies', 'Movies', 'Bengali', 'Tolly TV', 'Regional movie and Tollywood entertainment channel.', '', 90),
  makeChannel('sangeet-bangla', 'Sangeet Bangla', 'india', 'India', 'music', 'Music', 'Bengali', 'Media Worldwide Limited', '24-hour Bengali music television channel broadcasting Kolkata film songs and music videos.', 'https://www.sangeetbangla.com/', 91, true),
  makeChannel('dhoom-music', 'Dhoom Music', 'india', 'India', 'music', 'Music', 'Bengali', 'Dhoom Music', 'Popular Kolkata Bengali music channel playing modern film tracks and youth hits.', '', 92),
  makeChannel('r-plus', 'R Plus', 'india', 'India', 'general-entertainment', 'General Entertainment', 'Bengali', 'R Plus Network', 'Kolkata Bengali infotainment and news-entertainment television channel.', 'https://rplus.in/', 93),
  makeChannel('r-plus-gold', 'R Plus Gold', 'india', 'India', 'general-entertainment', 'General Entertainment', 'Bengali', 'R Plus Network', 'Kolkata Bengali classic entertainment, lifestyle, and cultural television channel.', 'https://rplus.in/', 94),
  makeChannel('republic-bangla', 'Republic Bangla', 'india', 'India', 'news', 'News', 'Bengali', 'ARG Outlier Media', '24-hour Bengali news channel broadcasting live coverage and debates from Kolkata.', 'https://www.republicworld.com/', 95, true),
  makeChannel('zee-24-ghanta', 'Zee 24 Ghanta', 'india', 'India', 'news', 'News', 'Bengali', 'Zee Media Corporation', 'Leading 24-hour Bengali news network headquartered in Kolkata.', 'https://zeenews.india.com/bengali/', 96, true),
  makeChannel('akd-calcutta-news', 'AKD Calcutta News', 'india', 'India', 'news', 'News', 'Bengali', 'AKD Network', '24-hour Kolkata news channel covering West Bengal politics, sports, and current affairs.', 'https://calcuttanews.tv/', 97),
  makeChannel('news-live-bangla', 'News Live Bangla', 'india', 'India', 'news', 'News', 'Bengali', 'News Live Bangla', 'Regional Bengali news and breaking updates channel.', '', 98),
  makeChannel('high-news', 'High News', 'india', 'India', 'news', 'News', 'Bengali', 'High News Network', 'Kolkata-based Bengali news and current affairs channel.', 'https://www.highnewslive.com/', 99),
  makeChannel('bangla-jago', 'Bangla Jago', 'india', 'India', 'news', 'News', 'Bengali', 'Bangla Jago', 'Bengali news and regional journalism channel from West Bengal.', '', 100),
  makeChannel('ktv-bangla', 'KTV Bangla', 'india', 'India', 'news', 'News', 'Bengali', 'KTV Bangla', 'Bengali news and infotainment broadcaster serving West Bengal.', 'https://ktvbangla.com/', 101),
  makeChannel('akhon-kolkata', 'Akhon Kolkata', 'india', 'India', 'news', 'News', 'Bengali', 'Akhon Kolkata', 'Local Kolkata news and city affairs Bengali channel.', '', 102),
  makeChannel('raatdin-bangla', 'Raatdin Bangla', 'india', 'India', 'news', 'News', 'Bengali', 'Raatdin Bangla', '24-hour Bengali news channel from Kolkata.', '', 103),
  makeChannel('nk-tv-bangla', 'NK TV Bangla', 'india', 'India', 'news', 'News', 'Bengali', 'NK TV', 'Bengali news and regional coverage channel.', 'https://www.nktvbangla.com/', 104),
  makeChannel('rongeen-tv', 'Rongeen TV', 'india', 'India', 'kids', 'Kids', 'Bengali', 'Biswa Bangla Network', 'Kolkata-based Bengali kids animation and family television channel.', 'http://rongeentv.com/', 105),
  makeChannel('jalsha-movies', 'Jalsha Movies', 'india', 'India', 'movies', 'Movies', 'Bengali', 'JioStar', 'Dedicated Kolkata Bengali movie channel airing Tollywood blockbusters and premieres.', 'https://www.hotstar.com/', 106),
  makeChannel('zee-bangla-cinema', 'Zee Bangla Cinema', 'india', 'India', 'movies', 'Movies', 'Bengali', 'Zee Entertainment Enterprises', 'Bengali movie network showcasing modern hits and classic Tollywood cinema.', 'https://www.zee5.com/', 107),
  makeChannel('colors-bangla-cinema', 'Colors Bangla Cinema', 'india', 'India', 'movies', 'Movies', 'Bengali', 'Viacom18 / JioStar', '24-hour Bengali movie channel featuring family dramas, action, and classic films.', 'https://www.jiocinema.com/', 108),
  makeChannel('zee-bangla-sonar', 'Zee Bangla Sonar', 'india', 'India', 'movies', 'Movies', 'Bengali', 'Zee Entertainment Enterprises', 'Classic Bengali cinema and nostalgic entertainment channel from Zee.', 'https://www.zee5.com/', 109),

  // Indian Movie Channels (Hindi, Bollywood, South & Regional)
  makeChannel('goldmines', 'Goldmines', 'india', 'India', 'movies', 'Movies', 'Hindi', 'Goldmines Telefilms', 'Popular free-to-air Indian movie channel featuring Hindi and dubbed South Indian blockbusters.', 'https://goldmines.co.in/', 110, true),
  makeChannel('goldmines-bollywood', 'Goldmines Bollywood', 'india', 'India', 'movies', 'Movies', 'Hindi', 'Goldmines Telefilms', '24-hour Bollywood movie network airing classic and hit Hindi films.', 'https://goldmines.co.in/', 111, true),
  makeChannel('goldmines-movies', 'Goldmines Movies', 'india', 'India', 'movies', 'Movies', 'Hindi', 'Goldmines Telefilms', 'Dedicated Indian movie channel featuring action, drama, and dubbed cinema.', 'https://goldmines.co.in/', 112, true),
  makeChannel('goldmines-action', 'Goldmines Action', 'india', 'India', 'movies', 'Movies', 'Hindi', 'Goldmines Telefilms', 'Non-stop Hindi and South Indian action movie channel.', 'https://goldmines.co.in/', 113),
  makeChannel('goldmines-2', 'Goldmines 2', 'india', 'India', 'movies', 'Movies', 'Hindi', 'Goldmines Telefilms', 'Second movie channel from Goldmines airing dubbed blockbusters and family films.', 'https://goldmines.co.in/', 114),
  makeChannel('b4u-movies', 'B4U Movies', 'india', 'India', 'movies', 'Movies', 'Hindi', 'B4U Network', 'Global Hindi movie channel broadcasting Bollywood hits, premieres, and classics.', 'http://b4umovies.in/', 115, true),
  makeChannel('b4u-kadak', 'B4U Kadak', 'india', 'India', 'movies', 'Movies', 'Hindi', 'B4U Network', 'Popular Indian movie channel featuring dubbed South Indian action and comedy hits.', 'http://b4umovies.in/', 116, true),
  makeChannel('b4u-bhojpuri', 'B4U Bhojpuri', 'india', 'India', 'movies', 'Movies', 'Bhojpuri', 'B4U Network', '24-hour Bhojpuri cinema and entertainment movie channel.', 'http://b4umovies.in/', 117),
  makeChannel('sony-max', 'Sony Max', 'india', 'India', 'movies', 'Movies', 'Hindi', 'Culver Max Entertainment', 'Flagship Hindi movie channel showing Bollywood blockbusters and classic cinema.', 'https://www.sonymax.tv/', 118, true),
  makeChannel('zee-cinema', 'Zee Cinema', 'india', 'India', 'movies', 'Movies', 'Hindi', 'Zee Entertainment Enterprises', 'Leading Hindi movie channel featuring Bollywood releases and golden classics.', 'https://zeecinema.zee5.com/', 119, true),
  makeChannel('colors-cineplex', 'Colors Cineplex', 'india', 'India', 'movies', 'Movies', 'Hindi', 'Viacom18 / JioStar', 'Hindi movie network showcasing recent theatrical releases and popular action films.', 'https://www.colorstv.com/us/', 120),
  makeChannel('anmol-cinema', 'Anmol Cinema', 'india', 'India', 'movies', 'Movies', 'Hindi', 'Zee Entertainment Enterprises', 'Free-to-air Hindi movie channel featuring family entertainers and classic Bollywood films.', 'https://www.zee5.com/live-tv/anmol-cinema/0-9-zeeanmolcinema', 121),
  makeChannel('manoranjan-movies', 'Manoranjan Movies', 'india', 'India', 'movies', 'Movies', 'Hindi', 'Manoranjan TV Group', 'Indian movie channel airing Hindi films and dubbed South Indian cinema.', 'http://www.manoranjantv.com/ManoranjanMovies.aspx', 122),
  makeChannel('manoranjan-grand', 'Manoranjan Grand', 'india', 'India', 'movies', 'Movies', 'Hindi', 'Manoranjan TV Group', 'Free-to-air Hindi and regional movie entertainment network.', 'http://www.manoranjantv.com/ManoranjanGrand.aspx', 123),
  makeChannel('all-time-movies', 'All Time Movies', 'india', 'India', 'movies', 'Movies', 'Hindi', 'All Time Movies', '24-hour Indian movie channel broadcasting Bollywood and dubbed hits.', '', 124),
  makeChannel('maha-movie', 'Maha Movie', 'india', 'India', 'movies', 'Movies', 'Hindi', 'Maha Movie', 'Indian movie channel featuring Hindi cinema and dubbed action titles.', 'http://www.mahamovie.in/', 125),
  makeChannel('studio-one-plus', 'Studio One +', 'india', 'India', 'movies', 'Movies', 'Hindi', 'Studio One +', 'Indian movie channel airing Bollywood hits and classic cinema.', '', 126),
  makeChannel('pitaara', 'Pitaara', 'india', 'India', 'movies', 'Movies', 'Punjabi', 'Pitaara TV', 'World’s first dedicated Punjabi movie channel featuring Pollywood hits.', '', 127),
  makeChannel('etv-cinema', 'ETV Cinema', 'india', 'India', 'movies', 'Movies', 'Telugu', 'ETV Network', '24-hour Telugu movie channel broadcasting classic and modern Tollywood films.', 'http://www.etv.co.in/channels/home?channelId=8', 128),
  makeChannel('asianet-movies', 'Asianet Movies', 'india', 'India', 'movies', 'Movies', 'Malayalam', 'JioStar', 'Dedicated Malayalam movie channel featuring Mollywood blockbusters and evergreen hits.', 'https://www.asianet.co.in/', 129),
  makeChannel('star-maa-movies', 'Star Maa Movies', 'india', 'India', 'movies', 'Movies', 'Telugu', 'JioStar', 'Popular Telugu movie channel airing superhit films and premieres.', 'https://www.hotstar.com/in/channels/maa-movies', 130),
  makeChannel('the-movie-club', 'The Movie Club', 'india', 'India', 'movies', 'Movies', 'Hindi / English', 'The Movie Club', 'Movie channel broadcasting popular Indian and international cinema.', '', 131),
  makeChannel('star-gold', 'Star Gold', 'india', 'India', 'movies', 'Movies', 'Hindi', 'JioStar', 'Major Bollywood movie network featuring premieres and blockbuster Hindi cinema.', 'https://www.hotstar.com/', 132),
  makeChannel('sony-max-2', 'Sony Max 2', 'india', 'India', 'movies', 'Movies', 'Hindi', 'Culver Max Entertainment', 'Evergreen Hindi cinema channel dedicated to iconic Bollywood classics.', 'https://www.sonyliv.com/', 133),
  makeChannel('zee-bollywood', 'Zee Bollywood', 'india', 'India', 'movies', 'Movies', 'Hindi', 'Zee Entertainment Enterprises', 'Dedicated Bollywood movie channel featuring masala entertainers and hits.', 'https://www.zee5.com/', 134),
  makeChannel('and-pictures', '&pictures', 'india', 'India', 'movies', 'Movies', 'Hindi', 'Zee Entertainment Enterprises', 'Interactive Hindi movie channel airing modern Bollywood films.', 'https://andtv.zee5.com/', 135),
  makeChannel('colors-cineplex-bollywood', 'Colors Cineplex Bollywood', 'india', 'India', 'movies', 'Movies', 'Hindi', 'Viacom18 / JioStar', '24-hour Bollywood cinema channel from the Colors Cineplex network.', 'https://www.jiocinema.com/', 136),
  makeChannel('movies-now', 'Movies Now', 'india', 'India', 'movies', 'Movies', 'English', 'Times Network', 'Indian English movie channel airing Hollywood action and blockbuster films.', '', 137),

  // Kids & Cartoons — Nickelodeon India (Bengali dubbed) & Live Cartoon Channels
  makeChannel('nickelodeon-india-bengali', 'Nickelodeon India (Bengali)', 'india', 'India', 'kids', 'Kids', 'Bengali / Hindi', 'Viacom18 / JioStar', 'Nickelodeon India cartoon channel with Bengali audio feed (Motu Patlu, Shiva, Rudra). Paid broadcaster — requires an authorized direct stream URL from Admin Panel or watch on the official broadcaster app.', 'http://www.nickindia.com/', 138, true),
  makeChannel('sonic-nickelodeon', 'Sonic Nickelodeon', 'india', 'India', 'kids', 'Kids', 'Bengali / Hindi', 'Viacom18 / JioStar', 'Indian action cartoon channel from Nickelodeon India. Official website only unless an authorized stream URL is configured.', 'http://www.sonicgang.com/', 139),
  makeChannel('nick-jr-india', 'Nick Jr. India', 'india', 'India', 'kids', 'Kids', 'Bengali / Hindi / English', 'Viacom18 / JioStar', 'Preschool kids animation channel by Nickelodeon India.', 'http://nickjrindia.com/', 140),
  makeChannel('etv-balya-bharat-bangla', 'ETV Balya Bharat Bangla', 'india', 'India', 'kids', 'Kids', 'Bengali', 'ETV Network', 'Dedicated Bengali-language kids cartoon and animation channel from ETV.', 'https://www.etvwin.com/', 141),
  makeChannel('sony-yay', 'Sony Yay!', 'india', 'India', 'kids', 'Kids', 'Bengali / Hindi', 'Culver Max Entertainment', 'Popular Indian kids cartoon channel featuring Bengali & Hindi dubbed comedy shows.', 'https://www.sonyyay.com/', 142),
  makeChannel('pogo', 'Pogo', 'india', 'India', 'kids', 'Kids', 'Bengali / Hindi', 'Warner Bros. Discovery', 'Classic Indian kids cartoon channel featuring Chhota Bheem and animation shows.', 'https://www.pogo.tv/', 143),
  makeChannel('discovery-kids', 'Discovery Kids', 'india', 'India', 'kids', 'Kids', 'Hindi / English', 'Warner Bros. Discovery', 'Indian kids cartoon and adventure animation channel.', 'http://dkids.co.in/', 144, true),
  makeChannel('epic-kids', 'Epic Kids', 'india', 'India', 'kids', 'Kids', 'Hindi', 'IN10 Media (Gubbare)', 'Indian kids entertainment and cartoon channel (Gubbare / Epic Kids).', 'https://www.in10media.com/gubbare', 145),
  makeChannel('green-gold-tv', 'Green Gold TV', 'india', 'India', 'kids', 'Kids', 'Hindi / English', 'Green Gold Animation', 'Official animation channel from the creators of Chhota Bheem and Mighty Raju.', 'https://greengold.tv/', 146, true),
  makeChannel('the-jungle-book', 'The Jungle Book', 'india', 'India', 'kids', 'Kids', 'English / Hindi', 'The Jungle Book', 'Animated cartoon channel airing classic Jungle Book adventures for kids.', '', 147),
  makeChannel('zb-cartoon', 'ZB Cartoon', 'india', 'India', 'kids', 'Kids', 'Hindi / Bengali', 'Zillar Barta', 'South Asian cartoon and kids animation channel.', 'https://www.zillarbarta.com/', 148),
  makeChannel('unique-tv-kids', 'Unique TV', 'india', 'India', 'kids', 'Kids', 'Hindi / English', 'Cobol TV', 'Kids entertainment and family-friendly cartoon channel.', 'https://coboltv.com/', 149),
  makeChannel('nickelodeon-global', 'Nickelodeon', 'international', 'International', 'kids', 'Kids', 'English / International', 'Paramount Global', 'International Nickelodeon live cartoon stream (SpongeBob, animated classics & youth shows). Note: audio is international/English, not Bengali dub.', 'https://www.nick.com/', 150, true),
  makeChannel('nick-jr-global', 'Nick Jr.', 'international', 'International', 'kids', 'Kids', 'English / International', 'Paramount Global', 'International Nick Jr. live preschool cartoon channel.', 'https://www.nickjr.com/', 151, true),

  // Live Sports Channels (Verified public streams + official broadcasters)
  makeChannel('fifa-plus', 'FIFA+', 'united-kingdom', 'United Kingdom', 'sports', 'Sports', 'English', 'FIFA', 'Official FIFA+ live football channel featuring live matches, tournaments, highlights, and football originals.', 'https://www.plus.fifa.com/', 152, true),
  makeChannel('bein-sports-xtra', 'beIN SPORTS XTRA', 'united-states', 'United States', 'sports', 'Sports', 'English', 'beIN Media Group', 'Free-to-air live sports channel featuring football, combat sports, cycling, and studio coverage.', 'https://www.beinsportsxtra.com/', 153, true),
  makeChannel('tennis-channel', 'Tennis Channel', 'united-states', 'United States', 'sports', 'Sports', 'English', 'Sinclair Broadcast Group', 'Dedicated 24/7 live tennis channel covering ATP, WTA, highlights, and tournament analysis.', 'https://tennischannel.com/', 154, true),
  makeChannel('nba-tv', 'NBA TV', 'united-states', 'United States', 'sports', 'Sports', 'English', 'NBA Media Ventures', 'Live basketball coverage, game highlights, analysis, and classic NBA matchups.', 'https://www.nba.com/watch', 155, true),
  makeChannel('sportsgrid', 'SportsGrid', 'united-states', 'United States', 'sports', 'Sports', 'English', 'SportsGrid Inc.', '24/7 live sports news, scores, game previews, and real-time match analysis across major leagues.', 'https://www.sportsgrid.com/', 156, true),
  makeChannel('eurosport-1', 'Eurosport 1', 'france', 'France', 'sports', 'Sports', 'French / European', 'Warner Bros. Discovery', 'Pan-European live sports network broadcasting cycling, tennis, motorsport, football, and athletics.', 'https://www.eurosport.com/', 157, true),
  makeChannel('trace-sport-stars', 'Trace Sport Stars', 'france', 'France', 'sports', 'Sports', 'English / French', 'TRACE Group', 'International sports lifestyle and athlete channel covering football, basketball, and global sporting culture.', 'https://trace.plus/', 158, false),
  makeChannel('willow-sports', 'Willow Sports', 'united-states', 'United States', 'sports', 'Sports', 'English', 'Willow TV', 'Dedicated cricket sports channel covering international and T20 league cricket. Note: browser CORS may be restricted by the broadcaster — plays best via the Smart TV M3U playlist player on /download.', 'https://www.willow.tv/', 159, true),
  makeChannel('red-bull-tv', 'Red Bull TV', 'international', 'International', 'sports', 'Sports', 'English', 'Red Bull Media House', 'Live motorsports, extreme sports, cycling, cliff diving, and adventure events. Note: plays best via the Smart TV M3U playlist player on /download if browser CORS is blocked.', 'https://www.redbull.com/tv', 160, true),
  makeChannel('cricket-gold', 'Cricket Gold', 'australia', 'Australia', 'sports', 'Sports', 'English', 'Cricket Australia', 'Official Cricket Australia archive & highlights channel featuring classic Australia matches and replays (does not air live ongoing international Tests).', 'https://www.cricket.com.au/cricket-gold', 161, true),
  makeChannel('fox-sports-news', 'Fox Sports News', 'australia', 'Australia', 'sports', 'Sports', 'English', 'Foxtel / Fox Sports Australia', '24/7 Australian sports news covering international cricket, AFL, NRL, football, and live match updates.', 'https://www.foxtel.com.au/tv-guide/channel/Fox-Sports-News/FSN/', 162, true),
  makeChannel('ten-sports-pakistan', 'Ten Sports Pakistan', 'pakistan', 'Pakistan', 'sports', 'Sports', 'English / Urdu', 'Ten Sports', 'Live sports network covering international cricket, football, wrestling, and global sporting events.', '', 163, true),
  makeChannel('m-sports', 'M Sports', 'pakistan', 'Pakistan', 'sports', 'Sports', 'Urdu / English', 'M Sports PK', 'South Asian live sports channel featuring cricket, football, and domestic sports programming.', 'https://msports.pk/live/', 164, false),
  makeChannel('eurovision-sport', 'Eurovision Sport', 'united-kingdom', 'United Kingdom', 'sports', 'Sports', 'English', 'EBU / Eurovision', 'European public-service live sports streaming platform featuring athletics, aquatics, and international championships.', 'https://eurovisionsport.com/en/home', 165, false),
  makeChannel('w-sport', 'W-Sport', 'south-africa', 'South Africa', 'sports', 'Sports', 'English', 'W-Sport', 'Dedicated international women’s sports network covering football, cricket, motorsport, and athletics.', 'https://www.w-sport.com/', 166, false),
  makeChannel('kabaddi-24x7', 'Kabaddi 24x7', 'india', 'India', 'sports', 'Sports', 'Hindi / English', 'Kabaddi 24x7', 'Dedicated 24/7 Indian sports channel covering live kabaddi and regional tournaments.', '', 167, false),
];

export const DEFAULT_APP_SETTINGS: AppSettings = {
  appName: 'SSM TV',
  appLogoUrl: '/src/assets/images/ssm_tv_logo_1798400368449.jpg',
  splashEnabled: true,
  themeAccent: 'cyan',
  defaultCountryId: 'all',
  defaultCategoryId: 'all',
  autoplayEnabled: false,
  autoFailoverEnabled: true,
  mutedStart: false,
  contactEmail: 'shahinsmritemirza642@gmail.com',
  contactUrl: '',
  privacyPolicy: `SSM TV Privacy Policy

SSM TV respects viewer privacy. When you sign in, we store your email address, display name, favorites list, and watch history strictly inside your protected Cloud Firestore profile.

We do not sell personal information to third parties. Broken stream reports are visible only to you and authorized SSM TV administrators for troubleshooting.

External broadcaster websites and authorized streams operate under their own privacy terms.`,
  termsAndConditions: `SSM TV Terms & Conditions

SSM TV is a live television directory and authorized stream player. All trademarks, channel names, and official broadcaster links belong to their respective owners.

Administrators may only configure direct stream URLs that are legally authorized or publicly licensed for redistribution. SSM TV does not bypass DRM, geo-restrictions, authentication walls, or copyright protections.

By using SSM TV, you agree to comply with applicable broadcast licensing laws in your jurisdiction.`,
  appVersion: '2.0.0',
  directorySeeded: false,
};

export function buildEmptyServerSlots(channelId: string): Omit<StreamServer, 'createdAt' | 'updatedAt'>[] {
  return [1, 2, 3, 4, 5].map((slot) => ({
    id: `${channelId}_s${slot}`,
    channelId,
    serverSlot: slot,
    serverName: `Server ${slot}`,
    streamUrl: '',
    protocol: 'HLS',
    quality: slot === 1 ? '1080p' : slot === 2 ? '720p' : 'Auto',
    priority: slot,
    isActive: false,
    userAgent: '',
    referer: '',
    customHeaders: '',
    lastStatus: 'no_stream',
    lastError: 'No authorized direct stream URL configured.',
  }));
}
