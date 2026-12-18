import browser from "webextension-polyfill";

/**
 * Remembers the video streams that each tab loads (HLS .m3u8, DASH .mpd and plain video files).
 *
 * Why: a page address is often not enough to find the film. Many sites show the film in a player
 * (often inside an iframe of another site) that loads the stream with JavaScript, so a tool that reads
 * the page can only find the trailer or an advertisement. The stream that the player really loads is
 * the one that should be downloaded.
 *
 * Only the addresses are kept, only in memory, and only while the tab is open on the same page.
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

const MAX_PER_TAB = 30
const MAX_AGE_MILLIS = 60 * 60 * 1000

/** Advertisement and tracking services. Their videos are not what the user wants. */
const ADVERTISEMENT = /(doubleclick|googlesyndication|googleadservices|imasdk|adservice|adsystem|adnxs|\/ads?\/|[/_.-]vast[/_.-]|preroll)/i

const tabs = new Map<number, MediaCandidate[]>()
const lastPageOfTab = new Map<number, string>()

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

function onRequest(details: any) {
    const tabId = details.tabId
    if (typeof tabId !== "number" || tabId < 0) {
        return
    }
    const url = String(details.url)
    const kind = classifyMediaUrl(url)
    if (!kind || ADVERTISEMENT.test(url)) {
        return
    }
    const now = Date.now()
    const list = (tabs.get(tabId) ?? []).filter((c) => now - c.seenAt < MAX_AGE_MILLIS)
    const known = list.find((c) => c.url === url)
    if (known) {
        known.seenAt = now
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
}

function withoutHash(url: string) {
    const index = url.indexOf("#")
    return index < 0 ? url : url.substring(0, index)
}

/** Call it when the background script starts (it registers listeners, so it must not be called later). */
export function startMediaSniffer() {
    try {
        browser.webRequest.onBeforeRequest.addListener(
            onRequest,
            {urls: ["<all_urls>"], types: ["xmlhttprequest", "media", "other"]},
        )
        browser.tabs.onRemoved.addListener((tabId) => {
            tabs.delete(tabId)
            lastPageOfTab.delete(tabId)
        })
        browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
            // a different page in the same tab: the streams of the old page are not useful any more
            if (changeInfo.url) {
                const page = withoutHash(changeInfo.url)
                if (lastPageOfTab.get(tabId) !== page) {
                    tabs.delete(tabId)
                    lastPageOfTab.set(tabId, page)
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
export function pickBestMedia(tabId: number | undefined, frameId?: number): MediaCandidate | null {
    if (tabId === undefined || tabId < 0) {
        return null
    }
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
