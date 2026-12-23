import type {VideoCookie} from "~/background/VideoCookies";
import type {VideoRequestExtras} from "~/backend/HttpApi";
import {AddDownloadRequest} from "~/interfaces/AddDownloadRequest";

export interface IAppApi {
    addDownload(request: AddDownloadRequest): Promise<boolean>
    addVideo(url: string, cookies?: VideoCookie[], extras?: VideoRequestExtras): Promise<boolean>
    ping(): Promise<boolean>
}
