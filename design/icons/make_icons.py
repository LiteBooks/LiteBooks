import sys
from pathlib import Path

OUT = Path(sys.argv[1])

# (light, dark) pairs for each shape's gradient
GREEN = ("#3CCB98", "#157A5C")
TEAL = ("#4FC6D9", "#1F7FA6")
AMBER = ("#FFC35C", "#E07A2E")
BLUE = ("#6FA8FF", "#2F5FD0")
DEEP = ("#23A67D", "#0A5C45")    # overlap where green sits under another shape
DEEP_AMBER = ("#23A67D", "#0A5C45")
DEEP_BLUE = ("#2A9CC0", "#155E86")


def gradient(gid, colors):
    a, b = colors
    return f'<linearGradient id="{gid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{a}"/><stop offset="1" stop-color="{b}"/></linearGradient>'


def icon(name, shapes, overlaps, extra="", scale=1.2, dy=0):
    """dy moves the glyph vertically (before scaling) to center it optically."""
    """shapes: list of (id, svg_shape_markup_without_fill, colors).
    overlaps: list of (top_id, under_id, colors) -> top shape clipped to under shape."""
    defs = [
        '<filter id="shadow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="14"/></filter>',
        '<linearGradient id="gloss" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/></linearGradient>',
    ]
    body_shadow, body, gloss = [], [], []
    for sid, markup, colors in shapes:
        defs.append(gradient(f"g-{sid}", colors))
        defs.append(f'<clipPath id="clip-{sid}">{markup.format(attrs="")}</clipPath>')
        body_shadow.append(markup.format(attrs='fill="#0B2A22"'))
        body.append(markup.format(attrs=f'fill="url(#g-{sid})" fill-opacity=".94"'))
        gloss.append(markup.format(attrs='fill="url(#gloss)"'))
    over = []
    for i, (top, under, colors) in enumerate(overlaps):
        markup = next(m for s, m, _ in shapes if s == top)
        defs.append(gradient(f"g-over{i}", colors))
        over.append(f'<g clip-path="url(#clip-{under})">{markup.format(attrs=f"fill=\"url(#g-over{i})\" fill-opacity=\".92\"")}</g>')
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
<title>LiteBooks</title>
<defs>{"".join(defs)}</defs>
<g transform="translate(256 256) scale({scale}) translate(-256 {-256 + dy})">
<g filter="url(#shadow)" opacity=".22" transform="translate(0 16)">{"".join(body_shadow)}</g>
{"".join(body)}
{"".join(over)}
{extra}
<g opacity=".9">{"".join(gloss)}</g>
</g>
</svg>
'''
    (OUT / f"litebooks-{name}.svg").write_text(svg)


# 1. Open book: two pages tilted apart, overlapping at the spine.
icon("book", [
    ("left", '<rect x="92" y="140" width="200" height="250" rx="44" transform="rotate(-10 292 390)" {attrs}/>', GREEN),
    ("right", '<rect x="220" y="140" width="200" height="250" rx="44" transform="rotate(10 220 390)" {attrs}/>', AMBER),
], [("right", "left", DEEP_AMBER)], dy=-30)

# 2. Ledger bars: three rising bars, each overlapping the last.
icon("bars", scale=1.25, shapes=[
    ("b1", '<rect x="121" y="262" width="110" height="150" rx="40" {attrs}/>', GREEN),
    ("b2", '<rect x="201" y="186" width="110" height="226" rx="40" {attrs}/>', TEAL),
    ("b3", '<rect x="281" y="104" width="110" height="308" rx="40" {attrs}/>', AMBER),
], overlaps=[("b2", "b1", DEEP), ("b3", "b2", DEEP_BLUE)])

# 3. Balance: two offset tiles (debit and credit) meeting in the middle.
icon("balance", [
    ("debit", '<rect x="100" y="100" width="206" height="206" rx="62" {attrs}/>', GREEN),
    ("credit", '<rect x="206" y="206" width="206" height="206" rx="62" {attrs}/>', AMBER),
], [("credit", "debit", DEEP_AMBER)])

# 4. Monogram: an L built from two bars, with a coin.
icon("monogram", [
    ("stem", '<rect x="128" y="96" width="112" height="320" rx="56" {attrs}/>', GREEN),
    ("foot", '<rect x="128" y="304" width="268" height="112" rx="56" {attrs}/>', AMBER),
    ("coin", '<circle cx="330" cy="190" r="62" {attrs}/>', BLUE),
], [("foot", "stem", DEEP_AMBER)])
print("ok")
