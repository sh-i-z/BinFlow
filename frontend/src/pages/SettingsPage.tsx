import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import "../atlas.css";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card";
import { useAppConfigQuery } from "../hooks/useBinFlowQueries";
import { useTheme } from "../hooks/useTheme";
import { updateAppConfig } from "../services/operationsService";

export default function SettingsPage({ embedded = false }: { embedded?: boolean }) {
    const { dusk } = useTheme();
    const qc = useQueryClient();
    const { data: cfg } = useAppConfigQuery();

    const [draft, setDraft] = useState<Partial<{
        minCollectFill: string;
        overflowProbThreshold: string;
        retrainMaeThreshold: string;
        fuelCostPerLitre: string;
        truckCostPerDay: string;
        h3Resolution: string;
    }>>({});
    const [saving, setSaving] = useState(false);
    const [msg, setMsg] = useState<{ text: string; kind: "sage" | "rust" } | null>(null);

    const minCollectFill = draft.minCollectFill ?? String(cfg?.routing.minCollectFill ?? 60);
    const overflowProbThreshold = draft.overflowProbThreshold ?? String(cfg?.routing.overflowProbThreshold ?? 0.4);
    const retrainMaeThreshold = draft.retrainMaeThreshold ?? String(cfg?.routing.retrainMaeThreshold ?? 6);
    const fuelCostPerLitre = draft.fuelCostPerLitre ?? String(cfg?.routing.fuelCostPerLitre ?? 95);
    const truckCostPerDay = draft.truckCostPerDay ?? String(cfg?.routing.truckCostPerDay ?? 2500);
    const h3Resolution = draft.h3Resolution ?? String(cfg?.h3Resolution ?? 8);

    const setField = (key: keyof typeof draft, value: string) =>
        setDraft((prev) => ({ ...prev, [key]: value }));

    const handleSave = async (e: FormEvent) => {
        e.preventDefault();
        setSaving(true);
        setMsg(null);
        try {
            await updateAppConfig({
                h3Resolution: Number(h3Resolution),
                routing: {
                    minCollectFill: Number(minCollectFill),
                    overflowProbThreshold: Number(overflowProbThreshold),
                    retrainMaeThreshold: Number(retrainMaeThreshold),
                    fuelCostPerLitre: Number(fuelCostPerLitre),
                    truckCostPerDay: Number(truckCostPerDay),
                },
            });
            setDraft({});
            await qc.invalidateQueries({ queryKey: ["appConfig"] });
            setMsg({ text: "Saved to PostgreSQL app_config.", kind: "sage" });
        } catch {
            setMsg({ text: "Failed to save configuration.", kind: "rust" });
        } finally {
            setSaving(false);
        }
    };

    const content = (
        <section className="page-main">
            <header className="page-head">
                <div>
                    <div className="eyebrow">Configuration</div>
                    <h1>
                        Settings<em>thresholds, costs &amp; ML limits</em>
                    </h1>
                </div>
                <Badge variant="outline">PostgreSQL</Badge>
            </header>

            {msg && <div className={`ui-alert tone-${msg.kind}`}>{msg.text}</div>}

            <form className="settings-sections" onSubmit={(e) => void handleSave(e)}>
                <Card>
                    <CardHeader>
                        <CardTitle>Collection thresholds</CardTitle>
                    </CardHeader>
                    <CardDescription className="px-desc">
                        Bins enter the dispatch plan when fill level or overflow risk crosses either limit.
                    </CardDescription>
                    <CardContent>
                        <div className="settings-fields">
                            <label>
                                <span>Collection threshold (%)</span>
                                <input type="number" min={1} max={100} value={minCollectFill} onChange={(e) => setField("minCollectFill", e.target.value)} />
                                <small>Higher cuts cost; lower cuts overflows.</small>
                            </label>
                            <label>
                                <span>Overflow probability limit (0–1)</span>
                                <input type="number" min={0} max={1} step={0.05} value={overflowProbThreshold} onChange={(e) => setField("overflowProbThreshold", e.target.value)} />
                                <small>ML risk cutoff for early pickup.</small>
                            </label>
                        </div>
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <CardTitle>Operating costs</CardTitle>
                    </CardHeader>
                    <CardDescription className="px-desc">
                        Applied to 30-day comparisons and sustainability reports.
                    </CardDescription>
                    <CardContent>
                        <div className="settings-fields">
                            <label>
                                <span>Fuel price (₹/L)</span>
                                <input type="number" min={0} max={1000} value={fuelCostPerLitre} onChange={(e) => setField("fuelCostPerLitre", e.target.value)} />
                                <small>Burn rate: 0.35 L diesel/km.</small>
                            </label>
                            <label>
                                <span>Truck activation cost (₹/day)</span>
                                <input type="number" min={0} max={100000} step={100} value={truckCostPerDay} onChange={(e) => setField("truckCostPerDay", e.target.value)} />
                                <small>Fixed daily cost per dispatched truck.</small>
                            </label>
                        </div>
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <CardTitle>Spatial &amp; ML monitoring</CardTitle>
                    </CardHeader>
                    <CardDescription className="px-desc">
                        Drift retraining alert limit and map hexagon resolution.
                    </CardDescription>
                    <CardContent>
                        <div className="settings-fields">
                            <label>
                                <span>Auto-retrain MAE limit</span>
                                <input type="number" min={0.5} max={50} step={0.5} value={retrainMaeThreshold} onChange={(e) => setField("retrainMaeThreshold", e.target.value)} />
                                <small>Alerts when live rolling MAE exceeds limit.</small>
                            </label>
                            <label>
                                <span>H3 zone resolution (0–15)</span>
                                <input type="number" min={0} max={15} value={h3Resolution} onChange={(e) => setField("h3Resolution", e.target.value)} />
                                <small>Map overlay only (res 8 ≈ 0.7 km²).</small>
                            </label>
                        </div>
                    </CardContent>
                </Card>

                <div className="settings-actions">
                    <Button type="submit" variant="primary" size="lg" disabled={saving}>
                        {saving ? "Saving…" : "Save configuration"}
                    </Button>
                </div>
            </form>
        </section>
    );

    if (embedded) return content;
    return <main className="hero page" data-light={dusk ? "dusk" : "day"}>{content}</main>;
}
