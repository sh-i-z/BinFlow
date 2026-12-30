import {
    Bar,
    BarChart,
    CartesianGrid,
    Cell,
    Legend,
    Line,
    LineChart,
    Pie,
    PieChart,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from "recharts";
import { getChartPalette } from "../../utils/chartTheme";

const tooltipStyle = (p: ReturnType<typeof getChartPalette>) => ({
    background: p.tooltipBg,
    border: `1px solid ${p.tooltipBorder}`,
    borderRadius: 8,
    color: p.ink,
    fontSize: 12,
    boxShadow: "0 6px 18px rgba(0,0,0,0.08)",
});

export interface BinStatusSlice {
    name: string;
    value: number;
    colorKey: "green" | "yellow" | "orange" | "red";
}

export function BinStatusDonut({
    slices,
    totalLabel,
    centerSub = "Bins",
    dusk,
}: {
    slices: BinStatusSlice[];
    totalLabel: number;
    centerSub?: string;
    dusk: boolean;
}) {
    const p = getChartPalette(dusk);
    const data = slices.filter((s) => s.value > 0);
    const colorOf = (k: BinStatusSlice["colorKey"]) => p[k];

    if (data.length === 0) {
        return <p className="chart-empty">No data available.</p>;
    }

    return (
        <div className="rechart-donut-layout">
            <div className="rechart-donut-box">
                <ResponsiveContainer width="100%" height={190}>
                    <PieChart>
                        <Pie
                            data={data}
                            dataKey="value"
                            nameKey="name"
                            cx="50%"
                            cy="50%"
                            innerRadius={56}
                            outerRadius={80}
                            paddingAngle={2}
                            stroke="none"
                        >
                            {data.map((entry) => (
                                <Cell key={entry.name} fill={colorOf(entry.colorKey)} />
                            ))}
                        </Pie>
                        <Tooltip contentStyle={tooltipStyle(p)} />
                    </PieChart>
                </ResponsiveContainer>
                <div className="rechart-donut-center">
                    <b>{totalLabel}</b>
                    <small>{centerSub}</small>
                </div>
            </div>
            <ul className="rechart-legend-list">
                {slices.map((s) => {
                    const pct = totalLabel > 0 ? Math.round((s.value / totalLabel) * 100) : 0;
                    return (
                        <li key={s.name}>
                            <i style={{ background: colorOf(s.colorKey) }} />
                            <span>{s.name}</span>
                            <b>
                                {pct}% <small>({s.value})</small>
                            </b>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}

export function FleetUtilizationGauge({
    utilizationPct,
    loadKg,
    capacityKg,
    dusk,
}: {
    utilizationPct: number;
    loadKg: number;
    capacityKg: number;
    dusk: boolean;
}) {
    const p = getChartPalette(dusk);
    const clamped = Math.max(0, Math.min(100, utilizationPct));
    const data = [
        { name: "Used", value: clamped },
        { name: "Free", value: Math.max(0, 100 - clamped) },
    ];
    // Clean SOLID threshold color (NO muddy green-to-brown mix!)
    const solidColor =
        clamped >= 90 ? p.red : clamped >= 75 ? p.orange : clamped >= 50 ? p.yellow : p.green;

    return (
        <div className="rechart-gauge-wrap">
            <div className="rechart-gauge-box">
                <ResponsiveContainer width="100%" height={155}>
                    <PieChart>
                        <Pie
                            data={data}
                            dataKey="value"
                            cx="50%"
                            cy="88%"
                            startAngle={180}
                            endAngle={0}
                            innerRadius={62}
                            outerRadius={86}
                            cornerRadius={5}
                            paddingAngle={1}
                            stroke="none"
                        >
                            <Cell fill={solidColor} />
                            <Cell fill={p.grid} />
                        </Pie>
                        <Tooltip formatter={(val) => `${Number(val).toFixed(1)}%`} contentStyle={tooltipStyle(p)} />
                    </PieChart>
                </ResponsiveContainer>
                <div className="rechart-gauge-center">
                    <b style={{ color: solidColor }}>{Math.round(clamped)}%</b>
                    <small>Utilization</small>
                </div>
            </div>
            <div className="rechart-gauge-foot">
                <div>
                    <b>{Math.round(loadKg)} kg</b>
                    <small>Load</small>
                </div>
                <div>
                    <b>{Math.round(capacityKg)} kg</b>
                    <small>Capacity</small>
                </div>
            </div>
        </div>
    );
}

export function FillDistributionChart({
    buckets,
    dusk,
}: {
    buckets: { range: string; count: number; pct: number }[];
    dusk: boolean;
}) {
    const p = getChartPalette(dusk);
    const barColors = [p.green, p.yellow, p.orange, p.red];

    return (
        <ResponsiveContainer width="100%" height={205}>
            <BarChart data={buckets} margin={{ top: 12, right: 12, left: -16, bottom: 2 }}>
                <CartesianGrid stroke={p.grid} strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="range" tick={{ fill: p.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: p.axis, fontSize: 11 }} axisLine={false} tickLine={false} unit="%" />
                <Tooltip
                    formatter={(val, _name, item) => [`${val}% (${item.payload.count} bins)`, "Share"]}
                    contentStyle={tooltipStyle(p)}
                />
                <Bar dataKey="pct" radius={[5, 5, 0, 0]} maxBarSize={50}>
                    {buckets.map((b, i) => (
                        <Cell key={b.range} fill={barColors[i % barColors.length]} />
                    ))}
                </Bar>
            </BarChart>
        </ResponsiveContainer>
    );
}

export function OverflowHorizonChart({
    data,
    dusk,
}: {
    data: { horizon: string; low: number; medium: number; high: number }[];
    dusk: boolean;
}) {
    const p = getChartPalette(dusk);

    return (
        <ResponsiveContainer width="100%" height={215}>
            <BarChart data={data} margin={{ top: 10, right: 12, left: -12, bottom: 4 }}>
                <CartesianGrid stroke={p.grid} strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="horizon" tick={{ fill: p.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: p.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tooltipStyle(p)} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="low" stackId="a" name="Low risk" fill={p.green} maxBarSize={48} />
                <Bar dataKey="medium" stackId="a" name="Medium risk" fill={p.yellow} maxBarSize={48} />
                <Bar dataKey="high" stackId="a" name="High / Overflow" fill={p.red} radius={[5, 5, 0, 0]} maxBarSize={48} />
            </BarChart>
        </ResponsiveContainer>
    );
}

export function StrategyTrendLineChart({
    data,
    dusk,
}: {
    data: { name: string; cost: number; overflows: number }[];
    dusk: boolean;
}) {
    const p = getChartPalette(dusk);

    return (
        <ResponsiveContainer width="100%" height={235}>
            <LineChart data={data} margin={{ top: 14, right: 16, left: -4, bottom: 4 }}>
                <CartesianGrid stroke={p.grid} strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: p.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis yAxisId="left" tick={{ fill: p.axis, fontSize: 11 }} axisLine={false} tickLine={false} tickFormatter={(v) => `₹${v}`} />
                <YAxis yAxisId="right" orientation="right" tick={{ fill: p.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tooltipStyle(p)} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line
                    yAxisId="left"
                    type="monotone"
                    dataKey="cost"
                    name="Daily cost (₹)"
                    stroke={p.green}
                    strokeWidth={2.5}
                    dot={{ r: 4, fill: p.green }}
                    activeDot={{ r: 6, fill: p.green }}
                />
                <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="overflows"
                    name="Overflows / day"
                    stroke={p.orange}
                    strokeWidth={2.5}
                    strokeDasharray="5 4"
                    dot={{ r: 4, fill: p.orange }}
                    activeDot={{ r: 6, fill: p.orange }}
                />
            </LineChart>
        </ResponsiveContainer>
    );
}

export function RoutingComparisonChart({
    rows,
    dusk,
}: {
    rows: { metric: string; Greedy: number; ORTools: number; unit: string }[];
    dusk: boolean;
}) {
    const p = getChartPalette(dusk);

    return (
        <ResponsiveContainer width="100%" height={225}>
            <BarChart data={rows} margin={{ top: 10, right: 12, left: -10, bottom: 4 }}>
                <CartesianGrid stroke={p.grid} strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="metric" tick={{ fill: p.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: p.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip
                    formatter={(val, name, item) => [`${Number(val).toFixed(1)} ${item.payload.unit}`, String(name)]}
                    contentStyle={tooltipStyle(p)}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="Greedy" name="Greedy baseline" fill={p.orange} radius={[5, 5, 0, 0]} maxBarSize={36} />
                <Bar dataKey="ORTools" name="OR-Tools CVRP" fill={p.green} radius={[5, 5, 0, 0]} maxBarSize={36} />
            </BarChart>
        </ResponsiveContainer>
    );
}

export function TruckCapacityChart({
    trucks,
    dusk,
}: {
    trucks: { name: string; load: number; capacity: number }[];
    dusk: boolean;
}) {
    const p = getChartPalette(dusk);

    return (
        <ResponsiveContainer width="100%" height={215}>
            <BarChart data={trucks} margin={{ top: 10, right: 16, left: -4, bottom: 4 }}>
                <CartesianGrid stroke={p.grid} strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: p.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: p.axis, fontSize: 11 }} axisLine={false} tickLine={false} unit=" kg" />
                <Tooltip formatter={(val, name) => [`${Math.round(Number(val))} kg`, String(name)]} contentStyle={tooltipStyle(p)} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="load" name="Load" fill={p.green} radius={[5, 5, 0, 0]} maxBarSize={42} />
                <Bar dataKey="capacity" name="Capacity" fill={p.yellow} radius={[5, 5, 0, 0]} maxBarSize={42} />
            </BarChart>
        </ResponsiveContainer>
    );
}

// Keep alias exported for existing imports
export const StrategyTrendAreaChart = StrategyTrendLineChart;
