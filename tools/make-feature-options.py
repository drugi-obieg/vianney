"""Copies the option blocks of the website's Features page from the extension's real settings page, as HTML.

Needs the test browser (tools/e2e-chrome.sh, port 9333).
Run: python3 tools/make-feature-options.py [--lang de|all] [name ...]

- Writes _data/options/<language>.json (English without --lang; `--lang all` runs every language of the site in turn).
  Each block has a description for screen readers and its HTML.
- The page is rendered in that language: the extension's "language" setting is set, so the texts come from its catalog.
- The HTML is the markup of the settings page's groups, with the state the page shows (switches, numbers, the entry a
  popup shows). Ids, popovers, "?" buttons and handlers are removed because they only work inside the extension.
- The output is text, so it scales with the page, can be searched and follows light and dark mode.
  Its CSS comes from the settings page: tools/make-options-css.mjs writes assets/options-view.css from options.css.
- Rows, names and switches are what the extension shows with its shipped settings.
"""
import json
import os
import re
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
os.environ.setdefault('CDP_PORT', '9333')
import e2e  # noqa: E402  (the harness: Env, Session)
from e2e import Env, Session  # noqa: E402

DATA_DIR = os.path.join(ROOT, '_data', 'options')


def group(group_id):
    """JavaScript that selects a rule group by its id. Headings are translated and the group order can change, so they are not used."""
    return f"document.querySelector('#rule-list .rule-group[data-group={json.dumps(group_id)[1:-1]}]')"


# Each target: name, route in the settings page, JavaScript that returns the elements to copy (their markup, in order,
# is the block) and, optionally, JavaScript that prepares the page first (the Test rules page is filled in and run).
TARGETS = [
    ('scope', '#subtitles', "[document.querySelector('#subtitles .group')]"),
    ('belief', '#rules', f"[{group('belief')}]"),
    ('anticatholic', '#rules', f"[{group('anticatholic')}]"),
    ('swearing', '#rules', f"[{group('speech')}]"),
    ('people', '#rules', f"[{group('people')}]"),
    ('purity', '#rules', f"[{group('purity')}]"),
    ('leisure', '#rules', f"[{group('leisure')}]"),
    ('sensitivity', '#rules/coarse_words', "[...document.querySelectorAll('#rule-detail .group-title')].slice(1, 3).concat([...document.querySelectorAll('#rule-detail > .group')].slice(1, 3))"),
    ('subtitles', '#subtitles', "[...document.querySelectorAll('#subtitles .group, #subtitles .group-title')].slice(1)"),
    ('cleanup', '#cleanup', "[...document.querySelectorAll('#cleanup .group, #cleanup .group-title')]"),
    ('break', '#break', "[...document.querySelectorAll('#break .group')]"),
    ('media', '#rules', f"[{group('pictures')}]"),
    # Only the first row of the pane ("Use on-device AI"). The rows below it (models, availability) stay on the settings
    # page; the model row is the next block.
    ('private', '#ai', "[(() => { const g = document.querySelector('#ai .group').cloneNode(true); [...g.children].slice(1).forEach((r) => r.remove()); return g; })()]"),
    # The model row of the On-device AI pane before the model is downloaded ("Not downloaded", the state of a fresh profile).
    # The size on its button depends on the graphics chip of the machine that makes the block: 346 MB with WebGPU and
    # half precision, 383 MB otherwise.
    ('models', '#ai', "[...document.querySelectorAll('#ai-models article.model')].filter((a) => a.dataset.model === 'kev')"),
    ('test-result', '#test', "[document.querySelector('#test .row-bar'), document.getElementById('test-text'), document.getElementById('test-result')]",
     """(() => { document.getElementById('test-surface').value = 'feed-card'; const t = document.getElementById('test-text'); t.rows = 2; t.value = 'Witchcraft for beginners: love spells and a full moon ritual'; document.getElementById('test-run').click(); })()"""),
]

# Runs in the settings page. Clones each element and writes the state of its controls into the clone (a clone keeps
# attributes, not control state). Removes the parts that only work inside the extension and makes every control
# unreachable (no tab stop, no clicks in the CSS), because the result is a static copy, not working settings.
TAKE_JS = """((finder) => {
  const els = finder.filter(Boolean).sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));   // the order of the page, whatever the order of the finder
  if (!els.length) return null;
  const DROP_ATTR = /^(id|for|name|role|title|tabindex|popover|popovertarget|autocomplete|spellcheck|data-.*|aria-.*|on.*)$/i;
  // the words of the markup in the order of the page, apart: what a screen reader is told, without the effects of the CSS (capital letters) or the parts taken out
  const textOf = (n) => { const out = []; const walk = (x) => { if (x.nodeType === 3) { const t = x.textContent.replace(/\\s+/g, ' ').trim(); if (t) out.push(t); } else for (const k of x.childNodes) walk(k); }; walk(n); return out.join(' '); };
  const clean = (src) => {
    const c = src.cloneNode(true);
    const controls = (root) => [root, ...root.querySelectorAll('input, select, textarea')].filter((n) => n.matches('input, select, textarea'));   // the element itself may be one
    const live = controls(src);
    const copy = controls(c);
    live.forEach((a, i) => {
      const b = copy[i];
      if (a.tagName === 'SELECT') [...b.options].forEach((o, j) => { if (a.options[j].selected) o.setAttribute('selected', ''); else o.remove(); });
      else if (a.tagName === 'TEXTAREA') b.textContent = a.value;
      else if (a.type === 'checkbox') b.toggleAttribute('checked', a.checked);
      else b.setAttribute('value', a.value);
    });
    for (const n of [...c.querySelectorAll('.help-wrap, .pill, .chev, .eg, [hidden]')]) n.remove();      // .eg: the examples line of a rule, which the list does not show
    for (const n of [c, ...c.querySelectorAll('*')]) for (const a of [...n.attributes]) if (DROP_ATTR.test(a.name)) n.removeAttribute(a.name);
    for (const n of [c, ...c.querySelectorAll('input, select, textarea, button')]) if (n.matches('input, select, textarea, button')) n.setAttribute('tabindex', '-1');
    return {html: c.outerHTML, text: textOf(c)};
  };
  const parts = els.map(clean);
  return {html: parts.map((p) => p.html).join(''), text: parts.map((p) => p.text).join(' ')};
})"""


def languages():
    """Codes of the site's languages, read from _data/languages.yml."""
    return re.findall(r'^- \{ code: ([a-z]+),', open(os.path.join(ROOT, '_data', 'languages.yml'), encoding='utf-8').read(), re.M)


def make(env, code, only):
    path = os.path.join(DATA_DIR, f'{code}.json')
    env.reset(shipped=True)      # the blocks show the settings of a new install
    env.settings(debug=False, language=code)
    out = json.load(open(path, encoding='utf-8')) if os.path.exists(path) else {}
    o = Session().__enter__()
    o.call('Emulation.setDeviceMetricsOverride', {'width': 1100, 'height': 1400, 'deviceScaleFactor': 1, 'mobile': False})
    o.call('Emulation.setLocaleOverride', {'locale': 'en-US'})      # fixes the browser locale so numbers read 0.12, not 0,12
    o.goto(f'chrome-extension://{env.ext}/src/options/options.html', wait=2.0)
    for name, route, finder, *rest in TARGETS:
        if only and name not in only:
            continue
        o.eval(f"location.hash = {json.dumps(route)}")
        time.sleep(0.9)
        if rest:
            o.eval(rest[0])
            time.sleep(1.6)
        info = o.eval(f"({TAKE_JS})({finder})")
        if not info:
            raise SystemExit(f'nothing to take for {name} ({route}) in {code}')
        html = re.sub(r'>\s+<', '><', info['html']).strip()
        out[name] = {'alt': info['text'][:300], 'html': html}
        print(f'{code} {name}: {len(html):,} characters of HTML')
    o.__exit__(None, None, None)
    os.makedirs(DATA_DIR, exist_ok=True)
    json.dump(dict(sorted(out.items())), open(path, 'w', encoding='utf-8'), indent=2, ensure_ascii=False)
    open(path, 'a').write('\n')
    print('wrote', path)


def main():
    args = sys.argv[1:]
    code = 'en'
    if '--lang' in args:
        i = args.index('--lang')
        code = args[i + 1]
        args = args[:i] + args[i + 2:]
    only = set(args)
    env = Env()
    for c in (languages() if code == 'all' else [code]):
        make(env, c, only)
    env.close()


if __name__ == '__main__':
    main()
