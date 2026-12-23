import browser from "webextension-polyfill";

/**
 * Remembers the video streams that each tab loads (HLS .m3u8, DASH .mpd and plain video files).
 *
 * Some sites put the video in a player (often inside an iframe of another site) that loads the stream
 * with JavaScript, so a tool that reads the page can only find the trailer or an advertisement.
 * The stream that the player really loads is the one that should be downloaded.
 *
 * On Manifest V3 browsers (Chrome, Edge, Opera) the service worker sleeps after inactivity, so
 * candidates are mirrored to `storage.session` (cleared when the browser closes) with an in-memory
 * fallback for browsers that don't expose `storage.session`.
 */
export type MediaKind = "hls" | "dash" | "file"

export type MediaCandidate = {
    url: string
    kind: MediaKind
    /** The frame that made the request. 0 is the page itself, other numbers are iframes. */
    frameId: number
    /** The best known address of the document that made the request (it is sent to the site as the referer). */
    documentUrl?: string
    seenAt: number
}

interface SessionStorageArea {
    get(keys?: string | string[]): Promise<Record<string, unknown>>
    set(items: Record<string, unknown>): Promise<void>
}

const SESSION_KEY = "emoo_media_sniffer_tabs_v1"
const SESSION_SAVE_DEBOUNCE_MS = 250
const MAX_PER_TAB = 30
const MAX_AGE_MILLIS = 60 * 60 * 1000

/** Advertisement and tracking services. Their videos are not what the user wants. */
const ADVERTISEMENT = /(doubleclick|googlesyndication|googleadservices|imasdk|adservice|adsystem|adnxs|\/ads\/|[/_.-]vast[/_.-]|preroll)/i

const tabs = new Map<number, MediaCandidate[]>()
const lastPageOfTab = new Map<number, string>()

let started = false
let hydrated = false
let hydratePromise: Promise<void> | null = null
let saveTimer: ReturnType<typeof setTimeout> | undefined

function getSessionStorage(): SessionStorageArea | null {
    const candidate = (globalThis as { chrome?: { storage?: { session?: SessionStorageArea } } }).chrome?.storage?.session
        ?? (browser.storage as unknown as { session?: SessionStorageArea } | undefined)?.session
    if (candidate && typeof candidate.get === "function" && typeof candidate.set === "function") {
        return candidate
    }
    return null
}

function mergeCandidates(existing: MediaCandidate[], incoming: MediaCandidate[], now: number): MediaCandidate[] {
    const byUrl = new Map<string, MediaCandidate>()
    for (const item of [...existing, ...incoming]) {
        if (!item || typeof item.url !== "string" || now - item.seenAt >= MAX_AGE_MILLIS) {
            continue
        }
        const prev = byUrl.get(item.url)
        if (!prev || item.seenAt > prev.seenAt) {
            byUrl.set(item.url, item)
        }
    }
    return [...byUrl.values()]
        .sort((a, b) => a.seenAt - b.seenAt)
        .slice(-MAX_PER_TAB)
}

function hydrateFromSession(): Promise<void> {
    if (hydrated) {
        return Promise.resolve()
    }
    if (hydratePromise) {
        return hydratePromise
    }
    hydratePromise = (async () => {
        try {
            const session = getSessionStorage()
            if (!session) {
                return
            }
            const data = await session.get(SESSION_KEY)
            const stored = data?.[SESSION_KEY]
            if (!stored || typeof stored !== "object") {
                return
            }
            const now = Date.now()
            for (const [key, value] of Object.entries(stored as Record<string, unknown>)) {
                const tabId = Number(key)
                if (!Number.isInteger(tabId) || tabId < 0 || !Array.isArray(value)) {
                    continue
                }
                const merged = mergeCandidates(tabs.get(tabId) ?? [], value as MediaCandidate[], now)
                if (merged.length > 0) {
                    tabs.set(tabId, merged)
                }
            }
        } catch (e) {
            console.log("Emoo: could not restore video streams from session storage", e)
        } finally {
            hydrated = true
        }
    })()
    return hydratePromise
}

function schedulePersistToSession() {
    if (saveTimer !== undefined) {
        return
    }
    saveTimer = setTimeout(() => {
        saveTimer = undefined
        void persistToSession()
    }, SESSION_SAVE_DEBOUNCE_MS)
}

async function persistToSession() {
    try {
        const session = getSessionStorage()
        if (!session) {
            return
        }
        const now = Date.now()
        const snapshot: Record<string, MediaCandidate[]> = {}
        for (const [tabId, list] of tabs.entries()) {
            const fresh = list.filter((c) => now - c.seenAt < MAX_AGE_MILLIS)
            if (fresh.length > 0) {
                snapshot[String(tabId)] = fresh
            }
        }
        await session.set({[SESSION_KEY]: snapshot})
    } catch (e) {
        console.log("Emoo: could not save video streams to session storage", e)
    }
}

function lastSegmentOf(url: string): string {
    try {
        const path = new URL(url).pathname
        return path.substring(path.lastIndexOf("/") + 1).toLowerCase()
    } catch (e) {
        return ""
    }
}

export function classifyMediaUrl(url: string): MediaKind | null {
    const name = lastSegmentOf(url)
    if (name.endsWith(".m3u8")) {
        // "iframes" playlists only hold the key frames that a player shows while the user moves the position bar
        return name.includes("iframe") ? null : "hls"
    }
    if (name.endsWith(".mpd")) {
        return "dash"
    }
    if (/\.(mp4|webm|m4v|mov|mkv)$/.test(name)) {
        return "file"
    }
    return null
}

function classifyMediaContentType(contentType: string): MediaKind | null {
    const mime = contentType.split(";")[0].trim().toLowerCase()
    if (
        mime === "application/vnd.apple.mpegurl" ||
        mime === "application/x-mpegurl" ||
        mime === "audio/mpegurl" ||
        mime === "audio/x-mpegurl"
    ) {
        return "hls"
    }
    if (mime === "application/dash+xml") {
        return "dash"
    }
    if (
        mime === "video/mp4" ||
        mime === "video/webm" ||
        mime === "video/x-m4v" ||
        mime === "video/quicktime" ||
        mime === "video/x-matroska"
    ) {
        return "file"
    }
    return null
}

function documentUrlOf(details: any): string | undefined {
    // Firefox tells the address of the document, Chrome tells only its origin
    const direct = details.documentUrl || details.originUrl
    if (direct) {
        return String(direct)
    }
    if (details.initiator && /^https?:\/\//i.test(details.initiator)) {
        return `${details.initiator}/`
    }
    return undefined
}

function recordCandidate(details: any, kind: MediaKind) {
    const tabId = details.tabId
    if (typeof tabId !== "number" || tabId < 0) {
        return
    }
    const url = String(details.url)
    if (ADVERTISEMENT.test(url)) {
        return
    }
    const now = Date.now()
    const list = (tabs.get(tabId) ?? []).filter((c) => now - c.seenAt < MAX_AGE_MILLIS)
    const known = list.find((c) => c.url === url)
    if (known) {
        known.seenAt = now
        if (!known.documentUrl) {
            known.documentUrl = documentUrlOf(details)
        }
    } else {
        list.push({
            url: url,
            kind: kind,
            frameId: typeof details.frameId === "number" ? details.frameId : 0,
            documentUrl: documentUrlOf(details),
            seenAt: now,
        })
    }
    tabs.set(tabId, list.slice(-MAX_PER_TAB))
    schedulePersistToSession()
}

function onRequest(details: any) {
    const kind = classifyMediaUrl(String(details.url))
    if (kind) {
        recordCandidate(details, kind)
    }
}

function onHeadersReceived(details: any) {
    if (typeof details.statusCode === "number" && (details.statusCode < 200 || details.statusCode >= 400)) {
        return
    }
    const headers: Array<{ name?: string; value?: string }> | undefined = details.responseHeaders
    if (!Array.isArray(headers)) {
        return
    }
    const contentType = headers.find((h) => h.name?.toLowerCase() === "content-type")?.value
    if (!contentType) {
        return
    }
    const url = String(details.url)
    const kind = classifyMediaContentType(contentType)
    if (!kind) {
        return
    }
    if (kind === "hls" && lastSegmentOf(url).includes("iframe")) {
        return
    }
    recordCandidate(details, kind)
}

function withoutHash(url: string) {
    const index = url.indexOf("#")
    return index < 0 ? url : url.substring(0, index)
}

/** Call it when the background script starts (it registers listeners, so it must not be called later). */
export function startMediaSniffer() {
    if (started) {
        return
    }
    started = true
    void hydrateFromSession()
    try {
        const filter = {urls: ["<all_urls>"], types: ["xmlhttprequest", "media", "other"] as any}
        browser.webRequest.onBeforeRequest.addListener(onRequest, filter)
        browser.webRequest.onHeadersReceived.addListener(onHeadersReceived, filter, ["responseHeaders"])
        browser.tabs.onRemoved.addListener((tabId) => {
            tabs.delete(tabId)
            lastPageOfTab.delete(tabId)
            schedulePersistToSession()
        })
        browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
            // a different page in the same tab: the streams of the old page are not useful any more
            if (changeInfo.url) {
                const page = withoutHash(changeInfo.url)
                if (lastPageOfTab.get(tabId) !== page) {
                    tabs.delete(tabId)
                    lastPageOfTab.set(tabId, page)
                    schedulePersistToSession()
                }
            }
        })
    } catch (e) {
        console.log("Emoo: the video streams of the page can not be watched", e)
    }
}

/** What a human would call the name of the main file of a stream. Players read this one first. */
function looksLikeMainPlaylist(url: string) {
    return /(master|playlist|index|manifest|main|hls)/.test(lastSegmentOf(url))
}

function scoreOf(candidate: MediaCandidate, frameId: number | undefined) {
    let score = 0
    // the player that the user clicked is the one that loaded the film
    if (frameId !== undefined && candidate.frameId === frameId) {
        score += 100
    }
    // streams that carry the whole film come before plain files (those are often trailers and previews)
    if (candidate.kind === "hls" || candidate.kind === "dash") {
        score += 40
    }
    if (looksLikeMainPlaylist(candidate.url)) {
        score += 15
    }
    return score
}

/** The best stream of this tab for the video that the user asked for, or null when none was seen. */
export async function pickBestMedia(tabId: number | undefined, frameId?: number): Promise<MediaCandidate | null> {
    if (tabId === undefined || tabId < 0) {
        return null
    }
    await hydrateFromSession()
    const now = Date.now()
    const all = (tabs.get(tabId) ?? []).filter((c) => now - c.seenAt < MAX_AGE_MILLIS)
    if (all.length === 0) {
        return null
    }
    // highest score first; when two are equal the newest wins (an advertisement plays before the film)
    const best = [...all].sort((a, b) => scoreOf(b, frameId) - scoreOf(a, frameId) || b.seenAt - a.seenAt)[0]
    const hostAndName = (c: MediaCandidate) => {
        try {
            const u = new URL(c.url)
            return `${u.host}${u.pathname}`
        } catch (e) {
            return "?"
        }
    }
    console.log(
        `[Emoo] streams seen in this tab: ${all.map(hostAndName).join(" | ")} -> using ${hostAndName(best)}`,
    )
    return best
}
