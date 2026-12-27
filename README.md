# AquaNexus AI

**Intelligent Aquaculture Monitoring and Advisory System**

AquaNexus AI classifies pond water as **Excellent**, **Good** or **Poor** from 14 measurements. Run a simulated oxygen drop, inspect the model’s decision, and generate a report for the same sample. No sensor hardware is required.

![AquaNexus dashboard showing dissolved oxygen and temperature trends alongside model scores](docs/images/dashboard.png)

[Run locally](#quick-start) · [Model evaluation](#model-evaluation) · [Advisory](#advice) · [Deployment](#render)

## Explore a sample

| Simulate an oxygen drop | Review the response |
| --- | --- |
| [![Dark-mode sensor simulator with declining oxygen](docs/images/simulator.png)](docs/images/simulator.png) | [![Four-phase offline guidance for the selected oxygen-drop sample](docs/images/advisory.png)](docs/images/advisory.png) |
| Select **Demo pond → Start simulation → Oxygen drop**. Pause to inspect the latest measurements. | Open **AI advisory → Generate advisory**. Review flagged parameters, check sources and download the PDF. |

### Explain the prediction

**Explain score** shows how each feature changes the predicted class score relative to a reference. The bars estimate model effects in percentage points. They do not identify the physical cause of a water quality problem.

![Permutation SHAP contributions to the Poor class score for the simulated sample](docs/images/shap.png)

## Model evaluation

| Measure | Result |
| --- | ---: |
| Workbook records | 4,300 |
| Excluded by input limits | 113 |
| Training samples | 3,349 |
| Correct holdout predictions | 836 / 838 |
| Holdout accuracy | 99.76% |
| Macro F1 | 0.9976 |

Both errors were **Poor** samples predicted as **Good**. Keep threshold alerts visible even when the classifier gives a favorable result. These results describe one stratified split of the supplied workbook. Farm-level performance has not been validated. See [metrics.json](metrics.json) for the confusion matrix.

## Quick start

Use Python 3.12 on Linux x86_64. Only install the packaged model from a trusted checkout. The original workbook is unnecessary for this demo.

```sh
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r locked.txt
python build_model.py
python -m pytest -q
uvicorn main:app --host 127.0.0.1 --port 3000
```

Open http://127.0.0.1:3000 for the dashboard or http://127.0.0.1:3000/docs for interactive examples. POST example.json to /predict or /advisory. POST a JSON array of 1–100 readings to /batch. GET /health for model source and /model for split results. Guest readings stay in the browser. Signed-in ponds use PostgreSQL. Demo pond dates and trends are simulated. Trends show the last reading each day for multi-day demo ranges. CSV export includes individual samples. Keep local until authentication, rate limits and farm validation are in place.

## Data and model

Use python build_model.py to install the bundled model from a trusted checkout. For an optional synthetic run use python train.py --demo instead. This alternate mode uses 1,200 seeded synthetic rows with a deliberately simplified risk formula. Its scores measure agreement with a simulation only. They cannot reproduce the report's dataset or establish real-world performance. sample.csv shows the column format only. For labeled data run:

```sh
python train.py --data WQD.xlsx
python -m pytest -q
```

Restart the API after training. A CSV with the same columns is also accepted. Use the example names, with target or Water Quality coded 0 Excellent, 1 Good, 2 Poor. Temperature is Celsius, turbidity is Secchi depth in cm (not NTU), pH dimensionless, plankton counts per litre and remaining fields mg/L including ammonia as TAN. Confirm units and class encoding with the original dataset owner. Numeric inputs must be complete. Review repeats before training. Only load locally generated joblib artifacts.

An 80/20 stratified split reserves the test set. Five-fold out-of-fold probabilities from Random Forest, CatBoost, LightGBM and XGBoost train logistic regression. Metrics reflect the holdout split, not external validation. For repeated farms or time series, evaluate separately by pond and date before operational use. Scores are uncalibrated. Review out-of-range flags.

## Advice

ChromaDB ranks local character TF-IDF vectors by cosine similarity. BM25 ranks words. Reciprocal rank fusion selects relevant topic notes for rule-triggered alerts. The eight short notes in advisory.py are demonstration content based on the project report, not a reviewed aquaculture reference library. Thresholds are illustrative. Some features inform the classifier only. Do not use recommendations to dose chemicals or make autonomous treatment decisions.

Offline advice is the default. To enable Groq, set GROQ_API_KEY in the server environment before starting uvicorn. This sends readings, prediction and retrieved excerpts to Groq for openai/gpt-oss-120b. Never put the key in frontend code or Git. The system requests four phases and checks IDs and response format, not factual correctness. Missing evidence, invalid responses or provider errors select offline advice. Test calls use a mock provider.

## Workbook run

Use the original WQD.xlsx locally. It is intentionally excluded from the source archive. Training excludes 113 of the 4,300 rows outside the API pH or temperature limits. The workbook has no time or pond identifiers, so group and temporal generalization remain untested. The report supplies the class names. Verify the mapping before deployment. A model score is not calibrated confidence. Zero hydrogen sulfide is below the smallest recorded positive training value, so a zero reading triggers a range warning.

## Software simulator

Select Demo pond → Overview → Start simulation. This browser generates illustrative values for all 14 features and calls the trained FastAPI model approximately every five seconds. Pick Baseline, Oxygen drop, Nitrite spike or Heat stress to exercise alerts. The simulation is for demonstrations only. It does not reproduce physical pond dynamics. The last 120 samples are kept in memory and lost on refresh. Export CSV before leaving. The stream pauses on navigation to readings or advisory and waits while the tab is hidden or a dialog is open. Manual measurements remain separate.

## Pond and sample tools

Use the pond selector to create or switch manual ponds. Existing manual entries belong to Pond 1. Clearing site data removes guest history. Demo samples are kept separate. AI advisory lets you select one reading, request a four-phase plan, ask independent sample questions, inspect estimated SHAP effects, or download a single-page PDF with measurements, top five effects and up to two priority checks. Chat uses local topic matching and retrieved notes. With GROQ_API_KEY, GPT-OSS 120B can rank the supplied notes. Questions are sent to Groq when configured. No conversation history is sent.

Re-run training after updating. The trusted local model bundle now includes up to 32 randomly selected training rows for interventional permutation SHAP. Do not publish this artifact. Each row is paired with a random feature order and its reverse. Score differences are averaged over those paths. Contributions sum to the predicted class score minus the mean reference score. This is an approximation, and combinations of correlated inputs may be unrealistic.

## Accounts and trends

For local development, pgserver starts PostgreSQL in .runtime/db. Set DATABASE_URL to a dedicated PostgreSQL database for hosting. Sessions use a seven-day HttpOnly cookie and passwords use Argon2id. Account data is fetched on sign-in and refresh. Updates use revision checks. Guest data is never automatically uploaded. Use a separate test database for automated testing. This prototype has no password recovery, email verification or background notifications.

Alerts inspect up to 100 recent readings in the selected range when opened. Trends fit straight lines to up to 24 timestamped samples and require at least five observations spanning the shortest horizon. These are unvalidated projections, not time-series ML predictions. Only horizons up to the observed duration are shown.

## Render

The blueprint requests free resources. Check provider retention and expiry before relying on a free database. The repository includes a fitted ensemble in deploy/. It contains learned model parameters and 30 aggregate reference vectors for SHAP. Its reference group means replace the 32 individual training examples used locally. The raw training workbook is not needed at deploy time. Only install trusted model files. Keep the raw workbook, local model.joblib and database files out of version control. A checksum detects corruption but does not authenticate the producer.

To refresh after retraining on the original workbook, run python package_model.py and review changes to deploy/ and metrics.json. The build command verifies the digest and installs the artifact. Render must supply DATABASE_URL from its PostgreSQL service. GROQ_API_KEY is optional. Leave paid inference disabled on a public demo unless access controls and budgets are configured.
