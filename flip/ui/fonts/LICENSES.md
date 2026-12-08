# Fonts used by the greeting's name

Every bundled family below is licensed under the **SIL Open Font License, Version 1.1**
(https://openfontlicense.org/open-font-license-official-text/). They are bundled
as `woff2` subsets (Latin, plus Vietnamese where the family has it), taken from
Google Fonts, and are only fetched when the font is actually chosen in
Settings → Appearance → Name.

| File | Family | Designer | Licence |
| --- | --- | --- | --- |
| `pixelify-latin.woff2` | Pixelify Sans | Stefie Justprince | OFL 1.1 |
| `nunito-latin.woff2`, `nunito-vietnamese.woff2` | Nunito | Vernon Adams, Cyreal, Jacques Le Bailly | OFL 1.1 |
| `lora-latin.woff2`, `lora-vietnamese.woff2` | Lora | Cyreal | OFL 1.1 |
| `caveat-latin.woff2` | Caveat | Impallari Type | OFL 1.1 |

The existing UI fonts (`google-sans-flex-*`, `inter-*`) are Google Sans Flex and
Inter, both also OFL 1.1.

**Vietnamese coverage.** Nunito and Lora ship a Vietnamese subset. Pixelify Sans
and Caveat have no Vietnamese glyphs, so when they are chosen the accented
letters fall back to the greeting's own font (Google Sans Flex); Latin letters
keep the chosen face and no character turns into a box.

Consolas, Segoe UI, Cascadia Code, Georgia and any font typed into "Installed
font name" are system fonts: nothing is bundled for them, and a machine that
lacks one falls back to a sensible neighbour.
