import browser, {type Runtime} from "webextension-polyfill";
import * as Configs from "~/configs/Config";
import {addVideo} from "~/background/actions";
import {VIDEO_FROM_PAGE_MESSAGE} from "~/message/VideoMessage";
import {startMediaSniffer} from "~/background/MediaSniffer";

// Also registered when the script starts: it must already be listening when a page begins to load its stream.
startMediaSniffer()

// This is registered when the service worker script starts (not later), so a message that wakes the service worker is not lost.
browser.runtime.onMessage.addListener((message: any, sender: Runtime.MessageSender) => {
    if (message?.type !== VIDEO_FROM_PAGE_MESSAGE) {
        return undefined
    }
    return handleVideoFromPage(message, sender)
})

async function waitUntilConfigIsReady(timeoutMillis = 8000) {
    const end = Date.now() + timeoutMillis
    while (true) {
        try {
            Configs.getLatestConfig()
            return
        } catch (e) {
            if (Date.now() > end) {
                throw new Error("The extension did not finish starting")
            }
            await new Promise((resolve) => setTimeout(resolve, 100))
        }
    }
}

async function handleVideoFromPage(message: any, sender: Runtime.MessageSender): Promise<boolean> {
    try {
        // the service worker may have just been woken up and may still be starting
        await waitUntilConfigIsReady()
        let pageUrl = String(message.url)
        // The message may come from a frame inside the page. The address of the tab is what the user sees.
        const tabUrl = sender.tab?.url
        if (tabUrl && /^https?:\/\//i.test(tabUrl)) {
            pageUrl = tabUrl
        }
        return await addVideo(pageUrl, {
            tabId: sender.tab?.id,
            frameId: sender.frameId,
            // the address of the frame that holds the player (it can be an iframe of another site)
            frameUrl: sender.url && /^https?:\/\//i.test(sender.url) ? sender.url : undefined,
        })
    } catch (e) {
        console.error("Emoo: could not send the video page to the app", e)
        return false
    }
}
