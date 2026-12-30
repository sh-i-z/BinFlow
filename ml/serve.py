"""
BinFlow 2.0 — FastAPI Serving Pipeline.

Preserves ALL existing simulated-model endpoints (`/health`, `/metrics`, `/predict`, `/retrain`)
AND adds BinFlow 2.0 endpoints:
  - GET  /real/health      -> real-data Zenodo model status
  - GET  /real/metrics     -> real-data Phase 2 metrics (MAE, RMSE, R², PR-AUC, F1)
  - POST /real/predict     -> predicted 24h fill, overflow risk, est. hours to 80% critical
  - POST /optimize-route   -> Google OR-Tools multi-truck CVRP solver
"""

from __future__ import annotations

import json
from typing import Any, Literal

import joblib
import pandas as pd
from fastapi import FastAPI, HTTPException, Header
from pydantic import BaseModel

from ortools_router import solve_ortools_cvrp
from train import (
    ACTIVE_MODEL_PATH,
    FEATURE_COLS,
    METRICS_PATH,
    MODEL_META_PATH,
    overflow_probability,
    train_and_evaluate,
)

MODELS_DIR = ACTIVE_MODEL_PATH.parent
REAL_FILL_MODEL_PATH = MODELS_DIR / "real_fill_model.joblib"
REAL_OVERFLOW_MODEL_PATH = MODELS_DIR / "real_overflow_model.joblib"
REAL_META_PATH = MODELS_DIR / "real_model_meta.json"
REAL_METRICS_PATH = MODELS_DIR / "real_metrics.json"

app = FastAPI(title="BinFlow 2.0 Forecast & Routing Service", version="2.0.0")


class PredictRow(BaseModel):
    weekday: int
    is_weekend: int
    location_type: Literal["market", "office", "residential", "park"]
    fill_before: float
    lag_1_increase: float
    lag_2_increase: float
    rolling_mean_3_increase: float
    rolling_mean_7_increase: float


class PredictRequest(BaseModel):
    rows: list[PredictRow]


class RealPredictRow(BaseModel):
    fill_level: float
    fill_lag_6h: float | None = None
    fill_lag_12h: float | None = None
    fill_lag_24h: float | None = None
    fill_lag_48h: float | None = None
    rate_6h: float = 0.0
    rate_24h: float = 0.0
    roll_mean_24h: float | None = None
    roll_std_24h: float = 0.0
    roll_mean_72h: float | None = None
    roll_rate_mean_72h: float = 0.0
    hours_since_collection: float = 24.0
    hour: int = 12
    weekday: int = 2
    is_weekend: int = 0
    month: int = 6
    capacity_l: float = 2500.0
    waste_type: str = "Paper & Cardboard"


class RealPredictRequest(BaseModel):
    rows: list[RealPredictRow]


class OptimizeRouteRequest(BaseModel):
    depot: dict[str, float]
    trucks: list[dict[str, Any]]
    bins: list[dict[str, Any]]
    distance_matrix_km: list[list[float]] | None = None
    average_speed_kmh: float = 25.0
    service_minutes_per_stop: float = 4.0
    fuel_litres_per_km: float = 0.35
    co2_kg_per_litre: float = 2.68
    time_limit_seconds: int = 3


state: dict[str, Any] = {
    "model": None,
    "meta": None,
    "metrics": None,
    "real_fill_model": None,
    "real_overflow_model": None,
    "real_meta": None,
    "real_metrics": None,
}


def load_artifacts() -> None:
    if ACTIVE_MODEL_PATH.exists():
        state["model"] = joblib.load(ACTIVE_MODEL_PATH)
    if MODEL_META_PATH.exists():
        state["meta"] = json.loads(MODEL_META_PATH.read_text(encoding="utf-8"))
    if METRICS_PATH.exists():
        state["metrics"] = json.loads(METRICS_PATH.read_text(encoding="utf-8"))

    if REAL_FILL_MODEL_PATH.exists():
        state["real_fill_model"] = joblib.load(REAL_FILL_MODEL_PATH)
    if REAL_OVERFLOW_MODEL_PATH.exists():
        state["real_overflow_model"] = joblib.load(REAL_OVERFLOW_MODEL_PATH)
    if REAL_META_PATH.exists():
        state["real_meta"] = json.loads(REAL_META_PATH.read_text(encoding="utf-8"))
    if REAL_METRICS_PATH.exists():
        state["real_metrics"] = json.loads(REAL_METRICS_PATH.read_text(encoding="utf-8"))


load_artifacts()


@app.get("/health")
def health():
    loaded = state["model"] is not None and state["meta"] is not None
    meta = state["meta"] or {}
    return {
        "status": "ok" if loaded else "missing_model",
        "model_loaded": loaded,
        "active_model_name": meta.get("active_model_name"),
        "last_trained_at": meta.get("last_trained_at"),
        "val_mae": meta.get("val_mae"),
        "residual_std": meta.get("residual_std"),
        "selected_prob_threshold": meta.get("selected_prob_threshold"),
        "real_model_loaded": state["real_fill_model"] is not None,
        "data_source": "simulated",
    }


@app.get("/metrics")
def metrics():
    if state["metrics"] is None:
        raise HTTPException(status_code=404, detail="metrics.json not found; run train.py first.")
    return state["metrics"]


@app.post("/predict")
def predict(req: PredictRequest):
    if state["model"] is None or state["meta"] is None:
        raise HTTPException(status_code=503, detail="Active model not loaded.")
    if not req.rows:
        return {
            "predictions": [],
            "predicted_fills": [],
            "overflow_probabilities": [],
            "model": state["meta"].get("active_model_name"),
        }

    records = [r.model_dump() for r in req.rows]
    df = pd.DataFrame(records)[FEATURE_COLS]
    residual_std = float(state["meta"].get("residual_std", 5.0))

    raw_preds = state["model"].predict(df)
    preds = [round(max(0.0, float(p)), 2) for p in raw_preds]
    pred_fills = [round(min(100.0, float(r["fill_before"]) + p), 1) for r, p in zip(records, preds)]
    probs = [
        round(overflow_probability(float(r["fill_before"]), p, residual_std), 4)
        for r, p in zip(records, preds)
    ]

    return {
        "predictions": preds,
        "predicted_fills": pred_fills,
        "overflow_probabilities": probs,
        "model": state["meta"].get("active_model_name"),
        "residual_std": residual_std,
        "selected_prob_threshold": state["meta"].get("selected_prob_threshold"),
    }


@app.post("/retrain")
def retrain(x_admin_token: str | None = Header(default=None, alias="X-Admin-Token")):
    import hmac
    expected = __import__("os").environ.get("ADMIN_ACTION_TOKEN", "")
    if not expected or not x_admin_token or not hmac.compare_digest(expected, x_admin_token):
        raise HTTPException(status_code=403, detail="Valid admin action key required.")
    report = train_and_evaluate(promote_only_if_better=True)
    if report.get("promotion", {}).get("promoted"):
        load_artifacts()
    elif METRICS_PATH.exists():
        state["metrics"] = json.loads(METRICS_PATH.read_text(encoding="utf-8"))
    return {
        "promoted": report.get("promotion", {}).get("promoted", False),
        "previous_val_mae": report.get("promotion", {}).get("previous_val_mae"),
        "candidate_val_mae": report.get("promotion", {}).get("candidate_val_mae"),
        "active_model_name": (state["meta"] or {}).get("active_model_name"),
        "last_trained_at": (state["meta"] or {}).get("last_trained_at"),
    }


@app.get("/real/health")
def real_health():
    loaded = state["real_fill_model"] is not None and state["real_overflow_model"] is not None
    meta = state["real_meta"] or {}
    return {
        "status": "ok" if loaded else "missing_real_model",
        "model_loaded": loaded,
        "best_fill_model": meta.get("best_fill_model"),
        "best_overflow_model": meta.get("best_overflow_model"),
        "overflow_threshold_f1": meta.get("overflow_threshold_f1"),
        "trained_at": meta.get("trained_at"),
        "data_source": meta.get("data_source", "zenodo_real_Deliver_data"),
    }


@app.get("/real/metrics")
def real_metrics():
    if state["real_metrics"] is None:
        raise HTTPException(status_code=404, detail="real_metrics.json not found; run train_real.py first.")
    return state["real_metrics"]


@app.post("/real/predict")
def real_predict(req: RealPredictRequest):
    if state["real_fill_model"] is None or state["real_meta"] is None:
        raise HTTPException(status_code=503, detail="Real-data model not loaded.")
    if not req.rows:
        return {"predictions": [], "model": state["real_meta"].get("best_fill_model")}

    feature_cols = state["real_meta"]["all_features"]
    records = []
    for r in req.rows:
        d = r.model_dump()
        fl = float(d["fill_level"])
        for col in ["fill_lag_6h", "fill_lag_12h", "fill_lag_24h", "fill_lag_48h", "roll_mean_24h", "roll_mean_72h"]:
            if d[col] is None:
                d[col] = fl
        records.append(d)

    df = pd.DataFrame(records)[feature_cols]
    pred_fills = [round(max(0.0, min(100.0, float(p))), 1) for p in state["real_fill_model"].predict(df)]

    if state["real_overflow_model"] is not None:
        ov_probs = [round(float(p), 4) for p in state["real_overflow_model"].predict_proba(df)[:, 1]]
    else:
        ov_probs = [round(max(0.0, min(1.0, (pf - 60.0) / 40.0)), 4) for pf in pred_fills]

    results = []
    for r, pf, prob in zip(records, pred_fills, ov_probs):
        curr = float(r["fill_level"])
        if curr >= 80.0:
            hours_to_critical = 0.0
        else:
            rate_hr = max(0.05, (pf - curr) / 24.0) if pf > curr else max(0.05, float(r.get("roll_rate_mean_72h") or 0.05))
            hours_to_critical = round((80.0 - curr) / rate_hr, 1)
        results.append(
            {
                "predicted_fill_24h": pf,
                "overflow_risk_24h": prob,
                "hours_to_critical_80": hours_to_critical,
            }
        )

    return {
        "model": state["real_meta"].get("best_fill_model"),
        "overflow_model": state["real_meta"].get("best_overflow_model"),
        "data_source": "zenodo_real_Deliver_data",
        "predictions": results,
    }


@app.post("/optimize-route")
def optimize_route(req: OptimizeRouteRequest):
    return solve_ortools_cvrp(
        depot=req.depot,
        trucks=req.trucks,
        bins=req.bins,
        distance_matrix_km=req.distance_matrix_km,
        average_speed_kmh=req.average_speed_kmh,
        service_minutes_per_stop=req.service_minutes_per_stop,
        fuel_litres_per_km=req.fuel_litres_per_km,
        co2_kg_per_litre=req.co2_kg_per_litre,
        time_limit_seconds=req.time_limit_seconds,
    )
