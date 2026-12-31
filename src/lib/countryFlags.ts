import type { Country } from '../types/tv';

export function countryCodeToFlag(code?: string): string {
  if (!code) return '🌐';
  const cc = code.trim().toUpperCase();
  if (cc === 'INT' || cc === 'OTH' || cc === 'WI' || cc === 'ALL' || !/^[A-Z]{2}$/.test(cc)) {
    return cc === 'WI' ? '🏏' : '🌐';
  }
  const offset = 127397;
  return String.fromCodePoint(cc.charCodeAt(0) + offset, cc.charCodeAt(1) + offset);
}

// Comprehensive global country & region list covering all requested areas + Other Countries
export const GLOBAL_COUNTRIES: Country[] = [
  // South Asia
  { id: 'bangladesh', name: 'Bangladesh', code: 'BD', region: 'South Asia', sortOrder: 1, isActive: true },
  { id: 'india', name: 'India', code: 'IN', region: 'South Asia', sortOrder: 2, isActive: true },
  { id: 'pakistan', name: 'Pakistan', code: 'PK', region: 'South Asia', sortOrder: 3, isActive: true },
  { id: 'nepal', name: 'Nepal', code: 'NP', region: 'South Asia', sortOrder: 4, isActive: true },
  { id: 'sri-lanka', name: 'Sri Lanka', code: 'LK', region: 'South Asia', sortOrder: 5, isActive: true },
  { id: 'bhutan', name: 'Bhutan', code: 'BT', region: 'South Asia', sortOrder: 6, isActive: true },
  { id: 'afghanistan', name: 'Afghanistan', code: 'AF', region: 'South Asia', sortOrder: 7, isActive: true },

  // Africa
  { id: 'south-africa', name: 'South Africa', code: 'ZA', region: 'Africa', sortOrder: 8, isActive: true },
  { id: 'zimbabwe', name: 'Zimbabwe', code: 'ZW', region: 'Africa', sortOrder: 9, isActive: true },
  { id: 'kenya', name: 'Kenya', code: 'KE', region: 'Africa', sortOrder: 10, isActive: true },
  { id: 'nigeria', name: 'Nigeria', code: 'NG', region: 'Africa', sortOrder: 11, isActive: true },
  { id: 'ghana', name: 'Ghana', code: 'GH', region: 'Africa', sortOrder: 12, isActive: true },

  // Oceania & UK / Ireland
  { id: 'australia', name: 'Australia', code: 'AU', region: 'Oceania', sortOrder: 13, isActive: true },
  { id: 'new-zealand', name: 'New Zealand', code: 'NZ', region: 'Oceania', sortOrder: 14, isActive: true },
  { id: 'united-kingdom', name: 'United Kingdom', code: 'GB', region: 'Europe', sortOrder: 15, isActive: true },
  { id: 'ireland', name: 'Ireland', code: 'IE', region: 'Europe', sortOrder: 16, isActive: true },

  // North America, Latin America & Caribbean
  { id: 'united-states', name: 'United States', code: 'US', region: 'North America', sortOrder: 17, isActive: true },
  { id: 'canada', name: 'Canada', code: 'CA', region: 'North America', sortOrder: 18, isActive: true },
  { id: 'west-indies', name: 'West Indies & Caribbean', code: 'JM', region: 'Caribbean', sortOrder: 19, isActive: true },
  { id: 'trinidad-and-tobago', name: 'Trinidad & Tobago', code: 'TT', region: 'Caribbean', sortOrder: 20, isActive: true },
  { id: 'barbados', name: 'Barbados', code: 'BB', region: 'Caribbean', sortOrder: 21, isActive: true },
  { id: 'guyana', name: 'Guyana', code: 'GY', region: 'Caribbean', sortOrder: 22, isActive: true },
  { id: 'brazil', name: 'Brazil', code: 'BR', region: 'Latin America', sortOrder: 23, isActive: true },
  { id: 'argentina', name: 'Argentina', code: 'AR', region: 'Latin America', sortOrder: 24, isActive: true },
  { id: 'mexico', name: 'Mexico', code: 'MX', region: 'Latin America', sortOrder: 25, isActive: true },

  // Middle East
  { id: 'united-arab-emirates', name: 'United Arab Emirates', code: 'AE', region: 'Middle East', sortOrder: 26, isActive: true },
  { id: 'saudi-arabia', name: 'Saudi Arabia', code: 'SA', region: 'Middle East', sortOrder: 27, isActive: true },
  { id: 'qatar', name: 'Qatar', code: 'QA', region: 'Middle East', sortOrder: 28, isActive: true },
  { id: 'kuwait', name: 'Kuwait', code: 'KW', region: 'Middle East', sortOrder: 29, isActive: true },
  { id: 'oman', name: 'Oman', code: 'OM', region: 'Middle East', sortOrder: 30, isActive: true },
  { id: 'bahrain', name: 'Bahrain', code: 'BH', region: 'Middle East', sortOrder: 31, isActive: true },

  // Europe
  { id: 'france', name: 'France', code: 'FR', region: 'Europe', sortOrder: 32, isActive: true },
  { id: 'germany', name: 'Germany', code: 'DE', region: 'Europe', sortOrder: 33, isActive: true },
  { id: 'italy', name: 'Italy', code: 'IT', region: 'Europe', sortOrder: 34, isActive: true },
  { id: 'spain', name: 'Spain', code: 'ES', region: 'Europe', sortOrder: 35, isActive: true },
  { id: 'portugal', name: 'Portugal', code: 'PT', region: 'Europe', sortOrder: 36, isActive: true },
  { id: 'turkey', name: 'Turkey', code: 'TR', region: 'Europe / Asia', sortOrder: 37, isActive: true },

  // Southeast & East Asia
  { id: 'malaysia', name: 'Malaysia', code: 'MY', region: 'Southeast Asia', sortOrder: 38, isActive: true },
  { id: 'singapore', name: 'Singapore', code: 'SG', region: 'Southeast Asia', sortOrder: 39, isActive: true },
  { id: 'indonesia', name: 'Indonesia', code: 'ID', region: 'Southeast Asia', sortOrder: 40, isActive: true },
  { id: 'thailand', name: 'Thailand', code: 'TH', region: 'Southeast Asia', sortOrder: 41, isActive: true },
  { id: 'japan', name: 'Japan', code: 'JP', region: 'East Asia', sortOrder: 42, isActive: true },
  { id: 'south-korea', name: 'South Korea', code: 'KR', region: 'East Asia', sortOrder: 43, isActive: true },
  { id: 'china', name: 'China', code: 'CN', region: 'East Asia', sortOrder: 44, isActive: true },

  // Global Buckets
  { id: 'international', name: 'International', code: 'INT', region: 'Global', sortOrder: 45, isActive: true },
  { id: 'other-countries', name: 'Other Countries', code: 'OTH', region: 'Global', sortOrder: 46, isActive: true },
];

export const COUNTRY_ID_BY_CODE: Record<string, string> = {
  ...Object.fromEntries(GLOBAL_COUNTRIES.map((c) => [c.code.toUpperCase(), c.id])),
  UK: 'united-kingdom',
  WI: 'west-indies',
  BS: 'west-indies',
  AG: 'west-indies',
  LC: 'west-indies',
  GD: 'west-indies',
  KN: 'west-indies',
  VC: 'west-indies',
  DM: 'west-indies',
};

export const COUNTRY_CODE_BY_ID: Record<string, string> = Object.fromEntries(
  GLOBAL_COUNTRIES.map((c) => [c.id, c.code.toUpperCase()]),
);

export const CATEGORY_MAP_FROM_IPTV: Record<string, { id: string; name: string }> = {
  news: { id: 'news', name: 'News' },
  sports: { id: 'sports', name: 'Sports' },
  entertainment: { id: 'entertainment', name: 'Entertainment' },
  movies: { id: 'movies', name: 'Movies' },
  music: { id: 'music', name: 'Music' },
  kids: { id: 'kids', name: 'Kids' },
  animation: { id: 'kids', name: 'Kids' },
  family: { id: 'entertainment', name: 'Entertainment' },
  religious: { id: 'religious', name: 'Religious' },
  islamic: { id: 'islamic', name: 'Islamic' },
  documentary: { id: 'documentary', name: 'Documentary' },
  science: { id: 'documentary', name: 'Documentary' },
  education: { id: 'educational', name: 'Educational' },
  educational: { id: 'educational', name: 'Educational' },
  business: { id: 'business', name: 'Business' },
  general: { id: 'general-entertainment', name: 'General Entertainment' },
  culture: { id: 'general-entertainment', name: 'General Entertainment' },
  lifestyle: { id: 'entertainment', name: 'Entertainment' },
  classic: { id: 'movies', name: 'Movies' },
  comedy: { id: 'entertainment', name: 'Entertainment' },
  travel: { id: 'documentary', name: 'Documentary' },
  weather: { id: 'news', name: 'News' },
  legislative: { id: 'educational', name: 'Educational' },
};
