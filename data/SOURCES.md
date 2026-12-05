# Dataset provenance and limitations

Retrieved on **5 December 2026**. Official extracts are **not imported automatically**. Review the original source and mappings as administrator before publishing. Synthetic files are independent demonstrations and must always use demo mode.

## Synthetic demonstration files

| File in `data/samples/` | Schema and unit | Contents |
| --- | --- | --- |
| `synthetic_mgnrega.csv` | State / Financial Year / allocation / expenditure / release in **INR**, person-days count | 12 invented rows, 2023-24 and 2024-25 |
| `synthetic_pmay.csv` | State Name / FY / allocation / utilized funds in **lakh INR**, houses count | 12 invented rows, same periods |
| `synthetic_jjm.csv` | Region / Reporting Period / total budget / expenditure in **crore INR**, connections count | 12 invented rows, same periods |
| `synthetic_invalid.csv` | Explicit INR; negative amount, invalid number, missing state, invalid year, duplicate | Validation fixture; do not load with regular demo samples |
| `synthetic_pmay_multisheet.xlsx` | Same housing data; select **Housing Data**, not the Instructions sheet | Excel sheet-selection fixture; duplicate content of the housing CSV |

These statistics are **not official government expenditure or performance**. The six state names are real; every numerical value is invented. A demo source URL such as `https://example.invalid/synthetic/mgnrega` is a deliberately non-resolving provenance marker, never an official citation.

## Real official datasets retained in this repository

### MGNREGA state-wise central releases

[PIB release 2289110, 24 July 2026](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2289110&reg=48&lang=2), **Annexure II**: funds released under Mahatma Gandhi NREGS, FY **2021-22 through 2025-26**, **Rs. crore**. The surrounding release is in Urdu; the original annexure is in English. Do not confuse Annexure I (a different programme) with the selected table.

- Original: `samples/official/originals/mgnrega_2289110.html`.
- Native table: `samples/official/mgnrega_original_table.csv` (multi-row header, years as columns).
- Upload-ready: `samples/official/official_mgnrega_releases.csv` (**170 rows**): State / Financial Year / Funds Released (crore).
- Transformation: unpivot the five explicit FY columns; remove the all-India total row and the footnote marker from West Bengal. No financial values changed.
- Limitation: releases are **not allocation or actual expenditure**; utilization cannot be calculated. Read the original West Bengal footnote. These releases need not match older snapshots or figures that include central administration.

### PMAY-G cumulative housing outcomes

[PIB release 2148477, 25 July 2025](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2148477&reg=3&lang=2), **Annexure**: houses targeted, sanctioned and completed, **counts**, against the earlier 2.95 crore target allocated through FY 2023-24; progress **as at 30 June 2025**.

- Original: `samples/official/originals/pmay_2148477.html`.
- Native table: `samples/official/pmay_original_table.csv`.
- Upload-ready: `samples/official/official_pmay_cumulative_houses.csv` (**34 rows**): State Name / Reporting Period / Target Houses / Houses Sanctioned / Houses Built.
- Transformation: remove India total, strip thousands separators, preserve dashes as missing, add **2025** as the snapshot reporting label.
- Limitation: **cumulative snapshot**, not houses built during FY 2025-26. Review each indicator as a custom metric with `latest` aggregation. No monetary amounts appear in this dataset. Puducherry and Telangana have missing counts; missing is not zero. A later snapshot should explicitly replace this dataset, not be added to it.

### Jal Jeevan Mission central-share finances

[PIB release 2111861, 17 March 2025](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2111861&reg=48&lang=2), table **“Central fund allocated, drawn by the States and reported utilization in 2024-25”**, **as at 12 March 2025**, **Rs. crore**; source JJM-IMIS.

- Original: `samples/official/originals/jjm_2111861.html`.
- Native table: `samples/official/jjm_original_table.csv` (grouped central/state share columns).
- Upload-ready: `samples/official/official_jjm_central_finances.csv` (**33 rows**): Region / FY / Funds Allocated (crore) / Expenditure (crore).
- Transformation: extract **central-share Fund allocated and Reported utilization only**, preserve missing ND/NR/dashes as blank, expand unambiguous state abbreviations. Exclude totals, state-share expenditure, opening balances and amounts drawn.
- Limitation: partial-year snapshot; utilization may include previous-year balances, so expenditure/allocation is a descriptive ratio and does not establish budget compliance or scheme success. The CSV expenditure column means **reported central-share utilization**, not combined central/state expenditure.

## Reproduction and upload

Run from the repository root:

```sh
python3 data/samples/official/extract_sources.py
```

The script uses retained original HTML, asserts expected table headers and row counts, then reproduces all six CSV extracts. `originals/SHA256SUMS.json` records the original file hashes. No API key is needed. Original releases are publicly accessible official pages; no claim is made here that the entire PIB website has a particular open-data license.

A real document sample, `samples/official/originals/rural_development_budget_2025_26.pdf`, is the official [Union Budget 2025-26, Department of Rural Development, Demand 87](https://www.indiabudget.gov.in/budget2025-26/doc/eb/sbe87.pdf). Its four pages were successfully opened and text extracted with PyPDF. Upload it in the administrator's document panel with that exact source URL and official mode. Actuals, budget estimates and revised estimates are distinct series; the PDF is not automatically treated as published numerical records.

To import an official extract, choose **official mode**, select its upload-ready CSV, paste its exact source URL above, and include the scope/limitations in the description. Review the suggested scheme and every mapping. Confirm monetary units as crore; custom housing units as counts. Publish only after inspecting the validation report. Retain these originals for audit. Never import the native multi-row-header tables without first flattening their supported structure.

For more data, download CSV/XLSX from [data.gov.in](https://www.data.gov.in/), scheme portals linked by the relevant ministry, or tables from [Union Budget documents](https://www.indiabudget.gov.in/). Save originals under `data/samples/official/originals/` and record the exact resource URL, period, units and geographic level. Do not mix a national total with its component state totals. Do not mix cumulative outcomes with annual flows.

## Map geometry

`data/boundaries/india-states.geojson` comes from [Akula Guru Datta's INDIAN-SHAPEFILES repository](https://github.com/datta07/INDIAN-SHAPEFILES), [original file](https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/INDIA/INDIA_STATES.geojson), retrieved 5 December 2026. The original **MIT license** and README are retained alongside the file.

The local file has 37 WGS84 polygon/multipolygon features. Geometry was preserved; `name` and `ST_NM` aliases were added from `STNAME_SH`, and JSON was compacted. The upstream README says some source data dates to 2019. It includes Ladakh and Telangana but keeps Dadra & Nagar Haveli and Daman & Diu as separate geometries. These community boundaries are for analytical demonstration, are not a current official survey record, and cannot support district-level conclusions. No district geometries were invented.
