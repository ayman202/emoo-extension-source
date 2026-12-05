import browser from "webextension-polyfill";

/** A cookie in the form that the app understands. */
export type VideoCookie = {
    domain: string
    path: string
    secure: boolean
    httpOnly: boolean
    /** Seconds since 1970, or null for a session cookie. */
    expirationDate: number | null
    name: string
    value: string
}

const SECOND_LEVEL_NAMES = ["co", "com", "org", "net", "gov", "edu", "ac"]

/** "www.example.com" gives "example.com" and "www.example.co.uk" gives "example.co.uk" (a simple rule, not a full list). */
function siteDomainOf(host: string): string {
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || !host.includes(".")) {
        return host
    }
    const labels = host.split(".")
    const last = labels[labels.length - 1]
    const beforeLast = labels[labels.length - 2]
    const keep = last.length === 2 && SECOND_LEVEL_NAMES.includes(beforeLast) ? 3 : 2
    return labels.slice(-keep).join(".")
}

/**
 * The cookies of the signed in browser for the page of a video.
 * Pages that need a sign in (or an age check) can only be read by yt-dlp with them.
 * Only the cookies of the site of the page are returned, never the cookies of other sites.
 */
export async function getCookiesForVideoPage(pageUrl: string): Promise<VideoCookie[]> {
    try {
        const host = new URL(pageUrl).hostname
        const found = new Map<string, browser.Cookies.Cookie>()
        const remember = (cookies: browser.Cookies.Cookie[]) => {
            for (const cookie of cookies) {
                found.set(`${cookie.storeId}|${cookie.domain}|${cookie.path}|${cookie.name}`, cookie)
            }
        }
        // what the browser itself sends to this page
        remember(await browser.cookies.getAll({url: pageUrl}))
        // the cookies of the other subdomains of the same site (a player can live on another subdomain)
        remember(await browser.cookies.getAll({domain: siteDomainOf(host)}))

        return [...found.values()].map((cookie) => ({
            domain: cookie.domain,
            path: cookie.path,
            secure: cookie.secure,
            httpOnly: cookie.httpOnly,
            expirationDate: cookie.session ? null : (cookie.expirationDate ?? null),
            name: cookie.name,
            value: cookie.value,
        }))
    } catch (e) {
        console.log("Emoo: the cookies could not be read", e)
        return []
    }
}
