"""
BinFlow 2.0 — Phase 2: Real-Data ML Training & Overflow-Risk Prediction.

Trains and evaluates multiple regression models (Linear Regression, Random Forest,
HistGradientBoosting, LightGBM) on the cleaned Zenodo real-world dataset
(`ml/data/real_features.csv`) using:
  - Chronological train / validation / test split (70% / 15% / 15% by timestamp)
  - Unseen-container generalization test (20% held-out container IDs)
  - Multi-horizon evaluation (6h, 12h, 24h)
  - Overflow-risk classification (fill >= 80% within 24h): Precision, Recall, F1, PR-AUC
  - Visual diagnostics (comparison bars, actual vs predicted, residuals, PR curve)

Preserves all existing simulated-data models inside `ml/models/`.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import joblib
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier, HistGradientBoostingRegressor, RandomForestRegressor
from sklearn.linear_model import LinearRegression, LogisticRegression
from sklearn.metrics import (
    average_precision_score,
    brier_score_loss,
    f1_score,
    mean_absolute_error,
    precision_recall_curve,
    precision_score,
    r2_score,
    recall_score,
    root_mean_squared_error,
)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

try:
    from lightgbm import LGBMClassifier, LGBMRegressor

    HAS_LIGHTGBM = True
except Exception:
    HAS_LIGHTGBM = False

ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
MODELS_DIR = ROOT / "models"
CHARTS_DIR = ROOT / "charts" / "real"
REPORTS_DIR = ROOT / "reports"

MODELS_DIR.mkdir(parents=True, exist_ok=True)
CHARTS_DIR.mkdir(parents=True, exist_ok=True)
REPORTS_DIR.mkdir(parents=True, exist_ok=True)

FOREST = "#3f6a3c"
ORANGE = "#c86022"
INK = "#241c14"
GOLD = "#c9a227"
RUST = "#b4402a"
MUTED = "#7a6b58"
BG = "#faf5ea"

plt.rcParams.update(
    {
        "figure.facecolor": BG,
        "axes.facecolor": "#ffffff",
        "axes.edgecolor": "#d4c6a8",
        "text.color": INK,
        "axes.labelcolor": INK,
        "xtick.color": MUTED,
        "ytick.color": MUTED,
        "axes.grid": True,
        "grid.alpha": 0.25,
    }
)

NUMERIC_FEATURES = [
    "fill_level",
    "fill_lag_6h",
    "fill_lag_12h",
    "fill_lag_24h",
    "fill_lag_48h",
    "rate_6h",
    "rate_24h",
    "roll_mean_24h",
    "roll_std_24h",
    "roll_mean_72h",
    "roll_rate_mean_72h",
    "hours_since_collection",
    "hour",
    "weekday",
    "is_weekend",
    "month",
    "capacity_l",
]
CAT_FEATURES = ["waste_type"]
ALL_FEATURES = NUMERIC_FEATURES + CAT_FEATURES


def make_preprocessor(scale_num: bool = False) -> ColumnTransformer:
    num_pipe = StandardScaler() if scale_num else "passthrough"
    return ColumnTransformer(
        transformers=[
            ("num", num_pipe, NUMERIC_FEATURES),
            ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=False), CAT_FEATURES),
        ]
    )


def regression_metrics(y_true: np.ndarray, y_pred: np.ndarray) -> dict:
    y_pred_c = np.clip(y_pred, 0.0, 100.0)
    return {
        "mae": round(float(mean_absolute_error(y_true, y_pred_c)), 3),
        "rmse": round(float(root_mean_squared_error(y_true, y_pred_c)), 3),
        "r2": round(float(r2_score(y_true, y_pred_c)), 4),
    }


def main() -> None:
    print("=== BinFlow 2.0 — Phase 2: Real-Data ML Training ===")
    df = pd.read_csv(DATA_DIR / "real_features.csv")
    df["timestamp"] = pd.to_datetime(df["timestamp"])
    df = df.sort_values(["timestamp", "container_id"]).reset_index(drop=True)

    # Fill any missing lagged values safely using current fill_level (never future data)
    for col in ["fill_lag_6h", "fill_lag_12h", "fill_lag_24h", "fill_lag_48h", "roll_mean_24h", "roll_mean_72h"]:
        df[col] = df[col].fillna(df["fill_level"])
    for col in ["rate_6h", "rate_24h", "roll_std_24h", "roll_rate_mean_72h"]:
        df[col] = df[col].fillna(0.0)
    df["hours_since_collection"] = df["hours_since_collection"].fillna(168.0)
    df["capacity_l"] = df["capacity_l"].fillna(2500.0)
    df["waste_type"] = df["waste_type"].fillna("Unknown")

    print(f"Loaded {len(df):,} rows across {df['container_id'].nunique()} real containers.")

    # Chronological split: 70% train, 15% val, 15% test
    ts_q70 = df["timestamp"].quantile(0.70)
    ts_q85 = df["timestamp"].quantile(0.85)

    train_df = df[df["timestamp"] <= ts_q70].copy()
    val_df = df[(df["timestamp"] > ts_q70) & (df["timestamp"] <= ts_q85)].copy()
    test_df = df[df["timestamp"] > ts_q85].copy()

    # Unseen-container split (20% of containers held out completely)
    all_cids = sorted(df["container_id"].unique().tolist())
    rng = np.random.default_rng(42)
    unseen_cids = set(rng.choice(all_cids, size=max(1, int(len(all_cids) * 0.2)), replace=False).tolist())
    unseen_train_df = train_df[~train_df["container_id"].isin(unseen_cids)].copy()
    unseen_test_df = test_df[test_df["container_id"].isin(unseen_cids)].copy()

    print(f"Chrono splits -> train: {len(train_df):,} | val: {len(val_df):,} | test: {len(test_df):,}")
    print(f"Unseen containers ({len(unseen_cids)} IDs) -> eval rows: {len(unseen_test_df):,}")

    # Sample cap ONLY for RandomForest training speed on laptop (still deterministic & large: 100k rows)
    rf_sample_n = min(100_000, len(train_df))
    rf_train = train_df.sample(n=rf_sample_n, random_state=42) if len(train_df) > rf_sample_n else train_df

    candidates = {
        "linear_regression": (
            Pipeline([("prep", make_preprocessor(scale_num=True)), ("model", LinearRegression())]),
            train_df,
        ),
        "random_forest": (
            Pipeline(
                [
                    ("prep", make_preprocessor()),
                    (
                        "model",
                        RandomForestRegressor(
                            n_estimators=80,
                            max_depth=14,
                            min_samples_leaf=5,
                            random_state=42,
                            n_jobs=-1,
                        ),
                    ),
                ]
            ),
            rf_train,
        ),
        "hist_gradient_boosting": (
            Pipeline(
                [
                    ("prep", make_preprocessor()),
                    (
                        "model",
                        HistGradientBoostingRegressor(
                            max_iter=200,
                            learning_rate=0.06,
                            max_depth=8,
                            random_state=42,
                        ),
                    ),
                ]
            ),
            train_df,
        ),
    }
    if HAS_LIGHTGBM:
        candidates["lightgbm"] = (
            Pipeline(
                [
                    ("prep", make_preprocessor()),
                    (
                        "model",
                        LGBMRegressor(
                            n_estimators=220,
                            learning_rate=0.05,
                            num_leaves=31,
                            subsample_for_bin=100000,
                            random_state=42,
                            verbose=-1,
                            n_jobs=-1,
                        ),
                    ),
                ]
            ),
            train_df,
        )

    # Naive persistence baseline: predict future fill = current fill_level
    y_val = val_df["target_fill_24h"].to_numpy(dtype=float)
    y_test = test_df["target_fill_24h"].to_numpy(dtype=float)

    reg_results: dict[str, dict] = {
        "persistence_baseline": {
            "val": regression_metrics(y_val, val_df["fill_level"].to_numpy(dtype=float)),
            "test": regression_metrics(y_test, test_df["fill_level"].to_numpy(dtype=float)),
        }
    }

    fitted_models: dict[str, Pipeline] = {}
    for name, (pipe, tr_subset) in candidates.items():
        print(f"Training {name} on {len(tr_subset):,} rows...")
        pipe.fit(tr_subset[ALL_FEATURES], tr_subset["target_fill_24h"].to_numpy(dtype=float))
        val_pred = pipe.predict(val_df[ALL_FEATURES])
        test_pred = pipe.predict(test_df[ALL_FEATURES])
        reg_results[name] = {
            "val": regression_metrics(y_val, val_pred),
            "test": regression_metrics(y_test, test_pred),
        }
        fitted_models[name] = pipe
        print(f"  {name:24s} -> test MAE={reg_results[name]['test']['mae']:.3f}, RMSE={reg_results[name]['test']['rmse']:.3f}, R2={reg_results[name]['test']['r2']:.4f}")

    # Pick best model strictly by VALIDATION MAE
    ml_names = [k for k in fitted_models.keys()]
    best_name = min(ml_names, key=lambda k: reg_results[k]["val"]["mae"])
    best_model = fitted_models[best_name]
    best_test_preds = np.clip(best_model.predict(test_df[ALL_FEATURES]), 0.0, 100.0)
    print(f"\nSelected best 24h fill model (by val MAE): {best_name}")

    # Unseen-container generalization check using same model class
    unseen_pipe = Pipeline(
        [
            ("prep", make_preprocessor()),
            (
                "model",
                LGBMRegressor(n_estimators=220, learning_rate=0.05, num_leaves=31, random_state=42, verbose=-1, n_jobs=-1)
                if HAS_LIGHTGBM and best_name == "lightgbm"
                else HistGradientBoostingRegressor(max_iter=200, learning_rate=0.06, max_depth=8, random_state=42),
            ),
        ]
    )
    unseen_pipe.fit(unseen_train_df[ALL_FEATURES], unseen_train_df["target_fill_24h"].to_numpy(dtype=float))
    unseen_preds = np.clip(unseen_pipe.predict(unseen_test_df[ALL_FEATURES]), 0.0, 100.0)
    unseen_metrics = regression_metrics(unseen_test_df["target_fill_24h"].to_numpy(dtype=float), unseen_preds)
    print(f"Unseen-container generalization ({len(unseen_cids)} held-out containers): {unseen_metrics}")

    # Multi-horizon evaluation (6h, 12h, 24h) using winning model family
    horizon_results: dict[str, dict] = {}
    for h_label in ["6h", "12h", "24h"]:
        col = f"target_fill_{h_label}"
        tr_h = train_df.dropna(subset=[col])
        te_h = test_df.dropna(subset=[col])
        h_pipe = Pipeline(
            [
                ("prep", make_preprocessor()),
                (
                    "model",
                    LGBMRegressor(n_estimators=180, learning_rate=0.05, num_leaves=31, random_state=42, verbose=-1, n_jobs=-1)
                    if HAS_LIGHTGBM
                    else HistGradientBoostingRegressor(max_iter=180, learning_rate=0.06, max_depth=8, random_state=42),
                ),
            ]
        )
        h_pipe.fit(tr_h[ALL_FEATURES], tr_h[col].to_numpy(dtype=float))
        hp = np.clip(h_pipe.predict(te_h[ALL_FEATURES]), 0.0, 100.0)
        horizon_results[h_label] = {
            "test_rows": int(len(te_h)),
            "model": regression_metrics(te_h[col].to_numpy(dtype=float), hp),
            "persistence": regression_metrics(
                te_h[col].to_numpy(dtype=float), te_h["fill_level"].to_numpy(dtype=float)
            ),
        }
        print(f"Horizon {h_label}: model={horizon_results[h_label]['model']} vs persistence={horizon_results[h_label]['persistence']}")

    # Overflow-risk classification (target_overflow_24h = 1 if fill_24h >= 80%)
    print("\nTraining overflow-risk classifiers (fill >= 80% within 24h)...")
    clf_candidates = {
        "logistic_regression": Pipeline(
            [
                ("prep", make_preprocessor(scale_num=True)),
                ("model", LogisticRegression(max_iter=500, class_weight="balanced")),
            ]
        ),
        "hist_gradient_boosting": Pipeline(
            [
                ("prep", make_preprocessor()),
                (
                    "model",
                    HistGradientBoostingClassifier(
                        max_iter=180, learning_rate=0.06, max_depth=8, random_state=42
                    ),
                ),
            ]
        ),
    }
    if HAS_LIGHTGBM:
        clf_candidates["lightgbm"] = Pipeline(
            [
                ("prep", make_preprocessor()),
                (
                    "model",
                    LGBMClassifier(
                        n_estimators=200,
                        learning_rate=0.05,
                        num_leaves=31,
                        random_state=42,
                        verbose=-1,
                        n_jobs=-1,
                    ),
                ),
            ]
        )

    y_val_ov = val_df["target_overflow_24h"].to_numpy(dtype=int)
    y_test_ov = test_df["target_overflow_24h"].to_numpy(dtype=int)
    ov_results: dict[str, dict] = {}
    fitted_clfs: dict[str, Pipeline] = {}

    for cname, cpipe in clf_candidates.items():
        cpipe.fit(train_df[ALL_FEATURES], train_df["target_overflow_24h"].to_numpy(dtype=int))
        vp = cpipe.predict_proba(val_df[ALL_FEATURES])[:, 1]
        tp = cpipe.predict_proba(test_df[ALL_FEATURES])[:, 1]
        # Pick threshold on validation set maximizing F1
        pr, rc, ths = precision_recall_curve(y_val_ov, vp)
        f1s = 2 * pr[:-1] * rc[:-1] / np.maximum(1e-9, pr[:-1] + rc[:-1])
        best_th = float(ths[int(np.argmax(f1s))]) if len(ths) > 0 else 0.5
        t_hat = (tp >= best_th).astype(int)
        ov_results[cname] = {
            "val_pr_auc": round(float(average_precision_score(y_val_ov, vp)), 4),
            "val_f1_threshold": round(best_th, 3),
            "test_precision": round(float(precision_score(y_test_ov, t_hat, zero_division=0)), 4),
            "test_recall": round(float(recall_score(y_test_ov, t_hat, zero_division=0)), 4),
            "test_f1": round(float(f1_score(y_test_ov, t_hat, zero_division=0)), 4),
            "test_pr_auc": round(float(average_precision_score(y_test_ov, tp)), 4),
            "test_brier": round(float(brier_score_loss(y_test_ov, tp)), 4),
        }
        fitted_clfs[cname] = cpipe
        print(f"  clf {cname:22s} -> PR-AUC={ov_results[cname]['test_pr_auc']:.4f}, F1={ov_results[cname]['test_f1']:.4f}, P={ov_results[cname]['test_precision']:.3f}, R={ov_results[cname]['test_recall']:.3f}")

    best_clf_name = max(fitted_clfs.keys(), key=lambda k: ov_results[k]["val_pr_auc"])
    best_clf = fitted_clfs[best_clf_name]
    best_clf_probs = best_clf.predict_proba(test_df[ALL_FEATURES])[:, 1]

    # Save diagnostic charts
    # 08: Model comparison (MAE, RMSE, R²)
    names_plot = list(reg_results.keys())
    maes = [reg_results[k]["test"]["mae"] for k in names_plot]
    rmses = [reg_results[k]["test"]["rmse"] for k in names_plot]
    r2s = [reg_results[k]["test"]["r2"] for k in names_plot]

    fig, axes = plt.subplots(1, 3, figsize=(13.5, 4.2))
    axes[0].barh(names_plot, maes, color=FOREST, edgecolor=INK, linewidth=0.5)
    axes[0].set_title("Test MAE (Lower is Better)")
    axes[0].set_xlabel("MAE (% points)")
    axes[1].barh(names_plot, rmses, color=ORANGE, edgecolor=INK, linewidth=0.5)
    axes[1].set_title("Test RMSE (Lower is Better)")
    axes[1].set_xlabel("RMSE (% points)")
    axes[2].barh(names_plot, r2s, color=INK, edgecolor=INK, linewidth=0.5)
    axes[2].set_title("Test R² (Higher is Better)")
    axes[2].set_xlabel("R²")
    fig.tight_layout()
    fig.savefig(CHARTS_DIR / "08_model_comparison_mae_rmse_r2.png", dpi=130)
    plt.close(fig)

    # 09: Actual vs Predicted & Residuals
    sample_idx = np.random.default_rng(7).choice(len(y_test), size=min(4000, len(y_test)), replace=False)
    residuals = y_test - best_test_preds
    fig, axes = plt.subplots(1, 2, figsize=(12, 4.4))
    axes[0].scatter(y_test[sample_idx], best_test_preds[sample_idx], alpha=0.22, s=8, color=FOREST)
    axes[0].plot([0, 100], [0, 100], color=ORANGE, linestyle="--", linewidth=1.6, label="Ideal y=x")
    axes[0].set_title(f"Actual vs Predicted 24h Fill ({best_name})")
    axes[0].set_xlabel("Actual fill (%)")
    axes[0].set_ylabel("Predicted fill (%)")
    axes[0].legend()

    axes[1].hist(residuals, bins=40, color=ORANGE, edgecolor=INK, linewidth=0.4)
    axes[1].axvline(0, color=INK, linestyle="--")
    axes[1].set_title(f"Residual Distribution (Mean {residuals.mean():.2f}, Std {residuals.std():.2f})")
    axes[1].set_xlabel("Actual − Predicted (% points)")
    axes[1].set_ylabel("Count")
    fig.tight_layout()
    fig.savefig(CHARTS_DIR / "09_actual_vs_predicted_and_residuals.png", dpi=130)
    plt.close(fig)

    # 10: Overflow-Risk Precision-Recall Curve
    pr_vals, rc_vals, _ = precision_recall_curve(y_test_ov, best_clf_probs)
    fig, ax = plt.subplots(figsize=(6.8, 4.4))
    ax.plot(rc_vals, pr_vals, color=FOREST, linewidth=2, label=f"{best_clf_name} (PR-AUC={ov_results[best_clf_name]['test_pr_auc']:.3f})")
    ax.axhline(float(y_test_ov.mean()), color=MUTED, linestyle="--", label=f"Base rate ({y_test_ov.mean():.3f})")
    ax.set_title("Overflow-Risk Precision-Recall Curve (fill ≥ 80% in 24h)")
    ax.set_xlabel("Recall")
    ax.set_ylabel("Precision")
    ax.legend()
    fig.tight_layout()
    fig.savefig(CHARTS_DIR / "10_overflow_pr_curve.png", dpi=130)
    plt.close(fig)

    # Save trained real-data artifacts (does NOT overwrite simulated active_model.joblib!)
    joblib.dump(best_model, MODELS_DIR / "real_fill_model.joblib")
    joblib.dump(best_clf, MODELS_DIR / "real_overflow_model.joblib")

    now_iso = datetime.now(timezone.utc).isoformat()
    meta = {
        "data_source": "zenodo_real_Deliver_data",
        "best_fill_model": best_name,
        "best_overflow_model": best_clf_name,
        "overflow_threshold_f1": ov_results[best_clf_name]["val_f1_threshold"],
        "numeric_features": NUMERIC_FEATURES,
        "categorical_features": CAT_FEATURES,
        "all_features": ALL_FEATURES,
        "residual_std_24h": round(float(residuals.std()), 4),
        "positive_overflow_rate_test": round(float(y_test_ov.mean()), 4),
        "trained_at": now_iso,
        "has_lightgbm": HAS_LIGHTGBM,
    }
    (MODELS_DIR / "real_model_meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")

    metrics_payload = {
        "meta": meta,
        "splits": {
            "train_rows": int(len(train_df)),
            "val_rows": int(len(val_df)),
            "test_rows": int(len(test_df)),
            "train_end": str(ts_q70),
            "val_end": str(ts_q85),
            "unseen_container_count": len(unseen_cids),
            "unseen_test_rows": int(len(unseen_test_df)),
        },
        "regression_24h": reg_results,
        "unseen_container_24h": unseen_metrics,
        "multi_horizon": horizon_results,
        "overflow_classification_24h": ov_results,
        "charts": [
            "08_model_comparison_mae_rmse_r2.png",
            "09_actual_vs_predicted_and_residuals.png",
            "10_overflow_pr_curve.png",
        ],
    }
    (MODELS_DIR / "real_metrics.json").write_text(json.dumps(metrics_payload, indent=2), encoding="utf-8")
    (REPORTS_DIR / "phase2_ml_report.json").write_text(json.dumps(metrics_payload, indent=2), encoding="utf-8")

    # Quick real-record inference smoke test (last 5 test records)
    sample = test_df.tail(5)
    sample_pred = np.clip(best_model.predict(sample[ALL_FEATURES]), 0.0, 100.0)
    sample_prob = best_clf.predict_proba(sample[ALL_FEATURES])[:, 1]
    print("\nReal-record inference test (5 actual Zenodo rows):")
    for idx, (_, row) in enumerate(sample.iterrows()):
        curr_f = float(row["fill_level"])
        pf = float(sample_pred[idx])
        rate_hr = max(0.01, (pf - curr_f) / 24.0) if pf > curr_f else max(0.01, float(row["roll_rate_mean_72h"]))
        ttc = 0.0 if curr_f >= 80 else round((80.0 - curr_f) / rate_hr, 1)
        print(
            f"  C-{int(row['container_id']):5d} | curr={curr_f:5.1f}% | pred24h={pf:5.1f}% "
            f"| actual24h={row['target_fill_24h']:5.1f}% | ov_prob={sample_prob[idx]:.3f} | ttc_80={ttc}h"
        )

    print("\nSaved Phase 2 artifacts -> ml/models/real_*.joblib, ml/models/real_metrics.json")


if __name__ == "__main__":
    main()
