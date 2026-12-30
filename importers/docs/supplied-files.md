# Files supplied by the owner or a brand

For a brand whose site may not be read (it blocks automatic reading, or its terms do not allow it), or that sends its own list. Send them `supplied-file-template.csv` (it opens in
any spreadsheet program) and ask for one row for each watch.

## What to ask for

- Only facts. **No descriptions or other marketing text**: a brand's own words are never copied, and such a column is
  not read.
- `title` or `reference` in every row; anything unknown is left **empty**, never guessed.
- `edition_type`: `regular`, `limited`, `unique` or `unknown`.
- `production_status`: `in production`, `discontinued`, `unique or by commission` or `not confirmed`.
- `audience`: `men`, `ladies`, `unisex` or `unspecified`.
- Sizes in millimetres, power reserve in hours, water resistance in metres.
- A price only with its currency (`CHF`) and, if there is one, the page that shows it. It is kept as evidence and never
  published until the owner approves prices.
- Photos are not sent this way.

## An example (made up)

```csv
title,reference,collection,case_material,case_diameter_mm,thickness_mm,dial_colour,strap,movement,calibre,power_reserve_h,water_resistance_m,complications,limited_to,year_introduced,year_discontinued,edition_type,production_status,audience,retail_price_original,retail_currency,retail_source_url,source_url
Made Up Watch,MU-001,Heritage,Steel,39.5,10.2,Blue,Leather,Automatic,MU 100,72,50,Date,,2022,,regular,in production,men,,,,
Made Up Watch Small,MU-002,Heritage,Gold,32,,Silver,Leather,Manual,,,30,,100,2018,2021,limited,discontinued,ladies,,,,
```

## Loading it

1. Save the file in `importers/data/supplied/<brand handle>.csv` (never committed).
2. Make `importers/configs/<brand handle>.toml`:

   ```toml
   brand = "made-up-brand"
   source = "Made Up Brand file"      # a row of the Sources table
   kind = "csv"
   file = "../data/supplied/made-up-brand.csv"
   ```

3. Check the settings: `uv run --directory importers python -m zi_importers.wave_check`
4. Run it as any importer (see `add-a-brand.md`): it shows a preview, and the owner approves it.
