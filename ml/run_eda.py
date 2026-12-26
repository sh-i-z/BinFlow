from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import pandas as pd

ROOT = Path(__file__).resolve().parent
DATA_PATH = ROOT / "data" / "simulated_history.csv"
CHARTS_DIR = ROOT / "charts"
CHARTS_DIR.mkdir(parents=True, exist_ok=True)

df = pd.read_csv(DATA_PATH)
WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

# 1. Average 24h fill increase by weekday
weekday_avg = df.groupby("weekday")["daily_increase"].mean()
plt.figure(figsize=(8, 4))
plt.bar(WEEKDAY_LABELS, weekday_avg.values, color="#b4532a")
plt.title("Average 24h Fill Increase by Weekday (Simulated)")
plt.ylabel("Fill increase (% / day)")
plt.grid(axis="y", alpha=0.25)
plt.tight_layout()
plt.savefig(CHARTS_DIR / "by_weekday.png", dpi=130)
plt.close()

# 2. Weekday vs Weekend by location type
loc_wknd = df.groupby(["location_type", "is_weekend"])["daily_increase"].mean().unstack()
loc_wknd.columns = ["Weekday", "Weekend"]
ax = loc_wknd.plot(kind="bar", figsize=(8, 4), color=["#241c14", "#b4532a"])
ax.set_title("Weekday vs Weekend Fill Rate by Location Type (Simulated)")
ax.set_ylabel("Fill increase (% / day)")
ax.set_xlabel("Location type")
ax.grid(axis="y", alpha=0.25)
plt.xticks(rotation=0)
plt.tight_layout()
plt.savefig(CHARTS_DIR / "by_location_weekend.png", dpi=130)
plt.close()

# 3. Fastest vs slowest bins
bin_avg = df.groupby(["bin_id", "location_type"])["daily_increase"].mean().reset_index()
top10 = bin_avg.sort_values("daily_increase", ascending=False).head(10)
plt.figure(figsize=(8, 4))
plt.barh([f"Bin {int(r.bin_id)} ({r.location_type})" for r in top10.itertuples()], top10["daily_increase"], color="#c8742a")
plt.gca().invert_yaxis()
plt.title("Top 10 Fastest-Filling Bins (Simulated)")
plt.xlabel("Average fill increase (% / day)")
plt.grid(axis="x", alpha=0.25)
plt.tight_layout()
plt.savefig(CHARTS_DIR / "top_bins.png", dpi=130)
plt.close()

print("=== EDA SUMMARY (SIMULATED DATA) ===")
print(f"Total rows: {len(df)}, bins: {df['bin_id'].nunique()}, days: {df['day'].nunique()}")
print("\nBy location type (mean %/day):")
print(df.groupby("location_type")["daily_increase"].mean().round(2).to_string())
print("\nBy weekend flag (mean %/day):")
print(df.groupby("is_weekend")["daily_increase"].mean().round(2).to_string())
print("\nSaved charts:", [p.name for p in sorted(CHARTS_DIR.glob("*.png"))])
