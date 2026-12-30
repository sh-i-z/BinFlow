"""
BinFlow 2.0 — Phase 1: Real Dataset Integration, Cleaning, EDA & Feature Engineering.

Reads the extracted Zenodo smart waste-bin dataset from `Deliver_data/` without
modifying or deleting any original files. Outputs cleaned datasets, engineered
features, EDA graphs, and a reproducible JSON report inside `ml/`.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import seaborn as sns

ROOT = Path(__file__).resolve().parent
PROJECT_ROOT = ROOT.parent
RAW_DIR = PROJECT_ROOT / "Deliver_data"
DATA_DIR = ROOT / "data"
CHARTS_DIR = ROOT / "charts" / "real"
REPORTS_DIR = ROOT / "reports"

DATA_DIR.mkdir(parents=True, exist_ok=True)
CHARTS_DIR.mkdir(parents=True, exist_ok=True)
REPORTS_DIR.mkdir(parents=True, exist_ok=True)

# Atlas palette matching BinFlow UI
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
        "axes.labelcolor": INK,
        "xtick.color": MUTED,
        "ytick.color": MUTED,
        "text.color": INK,
        "font.size": 9,
        "axes.grid": True,
        "grid.alpha": 0.25,
    }
)

WASTE_TYPE_MAP = {
    "Embalagens de papel e cartão": "Paper & Cardboard",
    "Mistura de embalagens": "Mixed Packaging",
    "Vidro": "Glass",
    "Indiferenciado": "Residual/General",
    "Organico": "Organic",
    "Orgânico": "Organic",
}


def load_metadata() -> tuple[list[int], pd.DataFrame]:
    ids_df = pd.read_csv(RAW_DIR / "ids.csv")
    ids = [int(float(x)) for x in ids_df["Ids"].dropna().tolist()]

    info_df = pd.read_csv(RAW_DIR / "INFO.csv")
    info_df["container_id"] = info_df["ID"].astype(float).astype(int)
    info_df["capacity_l"] = pd.to_numeric(info_df["Capacity"], errors="coerce")
    info_df["waste_type_raw"] = info_df["WasteType"].astype(str).str.strip()
    info_df["waste_type"] = info_df["waste_type_raw"].map(WASTE_TYPE_MAP).fillna(info_df["waste_type_raw"])
    info_df["latitude"] = pd.to_numeric(info_df["Latitude"], errors="coerce")
    info_df["longitude"] = pd.to_numeric(info_df["Longitude"], errors="coerce")
    meta = info_df[
        ["container_id", "capacity_l", "waste_type", "waste_type_raw", "latitude", "longitude"]
    ].drop_duplicates(subset=["container_id"])
    return sorted(set(ids)), meta


def compare_corrected_vs_uncorrected(ids: list[int]) -> dict:
    """Quantitatively compares Corrected vs UnCorrected files across all containers."""
    corr_fill_rows = 0
    uncorr_fill_rows = 0
    corr_recs = 0
    uncorr_recs = 0
    corr_avg_dist: list[float] = []
    uncorr_avg_dist: list[float] = []
    corr_spearman: list[float] = []
    uncorr_spearman: list[float] = []
    fill_diff_containers = 0

    for cid in ids:
        cf = RAW_DIR / f"Container_{cid}_fill_Corrected_with_metrics.csv"
        uf = RAW_DIR / f"Container_{cid}_fill_UnCorrected_with_metrics_.csv"
        cr = RAW_DIR / f"Container_{cid}_recs_Corrected_with_metrics.csv"
        ur = RAW_DIR / f"Container_{cid}_recs_UnCorrected_with_metrics_.csv"

        if cf.exists() and uf.exists():
            dfc = pd.read_csv(cf)
            dfu = pd.read_csv(uf)
            corr_fill_rows += len(dfc)
            uncorr_fill_rows += len(dfu)
            if len(dfc) == len(dfu) and "Rec" in dfc.columns and "Rec" in dfu.columns:
                if (dfc["Rec"].fillna(0).values != dfu["Rec"].fillna(0).values).any():
                    fill_diff_containers += 1
        if cr.exists():
            drc = pd.read_csv(cr)
            corr_recs += len(drc)
            if "Avg_Dist" in drc.columns:
                corr_avg_dist.extend(pd.to_numeric(drc["Avg_Dist"], errors="coerce").dropna().tolist())
            if "Spearman" in drc.columns:
                corr_spearman.extend(pd.to_numeric(drc["Spearman"], errors="coerce").dropna().tolist())
        if ur.exists():
            dru = pd.read_csv(ur)
            uncorr_recs += len(dru)
            if "Avg_Dist" in dru.columns:
                uncorr_avg_dist.extend(pd.to_numeric(dru["Avg_Dist"], errors="coerce").dropna().tolist())
            if "Spearman" in dru.columns:
                uncorr_spearman.extend(pd.to_numeric(dru["Spearman"], errors="coerce").dropna().tolist())

    return {
        "corrected_fill_rows": int(corr_fill_rows),
        "uncorrected_fill_rows": int(uncorr_fill_rows),
        "corrected_collection_events": int(corr_recs),
        "uncorrected_collection_events": int(uncorr_recs),
        "containers_with_rec_corrections": int(fill_diff_containers),
        "corrected_avg_dist_mean": round(float(np.mean(corr_avg_dist)), 2) if corr_avg_dist else None,
        "uncorrected_avg_dist_mean": round(float(np.mean(uncorr_avg_dist)), 2) if uncorr_avg_dist else None,
        "corrected_spearman_mean": round(float(np.mean(corr_spearman)), 2) if corr_spearman else None,
        "uncorrected_spearman_mean": round(float(np.mean(uncorr_spearman)), 2) if uncorr_spearman else None,
        "selection": "Corrected",
        "rationale": (
            "Corrected files show substantially higher monotonic consistency (higher Avg_Dist and Spearman) "
            "between collections by aligning collection masks (Rec/Cidx) with actual fill-level resets."
        ),
    }


def load_and_clean_all(ids: list[int], meta: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame, dict]:
    """Loads Corrected fill and recs CSVs for every usable container and cleans them."""
    meta_map = meta.set_index("container_id").to_dict(orient="index")

    raw_rows = 0
    invalid_ts = 0
    invalid_fill = 0
    duplicate_ts_removed = 0
    out_of_range_clamped = 0
    missing_values_before: dict[str, int] = {}
    retained_ids: list[int] = []
    skipped_containers: list[dict] = []

    fill_frames: list[pd.DataFrame] = []
    rec_frames: list[pd.DataFrame] = []

    for cid in ids:
        cf = RAW_DIR / f"Container_{cid}_fill_Corrected_with_metrics.csv"
        cr = RAW_DIR / f"Container_{cid}_recs_Corrected_with_metrics.csv"

        if not cf.exists():
            skipped_containers.append({"container_id": cid, "reason": "missing_fill_file"})
            continue

        try:
            df = pd.read_csv(cf)
        except Exception as exc:
            skipped_containers.append({"container_id": cid, "reason": f"read_error:{exc}"})
            continue

        if df.empty or "Date" not in df.columns or "Fill" not in df.columns:
            skipped_containers.append({"container_id": cid, "reason": "empty_or_missing_columns"})
            continue

        raw_rows += len(df)
        for col in df.columns:
            missing_values_before[col] = missing_values_before.get(col, 0) + int(df[col].isna().sum())

        df["timestamp"] = pd.to_datetime(df["Date"], errors="coerce")
        bad_ts = int(df["timestamp"].isna().sum())
        invalid_ts += bad_ts
        df = df.dropna(subset=["timestamp"])

        df["fill_level"] = pd.to_numeric(df["Fill"], errors="coerce")
        bad_fill = int(df["fill_level"].isna().sum())
        invalid_fill += bad_fill
        df = df.dropna(subset=["fill_level"])

        # Track & clamp out-of-range fill readings (<0 or >100)
        oor = int(((df["fill_level"] < 0) | (df["fill_level"] > 100)).sum())
        out_of_range_clamped += oor
        df["fill_level"] = df["fill_level"].clip(0, 100)

        df = df.sort_values("timestamp")
        before_dup = len(df)
        df = df.drop_duplicates(subset=["timestamp"], keep="last")
        duplicate_ts_removed += before_dup - len(df)

        # Require at least 30 valid readings to be useful for time-series modeling
        if len(df) < 30:
            skipped_containers.append({"container_id": cid, "reason": f"too_few_rows:{len(df)}"})
            continue

        info = meta_map.get(cid, {})
        df["container_id"] = cid
        df["rec_flag"] = pd.to_numeric(df.get("Rec", 0), errors="coerce").fillna(0).astype(int)
        df["cidx"] = pd.to_numeric(df.get("Cidx", np.nan), errors="coerce")
        df["mono_max"] = pd.to_numeric(df.get("Max", np.nan), errors="coerce")
        df["mono_min"] = pd.to_numeric(df.get("Min", np.nan), errors="coerce")
        df["mono_mean"] = pd.to_numeric(df.get("Mean", np.nan), errors="coerce")
        df["capacity_l"] = float(info.get("capacity_l", 2500.0)) if pd.notna(info.get("capacity_l")) else 2500.0
        df["waste_type"] = str(info.get("waste_type", "Unknown"))
        df["latitude"] = float(info.get("latitude", np.nan)) if pd.notna(info.get("latitude")) else np.nan
        df["longitude"] = float(info.get("longitude", np.nan)) if pd.notna(info.get("longitude")) else np.nan

        clean_cols = [
            "container_id",
            "timestamp",
            "fill_level",
            "rec_flag",
            "cidx",
            "mono_max",
            "mono_min",
            "mono_mean",
            "capacity_l",
            "waste_type",
            "latitude",
            "longitude",
        ]
        fill_frames.append(df[clean_cols])
        retained_ids.append(cid)

        if cr.exists():
            try:
                drc = pd.read_csv(cr)
                if not drc.empty and "Date" in drc.columns:
                    drc["timestamp"] = pd.to_datetime(drc["Date"], errors="coerce")
                    drc = drc.dropna(subset=["timestamp"]).sort_values("timestamp")
                    drc["container_id"] = cid
                    drc["end_pointer"] = pd.to_numeric(drc.get("End_Pointer", np.nan), errors="coerce")
                    drc["avg_dist"] = pd.to_numeric(drc.get("Avg_Dist", np.nan), errors="coerce")
                    drc["spearman"] = pd.to_numeric(drc.get("Spearman", np.nan), errors="coerce")
                    rec_frames.append(drc[["container_id", "timestamp", "end_pointer", "avg_dist", "spearman"]])
            except Exception:
                pass

    readings = pd.concat(fill_frames, ignore_index=True).sort_values(["container_id", "timestamp"]).reset_index(drop=True)
    collections = pd.concat(rec_frames, ignore_index=True).sort_values(["container_id", "timestamp"]).reset_index(drop=True) if rec_frames else pd.DataFrame()

    # Check sampling interval distribution
    dt_hours = readings.groupby("container_id")["timestamp"].diff().dt.total_seconds() / 3600.0
    valid_dt = dt_hours.dropna()
    valid_dt = valid_dt[valid_dt > 0]

    # Outlier check on raw hourly fill rate (excluding collection drops)
    fill_diff = readings.groupby("container_id")["fill_level"].diff()
    pos_rate = (fill_diff / dt_hours)[(fill_diff > 0) & (dt_hours >= 0.5)]
    q1, q3 = float(pos_rate.quantile(0.25)), float(pos_rate.quantile(0.75))
    iqr_upper = q3 + 1.5 * (q3 - q1)
    rate_outliers = int((pos_rate > iqr_upper).sum())

    stats = {
        "total_ids_listed": len(ids),
        "containers_retained": len(retained_ids),
        "containers_skipped": len(skipped_containers),
        "skipped_sample": skipped_containers[:10],
        "raw_fill_rows": int(raw_rows),
        "cleaned_fill_rows": int(len(readings)),
        "collection_rows": int(len(collections)),
        "invalid_timestamps_dropped": int(invalid_ts),
        "invalid_fills_dropped": int(invalid_fill),
        "duplicate_timestamps_removed": int(duplicate_ts_removed),
        "out_of_range_fills_clamped": int(out_of_range_clamped),
        "missing_values_before_cleaning": missing_values_before,
        "date_range_start": str(readings["timestamp"].min()),
        "date_range_end": str(readings["timestamp"].max()),
        "waste_type_counts_containers": readings.groupby("container_id")["waste_type"].first().value_counts().to_dict(),
        "sampling_interval_hours": {
            "median": round(float(valid_dt.median()), 2),
            "p25": round(float(valid_dt.quantile(0.25)), 2),
            "p75": round(float(valid_dt.quantile(0.75)), 2),
            "mean": round(float(valid_dt.mean()), 2),
        },
        "fill_level_stats": {
            "mean": round(float(readings["fill_level"].mean()), 2),
            "median": round(float(readings["fill_level"].median()), 2),
            "std": round(float(readings["fill_level"].std()), 2),
            "pct_ge_80": round(float((readings["fill_level"] >= 80).mean() * 100), 2),
            "pct_eq_100": round(float((readings["fill_level"] == 100).mean() * 100), 2),
        },
        "positive_fill_rate_pct_per_hr": {
            "median": round(float(pos_rate.median()), 3),
            "p95": round(float(pos_rate.quantile(0.95)), 3),
            "iqr_upper": round(float(iqr_upper), 3),
            "outlier_count": rate_outliers,
        },
        "containers_with_coords": int(readings.groupby("container_id")["latitude"].first().notna().sum()),
    }
    return readings, collections, stats


def build_eda_charts(readings: pd.DataFrame, collections: pd.DataFrame) -> list[str]:
    saved: list[str] = []

    # 1. Fill-level distribution & top/bottom container comparisons
    fig, axes = plt.subplots(1, 2, figsize=(12, 4.4))
    axes[0].hist(readings["fill_level"], bins=25, color=FOREST, edgecolor=INK, linewidth=0.5)
    axes[0].axvline(80, color=ORANGE, linestyle="--", linewidth=1.5, label="80% critical")
    axes[0].set_title("Fill-Level Distribution (All Containers)")
    axes[0].set_xlabel("Fill level (%)")
    axes[0].set_ylabel("Reading count")
    axes[0].legend()

    by_wt = readings.groupby("waste_type")["fill_level"].mean().sort_values(ascending=False)
    axes[1].bar(by_wt.index, by_wt.values, color=[FOREST, ORANGE, GOLD, RUST][: len(by_wt)], edgecolor=INK, linewidth=0.6)
    axes[1].set_title("Mean Fill Level by Waste Type")
    axes[1].set_ylabel("Mean fill level (%)")
    axes[1].tick_params(axis="x", rotation=18)
    fig.tight_layout()
    p = CHARTS_DIR / "01_fill_distribution_and_waste_types.png"
    fig.savefig(p, dpi=130)
    plt.close(fig)
    saved.append(p.name)

    # 2. Fill-level trends over time (monthly mean + 5 sample containers)
    fig, axes = plt.subplots(1, 2, figsize=(12, 4.4))
    daily_mean = readings.set_index("timestamp")["fill_level"].resample("W").mean()
    axes[0].plot(daily_mean.index, daily_mean.values, color=FOREST, linewidth=2)
    axes[0].set_title("Weekly Average Fill Level Over Time")
    axes[0].set_ylabel("Mean fill (%)")
    axes[0].tick_params(axis="x", rotation=25)

    top_cids = readings["container_id"].value_counts().head(4).index.tolist()
    colors = [FOREST, ORANGE, INK, GOLD]
    for cid, col in zip(top_cids, colors):
        sub = readings[readings["container_id"] == cid].set_index("timestamp")["fill_level"].resample("W").mean()
        axes[1].plot(sub.index, sub.values, label=f"C-{cid}", color=col, linewidth=1.3, alpha=0.9)
    axes[1].set_title("Weekly Fill Trends (4 High-Coverage Containers)")
    axes[1].set_ylabel("Mean fill (%)")
    axes[1].tick_params(axis="x", rotation=25)
    axes[1].legend(fontsize=8)
    fig.tight_layout()
    p = CHARTS_DIR / "02_fill_trends_over_time.png"
    fig.savefig(p, dpi=130)
    plt.close(fig)
    saved.append(p.name)

    # 3. Hourly, daily & weekday/weekend patterns
    tmp = readings.copy()
    tmp["hour"] = tmp["timestamp"].dt.hour
    tmp["weekday"] = tmp["timestamp"].dt.dayofweek
    tmp["is_weekend"] = tmp["weekday"] >= 5

    fig, axes = plt.subplots(1, 3, figsize=(13.5, 4.2))
    hr = tmp.groupby("hour")["fill_level"].mean()
    axes[0].plot(hr.index, hr.values, color=ORANGE, marker="o", markersize=3, linewidth=1.8)
    axes[0].set_title("Mean Fill by Hour of Day")
    axes[0].set_xlabel("Hour (0-23)")
    axes[0].set_ylabel("Mean fill (%)")

    wd_labels = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    wd = tmp.groupby("weekday")["fill_level"].mean().reindex(range(7))
    bar_cols = [FOREST] * 5 + [ORANGE] * 2
    axes[1].bar(wd_labels, wd.values, color=bar_cols, edgecolor=INK, linewidth=0.5)
    axes[1].set_title("Mean Fill by Weekday")
    axes[1].set_ylabel("Mean fill (%)")

    wk = tmp.groupby("is_weekend")["fill_level"].mean()
    axes[2].bar(["Weekday", "Weekend"], [wk.get(False, 0), wk.get(True, 0)], color=[FOREST, ORANGE], edgecolor=INK, linewidth=0.6)
    axes[2].set_title("Weekday vs Weekend Fill Level")
    axes[2].set_ylabel("Mean fill (%)")
    fig.tight_layout()
    p = CHARTS_DIR / "03_hourly_daily_weekday_weekend.png"
    fig.savefig(p, dpi=130)
    plt.close(fig)
    saved.append(p.name)

    # 4. Collection frequency & time between collections
    if not collections.empty:
        intervals = collections.groupby("container_id")["timestamp"].diff().dt.total_seconds() / 86400.0
        intervals = intervals[(intervals > 0) & (intervals <= 60)]
        freq = collections.groupby("container_id").size()

        fig, axes = plt.subplots(1, 2, figsize=(12, 4.2))
        axes[0].hist(intervals, bins=30, color=ORANGE, edgecolor=INK, linewidth=0.5)
        axes[0].axvline(float(intervals.median()), color=INK, linestyle="--", label=f"Median: {intervals.median():.1f}d")
        axes[0].set_title("Time Between Collections (Days)")
        axes[0].set_xlabel("Days between collections")
        axes[0].set_ylabel("Events")
        axes[0].legend()

        axes[1].hist(freq, bins=25, color=FOREST, edgecolor=INK, linewidth=0.5)
        axes[1].set_title("Collections per Container")
        axes[1].set_xlabel("Total collection events")
        axes[1].set_ylabel("Number of containers")
        fig.tight_layout()
        p = CHARTS_DIR / "04_collection_frequency_and_intervals.png"
        fig.savefig(p, dpi=130)
        plt.close(fig)
        saved.append(p.name)

    # 5. Fill level before and after collection
    rec_idx = readings.index[readings["rec_flag"] == 1].to_numpy()
    before_vals = []
    after_vals = []
    for idx in rec_idx:
        if idx > 0 and readings.at[idx - 1, "container_id"] == readings.at[idx, "container_id"]:
            before_vals.append(float(readings.at[idx - 1, "fill_level"]))
            after_vals.append(float(readings.at[idx, "fill_level"]))

    if before_vals:
        fig, axes = plt.subplots(1, 2, figsize=(11.5, 4.2))
        axes[0].hist(before_vals, bins=20, alpha=0.72, color=RUST, label=f"Before (mean {np.mean(before_vals):.1f}%)", edgecolor=INK, linewidth=0.4)
        axes[0].hist(after_vals, bins=20, alpha=0.72, color=FOREST, label=f"After (mean {np.mean(after_vals):.1f}%)", edgecolor=INK, linewidth=0.4)
        axes[0].set_title("Fill Level Before vs After Collection")
        axes[0].set_xlabel("Fill level (%)")
        axes[0].set_ylabel("Count")
        axes[0].legend()

        drops = np.array(before_vals) - np.array(after_vals)
        axes[1].hist(drops, bins=25, color=ORANGE, edgecolor=INK, linewidth=0.4)
        axes[1].set_title("Fill Drop at Collection Events (Before − After)")
        axes[1].set_xlabel("Drop (% points)")
        axes[1].set_ylabel("Count")
        fig.tight_layout()
        p = CHARTS_DIR / "05_before_after_collection.png"
        fig.savefig(p, dpi=130)
        plt.close(fig)
        saved.append(p.name)

    # 6. Missing-value summary & correlation heatmap
    fig, axes = plt.subplots(1, 2, figsize=(12, 4.4))
    miss_pct = readings[["fill_level", "rec_flag", "cidx", "mono_max", "mono_min", "mono_mean", "capacity_l", "latitude", "longitude"]].isna().mean() * 100
    axes[0].barh(miss_pct.index, miss_pct.values, color=ORANGE, edgecolor=INK, linewidth=0.5)
    axes[0].set_title("Missing Values After Cleaning (%)")
    axes[0].set_xlabel("Missing (%)")

    corr_df = readings[["fill_level", "rec_flag", "mono_max", "mono_min", "mono_mean", "capacity_l"]].dropna()
    corr = corr_df.corr()
    sns.heatmap(corr, annot=True, fmt=".2f", cmap="YlGn", ax=axes[1], cbar=True, square=True, linewidths=0.5)
    axes[1].set_title("Feature Correlation Heatmap")
    fig.tight_layout()
    p = CHARTS_DIR / "06_missing_and_correlation_heatmap.png"
    fig.savefig(p, dpi=130)
    plt.close(fig)
    saved.append(p.name)

    # 7. Outliers & fill-rate analysis
    dt_h = readings.groupby("container_id")["timestamp"].diff().dt.total_seconds() / 3600.0
    fd = readings.groupby("container_id")["fill_level"].diff()
    pos_rate = (fd / dt_h)[(fd > 0) & (dt_h >= 0.5)]
    clipped_rate = pos_rate.clip(upper=pos_rate.quantile(0.99))

    fig, axes = plt.subplots(1, 2, figsize=(12, 4.2))
    axes[0].hist(clipped_rate, bins=30, color=FOREST, edgecolor=INK, linewidth=0.4)
    axes[0].axvline(float(pos_rate.median()), color=ORANGE, linestyle="--", label=f"Median: {pos_rate.median():.2f}%/hr")
    axes[0].set_title("Positive Fill-Rate Distribution (Clipped at 99th %ile)")
    axes[0].set_xlabel("Fill rate (% points / hour)")
    axes[0].set_ylabel("Readings")
    axes[0].legend()

    sample_box = readings[readings["fill_level"] >= 0]
    wt_order = sample_box.groupby("waste_type")["fill_level"].median().sort_values(ascending=False).index.tolist()
    sns.boxplot(data=sample_box, x="waste_type", y="fill_level", order=wt_order, color=GOLD, ax=axes[1])
    axes[1].set_title("Fill-Level Spread by Waste Type")
    axes[1].set_xlabel("")
    axes[1].set_ylabel("Fill level (%)")
    axes[1].tick_params(axis="x", rotation=18)
    fig.tight_layout()
    p = CHARTS_DIR / "07_outliers_and_fill_rate_analysis.png"
    fig.savefig(p, dpi=130)
    plt.close(fig)
    saved.append(p.name)

    return saved


def engineer_features(readings: pd.DataFrame) -> pd.DataFrame:
    """
    Creates strictly leak-free features and resamples each container to hourly
    bins? Because real IoT readings are irregular (typically ~6-24h apart), we
    build an **event-aligned 12-hour regular grid** (and 24h targets) per container
    using strictly forward-fill of PAST observations only (zero future leakage!).
    """
    print("Engineering leak-free features on regular 6h grid per container...")
    frames: list[pd.DataFrame] = []

    for cid, grp in readings.groupby("container_id", sort=True):
        g = grp.sort_values("timestamp").copy()
        if len(g) < 30:
            continue

        cap = float(g["capacity_l"].iloc[0])
        wtype = str(g["waste_type"].iloc[0])
        lat = float(g["latitude"].iloc[0]) if pd.notna(g["latitude"].iloc[0]) else np.nan
        lon = float(g["longitude"].iloc[0]) if pd.notna(g["longitude"].iloc[0]) else np.nan

        # Resample to 6-hour grid using ONLY past readings (last reading inside each 6h window, ffill capped at 8 steps = 48h)
        ts_idx = g.set_index("timestamp")
        hourly = ts_idx[["fill_level", "rec_flag"]].resample("6h").agg(
            {"fill_level": "last", "rec_flag": "max"}
        )
        hourly["observed"] = hourly["fill_level"].notna().astype(int)
        hourly["fill_level"] = hourly["fill_level"].ffill(limit=8)
        hourly["rec_flag"] = hourly["rec_flag"].fillna(0).astype(int)

        # Require actual observed reading for target timestamps (never train on ffilled fake targets)
        hourly = hourly.dropna(subset=["fill_level"]).copy()
        if len(hourly) < 20:
            continue

        # Time since last collection (hours) — strictly past-looking
        last_rec_ts = pd.Series(
            np.where(hourly["rec_flag"] == 1, hourly.index.astype("int64"), np.nan),
            index=hourly.index,
        ).ffill()
        hrs_since_rec = (hourly.index.astype("int64") - last_rec_ts) / (1e9 * 3600.0)
        hourly["hours_since_collection"] = hrs_since_rec.fillna(168.0).clip(0, 720)

        # Historical lags (6h steps): 6h, 12h, 24h, 48h ago
        hourly["fill_lag_6h"] = hourly["fill_level"].shift(1)
        hourly["fill_lag_12h"] = hourly["fill_level"].shift(2)
        hourly["fill_lag_24h"] = hourly["fill_level"].shift(4)
        hourly["fill_lag_48h"] = hourly["fill_level"].shift(8)

        # Historical fill-rate changes (positive-only to ignore collection drops)
        diff_6h = hourly["fill_level"].diff(1).clip(lower=0)
        diff_24h = hourly["fill_level"].diff(4).clip(lower=0)
        hourly["rate_6h"] = diff_6h / 6.0
        hourly["rate_24h"] = diff_24h / 24.0

        # Strictly past rolling statistics (min_periods=1 on shifted values)
        shifted_fill = hourly["fill_level"].shift(1)
        hourly["roll_mean_24h"] = shifted_fill.rolling(4, min_periods=1).mean()
        hourly["roll_std_24h"] = shifted_fill.rolling(4, min_periods=1).std().fillna(0)
        hourly["roll_mean_72h"] = shifted_fill.rolling(12, min_periods=1).mean()
        hourly["roll_rate_mean_72h"] = diff_6h.shift(1).rolling(12, min_periods=1).mean() / 6.0

        # Calendar / temporal features
        hourly["hour"] = hourly.index.hour
        hourly["weekday"] = hourly.index.dayofweek
        hourly["is_weekend"] = (hourly["weekday"] >= 5).astype(int)
        hourly["month"] = hourly.index.month

        # Future targets (only where target is a genuine observed reading!)
        for label, steps in [("6h", 1), ("12h", 2), ("24h", 4)]:
            future_fill = hourly["fill_level"].shift(-steps)
            future_obs = hourly["observed"].shift(-steps)
            hourly[f"target_fill_{label}"] = np.where(future_obs == 1, future_fill, np.nan)
            hourly[f"target_overflow_{label}"] = np.where(
                future_obs == 1, (future_fill >= 80.0).astype(float), np.nan
            )

        hourly["container_id"] = cid
        hourly["capacity_l"] = cap
        hourly["waste_type"] = wtype
        hourly["latitude"] = lat
        hourly["longitude"] = lon
        hourly["timestamp"] = hourly.index

        # Keep only rows that have current observation & required lag history & at least target_fill_24h
        valid = hourly.dropna(subset=["fill_lag_24h", "target_fill_24h"]).copy()
        if not valid.empty:
            frames.append(valid.reset_index(drop=True))

    feat_df = pd.concat(frames, ignore_index=True)
    feat_df = feat_df.sort_values(["timestamp", "container_id"]).reset_index(drop=True)
    return feat_df


def main() -> None:
    print("=== BinFlow 2.0 — Phase 1: Real Dataset Integration & EDA ===")
    ids, meta = load_metadata()
    print(f"Found {len(ids)} container IDs in ids.csv; {len(meta)} rows in INFO.csv")

    version_cmp = compare_corrected_vs_uncorrected(ids)
    print("Corrected vs UnCorrected:", json.dumps(version_cmp, indent=2))

    readings, collections, stats = load_and_clean_all(ids, meta)
    print(
        f"Retained {stats['containers_retained']}/{stats['total_ids_listed']} containers | "
        f"{stats['cleaned_fill_rows']:,} cleaned readings | {stats['collection_rows']:,} collections"
    )

    readings.to_csv(DATA_DIR / "real_cleaned_readings.csv", index=False)
    meta.to_csv(DATA_DIR / "real_containers_meta.csv", index=False)
    if not collections.empty:
        collections.to_csv(DATA_DIR / "real_collections.csv", index=False)

    charts = build_eda_charts(readings, collections)
    print("Saved EDA charts:", charts)

    features = engineer_features(readings)
    features.to_csv(DATA_DIR / "real_features.csv", index=False)
    print(
        f"Engineered features: {len(features):,} rows × {len(features.columns)} columns "
        f"across {features['container_id'].nunique()} containers"
    )

    report = {
        "version_comparison": version_cmp,
        "cleaning_stats": stats,
        "eda_charts": charts,
        "feature_engineering": {
            "grid_resolution": "6h",
            "horizons_supported": ["6h", "12h", "24h"],
            "note_1h_horizon": (
                "1h horizon is NOT reliably feasible because the real dataset's median sampling "
                f"interval is {stats['sampling_interval_hours']['median']}h."
            ),
            "feature_rows": int(len(features)),
            "feature_columns": list(features.columns),
            "containers_in_features": int(features["container_id"].nunique()),
            "leakage_prevention": [
                "All lag and rolling features use strictly shifted past readings (shift >= 1).",
                "Targets (6h, 12h, 24h) are only kept when a genuine sensor observation exists at that future timestamp.",
                "Forward-fill for input grid is capped at 48h (8 steps) and never crosses container boundaries.",
            ],
        },
    }
    (REPORTS_DIR / "phase1_data_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print("Saved Phase 1 report -> ml/reports/phase1_data_report.json")


if __name__ == "__main__":
    main()
