// Writes _data/rules.json for the website from the rule files: the rule counts, and one sample rule that the Features page
// shows in its own format (name, word list, a spared title, sensitivity and action).
// The numbers on the site come from here; tests/site.test.js checks that the file still matches the rules.
// Run: node tools/make-site-data.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { parseRules } from '../extension/src/core/rules.js';

const root = new URL('../', import.meta.url);
const SAMPLE = 'divination';           // the rule the Features page shows: it has every part and its examples are mild

export function siteRules() {
  const text = ['vianney.en.rules', 'vianney.media.en.rules'].map((f) => readFileSync(new URL(`extension/rules/${f}`, root), 'utf8')).join('\n\n');
  const { rules, errors } = parseRules(text);
  if (errors.length) throw new Error('the rule files have errors: ' + JSON.stringify(errors[0]));
  const rule = rules.find((r) => r.id === SAMPLE);
  if (!rule) throw new Error(`no rule ${SAMPLE}`);
  const media = rules.filter((r) => r.where.every((w) => w === 'thumbnail'));
  return {
    count: rules.length,
    text: rules.length - media.length,
    media: media.length,
    enabled: rules.filter((r) => r.enabled).length,
    card: {
      id: rule.id,
      lines: [
        ['lexicon', rule.lexicon.join(', ')],
        ['spared', rule.spared[0]],
        ['flag at', rule.flagAtLabel],
        ['action', rule.actionRaw],
      ],
    },
  };
}

if (import.meta.main) {
  const data = siteRules();
  writeFileSync(new URL('_data/rules.json', root), JSON.stringify(data, null, 2) + '\n');
  console.log(`_data/rules.json: ${data.count} rules (${data.text} text, ${data.media} picture, ${data.enabled} on by default); sample ${data.card.id}`);
}
