import { pathToFileURL } from 'node:url';

// Curated public document targets only. Never read arbitrary URLs from Markdown,
// environment variables, arguments or PR metadata; do not probe runtime APIs.
export const targets = Object.freeze([
  "https://g88-legal.onrender.com/privacy",
  "https://g88-legal.onrender.com/terms",
  "https://g88-legal.onrender.com/terms/",
  "https://g88-legal.onrender.com/delete-account/",
  "https://g88.app/.well-known/assetlinks.json",
  "https://support.google.com/googleplay/android-developer/answer/11926878",
  "https://support.google.com/googleplay/android-developer/answer/14151465",
  "https://support.google.com/googleplay/android-developer/answer/9866151",
  "https://support.google.com/googleplay/android-developer/answer/13327111",
  "https://support.google.com/googleplay/android-developer/answer/13327111?hl=en",
  "https://support.google.com/googleplay/android-developer/answer/9876937",
  "https://support.google.com/googleplay/android-developer/answer/9876937?hl=en",
  "https://support.google.com/googleplay/android-developer/answer/14747720",
  "https://support.google.com/googleplay/android-developer/answer/14747720?hl=en",
  "https://support.google.com/googleplay/android-developer/answer/16302250",
  "https://support.google.com/googleplay/android-developer/answer/16302250?hl=en",
  "https://support.google.com/googleplay/android-developer/answer/10787469",
  "https://support.google.com/googleplay/android-developer/answer/10787469?hl=en",
  "https://support.google.com/googleplay/android-developer/answer/9867159",
  "https://www.twilio.com/docs/sendgrid/api-reference/mail-send/mail-send",
  "https://maplibre.org/maplibre-gl-js/docs/",
  "https://www.maptiler.com/cloud/pricing/",
  "https://www.maptiler.com/terms/cloud/",
  "https://www.maptiler.com/terms/",
  "https://www.mapbox.com/pricing",
  "https://www.mapbox.com/legal/tos",
  "https://docs.protomaps.com/",
  "https://docs.protomaps.com/pmtiles/maplibre",
  "https://docs.protomaps.com/basemaps/downloads",
  "https://protomaps.com/legal",
  "https://digital-strategy.ec.europa.eu/en/faqs/digital-services-act-questions-and-answers",
  "https://commission.europa.eu/law/law-topic/data-protection/information-business-and-organisations/obligations_en",
  "https://supabase.com/docs/guides/platform/clone-project",
  "https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore",
  "https://supabase.com/docs/guides/api/securing-your-api",
  "https://supabase.com/docs/guides/database/postgres/row-level-security",
  "https://upstash.com/docs/redis/quickstarts/render",
  "https://upstash.com/docs/redis/features/restapi",
  "https://upstash.com/docs/redis/overall/compatibility",
  "https://upstash.com/pricing/redis",
  "https://render.com/docs/service-previews",
  "https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows"
]);
const destinations = new Set(targets);
const terms = 'https://g88-legal.onrender.com/terms';
const redirects = new Set([301, 302, 303, 307, 308]);

function allowed(url, target) {
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      url.hash || !destinations.has(url.href)) return false;
  // Never follow arbitrary same-host paths or queries. Only these explicitly
  // reviewed aliases may replace an initial URL; all others require review.
  if (url.href === target) return true;
  if ((target === terms || target === terms + '/') &&
      (url.href === terms || url.href === terms + '/')) return true;
  return target.startsWith('https://support.google.com/googleplay/android-developer/answer/') &&
    target.endsWith('?hl=en') && url.href === target.slice(0, -6);
}
function display(url) {
  return url.origin + url.pathname;
}
export async function probe(target, request = fetch) {
  if (!targets.includes(target)) return { target: 'unlisted', outcome: 'blocked-target', hops: [] };
  let url = new URL(target);
  const hops = [];
  for (let count = 0; count <= 5; count++) {
    if (!allowed(url, target)) return { target, outcome: 'blocked-redirect', hops };
    let response;
    try {
      response = await request(url, {
        method: 'GET', redirect: 'manual', credentials: 'omit',
        signal: AbortSignal.timeout(10000),
        headers: { Accept: 'text/html, application/json;q=0.9, */*;q=0.1' },
      });
    } catch {
      return { target, outcome: 'transport-error', hops };
    }
    const status = response.status;
    const location = response.headers.get('location');
    // Do not download or print response bodies, redirect query strings or cookies.
    await response.body?.cancel().catch(() => {});
    hops.push({ url: display(url), status });
    if (!redirects.has(status)) {
      return { target, outcome: status >= 200 && status < 300 ? 'reachable' : 'http-review', hops };
    }
    if (!location) return { target, outcome: 'missing-location', hops };
    try { url = new URL(location, url); }
    catch { return { target, outcome: 'invalid-location', hops }; }
    if (!allowed(url, target)) return { target, outcome: 'blocked-redirect', hops };
  }
  return { target, outcome: 'redirect-limit', hops };
}

export async function main() {
  const results = [];
  for (let i = 0; i < targets.length; i += 5) {
    results.push(...await Promise.all(targets.slice(i, i + 5).map((target) => probe(target))));
  }
  for (const result of results) console.log(JSON.stringify(result));
  const counts = Object.create(null);
  for (const result of results) counts[result.outcome] = (counts[result.outcome] ?? 0) + 1;
  console.log(JSON.stringify({ total: results.length, counts }));
  // Advisory evidence: external availability is not a PR/production release gate.
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
