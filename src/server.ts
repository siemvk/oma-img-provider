export { };

type CachedImage = {
    url: string;
    author: string;
    fetchedAt: string;
    source: "startup" | "scheduled" | "manual";
};

const desktopImageWidth = 1920;
const desktopImageHeight = 1080;
const imageCacheControl = "public, max-age=86400, stale-while-revalidate=604800";

const port = Number(Bun.env.PORT) || 3000;
const statePath = Bun.env.STATE_PATH?.trim() || "./data/current-image.json";
const refreshHourUtc = Number.parseInt(Bun.env.REFRESH_HOUR_UTC ?? "0", 10) || 0;
const refreshMinuteUtc = Number.parseInt(Bun.env.REFRESH_MINUTE_UTC ?? "0", 10) || 0;

let currentImage: CachedImage | null = null;
let refreshTimer: Timer | null = null;
let refreshInFlight: Promise<void> | null = null;

async function readJsonFile<T>(path: string): Promise<T | null> {
    try {
        return JSON.parse(await Bun.file(path).text()) as T;
    } catch {
        return null;
    }
}

function buildUnsplashUrl(): string {
    const accessKey = Bun.env.UNSPLASH_ACCESS_KEY?.trim() ?? "";
    if (!accessKey) {
        throw new Error("Missing UNSPLASH_ACCESS_KEY environment variable.");
    }

    const query = Bun.env.UNSPLASH_QUERY?.trim() || "nature";
    const collection = Bun.env.UNSPLASH_COLLECTION?.trim() ?? "";
    const searchParams = new URLSearchParams({
        client_id: accessKey,
        query,
        orientation: "landscape",
    });

    if (collection) {
        searchParams.set("collections", collection);
    }

    return `https://api.unsplash.com/photos/random?${searchParams.toString()}`;
}

function buildDesktopImageUrl(sourceUrl: string): string {
    const url = new URL(sourceUrl);
    url.searchParams.set("w", String(desktopImageWidth));
    url.searchParams.set("h", String(desktopImageHeight));
    url.searchParams.set("fit", "crop");
    url.searchParams.set("crop", "entropy");
    url.searchParams.set("q", "85");
    url.searchParams.set("fm", "jpg");
    url.searchParams.set("auto", "format");
    return url.toString();
}

async function fetchFreshImage(source: CachedImage["source"]): Promise<CachedImage> {
    const response = await fetch(buildUnsplashUrl(), {
        headers: {
            Accept: "application/json",
            "User-Agent": "oma-image-provider",
        },
    });

    if (!response.ok) {
        throw new Error(`Unsplash request failed with status ${response.status}`);
    }

    const payload = (await response.json()) as {
        urls?: { regular?: string; full?: string; raw?: string };
        user?: { name?: string };
    };

    const sourceUrl = payload.urls?.raw ?? payload.urls?.full ?? payload.urls?.regular;
    if (!sourceUrl) {
        throw new Error("Unsplash response did not include an image URL");
    }

    const url = buildDesktopImageUrl(sourceUrl);

    currentImage = {
        url,
        author: payload.user?.name ?? "Unknown",
        fetchedAt: new Date().toISOString(),
        source,
    };

    await Bun.write(statePath, JSON.stringify(currentImage, null, 2));
    return currentImage;
}

function nextRefreshDelayMs(hourUtc: number, minuteUtc: number): number {
    const now = new Date();
    const next = new Date(now);
    next.setUTCHours(hourUtc, minuteUtc, 0, 0);
    if (next.getTime() <= now.getTime()) {
        next.setUTCDate(next.getUTCDate() + 1);
    }
    return next.getTime() - now.getTime();
}

function cacheHeaders(): HeadersInit {
    return {
        "cache-control": imageCacheControl,
        vary: "accept",
    };
}

function scheduleNextRefresh(): void {
    if (refreshTimer) {
        clearTimeout(refreshTimer);
    }

    const delay = nextRefreshDelayMs(refreshHourUtc, refreshMinuteUtc);

    refreshTimer = setTimeout(async () => {
        try {
            await refreshImage("scheduled");
        } catch (error) {
            console.error("Scheduled image refresh failed:", error);
        } finally {
            scheduleNextRefresh();
        }
    }, delay);
}

async function refreshImage(source: CachedImage["source"]): Promise<void> {
    if (refreshInFlight) {
        await refreshInFlight;
        return;
    }

    refreshInFlight = fetchFreshImage(source)
        .then(() => undefined)
        .finally(() => {
            refreshInFlight = null;
        });

    await refreshInFlight;
}

async function readCurrentImage(): Promise<CachedImage | null> {
    if (currentImage) {
        return currentImage;
    }

    const stored = await readJsonFile<CachedImage>(statePath);
    if (stored?.url) {
        currentImage = stored;
        return currentImage;
    }

    return currentImage;
}

const server = Bun.serve({
    port,
    fetch: async (request) => {
        const url = new URL(request.url);

        if (url.pathname === "/health") {
            return Response.json({ ok: true });
        }

        if (url.pathname === "/image") {
            const image = await readCurrentImage();
            if (!image) {
                return Response.json({ error: "Image not loaded yet" }, { status: 503 });
            }

            return Response.json(image, { headers: cacheHeaders() });
        }

        if (url.pathname === "/image-url") {
            const image = await readCurrentImage();
            if (!image) {
                return new Response("Image not loaded yet", { status: 503 });
            }

            return new Response(image.url, {
                headers: {
                    "content-type": "text/plain; charset=utf-8",
                    ...cacheHeaders(),
                },
            });
        }

        if (url.pathname === "/") {
            const image = await readCurrentImage();
            if (!image) {
                return new Response("Starting image refresh...", { status: 503 });
            }

            return new Response(
                `<!doctype html><html><head><meta charset="utf-8"><title>OMA Image Provider</title></head><body><img src="${image.url}" alt="Unsplash image" style="max-width:100%;height:auto"></body></html>`,
                {
                    headers: {
                        "content-type": "text/html; charset=utf-8",
                        "cache-control": imageCacheControl,
                    },
                },
            );
        }

        return new Response("Not found", { status: 404 });
    },
});

try {
    await refreshImage("startup");
} catch (error) {
    console.error("Initial image refresh failed:", error);
}
scheduleNextRefresh();

console.log(`OMA Image Provider running on http://0.0.0.0:${server.port}`);
