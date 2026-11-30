@echo off
rem Restructures MIT118-FINAL into the Custom Web Stack layout.
rem Run from Anaconda Prompt or cmd:  _restructure\apply.cmd
setlocal
cd /d "%~dp0.."
git rev-parse --is-inside-work-tree >nul 2>&1
if errorlevel 1 (echo This folder is not a git repository. & exit /b 1)
if not exist "dashboard\charts\model.py" (echo The old layout was not found. Nothing was changed. & exit /b 1)
git diff --quiet HEAD -- 2>nul
if errorlevel 1 (echo You have uncommitted changes to tracked files. Commit or stash them first: git stash & exit /b 1)

echo [1/5] Creating folders
if not exist "backend" mkdir "backend"
if not exist "backend\etl\sql" mkdir "backend\etl\sql"
if not exist "backend\models" mkdir "backend\models"
if not exist "backend\services" mkdir "backend\services"
if not exist "data\processed" mkdir "data\processed"
if not exist "data\raw" mkdir "data\raw"
if not exist "docs" mkdir "docs"
if not exist "docs\prototypes" mkdir "docs\prototypes"
if not exist "docs\prototypes\vista_bubbles" mkdir "docs\prototypes\vista_bubbles"
if not exist "docs\screenshots" mkdir "docs\screenshots"
if not exist "frontend\css" mkdir "frontend\css"
if not exist "frontend\js" mkdir "frontend\js"
if not exist "frontend\js\charts" mkdir "frontend\js\charts"
if not exist "tests" mkdir "tests"
if not exist "backend\artifacts" mkdir "backend\artifacts"
if not exist "docs\paper" mkdir "docs\paper"
if not exist "docs\slides" mkdir "docs\slides"
if not exist "notebooks" mkdir "notebooks"
if not exist "tests" mkdir "tests"

echo [2/5] Moving files with git mv (history is kept)
git mv "Dataset/Raw/Palay-and-Corn-Area-Harvested-in-Hectares-by-Ecosystem-Croptype-Quarter-Semester-Region-and-Province-1987-2026.csv" "data/raw/Palay-and-Corn-Area-Harvested-in-Hectares-by-Ecosystem-Croptype-Quarter-Semester-Region-and-Province-1987-2026.csv" || goto :failed
git mv "Dataset/Raw/Palay-and-Corn-Volume-of-Production-in-Metric-Tons-by-Ecosystem-Croptype-Quarter-Semester-Region-and-Province-1987-2026.csv" "data/raw/Palay-and-Corn-Volume-of-Production-in-Metric-Tons-by-Ecosystem-Croptype-Quarter-Semester-Region-and-Province-1987-2026.csv" || goto :failed
git mv "palay_corn_combined.csv" "data/processed/palay_corn_combined.csv" || goto :failed
git mv "palay_corn_additional_visualizations.html" "docs/prototypes/palay_corn_additional_visualizations.html" || goto :failed
git mv "palay_corn_advanced_visualizations.html" "docs/prototypes/palay_corn_advanced_visualizations.html" || goto :failed
git mv "palay_corn_advanced_visualizations_latest.html" "docs/prototypes/palay_corn_advanced_visualizations_latest.html" || goto :failed
git mv "palay_corn_five_basic_charts.html" "docs/prototypes/palay_corn_five_basic_charts.html" || goto :failed
git mv "palay_corn_visualization_dashboard.html" "docs/prototypes/palay_corn_visualization_dashboard.html" || goto :failed
git mv "frontend/index.html.html" "docs/prototypes/aero_data_lab.html" || goto :failed
git mv "vista_bubbles/vista_bubbles.js" "frontend/js/vista_bubbles.js" || goto :failed
git mv "vista_bubbles/vista_bubbles.py" "docs/prototypes/vista_bubbles/vista_bubbles.py" || goto :failed
git mv "vista_bubbles/demo_corn.html" "docs/prototypes/vista_bubbles/demo_corn.html" || goto :failed
git mv "vista_bubbles/demo_palay.html" "docs/prototypes/vista_bubbles/demo_palay.html" || goto :failed
git mv "vista_bubbles/preview_palay.png" "docs/prototypes/vista_bubbles/preview_palay.png" || goto :failed
git mv "dashboard/assets/01-7.css" "frontend/css/7.css" || goto :failed
git mv "dashboard/assets/02-dashboard.css" "frontend/css/dashboard.css" || goto :failed
git mv "dashboard/screenshots/desktop-corn-region-sql.png" "docs/screenshots/desktop-corn-region-sql.png" || goto :failed
git mv "dashboard/screenshots/desktop-palay.png" "docs/screenshots/desktop-palay.png" || goto :failed
git mv "dashboard/screenshots/insights-corn.png" "docs/screenshots/insights-corn.png" || goto :failed
git mv "dashboard/screenshots/insights-palay.png" "docs/screenshots/insights-palay.png" || goto :failed
git mv "dashboard/screenshots/mobile-palay.png" "docs/screenshots/mobile-palay.png" || goto :failed
git mv "dashboard/screenshots/predictive-corn-gbm-tsne.png" "docs/screenshots/predictive-corn-gbm-tsne.png" || goto :failed
git mv "dashboard/screenshots/predictive-mobile.png" "docs/screenshots/predictive-mobile.png" || goto :failed
git mv "dashboard/screenshots/predictive-palay.png" "docs/screenshots/predictive-palay.png" || goto :failed
git mv "dashboard/charts/model.py" "backend/models/shortfall.py" || goto :failed
git mv "predictive (time series XAI plots)/palay-corn-forecast/etl/sql/01_clean_annual.sql" "backend/etl/sql/01_clean_annual.sql" || goto :failed
git mv "predictive (time series XAI plots)/palay-corn-forecast/etl/sql/02_harmonize_regions.sql" "backend/etl/sql/02_harmonize_regions.sql" || goto :failed
git mv "predictive (time series XAI plots)/palay-corn-forecast/etl/sql/03_features.sql" "backend/etl/sql/03_features.sql" || goto :failed
git mv "predictive (time series XAI plots)/palay-corn-forecast/etl/db.py" "backend/db.py" || goto :failed
git mv "predictive (time series XAI plots)/palay-corn-forecast/ml/holt.py" "backend/models/holt.py" || goto :failed
git mv "predictive (time series XAI plots)/palay-corn-forecast/ml/explain.py" "backend/models/explain.py" || goto :failed
git mv "predictive (time series XAI plots)/palay-corn-forecast/ml/backtest.py" "backend/models/backtest.py" || goto :failed
git mv "predictive (time series XAI plots)/palay-corn-forecast/ml/train.py" "backend/models/train.py" || goto :failed
git mv "predictive (time series XAI plots)/palay-corn-forecast/api/main.py" "backend/main.py" || goto :failed
git mv "predictive (time series XAI plots)/palay-corn-forecast/api/service.py" "backend/services/forecast.py" || goto :failed
git mv "predictive (time series XAI plots)/palay-corn-forecast/tests/test_pipeline.py" "tests/test_models.py" || goto :failed
git mv "predictive (time series XAI plots)/palay-corn-forecast/docs/architecture.md" "docs/architecture.md" || goto :failed
git mv "predictive (time series XAI plots)/palay-corn-forecast/README.md" "README.md" || goto :failed
git mv "predictive (time series XAI plots)/palay-corn-forecast/render.yaml" "render.yaml" || goto :failed
git mv "predictive (time series XAI plots)/palay-corn-forecast/requirements.txt" "backend/requirements.txt" || goto :failed
git mv "predictive (time series XAI plots)/palay-corn-forecast/.gitignore" ".gitignore" || goto :failed
git mv "predictive (time series XAI plots)/palay-corn-forecast/web/forecast.js" "frontend/js/charts/forecast.js" || goto :failed

echo [3/5] Removing files that were replaced or are no longer needed
git rm -q "dataset/Raw/.~lock.Palay-and-Corn-Area-Harvested-in-Hectares-by-Ecosystem-Croptype-Quarter-Semester-Region-and-Province-1987-2026.csv#" || goto :failed
git rm -q "dataset/Raw/.~lock.Palay-and-Corn-Volume-of-Production-in-Metric-Tons-by-Ecosystem-Croptype-Quarter-Semester-Region-and-Province-1987-2026.csv#" || goto :failed
git rm -q "dashboard/charts/__pycache__/__init__.cpython-312.pyc" || goto :failed
git rm -q "dashboard/charts/__pycache__/figures.cpython-312.pyc" || goto :failed
git rm -q "dashboard/charts/__pycache__/model.cpython-312.pyc" || goto :failed
git rm -q "dashboard/charts/__pycache__/model_figures.cpython-312.pyc" || goto :failed
git rm -q "dashboard/charts/__pycache__/model_sql.cpython-312.pyc" || goto :failed
git rm -q "dashboard/charts/__pycache__/queries.cpython-312.pyc" || goto :failed
git rm -q "dashboard/app.py" || goto :failed
git rm -q "dashboard/requirements.txt" || goto :failed
git rm -q "dashboard/charts/__init__.py" || goto :failed
git rm -q "dashboard/charts/figures.py" || goto :failed
git rm -q "dashboard/charts/model_figures.py" || goto :failed
git rm -q "dashboard/charts/model_sql.py" || goto :failed
git rm -q "dashboard/charts/queries.py" || goto :failed
git rm -q "predictive (time series XAI plots)/palay-corn-forecast/data/raw/palay_corn_combined.csv" || goto :failed
git rm -q "predictive (time series XAI plots)/palay-corn-forecast/api/__init__.py" || goto :failed
git rm -q "predictive (time series XAI plots)/palay-corn-forecast/api/dev_server.py" || goto :failed
git rm -q "predictive (time series XAI plots)/palay-corn-forecast/etl/__init__.py" || goto :failed
git rm -q "predictive (time series XAI plots)/palay-corn-forecast/ml/__init__.py" || goto :failed
git rm -q "predictive (time series XAI plots)/palay-corn-forecast/scripts/__init__.py" || goto :failed
git rm -q "predictive (time series XAI plots)/palay-corn-forecast/scripts/build_demo.py" || goto :failed
git rm -q "predictive (time series XAI plots)/palay-corn-forecast/artifacts/backtest.json" || goto :failed
git rm -q "predictive (time series XAI plots)/palay-corn-forecast/artifacts/config.json" || goto :failed
git rm -q "predictive (time series XAI plots)/palay-corn-forecast/artifacts/driver_gbm.pkl" || goto :failed
git rm -q "predictive (time series XAI plots)/palay-corn-forecast/artifacts/explain.json" || goto :failed
git rm -q "predictive (time series XAI plots)/palay-corn-forecast/web/index.html" || goto :failed
git rm -q "predictive (time series XAI plots)/palay-corn-forecast/web/palay_corn_dashboard.html" || goto :failed

echo [4/5] Copying the new and updated files
xcopy "_restructure\files" "." /E /H /Y /I /Q >nul || goto :failed
type nul > "backend\artifacts\.gitkeep"
type nul > "docs\paper\.gitkeep"
type nul > "docs\slides\.gitkeep"

echo [5/5] Deleting the old folders and staging the new layout
if exist "dashboard" rmdir /s /q "dashboard"
if exist "predictive (time series XAI plots)" rmdir /s /q "predictive (time series XAI plots)"
if exist "vista_bubbles" rmdir /s /q "vista_bubbles"
if exist "Dataset" rmdir /s /q "Dataset"
git add -A -- .gitignore README.md render.yaml environment.yml backend frontend data docs notebooks tests
echo.
git status --short
echo.
echo Done. Nothing was committed. Next: conda env update -f environment.yml --prune, then see README.md.
(goto) 2>nul & rmdir /s /q "%~dp0"

:failed
echo.
echo A step failed (see the message above). To undo the partial restructure: git reset --hard HEAD
exit /b 1
