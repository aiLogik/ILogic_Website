import fs from 'node:fs';
import path from 'node:path';
import { PRODUCTION_URL } from '../src/seo/siteUrl.js';
import { pricingPagePublished } from '../src/data/siteFeatures.js';

export function writeSiteSeo(directory) {
  const routes = ['', 'partners', 'about', 'services', 'projects', 'contact', ...(pricingPagePublished ? ['pricing'] : [])];
  const entries = routes.flatMap(route => {
    const ar = new URL(route, PRODUCTION_URL).href;
    const en = `${ar}?lang=en`;
    const alternates = [['ar', ar], ['en', en], ['x-default', ar]]
      .map(([language, href]) => `<xhtml:link rel="alternate" hreflang="${language}" href="${href}"/>`).join('');
    return [ar, en].map(url => `  <url><loc>${url}</loc>${alternates}</url>`);
  });
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${entries.join('\n')}\n</urlset>\n`);
  fs.writeFileSync(path.join(directory, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${new URL('sitemap.xml', PRODUCTION_URL).href}\n`);
}
