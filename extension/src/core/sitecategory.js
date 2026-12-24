// Category of a website, for the browsing-habits part of the history report. Decided by the host name alone.
// The lists name well-known sites; what they do not know falls under "other".

/** Categories in display order. The colors of the chart follow this order (src/history/report.css). */
export const CATEGORIES = Object.freeze(['video', 'social', 'news', 'shopping', 'games', 'work', 'faith', 'other']);

// Matched against the host and its parent domains ("m.youtube.com" matches "youtube.com"). An entry without a dot
// matches the name before the ending ("amazon" matches amazon.de and amazon.co.uk).
const SITES = {
  video: 'youtube youtu.be netflix twitch vimeo dailymotion primevideo disneyplus hulu max.com hbomax crunchyroll rumble odysee bitchute kick.com tv.apple.com zdf.de ardmediathek.de arte.tv joyn rtlplus plex.tv nebula.tv bilibili nicovideo',
  social: 'facebook instagram twitter x.com tiktok reddit snapchat pinterest linkedin tumblr threads.net threads.com bsky.app mastodon discord whatsapp telegram messenger.com vk.com ok.ru weibo quora 9gag news.ycombinator.com lobste.rs 4chan 4channel substack',
  news: 'cnn bbc nytimes washingtonpost theguardian reuters apnews foxnews nbcnews cbsnews abcnews wsj bloomberg forbes ft.com economist politico axios thehill usatoday nypost dailymail telegraph.co.uk independent.co.uk spiegel zeit.de faz sueddeutsche welt.de bild.de focus.de tagesschau.de n-tv.de stern.de heise golem derstandard diepresse nzz lemonde lefigaro liberation.fr elpais elmundo.es abc.es corriere.it repubblica.it lastampa.it onet.pl wp.pl gazeta.pl interia.pl g1.globo.com globo uol.com.br folha.uol.com.br publico.pt digi24.ro hurriyet.com.tr aljazeera lenta.ru ria.ru kathimerini.gr yna.co.kr asahi nhk.or.jp news.google.com techcrunch theverge arstechnica wired',
  shopping: 'amazon ebay aliexpress temu shein etsy walmart target.com bestbuy ikea zalando otto.de idealo.de geizhals mediamarkt saturn.de kleinanzeigen.de allegro.pl olx mercadolibre mercadolivre rakuten taobao jd.com coupang trendyol hepsiburada emag.ro decathlon aboutyou asos costco homedepot',
  games: 'steampowered steamcommunity epicgames roblox minecraft.net ign gamespot chess.com lichess.org itch.io playstation xbox nintendo battle.net miniclip poki friv kongregate newgrounds fandom',
  work: 'github gitlab bitbucket stackoverflow stackexchange stackit docs.rs crates.io npmjs pypi.org python.org rust-lang.org mozilla.org w3.org wikipedia.org wiktionary.org wikimedia.org arxiv.org archive.org scholar.google.com docs.google.com drive.google.com mail.google.com calendar.google.com meet.google.com outlook office sharepoint teams.microsoft.com live.com learn.microsoft.com notion.so slack zoom.us atlassian.net trello figma linear.app claude.ai chatgpt openai anthropic deepl leo.org dict.cc coursera udemy khanacademy duolingo aws.amazon.com console.cloud.google.com azure cloudflare localhost',
  faith: 'vatican.va newadvent.org ewtn catholic.com catholic.org ccel.org drbo.org biblegateway.com ccwatershed.org fsspx fssp hallow.com katholisch.de aleteia ncregister dubia.cc vianney.cc',
};
const DOMAINS = new Map();
const NAMES = new Map();
for (const [category, list] of Object.entries(SITES)) for (const s of list.split(' ')) (s.includes('.') || s === 'localhost' ? DOMAINS : NAMES).set(s, category);

// Words that tell the category of a host that is not listed ("shop.example.com", "city-news.example").
const HINTS = [
  ['shopping', /^(?:shop|store|shopping)$/], ['news', /^(?:news|nachrichten|zeitung|times|gazette|herald)$/], ['games', /^(?:games?|gaming|spiele|casino)$/],
  ['work', /^(?:docs?|developers?|dev|wiki|mail|webmail|edu|university)$/], ['faith', /^(?:catholic\w*|parish|diocese|katholisch\w*|cattolic\w*|catolic\w*|catholique\w*)$/],
];

/**
 * @param {string} host
 * @param {(words: string) => boolean} [isFaith] says whether the words of a host name a Catholic site (the word list
 *   catholic_channels); asked only for hosts that are not listed
 */
export function categoryOf(host, isFaith = () => false) {
  const labels = String(host).toLowerCase().split('.').filter(Boolean);
  for (let i = 0; i < labels.length; i++) { const hit = DOMAINS.get(labels.slice(i).join('.')); if (hit) return hit; }
  for (const l of labels.slice(0, -1)) if (NAMES.has(l)) return NAMES.get(l);
  const words = labels.flatMap((l) => l.split('-'));
  if (isFaith(words.slice(0, -1).join(' '))) return 'faith';
  for (const [category, re] of HINTS) if (words.some((w) => re.test(w))) return category;
  return 'other';
}
