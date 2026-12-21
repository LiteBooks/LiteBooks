"""Generate the flat "balanced ledger" LiteBooks mark.

Two equal bars, debit over credit, on a dark green tile: the books balance.
Flat on purpose (no gradients, shadows or gloss) to match the web app's UI.

    python3 design/icons/make_ledger.py            # writes design/icons/ and static/brand/ SVGs
    python3 design/icons/make_ledger.py --png      # also renders the PNGs with headless Chrome
"""
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
BRAND = HERE.parent.parent / "static" / "brand"
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

INK = "#12332A"      # tile; close to the manifest theme colour
MINT = "#3CCB98"     # debit bar on the dark tile (the dark-mode primary)
EMERALD = "#1F8A6A"  # debit bar on light backgrounds (the light-mode primary)
AMBER = "#F2A03D"    # credit bar

# Bars on a 512 grid: equal length, thick enough to stay apart at 16px.
BAR_X, BAR_W, BAR_H, GAP = 100, 312, 88, 40
TOP_Y = (512 - (2 * BAR_H + GAP)) // 2


def bars(top, bottom):
    r = BAR_H // 2
    return (f'<rect x="{BAR_X}" y="{TOP_Y}" width="{BAR_W}" height="{BAR_H}" rx="{r}" fill="{top}"/>'
            f'<rect x="{BAR_X}" y="{TOP_Y + BAR_H + GAP}" width="{BAR_W}" height="{BAR_H}" rx="{r}" fill="{bottom}"/>')


def svg(body, title="LiteBooks"):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">\n'
            f'<title>{title}</title>\n{body}\n</svg>\n')


def tile(rx=112):
    return f'<rect width="512" height="512" rx="{rx}" fill="{INK}"/>'


VARIANTS = {
    # The app icon and in-app mark: self-contained, reads on light and dark.
    "litebooks-ledger.svg": svg(tile() + bars(MINT, AMBER)),
    # Square tile for iOS, which applies its own corner mask.
    "litebooks-ledger-square.svg": svg(tile(rx=0) + bars(MINT, AMBER)),
    # Bars alone, for next to the wordmark on light backgrounds.
    "litebooks-ledger-glyph.svg": svg(bars(EMERALD, AMBER)),
    # One colour, for invoices, PDFs and other mono contexts.
    "litebooks-ledger-mono.svg": svg(bars(INK, INK)),
}


def render(src, dest, size):
    with tempfile.TemporaryDirectory() as tmp:
        page = Path(tmp) / "icon.html"
        page.write_text(f'<html><body style="margin:0;background:transparent">'
                        f'<img src="{src.as_uri()}" width="{size}" height="{size}" style="display:block"></body></html>')
        shot = Path(tmp) / "shot.png"
        subprocess.run([CHROME, "--headless", "--disable-gpu", "--hide-scrollbars",
                        "--allow-file-access-from-files", "--force-device-scale-factor=1",
                        "--default-background-color=00000000", f"--window-size={size},{size}",
                        f"--screenshot={shot}", page.as_uri()],
                       check=True, capture_output=True)
        shutil.copy(shot, dest)


def main():
    for name, text in VARIANTS.items():
        (HERE / name).write_text(text)
    shutil.copy(HERE / "litebooks-ledger.svg", BRAND / "litebooks.svg")
    if "--png" in sys.argv:
        render(HERE / "litebooks-ledger.svg", HERE / "litebooks-ledger.png", 512)
        render(HERE / "litebooks-ledger.svg", BRAND / "litebooks-512.png", 512)
        render(HERE / "litebooks-ledger.svg", BRAND / "litebooks-192.png", 192)
        render(HERE / "litebooks-ledger.svg", BRAND / "favicon-32.png", 32)
        render(HERE / "litebooks-ledger-square.svg", BRAND / "apple-touch-icon.png", 180)
    print("ok")


if __name__ == "__main__":
    main()
