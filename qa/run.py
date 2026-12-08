#!/usr/bin/env python3
"""Value Desk QA sweep.

Start the static server from the repo root (python3 -m http.server 8765), then run
    python3 qa/run.py
Each scenario prints its pass/fail count and every FAIL line; -v also prints PASS lines.
The exit code is 1 when any check fails.
Screenshots go to /tmp/qa/. Set VD_BASE to test another origin.
Fonts: requests to Google Fonts are served from /tmp/fonts/*/files/*.woff2 when present,
otherwise blocked; blocked font requests are the only console errors tolerated.
"""
import glob
import io
import json
import os
import sys
from datetime import date, datetime

from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright

BASE = os.environ.get('VD_BASE', 'http://localhost:8765/')
SHOTS = '/tmp/qa'
LIVE_URL = 'https://script.google.com/macros/s/QA_TEST_ID/exec'
TOKEN = 'qa-secret'
DESKTOP = {'width': 1360, 'height': 900}
MOBILE = {'width': 390, 'height': 844}
ROUTES = ['watch', 'dcf', 'check', 'tools', 'settings']
CORS = {'access-control-allow-origin': '*'}

VERBOSE = '-v' in sys.argv
results = []


def check(name, ok, detail=''):
    line = ('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else '')
    results.append((bool(ok), line))
    return ok


# ---------- fonts ----------

FONT_FILES = {os.path.basename(p): p for p in glob.glob('/tmp/fonts/*/files/*.woff2')}
KO = 'U+1100-11FF,U+3130-318F,U+AC00-D7AF,U+3000-303F'
LA = 'U+0000-00FF,U+2000-206F,U+2190-21FF,U+2212,U+2264,U+00D7'
FONT_CSS = ''.join(
    f"@font-face{{font-family:'{fam}';font-weight:{w};src:url(https://fonts.gstatic.com/local/{f}) format('woff2');unicode-range:{r};font-display:block}}\n"
    for fam, f, w, r in [
        ('Gaegu', 'gaegu-korean-400-normal.woff2', 400, KO), ('Gaegu', 'gaegu-korean-700-normal.woff2', 700, KO),
        ('Gaegu', 'gaegu-latin-400-normal.woff2', 400, LA), ('Gaegu', 'gaegu-latin-700-normal.woff2', 700, LA),
        ('DM Mono', 'dm-mono-latin-400-normal.woff2', 400, LA), ('DM Mono', 'dm-mono-latin-500-normal.woff2', 500, LA),
    ])


def route_fonts(route):
    url = route.request.url
    if 'fonts.googleapis.com' in url:
        return route.fulfill(status=200, content_type='text/css', body=FONT_CSS, headers=CORS)
    name = url.rsplit('/', 1)[-1]
    if name in FONT_FILES:
        with open(FONT_FILES[name], 'rb') as fh:
            return route.fulfill(status=200, content_type='font/woff2', body=fh.read(), headers=CORS)
    return route.abort()


def is_font_error(msg):
    loc = (msg.location or {}).get('url', '')
    return 'fonts.g' in loc or 'fonts.g' in msg.text


# ---------- mocked Apps Script ----------

PRICES = {'BE': 195.27, 'ADBE': 214.91}


class MockSheet:
    """Mirrors apps-script/Code.gs: token check, then all / upsertWatch / deleteWatch / saveAnswers."""

    def __init__(self):
        self.calls = []
        self.fail = {}  # action -> ('api', message) | ('http', status)
        self.state = {
            'watchlist': [
                {'ticker': 'BE', 'name': 'Bloom Energy', 'symbol': 'NYSE:BE', 'price': 195.27, 'fair': 228, 'mos': 0.3,
                 'assumptions': 'a', 'thesis': 'old thesis', 'kill': 'k', 'updated': '2026-12-01'},
                {'ticker': 'ADBE', 'name': 'Adobe', 'symbol': 'NASDAQ:ADBE', 'price': 214.91, 'fair': 285, 'mos': 0.3,
                 'assumptions': '', 'thesis': '', 'kill': '', 'updated': '2026-12-01'},
            ],
            'questions': [
                {'no': 1, 'area': 'A', 'text': 'Q1', 'options': ['neg', 'mid', 'pos'], 'source': 's', 'note': ''},
                {'no': 2, 'area': 'A', 'text': 'Q2', 'options': ['neg', 'pos'], 'source': 's', 'note': ''},
            ],
            'answers': [{'date': '2026-12-01', 'ticker': 'BE', 'no': 1, 'answer': 'pos', 'score': 1, 'memo': ''}],
            'tools': [],
        }

    def actions(self, name):
        return [c['body'] for c in self.calls if c['body'].get('action') == name]

    def handle(self, route):
        req = route.request
        body = json.loads(req.post_data or '{}')
        self.calls.append({'url': req.url, 'method': req.method, 'ct': req.headers.get('content-type', ''), 'body': body})
        act = body.get('action')
        if body.get('token') != TOKEN:
            return self.reply(route, {'ok': False, 'error': 'Unauthorized'})
        if act in self.fail:
            kind, val = self.fail[act]
            if kind == 'http':
                return route.fulfill(status=val, content_type='text/plain', body='err', headers=CORS)
            return self.reply(route, {'ok': False, 'error': val})
        wl = self.state['watchlist']
        if act == 'upsertWatch':
            item = body['item']
            t = item['ticker'].strip().upper()
            prev = next((w for w in wl if w['ticker'] == t), None)
            row = dict(prev or {'ticker': t, 'price': PRICES.get(t, '')})
            for k in ['name', 'symbol', 'fair', 'mos', 'assumptions', 'thesis', 'kill']:
                if k in item:
                    row[k] = item[k]
            row['updated'] = '2026-12-08'
            if prev:
                wl[wl.index(prev)] = row
            else:
                wl.append(row)
        elif act == 'deleteWatch':
            self.state['watchlist'] = [w for w in wl if w['ticker'] != body['ticker'].upper()]
        elif act == 'saveAnswers':
            for a in body['answers']:
                self.state['answers'].append({'date': '2026-12-08', 'ticker': body['ticker'].upper(), **a})
        elif act != 'all':
            return self.reply(route, {'ok': False, 'error': 'Unknown action'})
        return self.reply(route, {'ok': True, 'data': self.state})

    @staticmethod
    def reply(route, obj):
        route.fulfill(status=200, content_type='application/json', body=json.dumps(obj), headers=CORS)


# ---------- page helpers ----------

class Session:
    def __init__(self, browser, label, viewport=DESKTOP, mock=None, tz=None, allow=()):
        self.label = label
        self.ctx = browser.new_context(viewport=viewport, timezone_id=tz)
        self.ctx.route('https://fonts.googleapis.com/**', route_fonts)
        self.ctx.route('https://fonts.gstatic.com/**', route_fonts)
        if mock:
            self.ctx.route('https://script.google.com/**', mock.handle)
        self.page = self.ctx.new_page()
        self.errors = []
        self.page.on('pageerror', lambda e: self.errors.append('pageerror: ' + str(e)))
        self.page.on('console', lambda m: m.type == 'error' and not is_font_error(m)
                     and not any(a in m.text for a in allow) and self.errors.append('console: ' + m.text))

    def go(self, route):
        self.page.goto(BASE + '#' + route)
        self.page.wait_for_selector('#view .head')
        self.page.wait_for_timeout(150)

    def close(self):
        check(f'{self.label}: no page errors or console errors', not self.errors, '; '.join(self.errors[:3]))
        self.ctx.close()


def toast(page, needle, timeout=3000):
    try:
        page.wait_for_function("n => document.querySelector('#toast').textContent.includes(n)", arg=needle, timeout=timeout)
    except Exception:
        pass
    return page.text_content('#toast')


def clear_toast(page):
    page.evaluate("document.querySelector('#toast').textContent = ''")


ROWS_JS = """() => [...document.querySelectorAll('tr.click')].map(tr => { const c = [...tr.cells].map(td => td.innerText.trim());
  return { t: tr.dataset.t, name: tr.querySelector('.tk small').innerText, price: c[1], fair: c[2], mos: c[3], buy: c[4], dist: c[6], status: c[7], updated: c[8] }; })"""


def rows(page):
    return {r['t']: r for r in page.evaluate(ROWS_JS)}


def open_row(page, ticker):
    page.click(f'tr.click[data-t="{ticker}"]')
    page.wait_for_selector('#dlg[open]')


def dlg_save(page):
    page.click('#dlg button.primary')


def kpis(page):
    return page.eval_on_selector_all('.kpi b', 'els => els.map(e => e.innerText.trim())')


def money_val(s):
    return float(s.replace('$', '').replace(',', ''))


def dcf_val(page, name):
    return page.input_value(f'#view form.inputs [name={name}]')


def dcf_set(page, name, value):
    page.fill(f'#view form.inputs [name={name}]', str(value))


def dcf_switch(page, ticker):
    loc = page.locator('#view form.inputs [name=ticker]')
    loc.fill(ticker)
    loc.press('Tab')
    page.wait_for_function("t => document.querySelector('#view [name=ticker]').value === t", arg=ticker.upper())


ACTIVE_JS = """() => { const e = document.activeElement; if (!e || e === document.body) return 'body';
  return e.tagName.toLowerCase() + (e.dataset.route ? '#' + e.dataset.route : '') + (e.dataset.act ? '[' + e.dataset.act + ']' : '')
    + (e.name ? '[name=' + e.name + ']' : '') + (e.tagName === 'BUTTON' && !e.dataset.act ? '"' + e.innerText.trim() + '"' : '')
    + (e.closest('dialog') ? '@dlg' : '') + (e.closest('tr.click') ? '@row' : '') + (e.closest('#ck-hist') ? '@hist' : ''); }"""


def tab_walk(page, n):
    seq = []
    for _ in range(n):
        page.keyboard.press('Tab')
        seq.append(page.evaluate(ACTIVE_JS))
    return seq


CONTRAST_JS = r"""(el) => {
  const parse = c => { const m = /rgba?\(([^)]+)\)/.exec(c || ''); if (!m) return null;
    const p = m[1].split(/[\s,\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const layers = [], images = [];
  for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (cs.backgroundImage && cs.backgroundImage !== 'none') images.push(n.tagName.toLowerCase() + '.' + [...n.classList].join('.'));
    const c = parse(cs.backgroundColor); if (c && c[3] > 0) layers.push(c);
    if (c && c[3] >= 1) break;
  }
  let bg = [255, 255, 255];
  for (const c of layers.reverse()) bg = [0, 1, 2].map(k => c[k] * c[3] + bg[k] * (1 - c[3]));
  const over = c => [0, 1, 2].map(k => c[k] * c[3] + bg[k] * (1 - c[3]));
  const text = parse(getComputedStyle(el).color), ph = parse(getComputedStyle(el, '::placeholder').color);
  return { focused: document.activeElement === el, bg: 'rgb(' + bg.map(Math.round).join(',') + ')', color: getComputedStyle(el).color,
    ratio: +ratio(over(text), bg).toFixed(2), ph: el.placeholder ? +ratio(over(ph), bg).toFixed(2) : null,
    phColor: getComputedStyle(el, '::placeholder').color, images };
}"""


def shot(page, name, **kw):
    path = f'{SHOTS}/{name}.png'
    page.screenshot(path=path, **kw)
    return path


def changed_pixels(a, b):
    ia, ib = Image.open(io.BytesIO(a)).convert('RGB'), Image.open(io.BytesIO(b)).convert('RGB')
    return sum(ImageChops.difference(ia, ib).convert('L').histogram()[41:])


def focus_ring(page, selector, label):
    """Keyboard-focus the element (Shift+Tab, Tab) and count pixels that change around it.
    Visible means at least as many changed pixels as the element's perimeter, i.e. a 1px ring all round."""
    el = page.locator(selector).first
    el.scroll_into_view_if_needed()
    page.mouse.move(3, page.viewport_size['height'] - 3)
    page.evaluate('() => document.activeElement && document.activeElement.blur()')
    page.wait_for_timeout(100)
    b = el.bounding_box()
    clip = {'x': max(0, b['x'] - 6), 'y': max(0, b['y'] - 6), 'width': b['width'] + 12, 'height': b['height'] + 12}
    before = page.screenshot(clip=clip)
    el.focus()
    page.keyboard.press('Shift+Tab')
    page.keyboard.press('Tab')
    page.wait_for_timeout(150)
    active = el.evaluate('e => e === document.activeElement')
    after = page.screenshot(clip=clip)
    n = changed_pixels(before, after)
    need = round(2 * (b['width'] + b['height']))
    path = f"{SHOTS}/focus-{label.replace(' ', '-').replace('(', '').replace(')', '')}.png"
    with open(path, 'wb') as fh:
        fh.write(after)
    check(f'focus indicator visible: {label}', active and n >= need,
          f'{n} px change on keyboard focus, need {need}' + ('' if active else ', element did not take focus') + f' ({path})')


LAYOUT_JS = r"""() => {
  const out = [], vw = innerWidth;
  const name = e => e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).join('.') : '');
  const scroller = e => { for (let n = e.parentElement; n; n = n.parentElement) { const o = getComputedStyle(n).overflowX; if (o === 'auto' || o === 'scroll') return n; } return null; };
  for (const e of document.querySelectorAll('#view *, .rail *')) {
    const r = e.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const s = getComputedStyle(e); if (s.visibility === 'hidden') continue;
    if ((s.overflowX === 'hidden' || s.overflowX === 'clip') && e.scrollWidth > e.clientWidth + 1 && !e.matches('.tile'))
      out.push('clips text: ' + name(e) + ' ' + e.scrollWidth + '>' + e.clientWidth);
    if (!scroller(e) && (r.right > vw + 1 || r.left < -1)) out.push('off-screen: ' + name(e) + ' right=' + Math.round(r.right));
  }
  const wraps = [...document.querySelectorAll('#view .tbl-wrap')].filter(w => w.scrollWidth > w.clientWidth + 1)
    .map(w => 'table scrolls sideways ' + w.scrollWidth + '>' + w.clientWidth);
  return { docW: document.documentElement.scrollWidth, vw, out: [...new Set(out)].slice(0, 6), wraps };
}"""


# ---------- scenarios ----------

def routes_and_layout(browser):
    for vp_name, vp in [('desktop', DESKTOP), ('mobile', MOBILE)]:
        for r in ROUTES:
            s = Session(browser, f'{vp_name} #{r}', vp)
            s.go(r)
            s.page.wait_for_timeout(300)
            path = shot(s.page, f'{vp_name}-{r}', full_page=True)
            lay = s.page.evaluate(LAYOUT_JS)
            if vp_name == 'mobile':
                check(f'mobile #{r}: no horizontal page overflow', lay['docW'] <= lay['vw'], f"scrollWidth {lay['docW']} vs {lay['vw']}")
            check(f'{vp_name} #{r}: no clipped or off-screen content', not lay['out'], '; '.join(lay['out']) + f' ({path})')
            if r == 'watch' and vp_name == 'mobile':
                check('mobile #watch: table fits without sideways scroll (Status column visible)', not lay['wraps'],
                      '; '.join(lay['wraps']) + f' ({path})')
            s.close()


def focus_contrast(browser):
    s = Session(browser, 'focus contrast')
    p = s.page
    targets, placeholders = [], []

    def measure(label, selector, text='Readable 123'):
        el = p.locator(selector).first
        el.scroll_into_view_if_needed()
        if text is not None and el.get_attribute('readonly') is None:
            el.fill('')
            el.focus()
            ph = el.evaluate(CONTRAST_JS)
            el.type(text)
        else:
            el.focus()
            ph = None
        m = el.evaluate(CONTRAST_JS)
        targets.append(label)
        check(f'focused text readable: {label}', m['focused'] and m['ratio'] >= 4.5 and not m['images'],
              f"ratio {m['ratio']} {m['color']} on {m['bg']}" + (f", pattern behind text: {m['images']}" if m['images'] else ''))
        if ph and ph['ph'] is not None:
            placeholders.append((label, ph['ph'], f"{ph['phColor']} on {ph['bg']}"))

    s.go('settings')
    measure('settings url', '[name=url]')
    measure('settings token', '[name=token]')
    measure('settings sheet link', '[name=sheet]')
    s.go('dcf')
    measure('dcf ticker', '#view form.inputs [name=ticker]', 'BE')
    measure('dcf price', '#view form.inputs [name=price]', '215')
    measure('dcf scenario cell', '.scen input', '12')
    s.go('watch')
    p.click('[data-act=add]')
    p.wait_for_selector('#dlg[open]')
    measure('add dialog ticker', '#dlg [name=ticker]', 'ZZQ')
    measure('add dialog price code', '#dlg [name=symbol]')
    measure('add dialog fair value', '#dlg [name=fair]', '100')
    measure('add dialog assumptions', '#dlg [name=assumptions]')
    measure('add dialog thesis textarea', '#dlg [name=thesis]')
    p.keyboard.press('Escape')
    open_row(p, 'BE')
    measure('edit dialog readonly ticker', '#dlg [name=ticker]', None)
    p.keyboard.press('Escape')
    s.go('check')
    measure('checklist memo', '.q[data-no="1"] [data-memo]', 'memo text')
    measure('checklist stock', '#ck-ticker', 'BE')
    low = [f'{lab} {r}' for lab, r, _ in placeholders if r < 4.5]
    check('focused placeholder text contrast >= 4.5', not low, f"{placeholders[0][2]}: " + ', '.join(low))
    s.close()


def focus_indicators(browser):
    s = Session(browser, 'focus indicators')
    p = s.page
    s.go('watch')
    focus_ring(p, '.rail a[data-route=dcf]', 'nav link')
    focus_ring(p, '.rail a[data-route=watch]', 'active nav link')
    focus_ring(p, '[data-act=refresh]', 'button')
    focus_ring(p, '[data-act=add]', 'primary button')
    open_row(p, 'BE')
    focus_ring(p, '#dlg [data-act=del]', 'dialog Delete')
    focus_ring(p, '#dlg button.primary', 'dialog Save')
    focus_ring(p, '#dlg [name=ticker]', 'dialog readonly ticker')
    p.keyboard.press('Escape')
    s.go('dcf')
    focus_ring(p, '.seg[data-seg=path] button.on', 'segmented control (selected)')
    focus_ring(p, '.seg[data-seg=method] button:not(.on)', 'segmented control (unselected)')
    focus_ring(p, '#view [name=interim]', 'DCF checkbox')
    s.go('check')
    focus_ring(p, '.q[data-no="1"] .opt[data-i="0"]', 'checklist option')
    s.go('tools')
    focus_ring(p, '.filters .btn:not(.primary)', 'tool filter')
    focus_ring(p, '.tool .lk a', 'tool link')
    s.close()


def keyboard(browser):
    s = Session(browser, 'keyboard')
    p = s.page
    s.go('watch')
    p.evaluate('() => document.activeElement && document.activeElement.blur()')
    seq = tab_walk(p, 8)
    nav = [x for x in seq if x.startswith('a#')]
    check('Tab reaches every nav link in order', nav == ['a#watch', 'a#dcf', 'a#check', 'a#tools', 'a#settings'], ' > '.join(seq))
    seq = tab_walk(p, 30)
    check('Tab reaches watchlist rows (only way to edit a stock)', any('@row' in x for x in seq),
          'rows never focused; stops: ' + ' > '.join(dict.fromkeys(seq)))
    p.focus('[data-act=add]')
    p.keyboard.press('Enter')
    p.wait_for_selector('#dlg[open]')
    seq = tab_walk(p, 14)
    need = ['[name=ticker]', '[name=name]', '[name=symbol]', '[name=fair]', '[name=mos]', '[name=assumptions]', '[name=thesis]', '[name=kill]', '[close]', '"Save"']
    missing = [n for n in need if not any(n in x for x in seq)]
    outside = [x for x in seq if '@dlg' not in x and x != 'body']
    check('Tab reaches every add-dialog control and stays in the dialog', not missing and not outside,
          f'missing {missing} outside {outside}')
    p.keyboard.press('Escape')
    check('Escape closes the dialog', not p.evaluate("document.querySelector('#dlg').open"))
    s.go('check')
    p.fill('#ck-ticker', 'BE')
    p.click('.q[data-no="1"] .opt[data-i="2"]')
    p.click('[data-act=save]')
    toast(p, 'saved')
    reach = p.eval_on_selector_all('#ck-hist li[data-k]', "els => els.map(e => e.tabIndex >= 0 || !!e.querySelector('a,button,[tabindex]'))")
    check('saved checklist history entries are keyboard reachable', reach and all(reach), f'focusable: {reach}')
    s.close()


def watchlist_demo(browser):
    s = Session(browser, 'watchlist demo')
    p = s.page
    s.go('watch')
    r = rows(p)
    exp = {'ADBE': ('$199.50', '7.7% 위', '근접'), 'DECK': ('$66.50', '14.3% 위', '대기'),
           'BE': ('$159.60', '22.3% 위', '대기'), 'GOOGL': ('$196.00', '46.8% 위', '대기')}
    got = {t: (r[t]['buy'], r[t]['dist'], r[t]['status']) for t in exp if t in r}
    check('sample rows show buy = fair x (1 - MoS), distance and status', got == exp, f'got {got}')
    check('rows sorted by distance to buy price', list(r) == ['ADBE', 'DECK', 'BE', 'GOOGL'], f'order {list(r)}')
    tiles = p.eval_on_selector_all('.tile b', 'els => els.map(e => e.innerText)')
    check('tiles count tracked / buy zone / within 10% / waiting', tiles == ['4', '0', '1', '3'], f'tiles {tiles}')

    p.click('[data-act=add]')
    p.wait_for_selector('#dlg[open]')
    p.fill('#dlg [name=ticker]', 'msft')
    p.fill('#dlg [name=name]', 'Microsoft')
    p.fill('#dlg [name=fair]', '400')
    p.fill('#dlg [name=mos]', '25')
    p.fill('#dlg [name=thesis]', 'cloud')
    dlg_save(p)
    t = toast(p, 'MSFT saved')
    r = rows(p)
    check('add stock: row appears with fair, MoS and buy price', 'MSFT' in r and (r['MSFT']['fair'], r['MSFT']['mos'], r['MSFT']['buy']) == ('$400.00', '25%', '$300.00'),
          f"toast '{t}' row {r.get('MSFT')}")

    open_row(p, 'MSFT')
    focused = p.evaluate(ACTIVE_JS)
    check('edit dialog opens with fair value focused', '[name=fair]' in focused, focused)
    p.fill('#dlg [name=fair]', '420')
    dlg_save(p)
    toast(p, 'MSFT saved')
    r = rows(p)
    check('edit stock: buy price follows new fair value', r['MSFT']['buy'] == '$315.00', f"row {r['MSFT']}")

    open_row(p, 'BE')
    p.fill('#dlg [name=fair]', '1')
    p.click('#dlg [data-act=close]')
    check('Cancel discards edits', rows(p)['BE']['fair'] == '$228.00', f"BE fair {rows(p)['BE']['fair']}")

    open_row(p, 'MSFT')
    p.click('#dlg [data-act=del]')
    armed = p.text_content('#dlg [data-act=del]')
    still = p.evaluate("document.querySelector('#dlg').open") and 'MSFT' in rows(p)
    check('delete needs a second click', armed == 'Click again to delete' and still, f"label '{armed}', dialog open and row kept: {still}")
    p.click('#dlg [data-act=del]')
    t = toast(p, 'removed')
    check('second click deletes', 'MSFT' not in rows(p) and not p.evaluate("document.querySelector('#dlg').open"), f"toast '{t}'")

    p.click('[data-act=add]')
    p.wait_for_selector('#dlg[open]')
    p.fill('#dlg [name=ticker]', 'be')
    p.fill('#dlg [name=fair]', '300')
    dlg_save(p)
    toast(p, 'BE')
    if p.evaluate("document.querySelector('#dlg').open"):
        p.keyboard.press('Escape')
    open_row(p, 'BE')
    kept = (rows(p)['BE']['name'], p.input_value('#dlg [name=thesis]'))
    check('Add stock with an existing ticker keeps that stock\'s name and thesis', kept[0] == 'Bloom Energy' and kept[1] != '',
          f'after adding "be" again: name={kept[0]!r} thesis={kept[1]!r}')
    p.keyboard.press('Escape')

    open_row(p, 'ADBE')
    p.click('#dlg [data-act=dcf]')
    p.wait_for_function("location.hash === '#dcf'")
    p.wait_for_selector('#view form.inputs')
    got = (dcf_val(p, 'ticker'), dcf_val(p, 'price'), dcf_val(p, 'mos'))
    check('Open in DCF loads the ticker, its price and MoS', got == ('ADBE', '214.91', '30'), f'got {got}')
    s.close()


def dcf_demo(browser):
    s = Session(browser, 'dcf demo')
    p = s.page
    s.go('watch')
    wprice = rows(p)['BE']['price']
    p.click('.rail a[data-route=dcf]')
    p.wait_for_selector('#dcf-out .kpis')
    check('DCF opened from the nav uses the watchlist price for BE', '$' + dcf_val(p, 'price') == wprice,
          f"DCF price {dcf_val(p, 'price')} vs watchlist {wprice}; growth priced in {kpis(p)[0]} is computed on the DCF price")
    k = kpis(p)
    check('DCF BE defaults at 20% growth give fair value $113.55', k[2] == '$113.55', f'kpis {k}')
    check('DCF buy price = fair x (1 - 30%)', abs(money_val(k[3]) - money_val(k[2]) * 0.7) < 0.011, f'fair {k[2]} buy {k[3]}')
    me = p.text_content('.sens td.me')
    check('sensitivity cell for my inputs matches the fair value', me == f'${round(money_val(k[2]))}', f'cell {me} vs fair {k[2]}')
    inv = p.evaluate("""async () => { const m = await import(new URL('js/dcf.js', location.href));
      const pp = m.prep({ ...m.DEFAULTS }), imp = m.implied(pp), f = m.fwd(pp, 20);
      const rev = f.s.L.rev * pp.shares * (1 + pp.D) ** pp.N, cagr = (rev / pp.rev0) ** (1 / pp.N) - 1;
      return { priceBack: m.sim(pp, imp.g).v, price: pp.price, cagr }; }""")
    check('reverse DCF growth reproduces the price', abs(inv['priceBack'] - inv['price']) < 0.01, f"{inv['priceBack']:.4f} vs {inv['price']}")
    check('forward DCF at 20% gives a 20% revenue CAGR', abs(inv['cagr'] - 0.2) < 1e-6, f"cagr {inv['cagr']:.6f}")
    dl = p.eval_on_selector_all('#tickers option', 'els => els.map(e => e.value)')
    check('DCF ticker suggestions have no duplicates', len(dl) == len(set(dl)), f'options {dl}')

    p.click('[data-act=send]')
    t = toast(p, 'saved')
    p.wait_for_function("location.hash === '#watch'", timeout=3000)
    p.wait_for_selector('tr.click[data-t="BE"]')
    r = rows(p)['BE']
    check('Send fair value: watchlist BE gets fair $113.55 and MoS 30%', (r['fair'], r['mos'], r['name']) == ('$113.55', '30%', 'Bloom Energy'), f"toast '{t}' row {r}")
    open_row(p, 'BE')
    a = p.input_value('#dlg [name=assumptions]')
    check('Send fair value writes the DCF assumptions', a.startswith('매출 20% (점감), 순이익률 18%, P/FCF 25'), a)
    p.keyboard.press('Escape')

    s.go('dcf')
    dcf_set(p, 'mN', 20)
    dcf_set(p, 'mult', 30)
    dcf_set(p, 'mos', 40)
    dcf_set(p, 'price', 210)
    dcf_switch(p, 'zzq')
    blank = dcf_val(p, 'price') == '' and 'Fill in' in p.text_content('#dcf-out')
    for name, v in [('price', 50), ('shares', 100), ('rev0', 1000), ('ni0', 100), ('fcf0', 90), ('myG', 10), ('mos', 20)]:
        dcf_set(p, name, v)
    zz_fair = kpis(p)[2]
    dcf_switch(p, 'BE')
    be = {n: dcf_val(p, n) for n in ['mN', 'mult', 'mos', 'price']}
    check('DCF ticker switch keeps BE inputs (margin, multiple, MoS) and takes the watchlist price',
          (be['mN'], be['mult'], be['mos'], be['price']) == ('20', '30', '40', wprice.lstrip('$')),
          f'typed mN=20 mult=30 mos=40 price=210, watchlist price {wprice}, back on BE: {be}')
    dcf_switch(p, 'ZZQ')
    zz = {n: dcf_val(p, n) for n in ['price', 'shares', 'rev0', 'mos']}
    check('DCF ticker switch keeps a non-watchlist ticker\'s inputs', blank and zz == {'price': '50', 'shares': '100', 'rev0': '1000', 'mos': '20'} and kpis(p)[2] == zz_fair,
          f'new ticker blank: {blank}; back on ZZQ: {zz}')

    broken = []
    clear_toast(p)
    p.click('[data-act=refresh]')
    if 'Demo data' not in toast(p, 'Demo data', 800):
        broken.append('DCF after ticker switch')
    s.go('tools')
    p.click('.filters .btn[data-f="필수"]')
    clear_toast(p)
    p.click('[data-act=refresh]')
    if 'Demo data' not in toast(p, 'Demo data', 800):
        broken.append('Tool map after a filter click')
    s.go('check')
    p.click('[data-act=clear]')
    clear_toast(p)
    p.click('[data-act=refresh]')
    if 'Demo data' not in toast(p, 'Demo data', 800):
        broken.append('Checklist after Clear')
    check('Refresh button still works after an in-screen re-render', not broken, 'dead on: ' + ', '.join(broken))
    s.close()


def rail_scroll(browser):
    s = Session(browser, 'rail scroll')
    p = s.page
    s.go('check')
    p.mouse.move(700, 450)
    p.mouse.wheel(0, 1500)
    p.wait_for_timeout(300)
    top = p.locator('.rail a[data-route=watch]').bounding_box()['y']
    path = shot(p, 'desktop-check-scrolled')
    check('desktop: side nav stays on screen while the page scrolls', top >= 0, f'Watchlist nav link at y={top:.0f} after scrolling 1500px ({path})')
    s.close()


def dcf_panel_scroll(browser):
    s = Session(browser, 'dcf panel scroll')
    p = s.page
    s.go('dcf')
    p.mouse.wheel(0, 400)  # let the sticky panel pin to the top so its bottom edge is on screen
    p.wait_for_timeout(200)
    box = p.locator('.dcf .inputs').bounding_box()
    sh, ch = p.eval_on_selector('.dcf .inputs', 'e => [e.scrollHeight, e.clientHeight]')
    band = {'x': box['x'] + 30, 'y': box['y'] + box['height'] - 4, 'width': box['width'] - 60, 'height': 4}

    def ink():
        return sum(Image.open(io.BytesIO(p.screenshot(clip=band))).convert('L').histogram()[:90])

    base = ink()
    p.mouse.move(box['x'] + box['width'] / 2, box['y'] + 200)
    p.mouse.wheel(0, 250)
    p.wait_for_timeout(100)
    after = ink()
    path = shot(p, 'desktop-dcf-inputs-scrolled')
    check('DCF inputs card keeps its bottom outline while the panel scrolls', sh <= ch or after >= base * 0.5,
          f'panel scrolls ({sh}>{ch}); ink px on bottom edge {base} -> {after} ({path})')
    s.close()


def checklist_demo(browser):
    s = Session(browser, 'checklist demo')
    p = s.page
    s.go('check')
    q1 = '.q[data-no="1"]'
    p.click(f'{q1} .opt[data-i="2"]')
    sc = p.inner_text('#ck-score')
    check('answer marks the option and scores it', p.locator(f'{q1} .opt.on').count() == 1 and '1/23' in sc and '100' in sc, sc.split('\n')[:2])
    p.click(f'{q1} .opt[data-i="2"]')
    sc = p.inner_text('#ck-score')
    check('clicking the answer again toggles it off', p.locator(f'{q1} .opt.on').count() == 0 and '0/23' in sc, sc.split('\n')[:2])
    p.click(f'{q1} .opt[data-i="2"]')
    p.click('.q[data-no="2"] .opt[data-i="0"]')
    p.fill(f'{q1} [data-memo]', 'memo one')
    p.reload()
    p.wait_for_selector('#ck-score')
    kept = (p.locator(f'{q1} .opt.on').get_attribute('data-i'), p.locator('.q[data-no="2"] .opt.on').get_attribute('data-i'), p.input_value(f'{q1} [data-memo]'))
    check('answers and memo survive a reload', kept == ('2', '0', 'memo one'), f'{kept}')
    p.click('[data-act=save]')
    t = toast(p, 'ticker')
    check('Save without a ticker asks for one', 'Enter a ticker first' in t and p.evaluate(ACTIVE_JS) == 'input', f"toast '{t}'")
    p.fill('#ck-ticker', 'be')
    p.click('[data-act=save]')
    t = toast(p, 'saved for BE')
    hist = p.inner_text('#ck-hist')
    check('Save answers adds a history entry', '2 answers saved for BE' in t and 'BE' in hist and '50 · 2q' in hist, f"toast '{t}' history {hist!r}")
    p.click('[data-act=clear]')
    check('Clear removes the answers', p.locator('.opt.on').count() == 0)
    p.click('#ck-hist li[data-k]')
    t = toast(p, 'Loaded')
    kept = (p.locator(f'{q1} .opt.on').get_attribute('data-i'), p.locator('.q[data-no="2"] .opt.on').get_attribute('data-i'), p.input_value(f'{q1} [data-memo]'))
    check('history entry reloads answers and memo', kept == ('2', '0', 'memo one'), f"toast '{t}' {kept}")
    p.click('.q[data-no="2"] .opt[data-i="2"]')
    p.click('[data-act=save]')
    toast(p, '2 answers saved')
    hist = p.inner_text('#ck-hist')
    check('re-saving a check the same day shows the latest answers (100 · 2q)', '100 · 2q' in hist,
          f'history after changing Q2 and saving again: {hist!r}')
    s.close()


def live_mode(browser):
    mock = MockSheet()
    s = Session(browser, 'live mode', mock=mock, allow=('status of 500',))
    p = s.page
    s.go('settings')
    p.fill('[name=url]', LIVE_URL)
    p.fill('[name=token]', 'wrong-token')
    p.click('#set-form .btn.primary')
    t = toast(p, 'Unauthorized')
    check('live: wrong token shows the error and stays in demo', 'Connection failed: Unauthorized' in t and p.text_content('.badge') == 'Demo data',
          f"toast '{t}' badge {p.text_content('.badge')}")
    p.fill('[name=url]', 'https://script.google.com/a/macros/example.com/s/QA_TEST_ID/exec')
    p.fill('[name=token]', TOKEN)
    clear_toast(p)
    p.click('#set-form .btn.primary')
    t = toast(p, 'Connected', 2000)
    check('live: Google Workspace web app URL (/a/macros/<domain>/s/<id>/exec) is accepted', 'URL should look like' not in t, f"toast '{t}'")
    s.go('settings')
    p.fill('[name=url]', LIVE_URL)
    p.fill('[name=token]', TOKEN)
    p.click('#set-form .btn.primary')
    p.wait_for_function("location.hash === '#watch'", timeout=4000)
    p.wait_for_selector('tr.click')
    check('live: right token loads the sheet', p.text_content('.badge') == 'Live sheet' and set(rows(p)) == {'BE', 'ADBE'}, f'rows {list(rows(p))}')
    c = mock.calls[-1]
    check('live: POST text/plain, token in body not URL', c['method'] == 'POST' and c['ct'].startswith('text/plain') and TOKEN not in c['url'] and c['body']['token'] == TOKEN,
          f"{c['method']} {c['ct']}")

    open_row(p, 'BE')
    p.fill('#dlg [name=fair]', '250')
    p.fill('#dlg [name=mos]', '25')
    p.fill('#dlg [name=thesis]', 'new thesis')
    dlg_save(p)
    toast(p, 'BE saved')
    item = mock.actions('upsertWatch')[-1]['item']
    check('live: edit sends upsertWatch with fair, MoS fraction and text', (item['ticker'], item['fair'], item['mos'], item['thesis'], item['symbol']) == ('BE', 250, 0.25, 'new thesis', 'NYSE:BE'),
          json.dumps(item, ensure_ascii=False))
    check('live: edited row shows the saved values', rows(p)['BE']['fair'] == '$250.00' and rows(p)['BE']['buy'] == '$187.50', f"row {rows(p)['BE']}")

    p.click('[data-act=add]')
    p.wait_for_selector('#dlg[open]')
    p.fill('#dlg [name=ticker]', 'msft')
    p.fill('#dlg [name=fair]', '400')
    dlg_save(p)
    toast(p, 'MSFT saved')
    item = mock.actions('upsertWatch')[-1]['item']
    check('live: add sends upsertWatch with uppercase ticker and default price code', (item['ticker'], item['symbol'], item['mos']) == ('MSFT', 'MSFT', 0.3), json.dumps(item))
    open_row(p, 'MSFT')
    p.click('#dlg [data-act=del]')
    p.click('#dlg [data-act=del]')
    toast(p, 'removed')
    body = mock.actions('deleteWatch')[-1:]
    check('live: delete sends deleteWatch {ticker}', body and body[0]['ticker'] == 'MSFT' and 'MSFT' not in rows(p), json.dumps(body))

    s.go('dcf')
    p.click('[data-act=send]')
    toast(p, 'fair value')
    item = mock.actions('upsertWatch')[-1]['item']
    stale = [k for k in ['price', 'buy', 'gap', 'status', 'updated'] if k in item]
    check('live: Send fair value sends fair 113.55, MoS 0.3, no computed columns', (item['ticker'], item['fair'], item['mos']) == ('BE', 113.55, 0.3) and not stale,
          f"fair {item['fair']} mos {item['mos']} extra {stale}")

    s.go('check')
    p.click('.q[data-no="1"] .opt[data-i="2"]')
    p.fill('.q[data-no="1"] [data-memo]', 'm1')
    p.fill('#ck-ticker', 'adbe')
    p.click('[data-act=save]')
    toast(p, 'saved for ADBE')
    body = mock.actions('saveAnswers')[-1]
    check('live: saveAnswers sends ticker and answer text, score, memo', body['ticker'] == 'ADBE' and body['answers'] == [{'no': 1, 'answer': 'pos', 'score': 1, 'memo': 'm1'}],
          json.dumps(body['answers']))
    check('live: saved check appears in history', 'ADBE' in p.inner_text('#ck-hist'), p.inner_text('#ck-hist'))

    n = len(mock.actions('saveAnswers'))
    p.dblclick('[data-act=save]')
    p.wait_for_timeout(800)
    sent = len(mock.actions('saveAnswers')) - n
    check('live: double-clicking Save answers saves once', sent == 1, f'{sent} saveAnswers requests sent')

    s.go('watch')
    mock.fail['upsertWatch'] = ('api', 'Sheet is locked')
    open_row(p, 'BE')
    p.fill('#dlg [name=thesis]', 'typed but not saved')
    dlg_save(p)
    t = toast(p, 'Save failed')
    check('live: API error on save shows a toast', 'Save failed: Sheet is locked' in t, f"toast '{t}'")
    dialog_open = p.evaluate("document.querySelector('#dlg').open")
    kept = dialog_open and p.input_value('#dlg [name=thesis]') == 'typed but not saved'
    if not dialog_open:
        open_row(p, 'BE')
        kept = p.input_value('#dlg [name=thesis]') == 'typed but not saved'
        p.keyboard.press('Escape')
    path = shot(p, 'live-save-error')
    check('live: failed save keeps what the user typed', kept, f'dialog open after error: {dialog_open}; typed thesis gone ({path})')
    mock.fail.clear()
    if p.evaluate("document.querySelector('#dlg').open"):
        p.keyboard.press('Escape')
    open_row(p, 'BE')
    p.fill('#dlg [name=fair]', '260')
    dlg_save(p)
    t = toast(p, 'BE saved')
    check('live: UI usable after the error (retry saves)', 'BE saved' in t and rows(p)['BE']['fair'] == '$260.00', f"toast '{t}'")

    mock.fail['saveAnswers'] = ('http', 500)
    s.go('check')
    p.click('[data-act=save]')
    t = toast(p, 'Save failed')
    check('live: HTTP 500 on save shows a toast and keeps answers', 'Save failed: HTTP 500' in t and p.locator('.opt.on').count() >= 1, f"toast '{t}'")
    mock.fail = {'all': ('http', 500)}
    s.go('watch')
    p.click('[data-act=refresh]')
    t = toast(p, 'Could not reach')
    check('live: failed refresh keeps the last copy', 'showing last copy' in t and 'BE' in rows(p), f"toast '{t}'")
    mock.fail.clear()
    s.go('settings')
    p.click('[data-act=disconnect]')
    t = toast(p, 'Disconnected')
    check('live: Disconnect returns to demo data', 'Disconnected' in t and p.text_content('.badge') == 'Demo data', f"toast '{t}'")
    s.close()


def mobile_extras(browser):
    s = Session(browser, 'mobile extras', MOBILE)
    p = s.page
    s.go('settings')
    p.fill('[name=url]', 'not a url')
    p.click('#set-form .btn.primary')
    toast(p, 'URL should')
    p.wait_for_timeout(300)
    m = p.eval_on_selector('#toast', 'e => ({ sw: e.scrollWidth, cw: e.clientWidth, w: e.getBoundingClientRect().width, h: e.getBoundingClientRect().height })')
    path = shot(p, 'mobile-toast')
    check('mobile: long toast text stays inside the toast', m['sw'] <= m['cw'], f"text {m['sw']}px in a {m['cw']}px pill, {m['h']:.0f}px tall ({path})")
    s.go('dcf')
    small = p.evaluate("""() => [...document.querySelectorAll('#view input:not([type=checkbox])')]
      .filter(e => parseFloat(getComputedStyle(e).fontSize) < 16).map(e => (e.name || e.dataset.f || 'input') + ' ' + getComputedStyle(e).fontSize)""")
    s.go('check')
    small += p.evaluate("""() => [...document.querySelectorAll('[data-memo]')].slice(0, 1).filter(e => parseFloat(getComputedStyle(e).fontSize) < 16)
      .map(e => 'memo ' + getComputedStyle(e).fontSize)""")
    check('mobile: inputs use >= 16px text (iOS Safari zooms smaller inputs on focus)', not small, ', '.join(dict.fromkeys(small[:8])))
    s.close()
    for vp in [MOBILE, {'width': 375, 'height': 667}]:
        s = Session(browser, f"edit dialog {vp['width']}x{vp['height']}", vp)
        p = s.page
        s.go('watch')
        open_row(p, 'BE')
        p.wait_for_timeout(200)
        m = p.evaluate("""() => { const d = document.querySelector('#dlg'), b = d.querySelector('button.primary').getBoundingClientRect();
          return { saveBottom: Math.round(b.bottom), vh: innerHeight, canScroll: d.scrollHeight > d.clientHeight + 1 && getComputedStyle(d).overflowY !== 'visible' }; }""")
        path = shot(p, f"dialog-{vp['width']}x{vp['height']}")
        check(f"edit dialog Save reachable at {vp['width']}x{vp['height']}", m['saveBottom'] <= m['vh'] or m['canScroll'],
              f"Save bottom {m['saveBottom']} vs viewport {m['vh']}, dialog scrollable {m['canScroll']} ({path})")
        s.close()


def kst_dates(browser):
    s = Session(browser, 'Seoul morning dates', tz='Asia/Seoul')
    p = s.page
    p.clock.set_fixed_time(datetime.fromisoformat('2026-12-09T08:00:00+09:00'))
    s.go('watch')
    p.click('[data-act=add]')
    p.wait_for_selector('#dlg[open]')
    p.fill('#dlg [name=ticker]', 'kst')
    p.fill('#dlg [name=fair]', '10')
    dlg_save(p)
    toast(p, 'KST saved')
    up = rows(p)['KST']['updated']
    check('demo: Updated date uses the local (Seoul) date', up == '2026-12-09', f'08:00 KST on 2026-12-09 recorded as {up}')
    s.close()


DOTS_BEHIND_TEXT = r"""
() => {
  // Text whose own box, any ancestor's background, or an overlapping ancestor pseudo-element carries halftone dots.
  const dotted = cs => cs.backgroundImage.includes('radial-gradient');
  const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const pseudoRect = (el, which) => {
    const cs = getComputedStyle(el, which);
    if (cs.content === 'none' || !dotted(cs) || cs.position !== 'absolute') return null;
    const r = el.getBoundingClientRect(), px = v => (v === 'auto' ? null : parseFloat(v));
    const w = px(cs.width), h = px(cs.height);
    const left = px(cs.left) !== null ? r.left + px(cs.left) : r.right - px(cs.right) - w;
    const top = px(cs.top) !== null ? r.top + px(cs.top) : r.bottom - px(cs.bottom) - h;
    return { left, top, right: left + w, bottom: top + h };
  };
  const out = [];
  const walker = document.createTreeWalker(document.querySelector('#view').parentNode, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent.trim()) continue;
    const range = document.createRange(); range.selectNodeContents(n);
    const tr = range.getBoundingClientRect();
    if (!tr.width || !tr.height) continue;
    for (let el = n.parentElement; el && el !== document.body; el = el.parentElement) {
      const reason = dotted(getComputedStyle(el)) ? 'background'
        : ['::before', '::after'].map(w => pseudoRect(el, w)).some(pr => pr && hit(pr, tr)) ? 'pseudo' : '';
      if (reason) { out.push(`${n.textContent.trim().slice(0, 18)} <${el.className || el.tagName}> ${reason}`); break; }
    }
  }
  return [...new Set(out)];
}"""


def no_dots_behind_text(browser):
    for vp_name, vp in [('desktop', DESKTOP), ('mobile', MOBILE)]:
        s = Session(browser, f'dots behind text ({vp_name})', viewport=vp)
        p = s.page
        for r in ROUTES:
            s.go(r)
            bad = p.evaluate(DOTS_BEHIND_TEXT)
            check(f'{vp_name} #{r}: no halftone dots behind text', not bad, '; '.join(bad[:4]))
        if vp_name == 'desktop':
            s.go('watch')
            p.hover('tr[data-t=ADBE] td.n')
            bad = p.evaluate(DOTS_BEHIND_TEXT)
            check('hovered watchlist row: no halftone dots behind text', not bad, '; '.join(bad[:4]) + f" ({shot(p, 'hover-row')})")
            open_row(p, 'BE')
            p.hover('#dlg [data-act=del]')
            bad = p.evaluate(DOTS_BEHIND_TEXT)
            check('dialog Delete button: no halftone dots behind text', not bad, '; '.join(bad[:4]))
            p.keyboard.press('Escape')
            s.go('check')
            p.hover('.q[data-no="1"] .opt[data-i="1"]')
            bad = p.evaluate(DOTS_BEHIND_TEXT)
            check('hovered checklist option: no halftone dots behind text', not bad, '; '.join(bad[:4]))
        s.close()


def hover_rules(browser):
    # Stylesheet lint: every :hover rule uses the highlighter (--hl) and never a halftone pattern.
    s = Session(browser, 'hover rules')
    p = s.page
    s.go('watch')
    rules = p.evaluate("""() => [...document.styleSheets].flatMap(sh => { try { return [...sh.cssRules] } catch { return [] } })
        .flatMap(r => r.cssRules && r.cssRules.length ? [...r.cssRules] : [r]).filter(r => r.selectorText && r.selectorText.includes(':hover'))
        .map(r => r.cssText)""")
    check('hover lint found the stylesheet hover rules', len(rules) >= 4, f'{len(rules)} rules')
    dotted = [r.split('{')[0].strip() for r in rules if 'radial-gradient' in r or '--dots' in r]
    check('no :hover rule draws halftone dots', not dotted, '; '.join(dotted))
    no_hl = [r.split('{')[0].strip() for r in rules if 'var(--hl)' not in r]
    check('every :hover rule uses the highlighter band', not no_hl, '; '.join(no_hl))
    p.hover('.rail a[data-route=dcf]')
    bg = p.eval_on_selector('.rail a[data-route=dcf]', 'e => getComputedStyle(e).backgroundColor')
    check('hovered sidebar icon gets the highlighter band', bg == 'rgb(255, 243, 176)', bg)
    s.close()


def main():
    os.makedirs(SHOTS, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for fn in [routes_and_layout, focus_contrast, focus_indicators, keyboard, watchlist_demo, dcf_demo,
                   rail_scroll, dcf_panel_scroll, checklist_demo, live_mode, mobile_extras, kst_dates,
                   no_dots_behind_text, hover_rules]:
            start = len(results)
            try:
                fn(browser)
            except Exception as e:  # a crashed scenario is a failed check, and the run goes on
                check(f'{fn.__name__} ran to completion', False, f'{type(e).__name__}: {str(e).splitlines()[0]}')
            mine = results[start:]
            print(f'--- {fn.__name__}: {sum(ok for ok, _ in mine)} passed, {sum(not ok for ok, _ in mine)} failed')
            for ok, line in mine:
                if VERBOSE or not ok:
                    print(line, flush=True)
        browser.close()
    failed = [line for ok, line in results if not ok]
    print(f'\n{len(results) - len(failed)} passed, {len(failed)} failed, screenshots in {SHOTS}')
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
