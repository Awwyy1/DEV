// Writes a static dist/<route>/index.html for every shareable route with that
// route's own <title>, description, canonical, Open Graph and Twitter tags.
// Social scrapers (WhatsApp, Telegram, iMessage) don't run JS, so they read
// whatever is in the served HTML head — without this they show the homepage
// preview for every link. Vercel serves these files directly (a static file
// wins over the SPA rewrite); React still hydrates and takes over on load.
//
// Runs in `postbuild`, after Vite has produced dist/index.html. Routes come
// from the real catalog, so new articles/plates get their own preview for free.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { transform } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');
const SITE = 'https://kyrrd.pics';
const DEFAULT_IMAGE = `${SITE}/photos/Grotta-Lighthouse.jpeg`;

async function load(rel) {
  const ts = readFileSync(resolve(root, rel), 'utf8');
  const { code } = await transform(ts, { loader: 'ts', format: 'esm' });
  const url = 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
  return import(url);
}

const { PLATES } = await load('src/plates.ts');
const { POSTS, metaDescription, firstSentence } = await load('src/journal.ts');
const { WALK, WALK_META, WALK_FAQ, walkNeighbours } = await load('src/walk.ts');
const { buildStatues, statuesTitle, STATUES_DESCRIPTION, statuesInShort, isStatue } = await load(
  'src/statues.ts',
);
const STATUES = buildStatues(PLATES, POSTS, WALK, firstSentence);
const STATUE_COUNT = PLATES.filter((p) => isStatue(p) && p.image).length;

// Static pages — titles/descriptions mirror each page's useSeo() call.
const staticPages = [
  {
    path: '/',
    title: 'kyrrð — Iceland, signed and sent',
    description:
      'Real photographs of Iceland, taken on a phone. Pick one, sign it with your words, and send it free to anyone.',
    image: '/photos/The-Sun-Voyager.jpeg',
  },
  {
    path: '/archive',
    title: 'The Archive — kyrrð',
    description: 'An archive of photographs from around Iceland. Pick one, sign it, and send it as a card.',
  },
  {
    path: '/journal',
    title: 'Journal — kyrrð',
    description:
      'Notes from the places in the archive: short, human field notes on where these photographs were taken.',
  },
  {
    path: '/walk',
    title: 'Free Self-Guided Walking Tour of Reykjavík: 30 Stops on Foot — kyrrð',
    description:
      'A free self-guided walking tour of Reykjavík: 30 stops in seven chapters, 5.5 km one way, 3 to 4 hours, with the story behind every stop and the distances measured on foot. No booking, no guide, no cost.',
  },
  {
    path: '/statues',
    title: statuesTitle(STATUES.counts.all),
    description: STATUES_DESCRIPTION,
    image: '/photos/Leif-Eriksson.jpeg',
  },
  {
    path: '/about',
    title: 'How it works — kyrrð',
    description:
      'How kyrrð works: choose a photograph, add your words, and send it as a signed digital card.',
  },
  { path: '/privacy', title: 'Privacy — kyrrð', description: 'How kyrrð handles your data.' },
  { path: '/terms', title: 'Terms — kyrrð', description: 'The terms for using kyrrð.' },
];

const articles = POSTS.map((p) => ({
  path: `/journal/${p.slug}`,
  // seoTitle when the note has one; the headline is still the h1 in the body
  title: `${p.seoTitle ?? p.title} — kyrrð`,
  // the In short, cut to fit a result page; the excerpt was the story's opening
  description: metaDescription(p),
  image: p.image,
  type: 'article',
  post: p,
}));

const plates = PLATES.filter((p) => p.image && p.slug).map((p) => {
  const note = POSTS.find((n) => n.plateSlug === p.slug);
  return {
    path: `/plate/${p.slug}`,
    // Google showed /plate/ondvegissulur, not the note, for "öndvegissúlur"
    // despite the canonical, so the plate carries the note's search title too
    title: `${note?.seoTitle ?? p.title} — kyrrð`,
    description: p.description,
    image: p.image,
    plate: p,
    note,
  };
});

const routes = [...staticPages, ...articles, ...plates];

const tpl = readFileSync(resolve(dist, 'index.html'), 'utf8');

const esc = (s = '') =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ---------------------------------------------------------------------------
// Static body + structured data.
//
// Crawlers that do not run JavaScript (GPTBot, ClaudeBot, PerplexityBot, and
// every social scraper) used to receive an empty <div id="root">, so the whole
// Journal was invisible to them. We now write the real text into that div using
// the site's own class names, so the page is readable and already styled before
// any JavaScript arrives. React clears the container when it mounts and renders
// the interactive version over it.
// ---------------------------------------------------------------------------

/** Words per minute matches the reading time shown in the app. */
const readMinutes = (post) => {
  const words = post.body.join(' ').split(/\s+/).length;
  return Math.max(1, Math.round(words / 200));
};

/** The photograph, named by what it shows rather than by the headline. */
function articleFigure(post) {
  if (!post.image) return '';
  const alt = `${post.plateTitle ?? post.title}, Reykjavík`;
  const plate = post.plateSlug ? PLATES.find((p) => p.slug === post.plateSlug) : undefined;
  const caption = [post.plateTitle ?? post.title, plate?.date, 'shot on a phone']
    .filter(Boolean)
    .join(' · ');
  // 3:4 is what every photo comes out of the pipeline at
  return `<figure class="article-fig"><img src="${post.image}" alt="${esc(
    alt,
  )}" width="1200" height="1600"><figcaption>${esc(caption)}</figcaption></figure>`;
}

/** The neighbouring stops on the walk, as plain links a crawler can follow. */
function nearbyBody(post) {
  const w = post.plateSlug ? walkNeighbours(post.plateSlug) : null;
  if (!w || !w.near.length) return '';
  const items = w.near
    .map((s) => {
      const note = POSTS.find((p) => p.plateSlug === s.slug);
      const plate = PLATES.find((p) => p.slug === s.slug);
      const name = note?.plateTitle ?? plate?.title ?? s.slug;
      const href = note ? `/journal/${note.slug}` : `/plate/${s.slug}`;
      return `<li><a href="${href}">${esc(name)}</a>, stop ${s.number}</li>`;
    })
    .join('');
  return `<section class="nearby"><h2>Close by on The Long Walk</h2><p>Stop ${w.stop} of ${
    WALK_META.stops
  }, chapter ${w.chapter.roman}, ${esc(w.chapter.title)}.</p><ul>${items}</ul><p><a href="/walk">The whole route</a></p></section>`;
}

function articleBody(post) {
  const paras = post.body
    .map((p, i) => `<p${i === 0 ? ' class="lede"' : ''}>${esc(p)}</p>`)
    .join('\n          ');
  const short = post.inShort
    ? `<div class="in-short"><div class="in-short-k">In short</div><p>${esc(post.inShort)}</p></div>`
    : '';
  const facts = post.facts
    ? `<table class="fact-table"><tbody>${post.facts
        .map(([k, v]) => `<tr><th scope="row">${esc(k)}</th><td>${esc(v)}</td></tr>`)
        .join('')}</tbody></table>`
    : '';
  return `<div class="wrap section article-page">
      <div class="article-grid">
        <article class="article-main">
          <header class="article-head">
            <nav class="crumbs article-crumbs"><a href="/journal">Journal</a> <span class="sep">▸</span> <span class="here">Field note</span></nav>
            <div class="kicker">${esc(post.kicker)}</div>
            <h1 class="article-title">${esc(post.title)}</h1>
            <div class="d-cap article-byline">${esc(post.date)} · ${readMinutes(post)} min read</div>
          </header>
          ${articleFigure(post)}
          ${short}
          ${facts}
          <div class="article-body">
          ${paras}
          </div>
          ${
            isStatue(PLATES.find((p) => p.slug === post.plateSlug))
              ? `<p><a href="/statues">All ${STATUE_COUNT} statues, sculptures and memorials of Reykjavík, chapter by chapter along The Long Walk</a></p>`
              : ''
          }
          ${nearbyBody(post)}
        </article>
      </div>
    </div>`;
}

function plateBody(plate, post) {
  const note = post ? `<p><a href="/journal/${post.slug}">Read the field note about ${esc(plate.title)}</a></p>` : '';
  return `<div class="wrap section pd">
      <nav class="crumbs"><a href="/archive">Archive</a> <span class="sep">▸</span> <span class="here">${esc(plate.title)}</span></nav>
      <h1 class="d-h1">${esc(plate.title)}</h1>
      <div class="d-cap">${esc(plate.place)}${plate.date ? ` · ${esc(plate.date)}` : ''}</div>
      <p class="d-body">${esc(plate.description)}</p>
      ${note}
      <p><a href="/create/${plate.slug}">Sign and send this photograph as a free digital card</a></p>
    </div>`;
}

/**
 * The walk is our most useful page and used to prerender as a title and one
 * line, so every stop, distance and practical note was invisible without
 * JavaScript. The whole route goes into the HTML: chapters as headings, all
 * thirty stops with their names and hooks, the legs between them, and the
 * questions people ask before setting out.
 */
function walkBody(route) {
  let n = 0;
  const chapters = WALK.map((ch) => {
    const stops = ch.stops
      .map((s) => {
        n += 1;
        const plate = PLATES.find((p) => p.slug === s.slug);
        const note = POSTS.find((p) => p.plateSlug === s.slug);
        const links = [
          note ? `<a href="/journal/${note.slug}">Story</a>` : '',
          `<a href="/plate/${s.slug}">Send this place</a>`,
        ]
          .filter(Boolean)
          .join(' · ');
        return `<div class="wk-stop"><h3>${String(n).padStart(2, '0')}. ${esc(
          plate?.title ?? s.slug,
        )}</h3><p>${esc(s.hook)}</p><p>${links}</p></div>`;
      })
      .join('\n        ');
    const plaque = ch.plaque
      ? `<p><strong>${esc(ch.plaque.label)}:</strong> ${esc(ch.plaque.text)}</p>`
      : '';
    const hop = ch.hop ? `<p>${esc(ch.hop)}</p>` : '';
    const photo = PLATES.find((p) => p.slug === ch.photoSlug);
    const photoNote = POSTS.find((p) => p.plateSlug === ch.photoSlug);
    const img = photo?.image
      ? `<img src="${photo.image}" alt="${esc(
          `${photoNote?.plateTitle ?? photo.title}, Reykjavík`,
        )}" width="1200" height="1600" loading="lazy">`
      : '';
    return `<section>
        <h2>Chapter ${ch.roman}: ${esc(ch.title)} · ${esc(ch.area)}</h2>
        ${img}
        <p>${esc(ch.belongs)}</p>
        ${stops}
        ${plaque}
        ${hop}
      </section>`;
  }).join('\n      ');

  const faq = WALK_FAQ.map((f) => `<h3>${esc(f.q)}</h3><p>${esc(f.a)}</p>`).join('\n        ');

  return `<div class="wrap section">
      <h1>Free Self-Guided Walking Tour of Reykjavík</h1>
      <p>${esc(route.description)}</p>
      <p>${WALK_META.stops} stops · ${WALK_META.km} km one way · ${WALK_META.hours} hours · ${
        WALK_META.chapters
      } chapters · free to walk</p>
      ${chapters}
      <section>
        <h2>Before you set out</h2>
        ${faq}
      </section>
    </div>`;
}

/**
 * The statues hub in full: every work by area with its photograph, the line
 * from its note, who made it and when, then the makers and the questions. The
 * same data as the page, from statues.ts, so the two cannot drift apart.
 */
function statuesBody(route) {
  const areas = STATUES.areas
    .map((a) => {
      const cards = a.items
        .map((i) => {
          const meta = [i.by, i.year].filter(Boolean).join(' · ');
          return `<li><a href="/journal/${i.note}"><img src="${i.image}" alt="${esc(
            `${i.name}, Reykjavík`,
          )}" width="1200" height="1600" loading="lazy"> <strong>${esc(i.name)}</strong></a>. ${esc(i.type)}${
            i.stop ? `, stop ${i.stop} on The Long Walk` : ''
          }. ${esc(i.where)}. ${esc(i.line)}${meta ? ` ${esc(meta)}.` : ''}</li>`;
        })
        .join('');
      const chapter = a.chapter
        ? `<p>Chapter ${a.chapter.roman} of The Long Walk, stops ${a.chapter.first} to ${a.chapter.last}, ${esc(
            a.chapter.area,
          )}. <a href="/walk#${a.chapter.id}">This chapter on the walk</a></p>`
        : `<p>Not on The Long Walk: ${esc(STATUES.offWalk)}.</p>`;
      const also = a.also.length
        ? `<p>Also on this stretch of the walk: ${a.also
            .map((x) => (x.note ? `<a href="/journal/${x.note}">${esc(x.name)}</a>` : esc(x.name)) + `, stop ${x.stop}`)
            .join('; ')}.</p>`
        : '';
      const h2 = a.chapter ? `Chapter ${a.chapter.roman}: ${esc(a.name)}` : esc(a.name);
      return `<section id="${a.id}"><h2>${h2}</h2>${chapter}<ul>${cards}</ul>${also}</section>`;
    })
    .join('\n      ');
  const makers = STATUES.makers
    .map(
      (m) =>
        `<li><strong>${esc(m.name)}</strong>, ${m.items.length} works: ${m.items
          .map((i) => `<a href="/journal/${i.note}">${esc(i.name)}</a>`)
          .join(', ')}.</li>`,
    )
    .join('');
  const faq = STATUES.faq.map((f) => `<h3>${esc(f.q)}</h3><p>${esc(f.a)}</p>`).join('');
  return `<div class="wrap section">
      <nav class="crumbs"><a href="/archive">Archive</a> <span class="sep">▸</span> <span class="here">Statues and sculptures</span></nav>
      <h1>Statues and sculptures of Reykjavík</h1>
      <p>${esc(route.description)}</p>
      <div class="in-short"><div class="in-short-k">In short</div><p>${esc(statuesInShort(STATUES))}</p></div>
      ${areas}
      <section><h2>Who made them</h2><ul>${makers}</ul></section>
      <p><a href="/walk">See ${STATUES.onWalk} of them in one line on The Long Walk</a></p>
      <section><h2>Before you go</h2>${faq}</section>
    </div>`;
}

const statuesLd = (url) => [
  {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'Statues and sculptures of Reykjavík',
    url,
    numberOfItems: STATUES.items.length,
    itemListElement: STATUES.items.map((i, n) => ({
      '@type': 'ListItem',
      position: n + 1,
      name: i.name,
      url: `${SITE}/journal/${i.note}`,
      image: `${SITE}${i.image}`,
    })),
  },
  {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: STATUES.faq.map((f) => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: { '@type': 'Answer', text: f.a },
    })),
  },
  {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'kyrrð', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: 'Archive', item: `${SITE}/archive` },
      { '@type': 'ListItem', position: 3, name: 'Statues and sculptures', item: url },
    ],
  },
];

function pageBody(route) {
  return `<div class="wrap section">
      <h1 class="d-h1">${esc(route.title.replace(' — kyrrð', ''))}</h1>
      <p class="d-body">${esc(route.description)}</p>
    </div>`;
}

/**
 * The three index pages used to prerender as a heading and one sentence, which
 * meant every link out of them — thirty-five photographs, thirty-five notes, the
 * walk — existed only once React had run. A crawler that does not run scripts
 * saw three dead ends. These three bodies mirror what the pages actually render,
 * links included, so the archive is navigable without JavaScript.
 */
function homeBody() {
  const picks = PLATES.filter((p) => p.image && p.slug)
    .slice(0, 4)
    .map((p) => `<li><a href="/plate/${p.slug}">${esc(p.title)}</a> · ${esc(p.place)}</li>`)
    .join('\n        ');
  const notes = POSTS.slice(0, 3)
    .map((p) => `<li><a href="/journal/${p.slug}">${esc(p.title)}</a> · ${esc(p.kicker)}</li>`)
    .join('\n        ');
  return `<div class="hm">
      <h1>A photograph, signed and sent.</h1>
      <p>Real photographs of Iceland, taken on a phone. Pick one, sign it with your own words, and send it to someone who matters. Free, in under a minute.</p>
      <p><a href="/archive">Send a card</a> · <a href="/about">How it works</a></p>
      <h2>Shot on a phone. On purpose.</h2>
      <p>No drones, no filters, no stock library. These are real photographs of Iceland, taken by one person walking around with a phone. That is the whole point. A card should feel like a person made it and sent it, because one did.</p>
      <h2>Three steps, under a minute.</h2>
      <p>Choose a photograph of Iceland, with the field note behind it. Add your words and your name. Save it and send it to someone you hold dear, anywhere. Free.</p>
      <h2>Real places, one at a time.</h2>
      <ul>
        ${picks}
      </ul>
      <p><a href="/archive">Browse all ${PLATES.filter((p) => p.image && p.slug).length} photographs</a></p>
      <h2>Or see them on foot, in one long line.</h2>
      <p>A free self-guided walking tour of Reykjavík: thirty of these places in the order you meet them, with the story behind each and the distances measured on foot. ${
        WALK_META.stops
      } stops, ${WALK_META.km} km, ${WALK_META.hours} hours, nothing to pay.</p>
      <p><a href="/walk">Walk it</a></p>
      <h2>Every one has a story.</h2>
      <ul>
        ${notes}
      </ul>
      <p><a href="/journal">All ${POSTS.length} field notes</a></p>
      <h2>Pick a photograph. Sign it. Send it.</h2>
      <p>Free, and ready before the kettle boils.</p>
    </div>`;
}

function archiveBody(route) {
  const items = PLATES.filter((p) => p.slug)
    .map((p) => `<li><a href="/plate/${p.slug}">${esc(p.title)}</a> · ${esc(p.place)}</li>`)
    .join('\n        ');
  return `<div class="wrap section">
      <h1 class="d-h1">Photographs from around Iceland.</h1>
      <p class="d-body">${esc(route.description)}</p>
      <p><a href="/walk">Thirty of these places in one line on foot · The Long Walk</a></p>
      <ul>
        ${items}
      </ul>
    </div>`;
}

function journalBody(route) {
  const items = POSTS.map(
    (p) =>
      `<li><a href="/journal/${p.slug}">${esc(p.title)}</a> · ${esc(p.kicker)} · ${readMinutes(
        p,
      )} min read<br>${esc(p.excerpt)}</li>`,
  ).join('\n        ');
  return `<div class="wrap section">
      <h1 class="d-h1">Notes from the places in the archive.</h1>
      <p class="d-body">${esc(route.description)}</p>
      <p><a href="/walk">Walk past thirty of them in an afternoon · The Long Walk</a></p>
      <ul>
        ${items}
      </ul>
    </div>`;
}

// The day each page's text last changed, written by gen-sitemap in prebuild;
// the sitemap's lastmod and the Article's dateModified read the same record.
const LASTMOD = JSON.parse(readFileSync(resolve(root, 'scripts/lastmod.json'), 'utf8'));

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** 'July 2026' as ISO 8601, '2026-07'; a note's date names a month, not a day. */
const isoMonth = (date) => {
  const [m, y] = String(date).split(' ');
  const i = MONTHS.indexOf(m);
  return i >= 0 && /^\d{4}$/.test(y) ? `${y}-${String(i + 1).padStart(2, '0')}` : undefined;
};

/**
 * Article schema for a field note; a person stands behind every one of them.
 * This, with the breadcrumb below, is the only copy: the pages no longer add
 * their own at runtime, which used to leave two Articles with two authors.
 */
const articleLd = (post, url, img) => ({
  '@context': 'https://schema.org',
  '@type': 'Article',
  headline: post.title,
  description: post.excerpt,
  image: img,
  datePublished: isoMonth(post.date),
  dateModified: LASTMOD[`/journal/${post.slug}`]?.date ?? isoMonth(post.date),
  author: { '@type': 'Person', name: 'the person behind kyrrð', url: `${SITE}/about` },
  publisher: {
    '@type': 'Organization',
    name: 'kyrrð',
    url: SITE,
    logo: { '@type': 'ImageObject', url: `${SITE}/icon-512.png` },
  },
  mainEntityOfPage: url,
  inLanguage: 'en',
});

/** Home, then the section, then the page itself, as the visible crumbs read. */
const breadcrumbLd = (section, sectionPath, name, url) => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'kyrrð', item: `${SITE}/` },
    { '@type': 'ListItem', position: 2, name: section, item: `${SITE}${sectionPath}` },
    { '@type': 'ListItem', position: 3, name, item: url },
  ],
});

/**
 * A walk is a trip, not an article: TouristTrip with an itinerary is how search
 * engines are told this is a route of thirty places, on foot, costing nothing.
 */
const walkLd = (url, img) => {
  let n = 0;
  return {
    '@context': 'https://schema.org',
    '@type': 'TouristTrip',
    name: 'Free Self-Guided Walking Tour of Reykjavík',
    description:
      'A free self-guided walking tour of Reykjavík: 30 stops in seven chapters, 5.5 km one way, 3 to 4 hours, with the distances measured on foot.',
    url,
    image: img,
    touristType: 'Self-guided walking tour',
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'ISK', availability: 'https://schema.org/InStock' },
    provider: { '@type': 'Organization', name: 'kyrrð', url: SITE },
    itinerary: {
      '@type': 'ItemList',
      numberOfItems: WALK_META.stops,
      itemListElement: WALK.flatMap((ch) =>
        ch.stops.map((s) => {
          const plate = PLATES.find((p) => p.slug === s.slug);
          n += 1;
          return {
            '@type': 'ListItem',
            position: n,
            item: {
              '@type': 'TouristAttraction',
              name: plate?.title ?? s.slug,
              description: s.hook,
              url: `${SITE}/plate/${s.slug}`,
              address: { '@type': 'PostalAddress', addressLocality: 'Reykjavík', addressCountry: 'IS' },
              isAccessibleForFree: true,
            },
          };
        }),
      ),
    },
  };
};

/** The questions asked before setting out, in the form search engines read. */
const walkFaqLd = () => ({
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: WALK_FAQ.map((f) => ({
    '@type': 'Question',
    name: f.q,
    acceptedAnswer: { '@type': 'Answer', text: f.a },
  })),
});

/** Landmarks are places: give search engines the entity, not just an article. */
const plateLd = (plate, url, img) => ({
  '@context': 'https://schema.org',
  '@type': 'TouristAttraction',
  name: plate.title,
  description: plate.description,
  image: img,
  url,
  address: { '@type': 'PostalAddress', addressLocality: 'Reykjavík', addressCountry: 'IS' },
  isAccessibleForFree: true,
  publicAccess: true,
});

function setMeta(html, attr, key, value) {
  const v = esc(value);
  const re = new RegExp(`(<meta ${attr}="${key}" content=")[^"]*(")`);
  return re.test(html)
    ? html.replace(re, `$1${v}$2`)
    : html.replace('</head>', `    <meta ${attr}="${key}" content="${v}" />\n  </head>`);
}

function render(route) {
  const url = SITE + route.path;
  // A photograph page and its field note tell the same story, so the note is
  // named as the version to rank and the two stop competing with each other.
  const canonical = route.note ? `${SITE}/journal/${route.note.slug}` : url;
  const img = route.image
    ? route.image.startsWith('http')
      ? route.image
      : SITE + route.image
    : DEFAULT_IMAGE;
  let html = tpl;
  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(route.title)}</title>`);
  html = html.replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${canonical}$2`);
  html = setMeta(html, 'name', 'description', route.description);
  html = setMeta(html, 'property', 'og:title', route.title);
  html = setMeta(html, 'property', 'og:description', route.description);
  html = setMeta(html, 'property', 'og:url', url);
  html = setMeta(html, 'property', 'og:type', route.type || 'website');
  html = setMeta(html, 'property', 'og:image', img);
  html = setMeta(html, 'name', 'twitter:title', route.title);
  html = setMeta(html, 'name', 'twitter:description', route.description);
  html = setMeta(html, 'name', 'twitter:image', img);

  // The readable page, written into the root container React will take over.
  const body = route.post
    ? articleBody(route.post)
    : route.plate
      ? plateBody(route.plate, route.note)
      : route.path === '/walk'
        ? walkBody(route)
        : route.path === '/statues'
          ? statuesBody(route)
          : route.path === '/'
          ? homeBody()
          : route.path === '/archive'
            ? archiveBody(route)
            : route.path === '/journal'
              ? journalBody(route)
              : pageBody(route);
  html = html.replace('<div id="root"></div>', `<div id="root">${body}</div>`);

  // Structured data as a second block; the site-wide graph in index.html stays.
  const lds = route.post
    ? [articleLd(route.post, url, img), breadcrumbLd('Journal', '/journal', route.post.title, url)]
    : route.plate
      ? [plateLd(route.plate, url, img), breadcrumbLd('Archive', '/archive', route.plate.title, url)]
      : route.path === '/walk'
        ? [walkLd(url, img), walkFaqLd()]
        : route.path === '/statues'
          ? statuesLd(url)
          : [];
  for (const ld of lds) {
    html = html.replace(
      '</head>',
      `    <script type="application/ld+json">${JSON.stringify(ld)}</script>\n  </head>`,
    );
  }
  return html;
}

// dist/index.html is the homepage now, so the catch-all rewrite in vercel.json
// can no longer point at it: every route without a file of its own would serve
// the homepage's text. The untouched shell is kept beside it as app.html and the
// rewrite sends the rest of the app there. Written before the loop, from the
// template already in memory, so nothing can overwrite it.
writeFileSync(join(dist, 'app.html'), tpl);

for (const route of routes) {
  const dir = route.path === '/' ? dist : join(dist, route.path);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), render(route));
}

console.log(
  `  prerender-meta: ${routes.length} routes (${articles.length} articles, ${plates.length} plates) + app.html`,
);
