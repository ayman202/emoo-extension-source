import type {VideoCookie} from "~/background/VideoCookies";
import isNetworkError from "is-network-error";
import {HttpApiError, NetworkError} from "~/backend/BackendError";
import {AddDownloadRequest} from "~/interfaces/AddDownloadRequest";
import {IAppApi} from "~/backend/IAppApi";
import {getLatestConfig} from "~/configs/Config";
import {isNullOrBlank} from "~/utils/StringUtils";
import {head} from "lodash";
import Constants from "~/utils/Constants";

export function createHttpApiClient(
    port: number,
    basePath: string = "",
) {
    return new HttpApi(
        `http://127.0.0.1:${port}/${basePath}`
    )
}

const VIDEO_REQUEST_TIMEOUT_MS = 10_000

/** What a site may need to give a stream to this computer: the page that plays it, and the browser that plays it. */
export type VideoRequestExtras = {
    referer?: string
    userAgent?: string
}

export class HttpApi implements IAppApi {
    constructor(private apiUrl: string) {
    }

    private async request(
        path: string,
        payload: any,
        timeoutMs: number = 500,
    ) {
        const apiKey = getLatestConfig().apiKey
        const headers: HeadersInit = {
            "Content-Type": "application/json",
        }
        if (!isNullOrBlank(apiKey)) {
            headers[Constants.authHeaderName] = apiKey
        }
        const timeout = timeoutMs
        const controller = new AbortController()
        const id = setTimeout(() => controller.abort(), timeout)
        let response: Response
        try {
            response = await fetch(this.apiUrl + path, {
                method: "POST",
                headers: headers,
                body: JSON.stringify(payload),
                signal: controller.signal,
            })
        } catch (e) {
            if (isNetworkError(e) || controller.signal.aborted) {
                throw new NetworkError()
            } else {
                throw e
            }
        } finally {
            clearTimeout(id)
        }
        if (!response.ok) {
            throw new HttpApiError(response)
        }
        return response
    }

    async addDownload(request: AddDownloadRequest) {
        await this.request("add", request)
        return true
    }

    /**
     * Asks the app to find the video of a web page (using yt-dlp) and download it.
     * This is only available over http, the app answers immediately.
     */
    async addVideo(url: string, cookies: VideoCookie[] = [], extras: VideoRequestExtras = {}) {
        // The app can take longer than half a second to answer (for example the first time after it started),
        // and it keeps working on the request even after the extension stopped waiting.
        const startedAt = Date.now()
        try {
            await this.request(
                "video",
                {url: url, cookies: cookies, referer: extras.referer, userAgent: extras.userAgent},
                VIDEO_REQUEST_TIMEOUT_MS,
            )
        } finally {
            console.log(`[Emoo] the app answered the video request in ${Date.now() - startedAt} ms`)
        }
        return true
    }

    async ping(): Promise<boolean> {
        await this.request("ping", null)
        return true
    }
}
