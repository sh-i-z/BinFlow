import { spawnSync } from "node:child_process";
import path from "node:path";

export interface ForecastFeatureRow {
    weekday: number;
    is_weekend: number;
    location_type: "market" | "office" | "residential" | "park";
    fill_before: number;
    lag_1_increase: number;
    lag_2_increase: number;
    rolling_mean_3_increase: number;
    rolling_mean_7_increase: number;
}

const getTrainScriptPath = (): string =>
    path.resolve(process.cwd(), "..", "ml", "train.py");

/**
 * Calls `python ml/train.py --predict` via stdin/stdout JSON.
 * This is the simplest reliable bridge: no extra server process to run or monitor.
 * Calls are batched (all bins in one invocation) so overhead stays minimal.
 */
export const predictWithPythonModel = (
    rows: ForecastFeatureRow[],
    model: "rf" | "lr" = "rf"
): number[] => {
    if (rows.length === 0) return [];

    const scriptPath = getTrainScriptPath();
    const res = spawnSync("python", [scriptPath, "--predict"], {
        input: JSON.stringify({ model, rows }),
        encoding: "utf8",
        maxBuffer: 10 * 1024 * 1024,
        timeout: 30000
    });

    if (res.error) {
        throw new Error(`Python forecast call failed: ${res.error.message}`);
    }
    if (res.status !== 0) {
        throw new Error(`Python forecast exited ${res.status}: ${res.stderr}`);
    }

    const parsed = JSON.parse(res.stdout) as { predictions?: number[] };
    if (!Array.isArray(parsed.predictions) || parsed.predictions.length !== rows.length) {
        throw new Error("Python forecast returned unexpected prediction count");
    }

    return parsed.predictions.map((p) => Number(p));
};
