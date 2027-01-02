"""
CI smoke check for BinFlow's FastAPI ML service.

- Honestly reports which raw data files and trained model artifacts exist vs are missing.
- Confirms `serve:app` imports cleanly and actually starts under `uvicorn`.
- Hits `/health` and `/real/health` using stdlib urllib (no extra httpx dependency).
- Runs a minimal `/predict` request when the simulated model artifact is present;
  skips inference honestly when model files are absent.
"""

from __future__ import annotations

import json
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ML_DIR = Path(__file__).resolve().parent
MODELS_DIR = ML_DIR / "models"
REPO_ROOT = ML_DIR.parent

MODEL_FILES = [
    "active_model.joblib",
    "model_meta.json",
    "metrics.json",
    "real_fill_model.joblib",
    "real_overflow_model.joblib",
    "real_model_meta.json",
    "real_metrics.json",
]

LARGE_DATA_PATHS = [
    REPO_ROOT / "Deliver_data",
    ML_DIR / "data" / "real_cleaned_readings.csv",
    ML_DIR / "data" / "real_features.csv",
    ML_DIR / "data" / "real_collections.csv",
    ML_DIR / "data" / "real_containers_meta.csv",
]

HOST = "127.0.0.1"
PORT = 8019
BASE_URL = f"http://{HOST}:{PORT}"


def report_assets() -> dict[str, bool]:
    print("=== Asset check (honest presence report) ===")
    present: dict[str, bool] = {}
    for name in MODEL_FILES:
        exists = (MODELS_DIR / name).exists()
        present[name] = exists
        print(f"  [{'FOUND' if exists else 'MISSING'}] ml/models/{name}")

    for path in LARGE_DATA_PATHS:
        rel = path.relative_to(REPO_ROOT).as_posix()
        exists = path.exists()
        print(f"  [{'FOUND' if exists else 'MISSING - expected in CI'}] {rel}")

    return present


def check_import() -> None:
    print("\n=== Import check ===")
    if str(ML_DIR) not in sys.path:
        sys.path.insert(0, str(ML_DIR))
    import serve  # noqa: F401

    print(
        f"  Imported serve:app successfully "
        f"(sim_model_loaded={serve.state['model'] is not None}, "
        f"real_fill_loaded={serve.state['real_fill_model'] is not None})"
    )


def wait_for_health(timeout_sec: float = 20.0) -> dict:
    deadline = time.time() + timeout_sec
    last_err: Exception | None = None
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"{BASE_URL}/health", timeout=3) as resp:
                if resp.status == 200:
                    return json.loads(resp.read().decode("utf-8"))
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            time.sleep(0.5)
    raise RuntimeError(f"uvicorn did not answer /health within {timeout_sec}s: {last_err}")


def main() -> int:
    present = report_assets()
    check_import()

    print("\n=== Uvicorn startup & endpoint check ===")
    proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "serve:app",
            "--app-dir",
            str(ML_DIR),
            "--host",
            HOST,
            "--port",
            str(PORT),
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )

    try:
        health = wait_for_health()
        print(f"  GET /health -> {json.dumps(health)}")
        if health.get("status") not in ("ok", "missing_model"):
            raise RuntimeError(f"Unexpected /health status: {health}")

        if present["active_model.joblib"] and present["model_meta.json"]:
            assert health["model_loaded"] is True, "Expected simulated model to be loaded"
        else:
            print("  NOTE: Simulated model artifact missing; service stayed up with status=missing_model.")

        with urllib.request.urlopen(f"{BASE_URL}/real/health", timeout=5) as resp:
            real_health = json.loads(resp.read().decode("utf-8"))
        print(f"  GET /real/health -> {json.dumps(real_health)}")
        if not present["real_fill_model.joblib"]:
            print("  NOTE: Real-data Zenodo model missing; reported honestly by /real/health.")

        if health.get("model_loaded"):
            payload = {
                "rows": [
                    {
                        "weekday": 2,
                        "is_weekend": 0,
                        "location_type": "market",
                        "fill_before": 65.0,
                        "lag_1_increase": 18.0,
                        "lag_2_increase": 16.0,
                        "rolling_mean_3_increase": 17.0,
                        "rolling_mean_7_increase": 16.5,
                    }
                ]
            }
            req = urllib.request.Request(
                f"{BASE_URL}/predict",
                data=json.dumps(payload).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=10) as resp:
                pred = json.loads(resp.read().decode("utf-8"))
            print(f"  POST /predict -> {json.dumps(pred)}")
            assert resp.status == 200 and len(pred.get("predictions", [])) == 1
        else:
            print("  SKIP: /predict inference check skipped because active_model.joblib is missing.")

        print("\nML smoke check PASSED.")
        return 0
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)


if __name__ == "__main__":
    raise SystemExit(main())
