import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export const GET: APIRoute = async ({ site }) => {
  const baseUrl = (site?.toString() || 'https://likify.satortenet.com').replace(/\/+$/, '');
  const articles = (await getCollection('blog')).sort((a, b) =>
    b.data.pubDate.localeCompare(a.data.pubDate),
  );

  const items = articles
    .map((article) => {
      const link = `${baseUrl}/blog/${article.id}`;
      const pubDate = new Date(`${article.data.pubDate}T12:00:00Z`).toUTCString();
      return [
        '<item>',
        `<title>${escapeXml(article.data.title)}</title>`,
        `<link>${escapeXml(link)}</link>`,
        `<guid isPermaLink="true">${escapeXml(link)}</guid>`,
        `<description>${escapeXml(article.data.description)}</description>`,
        `<category>${escapeXml(article.data.category)}</category>`,
        `<pubDate>${pubDate}</pubDate>`,
        '</item>',
      ].join('');
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
<title>Blog Likify</title>
<link>${escapeXml(baseUrl)}/blog</link>
<description>Marketing prático, QR Codes, WhatsApp e presença digital para pequenos negócios.</description>
<language>pt-BR</language>
<atom:link href="${escapeXml(baseUrl)}/blog/feed.xml" rel="self" type="application/rss+xml"/>
${items}
</channel>
</rss>`;

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
    },
  });
};
