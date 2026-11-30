# ER diagram

Raw PSA tables → combined table → model-input tables → feature tables → model outputs.
All tables are built in DuckDB by `backend/etl/sql/00-03` and written to `data/processed/*.parquet`;
model outputs are written to `backend/artifacts/` by `python -m backend.models.train`, and `preds` is a
view registered per request over the classifier's out-of-fold predictions.

```mermaid
erDiagram
  RAW_PRODUCTION ||--|| CROPS : "unpivot + join (00_combine)"
  RAW_AREA ||--|| CROPS : "unpivot + join (00_combine)"
  CROPS ||--o{ ANNUAL : "annual rows only (01)"
  CROPS ||--o{ REGION_LOOKUP : "distinct regions (02)"
  ANNUAL ||--o{ PROV_PARENT : "latest region per province (02)"
  ANNUAL ||--o{ BOUNDARY_ADJ : "provinces that moved region (02)"
  ANNUAL ||--o{ PANEL : "region rows + national rows (02)"
  BOUNDARY_ADJ ||--o{ PANEL : "added / subtracted"
  PANEL ||--o{ FEATURES : "Palay and Corn + window features (03)"
  CROPS ||--o{ SHORTFALL_FEATURES : "quarterly year-to-date features (predictive/features.sql)"
  REGION_LOOKUP ||--o{ SHORTFALL_FEATURES : "region code"
  SHORTFALL_FEATURES ||--o{ PREDS : "expanding-window CV scores + outlook"
  FEATURES ||--o{ FORECAST_ARTIFACTS : "train: explain.json, backtest.json, config.json"

  RAW_PRODUCTION {
    text Ecosystem_Croptype
    text Geolocation "dots mark level, a/-d/ footnotes"
    text year_period_columns "1987 Quarter 1 ... 2026 Annual"
  }
  RAW_AREA {
    text Ecosystem_Croptype
    text Geolocation
    text year_period_columns
  }
  CROPS {
    text crop "Palay or Corn"
    text crop_subtype "All, Irrigated, Rainfed, White, Yellow"
    text croptype
    text geo_level "national, region, province"
    text region
    text geolocation
    text footnote
    int year
    text period_type "quarter, semester, annual"
    int period_no
    text period
    double production_mt
    double area_harvested_ha
    double yield_mt_per_ha
  }
  REGION_LOOKUP {
    text region PK
    text region_code
    text island_group
  }
  ANNUAL {
    text geo_level
    text region
    text geo
    text croptype
    int year
    double prod_t
    double area_ha
  }
  PROV_PARENT {
    text geo PK
    text latest_region
  }
  BOUNDARY_ADJ {
    text region
    text croptype
    int year
    double d_prod
    double d_area
  }
  PANEL {
    text geo
    text level
    text croptype
    int year
    double prod_t
    double area_ha
    int boundary_adjusted
  }
  FEATURES {
    text geo
    text level
    text crop
    int year
    double yield_t_ha
    double main_share
    double yield_lag1
    double area_yoy
    double prod_yoy
    double prod_ma5
  }
  SHORTFALL_FEATURES {
    text region
    text province
    int year
    double ytd_yield_anom
    double ytd_area_anom
    double region_ytd_anom
    double national_ytd_anom
    double prev_year_anom
    double yield_trend
    double yield_cv
    double late_area_share
    double irrigated_share
    int shortfall "target"
  }
  PREDS {
    text region
    text province
    int year
    double score
    double score_lo
    double score_hi
    bool is_outlook
  }
  FORECAST_ARTIFACTS {
    json explain "SHAP, PDP, CV, share response"
    json backtest "errors by horizon, calibration, paths"
    json config "interval k, defaults"
  }
```

| Table | Rows | Built by |
|---|---|---|
| `crops` | 183,120 | `00_combine.sql` |
| `annual` | 23,424 | `01_clean_annual.sql` |
| `panel` | 4,212 | `02_harmonize_regions.sql` |
| `region_lookup` | 17 | `02_harmonize_regions.sql` |
| `features` | 1,404 | `03_features.sql` |
| shortfall features | 2,839–2,910 per crop and horizon | `predictive/features.sql` (on request) |
