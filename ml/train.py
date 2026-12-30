import json
import math
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import RandomForestRegressor
from sklearn.linear_model import LinearRegression
from sklearn.metrics import brier_score_loss, mean_absolute_error
from sklearn.model_selection import TimeSeriesSplit
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder

try:
    from lightgbm import LGBMRegressor
    HAS_LIGHTGBM = True
except Exception:
    HAS_LIGHTGBM = False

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
ACTIVE_MODEL_PATH = MODELS_DIR / "active_model.joblib"
MODEL_META_PATH = MODELS_DIR / "model_meta.json"
METRICS_PATH = MODELS_DIR / "metrics.json"


def norm_cdf(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def overflow_probability(fill_before: float, pred_increase: float, residual_std: float) -> float:
    sigma = max(0.5, float(residual_std))
    z = (100.0 - float(fill_before) - float(pred_increase)) / sigma
    return float(max(0.0, min(1.0, 1.0 - norm_cdf(z))))


def build_features(df: pd.DataFrame) -> pd.DataFrame:
    """Strictly past-looking features per (seed, bin_id)."""
    out = df.sort_values(["seed", "bin_id", "day"]).copy()
    grp = out.groupby(["seed", "bin_id"])[TARGET_COL]

    out["lag_1_increase"] = grp.shift(1)
    out["lag_2_increase"] = grp.shift(2)
    out["rolling_mean_3_increase"] = grp.transform(
        lambda s: s.shift(1).rolling(3, min_periods=1).mean()
    )
    out["rolling_mean_7_increase"] = grp.transform(
        lambda s: s.shift(1).rolling(7, min_periods=1).mean()
    )
    return out.dropna(subset=["lag_1_increase", "lag_2_increase"]).reset_index(drop=True)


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


def build_candidates() -> dict[str, Pipeline]:
    candidates: dict[str, Pipeline] = {
        "linear_regression": Pipeline([("prep", make_preprocessor()), ("model", LinearRegression())]),
        "random_forest": Pipeline(
            [
                ("prep", make_preprocessor()),
                (
                    "model",
                    RandomForestRegressor(
                        n_estimators=100,
                        max_depth=12,
                        random_state=42,
                        n_jobs=-1,
                    ),
                ),
            ]
        ),
    }
    if HAS_LIGHTGBM:
        candidates["lightgbm"] = Pipeline(
            [
                ("prep", make_preprocessor()),
                (
                    "model",
                    LGBMRegressor(
                        n_estimators=120,
                        learning_rate=0.05,
                        num_leaves=31,
                        random_state=42,
                        verbose=-1,
                    ),
                ),
            ]
        )
    return candidates


def compute_calibration(probs: np.ndarray, actual_overflow: np.ndarray, bins: int = 5) -> dict:
    brier = float(brier_score_loss(actual_overflow, probs))
    edges = np.linspace(0.0, 1.0, bins + 1)
    reliability = []
    for i in range(bins):
        lo, hi = float(edges[i]), float(edges[i + 1])
        mask = (probs >= lo) & (probs < hi if i < bins - 1 else probs <= hi)
        count = int(mask.sum())
        if count > 0:
            reliability.append(
                {
                    "range": f"{lo:.1f}-{hi:.1f}",
                    "count": count,
                    "mean_predicted": round(float(probs[mask].mean()), 3),
                    "actual_rate": round(float(actual_overflow[mask].mean()), 3),
                }
            )
    return {
        "brier_score": round(brier, 4),
        "reliability_bins": reliability,
    }


def select_prob_threshold_on_validation(
    probs: np.ndarray, actual_overflow: np.ndarray
) -> dict:
    """
    Picks the overflow probability threshold on VALIDATION SEEDS ONLY.
    Objective: catch >= 90% of overflows while minimizing false-positive dispatches.
    """
    grid = [0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.5, 0.6]
    best = None
    candidates_report = []

    for th in grid:
        flagged = probs >= th
        tp = int((flagged & (actual_overflow == 1)).sum())
        fn = int((~flagged & (actual_overflow == 1)).sum())
        fp = int((flagged & (actual_overflow == 0)).sum())
        recall = tp / max(1, tp + fn)
        fp_rate = fp / max(1, len(actual_overflow))
        row = {
            "threshold": th,
            "recall": round(recall, 3),
            "false_positive_rate": round(fp_rate, 3),
        }
        candidates_report.append(row)
        if recall >= 0.90:
            if best is None or fp_rate < best["false_positive_rate"]:
                best = row

    if best is None:
        best = candidates_report[0]

    return {
        "selected_threshold": best["threshold"],
        "validation_recall": best["recall"],
        "validation_fp_rate": best["false_positive_rate"],
        "grid_checked": candidates_report,
    }


def train_and_evaluate(promote_only_if_better: bool = False) -> dict:
    main_df = pd.read_csv(DATA_DIR / "simulated_history.csv").sort_values(["day", "bin_id"])
    val_df = pd.read_csv(DATA_DIR / "simulated_val_seeds.csv")
    test_df = pd.read_csv(DATA_DIR / "simulated_unseen_seeds.csv")

    main_feat = build_features(main_df).sort_values(["day", "bin_id"]).reset_index(drop=True)
    val_feat = build_features(val_df)
    test_feat = build_features(test_df)

    X_main = main_feat[FEATURE_COLS]
    y_main = main_feat[TARGET_COL].to_numpy(dtype=float)

    # 1. Time-based cross-validation (5 folds)
    tscv = TimeSeriesSplit(n_splits=5)
    cv_scores: dict[str, list[float]] = {
        "average_rate": [],
        **{name: [] for name in build_candidates().keys()},
    }

    for tr_idx, va_idx in tscv.split(X_main):
        X_tr, y_tr = X_main.iloc[tr_idx], y_main[tr_idx]
        X_va, y_va = X_main.iloc[va_idx], y_main[va_idx]

        avg_pred = main_feat.iloc[va_idx]["rolling_mean_7_increase"].to_numpy(dtype=float)
        cv_scores["average_rate"].append(float(mean_absolute_error(y_va, avg_pred)))

        for name, pipe in build_candidates().items():
            pipe.fit(X_tr, y_tr)
            preds = pipe.predict(X_va)
            cv_scores[name].append(float(mean_absolute_error(y_va, preds)))

    cv_summary = {
        name: {
            "mean": round(float(np.mean(vals)), 3),
            "std": round(float(np.std(vals)), 3),
            "folds": [round(v, 3) for v in vals],
        }
        for name, vals in cv_scores.items()
    }

    # 2. Fit final models on full simulated_history.csv and evaluate on 10 unseen test seeds
    fitted: dict[str, Pipeline] = {}
    seed_maes: dict[str, list[float]] = {
        "average_rate": [],
        **{name: [] for name in build_candidates().keys()},
    }

    unseen_seeds = sorted([int(s) for s in test_feat["seed"].unique()])
    for name, pipe in build_candidates().items():
        pipe.fit(X_main, y_main)
        fitted[name] = pipe

    for seed in unseen_seeds:
        sub = test_feat[test_feat["seed"] == seed]
        y_sub = sub[TARGET_COL].to_numpy(dtype=float)
        avg_sub = sub["rolling_mean_7_increase"].to_numpy(dtype=float)
        seed_maes["average_rate"].append(float(mean_absolute_error(y_sub, avg_sub)))
        for name, pipe in fitted.items():
            seed_maes[name].append(float(mean_absolute_error(y_sub, pipe.predict(sub[FEATURE_COLS]))))

    test_summary = {
        name: {
            "mean": round(float(np.mean(vals)), 3),
            "std": round(float(np.std(vals)), 3),
            "min": round(float(np.min(vals)), 3),
            "max": round(float(np.max(vals)), 3),
        }
        for name, vals in seed_maes.items()
    }

    # 3. Pick best ML model by VALIDATION SEEDS MAE (not test seeds!)
    val_maes: dict[str, float] = {}
    y_val = val_feat[TARGET_COL].to_numpy(dtype=float)
    for name, pipe in fitted.items():
        val_maes[name] = float(mean_absolute_error(y_val, pipe.predict(val_feat[FEATURE_COLS])))

    best_name = min(val_maes, key=lambda k: val_maes[k])
    best_pipe = fitted[best_name]
    best_val_mae = round(val_maes[best_name], 3)

    # 4. Estimate residual std & pick overflow probability threshold on VALIDATION seeds ONLY
    val_preds = best_pipe.predict(val_feat[FEATURE_COLS])
    residual_std = float(np.std(y_val - val_preds))
    val_fill_before = val_feat["fill_before"].to_numpy(dtype=float)
    val_actual_overflow = ((val_fill_before + y_val) >= 100.0).astype(int)
    val_probs = np.array(
        [overflow_probability(f, p, residual_std) for f, p in zip(val_fill_before, val_preds)]
    )
    prob_selection = select_prob_threshold_on_validation(val_probs, val_actual_overflow)

    # 5. Evaluate calibration honestly on the 10 UNSEEN TEST SEEDS
    test_preds = best_pipe.predict(test_feat[FEATURE_COLS])
    test_fill_before = test_feat["fill_before"].to_numpy(dtype=float)
    test_y = test_feat[TARGET_COL].to_numpy(dtype=float)
    test_actual_overflow = ((test_fill_before + test_y) >= 100.0).astype(int)
    test_probs = np.array(
        [overflow_probability(f, p, residual_std) for f, p in zip(test_fill_before, test_preds)]
    )
    calibration = compute_calibration(test_probs, test_actual_overflow, bins=5)

    # 6. Safe promotion: keep old model if new one is not better on validation MAE
    promoted = True
    previous_val_mae = None
    if promote_only_if_better and MODEL_META_PATH.exists():
        old_meta = json.loads(MODEL_META_PATH.read_text(encoding="utf-8"))
        previous_val_mae = float(old_meta.get("val_mae", float("inf")))
        if best_val_mae >= previous_val_mae:
            promoted = False

    now_iso = datetime.now(timezone.utc).isoformat()
    if promoted:
        joblib.dump(best_pipe, ACTIVE_MODEL_PATH)
        # Keep individual copies for inspection
        for name, pipe in fitted.items():
            joblib.dump(pipe, MODELS_DIR / f"{name}.joblib")
        meta = {
            "active_model_name": best_name,
            "val_mae": best_val_mae,
            "residual_std": round(residual_std, 4),
            "selected_prob_threshold": prob_selection["selected_threshold"],
            "last_trained_at": now_iso,
            "has_lightgbm": HAS_LIGHTGBM,
            "data_source": "simulated",
        }
        MODEL_META_PATH.write_text(json.dumps(meta, indent=2), encoding="utf-8")
    else:
        meta = json.loads(MODEL_META_PATH.read_text(encoding="utf-8"))

    report = {
        "data_source": "simulated",
        "has_lightgbm": HAS_LIGHTGBM,
        "train_rows": int(len(main_feat)),
        "val_rows": int(len(val_feat)),
        "test_rows": int(len(test_feat)),
        "unseen_seeds": unseen_seeds,
        "cv_mae_time_series_5fold": cv_summary,
        "test_mae_10_unseen_seeds": test_summary,
        "validation_mae_by_model": {k: round(v, 3) for k, v in val_maes.items()},
        "best_model": best_name,
        "residual_std": round(residual_std, 4),
        "prob_threshold_selection": prob_selection,
        "calibration_on_10_unseen_seeds": calibration,
        "promotion": {
            "promoted": promoted,
            "previous_val_mae": previous_val_mae,
            "candidate_val_mae": best_val_mae,
        },
        "last_trained_at": meta["last_trained_at"],
    }
    METRICS_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")

    print("=== BinFlow ML Upgrade Evaluation (SIMULATED data) ===")
    print(f"LightGBM available: {HAS_LIGHTGBM}")
    print("\n5-Fold TimeSeriesSplit CV MAE (mean ± std):")
    for name, s in cv_summary.items():
        print(f"  {name:20s}: {s['mean']:.3f} ± {s['std']:.3f}")
    print("\n10 Unseen Test Seeds MAE (mean ± std, min..max):")
    for name, s in test_summary.items():
        print(f"  {name:20s}: {s['mean']:.3f} ± {s['std']:.3f}  [{s['min']:.3f} .. {s['max']:.3f}]")
    print(f"\nBest model (selected on validation seeds): {best_name} (val MAE={best_val_mae:.3f}, std={residual_std:.3f})")
    print(f"Selected overflow prob threshold (val only): {prob_selection['selected_threshold']} (recall={prob_selection['validation_recall']}, fp_rate={prob_selection['validation_fp_rate']})")
    print(f"Calibration Brier score (10 unseen test seeds): {calibration['brier_score']}")
    print(f"Promoted: {promoted}")
    return report


def predict_from_stdin() -> None:
    payload = json.loads(sys.stdin.read())
    rows = payload.get("rows", [])
    if not rows:
        print(json.dumps({"predictions": []}))
        return

    model = joblib.load(ACTIVE_MODEL_PATH)
    meta = json.loads(MODEL_META_PATH.read_text(encoding="utf-8"))
    residual_std = float(meta.get("residual_std", 5.0))
    df = pd.DataFrame(rows)[FEATURE_COLS]
    preds = [round(max(0.0, float(p)), 2) for p in model.predict(df)]
    probs = [
        round(overflow_probability(float(r["fill_before"]), p, residual_std), 4)
        for r, p in zip(rows, preds)
    ]
    print(json.dumps({
        "predictions": preds,
        "overflow_probabilities": probs,
        "model": meta.get("active_model_name", "unknown"),
        "residual_std": residual_std,
    }))


if __name__ == "__main__":
    if "--predict" in sys.argv:
        predict_from_stdin()
    elif "--retrain-if-better" in sys.argv:
        train_and_evaluate(promote_only_if_better=True)
    else:
        train_and_evaluate(promote_only_if_better=False)
