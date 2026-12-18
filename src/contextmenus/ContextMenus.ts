import browser from "webextension-polyfill";
import * as Configs from "~/configs/Config"
import {DownloadRequestItem, DownloadRequestHeaders} from "~/interfaces/DownloadRequestItem";
import {sendMessage} from "webext-bridge/background"
import {addDownload, addVideo, getHeadersForUrl} from "~/background/actions";
import {DefinedCommands} from "~/message/Commands";
import {distinctUntilChanged, map} from "rxjs";
import {DisposablePossibleType} from "~/utils/disposable";

const optionIds = Object.freeze({
    downloadWithEmoo: "download-with-emoo-dm",
    downloadSelectedWithEmoo: "download-selected-with-emoo-dm",
    downloadVideoWithEmoo: "download-video-with-emoo",
})

async function recreateOptions(
    contextMenuEnabled: boolean
) {
    await browser.contextMenus.removeAll()
    if (contextMenuEnabled) {
        browser.contextMenus.create({
            id: optionIds.downloadSelectedWithEmoo,
            title: browser.i18n.getMessage("context_menu_download_selected_links_with_emoo"),
            contexts: [
                "selection"
            ]
        })
        browser.contextMenus.create({
            id: optionIds.downloadVideoWithEmoo,
            title: browser.i18n.getMessage("context_menu_download_video"),
            contexts: [
                "page", "link", "video"
            ]
        })
        browser.contextMenus.create({
            id: optionIds.downloadWithEmoo,
            title: browser.i18n.getMessage("context_menu_download_with_emoo"),
            contexts: [
                "link", "audio", "video", "image"
            ]
        })
    }
}

function createOnCLickHandlers() {
    browser.contextMenus.onClicked.addListener(async (args, clickedTab) => {
        switch (args.menuItemId) {
            case optionIds.downloadVideoWithEmoo:
                // a link to a video page, otherwise the page itself
                const videoPageUrl = args.linkUrl || args.pageUrl
                if (!videoPageUrl) {
                    console.log("there is no valid page to download a video from")
                    return
                }
                // the streams of this tab only help when the page itself is asked for, not another page that is linked
                await addVideo(
                    videoPageUrl,
                    args.linkUrl ? {} : {tabId: clickedTab?.id, frameId: args.frameId, frameUrl: args.frameUrl},
                )
                break
            case optionIds.downloadWithEmoo:
                const link = args.linkUrl || args.srcUrl
                if (!link) {
                    console.log("there is no valid link returning")
                    return
                }
                const downloadPage = args.pageUrl ?? null
                const description = args.linkText ?? null
                let headers: DownloadRequestHeaders | null = null
                if (Configs.getLatestConfig().sendHeaders) {
                    headers = await getHeadersForUrl(link)
                }
                const downloadRequest: DownloadRequestItem = {
                    link: link,
                    description: description,
                    downloadPage: downloadPage,
                    headers: headers,
                    suggestedName: null,
                    type: "http",
                }
                await addDownload([downloadRequest])
                // backgroundReceiveMessage(addDownloadCommand([downloadRequest]))
                break
            case optionIds.downloadSelectedWithEmoo:
                // the tab has to come from the click itself, tabs.query({active:true})
                // returns the active tab of every window and the first one is rarely ours
                const tabId = clickedTab?.id
                    ?? (await browser.tabs.query({active: true, currentWindow: true}))[0]?.id
                if (tabId === undefined) {
                    break
                }
                await sendMessage(
                    DefinedCommands.CHECK_SELECTED_TEXT_FOR_LINKS,
                    null,
                    {
                        tabId: tabId,
                        context: "content-script",
                    }
                )
                break
        }

    })
}

function updateOptionsOnConfigChanges() {
    return Configs.getOnChanged()
        .pipe(map(value => value.contextMenuEnabled))
        .pipe(distinctUntilChanged())
        .subscribe(async (enabled) => {
            await recreateOptions(enabled)
        })
}

export function initializeOptions(): DisposablePossibleType {
    const subscription = updateOptionsOnConfigChanges()
    createOnCLickHandlers()
    return () => {
        subscription.unsubscribe()
    }
}
