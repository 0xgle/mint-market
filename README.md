# Mint Market

Auction house prices for WoW Forever, read from the official Blizzard API every hour and published as a free website. By 0xgle.

- `collector/collect.py` reads every auction house of the chosen regions and writes static files (prices, order books, history, a data file for the 0xgle Mint addon). Standard library only.
- `site/` is the website: plain HTML, CSS and JavaScript, no build step. English, Polish, Spanish and German.
- `.github/workflows/collect.yml` runs the collector every hour on GitHub Actions and publishes the site with GitHub Pages. History is kept in the Actions cache, with the live site as a fallback.

## Setup

1. Repository secrets: `BLIZZARD_CLIENT_ID`, `BLIZZARD_CLIENT_SECRET` (from https://develop.battle.net/access/clients).
2. Settings, Pages, Source: GitHub Actions.
3. Run the workflow once by hand (Actions, "Read the auction houses and publish", Run workflow).

## Local preview

```
python collector/collect.py --out public/data --regions eu   # needs the two variables above
cp -r site/. public/ && python -m http.server -d public 8000
```

## Notes

- Free to use. The Blizzard API terms do not allow charging for features built on their data.
- Not affiliated with Blizzard Entertainment. World of Warcraft is a trademark of Blizzard Entertainment, Inc.
