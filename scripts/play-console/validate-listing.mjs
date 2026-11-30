import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const LOCALES = ['en-US', 'bg-BG'];

export function validateListing(locale, listing) {
  if (!LOCALES.includes(locale)) throw new Error('Unexpected listing locale: ' + locale);
  if (!listing || typeof listing !== 'object' || Array.isArray(listing)) {
    throw new Error(locale + ': listing must be an object');
  }
  const fields = { title: 30, shortDescription: 80, fullDescription: 4000 };
  for (const [field, max] of Object.entries(fields)) {
    const value = listing[field];
    if (typeof value !== 'string' || value.trim() !== value || value.length === 0) {
      throw new Error(locale + ': invalid ' + field);
    }
    if ([...value].length > max || value.length > max) {
      throw new Error(locale + ': ' + field + ' exceeds ' + max + ' characters');
    }
  }
  if (listing.title !== 'NEXUS') throw new Error(locale + ': public name must be NEXUS');
  if (Object.keys(listing).some((key) => !Object.hasOwn(fields, key))) {
    throw new Error(locale + ': unsupported listing field');
  }
  return listing;
}

function readListings() {
  return LOCALES.map((locale) => {
    const file = new URL('../../play-console/listings/' + locale + '.json', import.meta.url);
    return { locale, listing: validateListing(locale, JSON.parse(readFileSync(file, 'utf8'))) };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const { locale, listing } of readListings()) {
    console.log(locale + ' listing validated for ' + listing.title);
  }
}
