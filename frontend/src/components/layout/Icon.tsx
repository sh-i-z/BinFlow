import {
    ArrowDown,
    ArrowLeft,
    ArrowRight,
    ArrowsClockwise,
    ArrowsOut,
    ArrowUp,
    Bell,
    Brain,
    CalendarBlank,
    CaretLeft,
    CaretRight,
    ChartBar,
    CheckCircle,
    ClipboardText,
    Clock,
    Crosshair,
    Database,
    DownloadSimple,
    Eye,
    Fire,
    FlagCheckered,
    GasPump,
    Gauge,
    GearSix,
    GitBranch,
    House,
    Info,
    Leaf,
    ListChecks,
    MagnifyingGlass,
    MagnifyingGlassMinus,
    MagnifyingGlassPlus,
    MapPin,
    Path,
    Pause,
    PencilSimple,
    Play,
    Plus,
    Pulse,
    Scales,
    ShieldCheck,
    SlidersHorizontal,
    Star,
    SteeringWheel,
    Sun,
    Trash,
    TrashSimple,
    Truck,
    UploadSimple,
    User,
    Warning,
    X,
    type Icon as PhosphorIconComponent,
    type IconWeight,
} from "@phosphor-icons/react";

const ICONS: Record<string, PhosphorIconComponent> = {
    // Core navigation
    home: House,
    bins: Trash,
    truck: Truck,
    routes: Path,
    driver: SteeringWheel,
    analytics: ChartBar,
    results: ClipboardText,
    dataflow: GitBranch,
    settings: GearSix,

    // Semantic operational icons
    database: Database,
    brain: Brain,
    gauge: Gauge,
    gas: GasPump,
    leaf: Leaf,
    mapPin: MapPin,
    warning: Warning,
    checkCircle: CheckCircle,
    shield: ShieldCheck,
    info: Info,
    activity: Pulse,
    clock: Clock,
    calendar: CalendarBlank,
    scales: Scales,
    target: Crosshair,
    sliders: SlidersHorizontal,
    list: ListChecks,
    flag: FlagCheckered,
    fire: Fire,
    add: Plus,
    eye: Eye,
    pencil: PencilSimple,
    delete: TrashSimple,
    upload: UploadSimple,
    download: DownloadSimple,
    refresh: ArrowsClockwise,
    arrowRight: ArrowRight,
    arrowLeft: ArrowLeft,
    arrowUp: ArrowUp,
    arrowDown: ArrowDown,

    // Legacy key aliases (cleanly upgraded to Phosphor!)
    star: Star,
    claw: Warning,
    skull: Warning,
    flame: Fire,
    wave: Pulse,
    peak: ChartBar,
    mask: CheckCircle,
    arrow: ArrowRight,
    search: MagnifyingGlass,
    bell: Bell,
    user: User,
    expand: ArrowsOut,
    sun: Sun,
    chev: CaretRight,
    chevLeft: CaretLeft,
    reset: ArrowsClockwise,
    ruler: Path,
    time: Clock,
    range: GearSix,
    reed: Leaf,
    plus: MagnifyingGlassPlus,
    minus: MagnifyingGlassMinus,
    play: Play,
    pause: Pause,
    close: X,
    hex: Trash,
};

export interface IconProps {
    name: string;
    size?: number;
    weight?: IconWeight;
    className?: string;
}

export default function Icon({
    name,
    size = 18,
    weight = "regular",
    className,
}: IconProps) {
    const Comp = ICONS[name] ?? Info;
    return (
        <Comp
            size={size}
            weight={weight}
            className={className}
            style={{ flex: "none", display: "block" }}
            aria-hidden="true"
        />
    );
}
