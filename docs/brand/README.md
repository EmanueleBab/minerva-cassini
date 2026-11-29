# MINERVA brand

![MINERVA logo](minerva-logo.png)

## Logo

| File | Use |
|---|---|
| `docs/brand/minerva-logo.png` | Original square logo on charcoal (1181 × 1181) — documents, social, slides |
| `src/assets/minerva-wordmark.png` | Wordmark with a transparent background (976 × 394) — on dark surfaces |
| `src/assets/minerva-wordmark-480.png` | Same, 480 px wide — used by the interface (menu bar, pitch header, cards) |
| `src/assets/favicon-{32,180,512}.png` | Browser icon, touch icon, large icon |

The transparent wordmark keeps the letter shadows and the orbit swoosh, so it reads best on charcoal or
other dark surfaces. Give it clear space of at least the height of the letters on every side.

## Palette

| Name | Hex | Role in the interface |
|---|---|---|
| Charcoal | `#262626` | Base surface (`--surface-0`, `--brand-charcoal`); text on gold |
| Gold | `#F2BA52` | Accent: primary buttons, highlights, clock, operations centres on the globe (`--accent`) |
| Bronze | `#A68241` | Borders of primary controls, secondary accent (`--brand-bronze`) |
| Slate | `#8593A6` | Lines, kickers on dark glass, decoration (`--brand-slate`) |
| Mist | `#BFCAD9` | Secondary text (`--text-muted`) |

Derived tokens in `src/styles.css`: surfaces `#2E2E2E`, `#363636`, `#404040`; primary text `#EEF1F5`
(mist-tinted white); faint text `#929FB1` (slate lightened to reach 4.5:1 on panels).

Measured contrast (WCAG): gold on charcoal 8.6 : 1 · mist 9.1 : 1 · slate 4.8 : 1 · charcoal on gold 8.6 : 1.

**Not brand colours:** status (green / orange / red), the band colours of links and the per-service route
colours encode meaning and keep their own validated palettes. Warning is orange (`#E8893A`) so it is never
confused with the brand gold.
