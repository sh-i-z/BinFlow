import Icon from "./Icon";

const PAGES = [
    { href: "#/overview", id: "overview", icon: "home", label: "Overview" },
    { href: "#/fleet", id: "fleet", icon: "truck", label: "Fleet" },
    { href: "#/routes", id: "routes", icon: "hex", label: "Routes" },
    { href: "#/driver", id: "driver", icon: "play", label: "Driver" },
    { href: "#/analytics", id: "analytics", icon: "flame", label: "Analytics" },
    { href: "#/results", id: "results", icon: "ruler", label: "Results" },
    { href: "#/settings", id: "settings", icon: "range", label: "Settings" },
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
                    <Icon name={p.icon} size={16} />
                    {p.label}
                </a>
            ))}
        </nav>
    );
}
