import Icon from "./Icon";

const PAGES = [
    { href: "#/overview", id: "overview", icon: "home", label: "Overview" },
    { href: "#/bins", id: "bins", icon: "bins", label: "Bins" },
    { href: "#/fleet", id: "fleet", icon: "truck", label: "Fleet" },
    { href: "#/routes", id: "routes", icon: "routes", label: "Routes" },
    { href: "#/driver", id: "driver", icon: "driver", label: "Driver" },
    { href: "#/analytics", id: "analytics", icon: "analytics", label: "Analytics" },
    { href: "#/results", id: "results", icon: "results", label: "Results" },
    { href: "#/data-flow", id: "data-flow", icon: "dataflow", label: "Data Flow" },
    { href: "#/settings", id: "settings", icon: "settings", label: "Settings" },
];

export default function PageNav({ current }: { current: string }) {
    return (
        <nav className="pages" aria-label="Pages">
            {PAGES.map((p) => (
                <a
                    key={p.id}
                    href={p.href}
                    aria-current={current === p.id ? "page" : undefined}
                >
                    <Icon
                        name={p.icon}
                        size={17}
                        weight={current === p.id ? "duotone" : "regular"}
                    />
                    {p.label}
                </a>
            ))}
        </nav>
    );
}
