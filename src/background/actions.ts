import {DownloadRequestHeaders, DownloadRequestItem} from "~/interfaces/DownloadRequestItem";
import * as backend from "~/backend/Backend";
import {AppApiError, NetworkError} from "~/backend/BackendError";
import * as DialogUtils from "~/utils/DialogUtil";
import browser from "webextension-polyfill";
import {defaultDownloadRequestOptions, DownloadRequestOptions} from "~/interfaces/DownloadRequestOptions";
import {getLatestConfig} from "~/configs/Config";
import {run} from "~/utils/ScopeFunctions";
import {getCookiesForVideoPage, type VideoCookie} from "~/background/VideoCookies";
import {pickBestMedia} from "~/background/MediaSniffer";
import type {VideoRequestExtras} from "~/backend/HttpApi";

export async function addDownload(
    data: DownloadRequestItem[],
) {
    const config = getLatestConfig()
    const options: DownloadRequestOptions = {...defaultDownloadRequestOptions}
    if (config.silentAddDownload) {
        options.silentAdd = true
        options.silentStart = config.silentStartDownload
    }
    const response = !!await usingBackend(async () => {
        return await backend.addDownload(data, options)
    });
    if (response && config.silentAddDownload && data.length == 1) {
        run(() => {
            try {
                browser.notifications?.create({
                    type: "basic",
                    iconUrl: browser.runtime.getURL("icons/icon-128.png"),
                    title: browser.i18n.getMessage("emoo_notification_title"),
                    message: browser.i18n.getMessage("emoo_notification_download_captured_silently")
                })
            } catch (e) {
                console.log("can't send notifications")
            }
        })
    }
    return response
}

/** Where the video was asked for. It lets the extension find the stream that this exact player loaded. */
export type VideoSource = {
    tabId?: number
    frameId?: number
    /** The address of the frame (iframe) that holds the player. */
    frameUrl?: string
}

function mergeCookies(lists: VideoCookie[][]): VideoCookie[] {
    const found = new Map<string, VideoCookie>()
    for (const list of lists) {
        for (const cookie of list) {
            found.set(`${cookie.domain}|${cookie.path}|${cookie.name}`, cookie)
        }
    }
    return [...found.values()]
}

export async function addVideo(pageUrl: string, source: VideoSource = {}): Promise<boolean> {
    // The stream that the player of this tab really loads is better than the page: a tool that reads the page
    // finds only the first video in it (often an advertisement or a trailer).
    const media = await pickBestMedia(source.tabId, source.frameId)
    const url = media ? media.url : pageUrl
    const referer = media ? (source.frameUrl || media.documentUrl || pageUrl) : undefined
    // the cookies are only sent to the app on this computer, and only when the user allows it
    let cookies: VideoCookie[] = []
    if (getLatestConfig().videoCookiesEnabled) {
        cookies = mergeCookies([
            await getCookiesForVideoPage(pageUrl),
            ...(media ? [await getCookiesForVideoPage(media.url)] : []),
        ])
    }
    const extras: VideoRequestExtras = media ? {referer: referer, userAgent: navigator.userAgent} : {}
    const response = await usingBackend(async () => {
        return await backend.addVideo(url, cookies, extras)
    })
    return !!response
}

export async function getHeadersForUrls(urls: string[]) {
    return Promise.all(urls.map(async url => {
        return await getHeadersForUrl(url)
    }));
}

export async function getHeadersForUrl(
    url: string,
): Promise<DownloadRequestHeaders | null> {
    try {
        let headers: DownloadRequestHeaders = {}
        const cookie = (await browser.cookies.getAll({
            url: url,
        })).map((cookie) => {
            return `${cookie.name}=${cookie.value}`
        }).join("; ")
        headers["Cookie"] = cookie
        headers["Host"] = new URL(url).host
        headers["User-Agent"] = navigator.userAgent
        return headers
    } catch (e) {
        console.log(e)
        return null
    }
}

async function usingBackend<T>(block: () => T) {
    try {
        return await block()
    } catch (e) {
        if (e instanceof AppApiError) {
            const friendlyNote = browser.i18n.getMessage("connection_error_api_error")
            const loggableReason = e.toLoggableString()
            await DialogUtils.showAlertInCurrentTab(
                `${friendlyNote}\n${loggableReason}`
            )
        } else if (e instanceof NetworkError) {
            await DialogUtils.showAlertInCurrentTab(
                browser.i18n.getMessage("connection_error_network_error")
            )
        }
        console.log("Error when using backend api", e)
    }
}

