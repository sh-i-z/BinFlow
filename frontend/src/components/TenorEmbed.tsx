import { useEffect, useRef } from "react";

type Props = {
    postId: string;
    aspectRatio: string;
    label: string;
    href: string;
};

declare global {
    interface Window {
        Tenor?: {
            embed?: () => void;
        };
    }
}

export default function TenorEmbed({ postId, aspectRatio, label, href }: Props) {
    const ref = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        const scriptId = "tenor-embed-script";
        const existing = document.getElementById(scriptId) as HTMLScriptElement | null;

        if (!existing) {
            const s = document.createElement("script");
            s.id = scriptId;
            s.src = "https://tenor.com/embed.js";
            s.async = true;
            document.body.appendChild(s);
        } else if (window.Tenor?.embed) {
            window.Tenor.embed();
        } else {
            // Re-run embed script cleanly on client-side navigation back to #/
            const fresh = document.createElement("script");
            fresh.src = "https://tenor.com/embed.js";
            fresh.async = true;
            ref.current?.appendChild(fresh);
        }
    }, [postId]);

    return (
        <div ref={ref} className="tenor-frame">
            <div
                className="tenor-gif-embed"
                data-postid={postId}
                data-share-method="host"
                data-aspect-ratio={aspectRatio}
                data-width="100%"
            >
                <a href={href}>{label}</a>
            </div>
        </div>
    );
}
