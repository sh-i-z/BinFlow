import { useCallback, useMemo, useRef, useState } from "react";
import {
    Controls,
    Handle,
    MarkerType,
    Position,
    ReactFlow,
    type CoordinateExtent,
    type Edge,
    type Node,
    type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import Icon from "./layout/Icon";
import { useTheme } from "../hooks/useTheme";

type ActorType = "user" | "auto" | "both";

interface StageData extends Record<string, unknown> {
    step: number;
    title: string;
    page: string;
    href: string;
    icon: string;
    actor: ActorType;
    actorLabel: string;
    actions: string[];
    detail: string;
    handles: {
        topTarget?: boolean;
        topSource?: boolean;
        rightTarget?: boolean;
        rightSource?: boolean;
        bottomTarget?: boolean;
        bottomSource?: boolean;
        leftTarget?: boolean;
        leftSource?: boolean;
    };
}

// Gentle pan & zoom bounds so users can nudge/inspect the diagram without losing it.
const TRANSLATE_EXTENT: CoordinateExtent = [
    [-180, -100],
    [1380, 560],
];

const STAGE_SPECS: { id: string; x: number; y: number; data: StageData }[] = [
    // Phase 1 (Left → Right)
    {
        id: "s1",
        x: 24,
        y: 68,
        data: {
            step: 1,
            title: "Bin Monitoring",
            page: "Bins / Overview",
            href: "#/overview",
            icon: "bins",
            actor: "auto",
            actorLabel: "Automatic · System",
            actions: ["7s tick @ 1x", "bin_readings log", "POST /predict"],
            detail: "simulationEngine advances fill levels gradually (per-bin rate, waste type, capacity, location/weekend factors). FastAPI predicts 24h fill & overflow risk.",
            handles: { rightSource: true, bottomTarget: true },
        },
    },
    {
        id: "s2",
        x: 324,
        y: 68,
        data: {
            step: 2,
            title: "Fleet & Rules",
            page: "Fleet / Settings",
            href: "#/fleet",
            icon: "settings",
            actor: "both",
            actorLabel: "System + User",
            actions: ["+ Add Truck (max 10)", "Set standby / Activate", "Save configuration"],
            detail: "System computes required vs available trucks from live demand and shift limits; user adjusts thresholds, costs, or truck availability.",
            handles: { leftTarget: true, rightSource: true },
        },
    },
    {
        id: "s3",
        x: 624,
        y: 68,
        data: {
            step: 3,
            title: "Route Optimisation",
            page: "Routes",
            href: "#/routes",
            icon: "routes",
            actor: "auto",
            actorLabel: "Automatic · System",
            actions: ["Threshold / risk filter", "OSRM road matrix", "Capacity & shift check"],
            detail: "Selects bins crossing fill threshold or overflow probability cutoff and computes capacity-safe, single-assignment routes using cached road distances.",
            handles: { leftTarget: true, rightSource: true },
        },
    },
    {
        id: "s4",
        x: 924,
        y: 68,
        data: {
            step: 4,
            title: "Generate Route",
            page: "Routes",
            href: "#/routes",
            icon: "mapPin",
            actor: "user",
            actorLabel: "User Action",
            actions: ["Generate Routes", "POST /ops/dispatch-plan"],
            detail: "Saves ordered truck stops in PostgreSQL with status Planned. Generating routes does not dispatch trucks or start collection.",
            handles: { leftTarget: true, bottomSource: true },
        },
    },

    // Phase 2 (Right → Left)
    {
        id: "s5",
        x: 924,
        y: 266,
        data: {
            step: 5,
            title: "Dispatch Truck",
            page: "Routes",
            href: "#/routes",
            icon: "truck",
            actor: "user",
            actorLabel: "User Action",
            actions: ["Dispatch Truck", "status → dispatched"],
            detail: "Marks the selected truck's saved route as Dispatched and sets the truck active while waiting for explicit Start Collection.",
            handles: { topTarget: true, leftSource: true },
        },
    },
    {
        id: "s6",
        x: 624,
        y: 266,
        data: {
            step: 6,
            title: "Collect Stops",
            page: "Routes / Driver",
            href: "#/driver",
            icon: "driver",
            actor: "both",
            actorLabel: "User + Sequential Runner",
            actions: ["Start / Pause / Resume", "Collect / Skip / Inaccessible", "Report Breakdown"],
            detail: "Processes stops in exact route order. Collected bins reset to 0%; breakdowns mark the truck under maintenance so remaining stops can be replanned.",
            handles: { rightTarget: true, leftSource: true },
        },
    },
    {
        id: "s7",
        x: 324,
        y: 266,
        data: {
            step: 7,
            title: "Completion",
            page: "PostgreSQL",
            href: "#/routes",
            icon: "checkCircle",
            actor: "auto",
            actorLabel: "Automatic · System",
            actions: ["fill_level → 0%", "collection_records", "status → completed"],
            detail: "Updates bin fills, stamps last_collected_at, logs operational_events, and marks the route Completed once no planned stops remain.",
            handles: { rightTarget: true, leftSource: true, topSource: true },
        },
    },
    {
        id: "s8",
        x: 24,
        y: 266,
        data: {
            step: 8,
            title: "Analytics & Audit",
            page: "Analytics / Results",
            href: "#/analytics",
            icon: "analytics",
            actor: "both",
            actorLabel: "System + User",
            actions: ["Fleet / Collections / Missed CSV", "Results verdict"],
            detail: "Aggregates live PostgreSQL ops charts separately from real Zenodo ML and Haversine CVRP benchmarks.",
            handles: { rightTarget: true },
        },
    },
];

function WorkflowNode({ data }: NodeProps<Node<StageData>>) {
    const h = data.handles;
    return (
        <div className={`rf-oval actor-${data.actor}`}>
            {h.topTarget && <Handle type="target" position={Position.Top} id="top-t" className="rf-oval-pin" />}
            {h.topSource && <Handle type="source" position={Position.Top} id="top-s" className="rf-oval-pin" />}
            {h.leftTarget && <Handle type="target" position={Position.Left} id="left-t" className="rf-oval-pin" />}
            {h.leftSource && <Handle type="source" position={Position.Left} id="left-s" className="rf-oval-pin" />}
            {h.rightTarget && <Handle type="target" position={Position.Right} id="right-t" className="rf-oval-pin" />}
            {h.rightSource && <Handle type="source" position={Position.Right} id="right-s" className="rf-oval-pin" />}
            {h.bottomTarget && <Handle type="target" position={Position.Bottom} id="bottom-t" className="rf-oval-pin" />}
            {h.bottomSource && <Handle type="source" position={Position.Bottom} id="bottom-s" className="rf-oval-pin" />}

            <span className={`rf-oval-num actor-${data.actor}`}>
                {String(data.step).padStart(2, "0")}
            </span>

            <span className={`rf-oval-icon actor-${data.actor}`}>
                <Icon name={data.icon} size={20} weight="regular" />
            </span>

            <div className="rf-oval-copy">
                <h3>{data.title}</h3>
                <span className="rf-oval-page">
                    <i className={`rf-oval-dot actor-${data.actor}`} aria-hidden="true" />
                    {data.page}
                </span>
            </div>
        </div>
    );
}

function PhaseHeadingNode({ data }: NodeProps<Node<{ title: string; subtitle: string; align?: "left" | "right" }>>) {
    return (
        <div className={`rf-phase-natural${data.align === "right" ? " right" : ""}`}>
            <h4>{data.title}</h4>
            <p>{data.subtitle}</p>
        </div>
    );
}

const NODE_TYPES = {
    workflow: WorkflowNode,
    phase: PhaseHeadingNode,
};

export default function OperationalReactFlow() {
    const { dusk } = useTheme();
    const shellRef = useRef<HTMLDivElement | null>(null);
    const [hoveredId, setHoveredId] = useState<string | null>(null);
    const [tooltip, setTooltip] = useState<{ data: StageData; x: number; y: number } | null>(null);

    const nodes = useMemo<Node[]>(
        () => [
            {
                id: "phase-1",
                type: "phase",
                position: { x: -24, y: 2 },
                data: {
                    title: "Phase 1 — Sense, check and plan",
                    subtitle: "Live fill ticks, overflow forecasting, and saved route plans",
                },
                draggable: false,
                selectable: false,
                focusable: false,
                zIndex: -1,
            },
            {
                id: "phase-2",
                type: "phase",
                position: { x: -24, y: 368 },
                data: {
                    title: "Phase 2 — Dispatch, collect and audit",
                    subtitle: "Explicit truck dispatch, ordered stop execution, and reporting",
                },
                draggable: false,
                selectable: false,
                focusable: false,
                zIndex: -1,
            },
            ...STAGE_SPECS.map((s) => ({
                id: s.id,
                type: "workflow",
                position: { x: s.x, y: s.y },
                data: s.data,
                draggable: false,
            })),
        ],
        []
    );

    const edges = useMemo<Edge[]>(() => {
        const green = dusk ? "#7CCFA3" : "#25573C";
        const orange = dusk ? "#E8A469" : "#BA622B";
        const labelBg = dusk ? "#1F2D27" : "#FFF9EE";
        const labelInk = dusk ? "#F1F5F2" : "#232A25";

        const isActive = (src: string, tgt: string) =>
            !hoveredId || hoveredId === src || hoveredId === tgt;

        const flowEdge = (id: string, source: string, sh: string, target: string, th: string): Edge => {
            const active = isActive(source, target);
            return {
                id,
                source,
                sourceHandle: sh,
                target,
                targetHandle: th,
                type: "smoothstep",
                style: {
                    stroke: green,
                    strokeWidth: hoveredId && active ? 2.6 : 1.9,
                    opacity: active ? 0.94 : 0.25,
                    transition: "opacity 160ms ease, stroke-width 160ms ease",
                },
                markerEnd: { type: MarkerType.ArrowClosed, color: green, width: 14, height: 14 },
            };
        };

        const gateEdge = (id: string, source: string, sh: string, target: string, th: string, label?: string): Edge => {
            const active = isActive(source, target);
            return {
                id,
                source,
                sourceHandle: sh,
                target,
                targetHandle: th,
                type: "smoothstep",
                label,
                labelStyle: {
                    fontSize: 11,
                    fontWeight: 500,
                    fontFamily: "var(--sans)",
                    fill: labelInk,
                    opacity: active ? 1 : 0.3,
                },
                labelBgStyle: {
                    fill: labelBg,
                    stroke: orange,
                    strokeWidth: 1,
                    opacity: active ? 1 : 0.3,
                },
                labelBgPadding: [10, 4],
                labelBgBorderRadius: 6,
                style: {
                    stroke: orange,
                    strokeWidth: hoveredId && active ? 2.8 : 2.2,
                    opacity: active ? 0.98 : 0.25,
                    transition: "opacity 160ms ease, stroke-width 160ms ease",
                },
                markerEnd: { type: MarkerType.ArrowClosed, color: orange, width: 15, height: 15 },
            };
        };

        const fbActive = isActive("s7", "s1");

        return [
            flowEdge("e1-2", "s1", "right-s", "s2", "left-t"),
            flowEdge("e2-3", "s2", "right-s", "s3", "left-t"),
            flowEdge("e3-4", "s3", "right-s", "s4", "left-t"),
            gateEdge("e4-5", "s4", "bottom-s", "s5", "top-t", "Explicit dispatch"),
            gateEdge("e5-6", "s5", "left-s", "s6", "right-t"),
            flowEdge("e6-7", "s6", "left-s", "s7", "right-t"),
            flowEdge("e7-8", "s7", "left-s", "s8", "right-t"),
            {
                id: "e7-1",
                source: "s7",
                sourceHandle: "top-s",
                target: "s1",
                targetHandle: "bottom-t",
                type: "default",
                label: "Updated bin data (fill → 0%)",
                labelStyle: {
                    fontSize: 11,
                    fontWeight: 500,
                    fontFamily: "var(--sans)",
                    fill: dusk ? "#F6D2AE" : "#8E441A",
                    opacity: fbActive ? 1 : 0.3,
                },
                labelBgStyle: {
                    fill: labelBg,
                    stroke: orange,
                    strokeWidth: 1,
                    opacity: fbActive ? 1 : 0.3,
                },
                labelBgPadding: [11, 5],
                labelBgBorderRadius: 6,
                style: {
                    stroke: orange,
                    strokeWidth: hoveredId && fbActive ? 2.5 : 1.85,
                    strokeDasharray: "5 5",
                    opacity: fbActive ? 0.92 : 0.22,
                    transition: "opacity 160ms ease, stroke-width 160ms ease",
                },
                markerEnd: { type: MarkerType.ArrowClosed, color: orange, width: 14, height: 14 },
            },
        ];
    }, [dusk, hoveredId]);

    const placeTooltip = useCallback((evt: React.MouseEvent, node: Node) => {
        if (node.type !== "workflow") return;
        const rect = shellRef.current?.getBoundingClientRect();
        if (!rect) return;
        const width = 286;
        const estH = 190;
        let x = evt.clientX - rect.left + 18;
        let y = evt.clientY - rect.top - 22;
        if (x + width > rect.width - 14) x = evt.clientX - rect.left - width - 18;
        if (x < 14) x = 14;
        if (y + estH > rect.height - 14) y = rect.height - estH - 14;
        if (y < 14) y = 14;
        setHoveredId(node.id);
        setTooltip({ data: node.data as StageData, x, y });
    }, []);

    const handleLeave = useCallback(() => {
        setHoveredId(null);
        setTooltip(null);
    }, []);

    const handleClick = useCallback((_evt: React.MouseEvent, node: Node) => {
        if (node.type !== "workflow") return;
        const d = node.data as StageData;
        if (d.href) window.location.hash = d.href;
    }, []);

    // Warm cream canvas matching BinFlow cards, locked zoom/pan, balanced 490px height.
    const canvasBg = dusk ? "#1F2D27" : "#FFF9EE";

    return (
        <section className="rf-top-section" aria-label="Operational Workflow Diagram">
            <header className="rf-top-head">
                <div>
                    <h2>Operational Workflow</h2>
                    <p>Eight stages from bin monitoring to reporting. Hover any oval for actions and details, or click to open its page.</p>
                </div>

                <div className="rf-legend-clean" aria-label="Actor and edge legend">
                    <span><i className="rf-lg-dot auto" /> System</span>
                    <span><i className="rf-lg-dot user" /> User action</span>
                    <span><i className="rf-lg-dot both" /> System + user</span>
                    <span className="rf-lg-sep" aria-hidden="true">·</span>
                    <span><i className="rf-lg-edge green" /> Auto flow</span>
                    <span><i className="rf-lg-edge orange" /> User gate</span>
                </div>
            </header>

            <div
                className={`rf-cream-frame rf-light-locked${dusk ? " dusk" : ""}`}
                ref={shellRef}
                style={{ backgroundColor: canvasBg }}
            >
                <ReactFlow
                    nodes={nodes}
                    edges={edges}
                    nodeTypes={NODE_TYPES}
                    fitView
                    fitViewOptions={{ padding: 0.28, maxZoom: 0.76 }}
                    translateExtent={TRANSLATE_EXTENT}
                    minZoom={0.55}
                    maxZoom={1.25}
                    onInit={(instance) => {
                        void instance.fitView({ padding: 0.28, maxZoom: 0.76 });
                    }}
                    zoomOnScroll
                    zoomOnPinch
                    zoomOnDoubleClick={false}
                    panOnDrag
                    panOnScroll={false}
                    nodesConnectable={false}
                    elementsSelectable={false}
                    style={{ backgroundColor: canvasBg }}
                    onNodeMouseEnter={placeTooltip}
                    onNodeMouseMove={placeTooltip}
                    onNodeMouseLeave={handleLeave}
                    onNodeClick={handleClick}
                    proOptions={{ hideAttribution: true }}
                >
                    <Controls showInteractive={false} position="bottom-right" />
                </ReactFlow>

                {tooltip && (
                    <div
                        className="rf-ed-tip"
                        role="tooltip"
                        style={{ left: tooltip.x, top: tooltip.y }}
                    >
                        <div className="rf-ed-tip-head">
                            <span className={`rf-actor-txt actor-${tooltip.data.actor}`}>
                                {tooltip.data.actorLabel}
                            </span>
                            <span className="rf-ed-tip-page">{tooltip.data.page}</span>
                        </div>
                        <h4>{String(tooltip.data.step).padStart(2, "0")} · {tooltip.data.title}</h4>
                        <p>{tooltip.data.detail}</p>
                        <div className="rf-ed-tip-actions">
                            {tooltip.data.actions.map((a) => (
                                <span key={a}>{a}</span>
                            ))}
                        </div>
                        <div className="rf-ed-tip-foot">Click to open {tooltip.data.page} →</div>
                    </div>
                )}
            </div>
        </section>
    );
}
