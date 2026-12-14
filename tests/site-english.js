import { readFileSync } from 'node:fs';

// The pages of the website are includes (_includes/pages/<page>.html) whose texts are in _data/i18n/<language>.json. Tests that look at the words of a page read the English one:
// the include with each text put where it stands ("{{ t.home.intro }}" becomes the sentence, "{{ ti.step1 | replace: ph_hint, hint_chrome }}" the step with its hint).
const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
export const en = JSON.parse(read('_data/i18n/en.json'));
export const english = (html) => html
  .replace(/\{\{\s*(?:t|ti)\.([a-z0-9_.]+?)\s*(?:\|\s*replace:\s*ph_(\w+),\s*([^}]+?)\s*)?\}\}/g, (all, path, ph, expr) => {
    const at = path.split('.').reduce((o, k) => (o ? o[k] : undefined), all.startsWith('{{ ti.') || all.startsWith('{{ti.') ? en.install : en);
    if (typeof at !== 'string') return all;
    if (!ph) return at;
    const hint = { hint_chrome: en.install.hint_chrome, hint_brave: en.install.hint_brave }[expr];
    return at.replace(`{${ph}}`, hint !== undefined ? hint.replace(/"/g, '&quot;') : `{{ ${expr} }}`);
  });
export const englishPage = (name) => english(read(`_includes/pages/${name}.html`));
