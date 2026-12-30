# Skincare price tracker

A small website that compares Lancôme prices at five stores, and the program that fetches those prices once a day from Google Shopping through DataForSEO.

- `site/` is the website: plain HTML and JavaScript, no build step.
- `collector.py` fetches the prices. `products.json` lists the products, sizes and regular prices.
- `prices.db` holds the full history. `prices.json` is what the website reads; `prices.csv` opens in Excel.
- `.github/workflows/daily.yml` runs the collector every morning, saves the results here and publishes the site.

## Settings it needs on GitHub

- Settings > Secrets and variables > Actions: `DATAFORSEO_LOGIN` and `DATAFORSEO_PASSWORD`.
- Settings > Pages > Source: GitHub Actions.

Never put the login in a file here. `.env` is only for running the collector on your own computer.

## Good to know

- To fetch right away: Actions > Daily prices > Run workflow. A second run on the same day is not charged again.
- If a run fails, GitHub emails you and the site keeps showing the last good prices.
- If Lancôme changes a regular price, that size stops matching. The run's log lists it under "Not used"; correct the price in `products.json`.
- A day costs about 4 cents. When the DataForSEO balance runs out, runs fail until it is topped up.
- Product pictures are generic, not the real packaging.

`python3 test_collector.py` tests the collector offline at no cost. `site/preact-htm.js` is Preact (MIT) with htm (Apache 2.0).
