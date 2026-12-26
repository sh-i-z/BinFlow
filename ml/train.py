import json
import sys
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import RandomForestRegressor
from sklearn.linear_model import LinearRegression
from sklearn.metrics import mean_absolute_error
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder

ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
MODELS_DIR = ROOT / "models"
MODELS_DIR.mkdir(parents=True, exist_ok=True)

FEATURE_COLS = [
    "weekday",
    "is_weekend",
    "location_type",
    "fill_before",
    "lag_1_increase",
    "lag_2_increase",
    "rolling_mean_3_increase",
    "rolling_mean_7_increase",
]
TARGET_COL = "daily_increase"
SPLIT_DAY = 126  # 70% train (days 0..125), 30% test (days 126..179)


def build_features(df: pd.DataFrame) -> pd.DataFrame:
    """Adds ONLY strictly past-looking lag/rolling features per (seed, bin_id)."""
    out = df.sort_values(["seed", "bin_id", "day"]).copy()
    grp = out.groupby(["seed", "bin_id"])[TARGET_COL]

    # Strictly shifted by 1 so day t never sees day t's increase
    out["lag_1_increase"] = grp.shift(1)
    out["lag_2_increase"] = grp.shift(2)
    out["rolling_mean_3_increase"] = grp.transform(
        lambda s: s.shift(1).rolling(3, min_periods=1).mean()
    )
    out["rolling_mean_7_increase"] = grp.transform(
        lambda s: s.shift(1).rolling(7, min_periods=1).mean()
    )

    # Drop rows with no past observation at all (first 2 days of each bin)
    out = out.dropna(subset=["lag_1_increase", "lag_2_increase"]).reset_index(drop=True)
    return out


def make_preprocessor() -> ColumnTransformer:
    return ColumnTransformer(
        transformers=[
            ("loc", OneHotEncoder(handle_unknown="ignore"), ["location_type"]),
            (
                "num",
                "passthrough",
                [
                    "weekday",
                    "is_weekend",
                    "fill_before",
                    "lag_1_increase",
                    "lag_2_increase",
                    "rolling_mean_3_increase",
                    "rolling_mean_7_increase",
                ],
            ),
        ]
    )


def average_rate_predict(df: pd.DataFrame) -> np.ndarray:
    """Simple average-rate baseline: strictly past 7-day rolling mean increase."""
    return df["rolling_mean_7_increase"].to_numpy(dtype=float)


def train_and_evaluate() -> dict:
    main_df = pd.read_csv(DATA_DIR / "simulated_history.csv")
    unseen_df = pd.read_csv(DATA_DIR / "simulated_unseen_seeds.csv")

    main_feat = build_features(main_df)
    unseen_feat = build_features(unseen_df)

    train_df = main_feat[main_feat["day"] < SPLIT_DAY].copy()
    test_later_df = main_feat[main_feat["day"] >= SPLIT_DAY].copy()

    X_train = train_df[FEATURE_COLS]
    y_train = train_df[TARGET_COL].to_numpy(dtype=float)

    X_later = test_later_df[FEATURE_COLS]
    y_later = test_later_df[TARGET_COL].to_numpy(dtype=float)

    X_unseen = unseen_feat[FEATURE_COLS]
    y_unseen = unseen_feat[TARGET_COL].to_numpy(dtype=float)

    # 1. Linear Regression
    lr_pipe = Pipeline([("prep", make_preprocessor()), ("model", LinearRegression())])
    lr_pipe.fit(X_train, y_train)

    # 2. Random Forest (default reasonable params, NOT tuned to beat anything)
    rf_pipe = Pipeline(
        [
            ("prep", make_preprocessor()),
            (
                "model",
                RandomForestRegressor(
                    n_estimators=120,
                    max_depth=12,
                    random_state=42,
                    n_jobs=-1,
                ),
            ),
        ]
    )
    rf_pipe.fit(X_train, y_train)

    # Evaluate all 3 methods on BOTH later dates and unseen seeds
    results = {
        "data_source": "simulated",
        "split_day": SPLIT_DAY,
        "train_rows": int(len(train_df)),
        "test_later_rows": int(len(test_later_df)),
        "test_unseen_seeds_rows": int(len(unseen_feat)),
        "unseen_seeds": sorted([int(s) for s in unseen_df["seed"].unique()]),
        "mae_later_dates": {
            "average_rate": round(float(mean_absolute_error(y_later, average_rate_predict(test_later_df))), 3),
            "linear_regression": round(float(mean_absolute_error(y_later, lr_pipe.predict(X_later))), 3),
            "random_forest": round(float(mean_absolute_error(y_later, rf_pipe.predict(X_later))), 3),
        },
        "mae_unseen_seeds": {
            "average_rate": round(float(mean_absolute_error(y_unseen, average_rate_predict(unseen_feat))), 3),
            "linear_regression": round(float(mean_absolute_error(y_unseen, lr_pipe.predict(X_unseen))), 3),
            "random_forest": round(float(mean_absolute_error(y_unseen, rf_pipe.predict(X_unseen))), 3),
        },
    }

    joblib.dump(lr_pipe, MODELS_DIR / "lr_model.joblib")
    joblib.dump(rf_pipe, MODELS_DIR / "rf_model.joblib")
    (MODELS_DIR / "metrics.json").write_text(json.dumps(results, indent=2), encoding="utf-8")

    print("=== BinFlow 24h Fill Forecast Evaluation (SIMULATED data) ===")
    print(f"Train rows (days < {SPLIT_DAY}): {results['train_rows']}")
    print(f"Test rows (later dates >= {SPLIT_DAY}): {results['test_later_rows']}")
    print(f"Test rows (unseen seeds {results['unseen_seeds']}): {results['test_unseen_seeds_rows']}")
    print("\nMAE on LATER DATES (percentage points / 24h, lower is better):")
    for k, v in results["mae_later_dates"].items():
        print(f"  {k:20s}: {v:.3f}")
    print("\nMAE on UNSEEN SEEDS (percentage points / 24h, lower is better):")
    for k, v in results["mae_unseen_seeds"].items():
        print(f"  {k:20s}: {v:.3f}")

    return results


def predict_from_stdin() -> None:
    """
    Stateless CLI prediction bridge used by Node.js backend:
    Reads JSON { "model": "rf" | "lr", "rows": [ { ...FEATURE_COLS } ] } from stdin
    and writes JSON { "predictions": [ ... ] } to stdout.
    """
    payload = json.loads(sys.stdin.read())
    model_name = payload.get("model", "rf")
    rows = payload.get("rows", [])
    if not rows:
        print(json.dumps({"predictions": []}))
        return

    model_file = MODELS_DIR / ("rf_model.joblib" if model_name == "rf" else "lr_model.joblib")
    if not model_file.exists():
        raise FileNotFoundError(f"Model file not found: {model_file}. Run python ml/train.py first.")

    model = joblib.load(model_file)
    df = pd.DataFrame(rows)[FEATURE_COLS]
    preds = [round(max(0.0, float(p)), 2) for p in model.predict(df)]
    print(json.dumps({"predictions": preds, "model": model_name}))


if __name__ == "__main__":
    if "--predict" in sys.argv:
        predict_from_stdin()
    else:
        train_and_evaluate()
