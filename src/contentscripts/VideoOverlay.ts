import browser from "webextension-polyfill";
import {VIDEO_FROM_PAGE_MESSAGE} from "~/message/VideoMessage";
import {EMOO_LOGO_DATA_URI} from "~/components/EmooLogo";

/**
 * A small "Download video" button that appears over a video when the mouse is above it.
 * Clicking it sends the address of the page to the app, which finds the video with yt-dlp.
 */

const MIN_VIDEO_WIDTH = 220
const MIN_VIDEO_HEIGHT = 120
const HIDE_DELAY_MS = 1800
const MARGIN = 10

type ButtonState = "idle" | "sending" | "sent" | "failed"

class OverlayButton {
    private readonly host: HTMLElement
    private readonly button: HTMLButtonElement
    private readonly label: HTMLSpanElement
    private hovered = false
    private state: ButtonState = "idle"
    private resetTimer: number | undefined

    constructor(private readonly onClick: () => Promise<boolean>) {
        this.host = document.createElement("emoo-video-button")
        this.host.style.cssText = "all: initial; position: fixed; z-index: 2147483647; display: none; top: 0; left: 0;"
        const shadow = this.host.attachShadow({mode: "closed"})
        shadow.innerHTML = `
            <style>
                button {
                    all: initial;
                    box-sizing: border-box;
                    display: flex;
                    align-items: center;
                    gap: 8px;
                    padding: 6px 12px 6px 8px;
                    border-radius: 999px;
                    background: rgba(20, 24, 36, 0.88);
                    color: #fff;
                    font: 600 13px/1 system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif;
                    cursor: pointer;
                    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.45);
                    border: 1px solid rgba(255, 255, 255, 0.18);
                    user-select: none;
                    transition: background 0.15s, transform 0.15s;
                }
                button:hover { background: rgba(37, 99, 235, 0.95); transform: scale(1.04); }
                img { width: 22px; height: 22px; object-fit: contain; display: block; }
                span { white-space: nowrap; }
            </style>
            <button type="button">
                <img alt="" src="${EMOO_LOGO_DATA_URI}"/>
                <span></span>
            </button>
        `
        this.button = shadow.querySelector("button")!
        this.label = shadow.querySelector("span")!
        this.renderLabel()

        // the page must not react to our clicks (for example by pausing the video)
        for (const type of ["mousedown", "mouseup", "pointerdown", "pointerup", "dblclick", "contextmenu"]) {
            this.button.addEventListener(type, (e) => e.stopPropagation())
        }
        this.button.addEventListener("mouseenter", () => this.hovered = true)
        this.button.addEventListener("mouseleave", () => this.hovered = false)
        this.button.addEventListener("click", async (e) => {
            e.preventDefault()
            e.stopPropagation()
            if (this.state === "sending") {
                return
            }
            this.setState("sending")
            let sent = false
            try {
                sent = await this.onClick()
            } catch (error) {
                sent = false
            }
            this.setState(sent ? "sent" : "failed")
            window.clearTimeout(this.resetTimer)
            this.resetTimer = window.setTimeout(() => this.setState("idle"), 2500)
        })
    }

    isHovered() {
        return this.hovered
    }

    private setState(state: ButtonState) {
        this.state = state
        this.renderLabel()
    }

    private renderLabel() {
        const key = {
            idle: "video_overlay_download",
            sending: "browser_action_video_sending",
            sent: "browser_action_video_sent",
            failed: "browser_action_video_failed",
        }[this.state]
        this.label.textContent = browser.i18n.getMessage(key)
    }

    /** Puts the button in the top-right corner of [rect] (coordinates of the viewport). */
    showAt(rect: DOMRect) {
        this.attach()
        this.host.style.display = "block"
        const width = this.host.offsetWidth || 150
        const left = Math.min(Math.max(rect.right - width - MARGIN, 0), window.innerWidth - width)
        const top = Math.max(rect.top + MARGIN, 0)
        this.host.style.left = `${Math.round(left)}px`
        this.host.style.top = `${Math.round(top)}px`
    }

    hide() {
        this.host.style.display = "none"
    }

    isVisible() {
        return this.host.style.display !== "none"
    }

    /** In full screen only the full screen element (and what is inside it) is visible. */
    private attach() {
        const fullscreen = document.fullscreenElement
        const parent: Element = fullscreen && fullscreen.tagName !== "VIDEO"
            ? fullscreen
            : document.documentElement
        if (this.host.parentNode !== parent) {
            parent.appendChild(this.host)
        }
    }
}

function isBigEnough(rect: DOMRect) {
    return rect.width >= MIN_VIDEO_WIDTH && rect.height >= MIN_VIDEO_HEIGHT
}

function isInViewport(rect: DOMRect) {
    return rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth
}

/** The video under the mouse, even when a transparent layer of the player is above it. */
function findVideoAt(x: number, y: number): HTMLVideoElement | null {
    for (const element of document.elementsFromPoint(x, y)) {
        if (element instanceof HTMLVideoElement) {
            const rect = element.getBoundingClientRect()
            if (isBigEnough(rect) && isInViewport(rect)) {
                return element
            }
        }
    }
    return null
}

/** Standalone on purpose: it does not use the entry builder or the message bridge of the main content script. */
export async function startVideoOverlay() {
    try {
        await run()
    } catch (e) {
        console.error("Emoo: the video button could not start", e)
    }
}

async function run() {
    // the page of a frame without a real address (for example about:blank) is not useful
    if (!/^https?:/i.test(location.href)) {
        return
    }

    // Only one setting is needed, so it is read straight from the browser storage.
    // (The shared config code needs platform information that is not available in this script.)
    let enabled = (await browser.storage.local.get("videoOverlayEnabled")).videoOverlayEnabled !== false
    const button = new OverlayButton(async () => {
        try {
            const sent = await browser.runtime.sendMessage({
                type: VIDEO_FROM_PAGE_MESSAGE,
                url: location.href,
            })
            return sent === true
        } catch (e) {
            console.error("Emoo: could not send the video page", e)
            return false
        }
    })

    let currentVideo: HTMLVideoElement | null = null
    let hideTimer: number | undefined

    /** (Re)starts the countdown after which the button disappears. */
    const startHideTimer = () => {
        window.clearTimeout(hideTimer)
        hideTimer = window.setTimeout(() => {
            hideTimer = undefined
            if (button.isHovered()) {
                startHideTimer()
                return
            }
            currentVideo = null
            button.hide()
        }, HIDE_DELAY_MS)
    }

    const follow = () => {
        if (currentVideo && button.isVisible()) {
            const rect = currentVideo.getBoundingClientRect()
            if (!currentVideo.isConnected || !isInViewport(rect)) {
                currentVideo = null
                button.hide()
                return
            }
            button.showAt(rect)
        }
    }

    let lastMove = 0
    document.addEventListener("mousemove", (event) => {
        if (!enabled) {
            return
        }
        const now = Date.now()
        if (now - lastMove < 100) {
            return
        }
        lastMove = now
        const video = findVideoAt(event.clientX, event.clientY)
        if (video) {
            currentVideo = video
            button.showAt(video.getBoundingClientRect())
            // the mouse is over a video: keep the button
            startHideTimer()
        } else if (button.isVisible() && hideTimer === undefined) {
            // the mouse left the video: hide the button after a short delay (the delay is not restarted by every move)
            startHideTimer()
        }
    }, {passive: true, capture: true})

    window.addEventListener("scroll", follow, {passive: true, capture: true})
    window.addEventListener("resize", follow, {passive: true})
    document.addEventListener("fullscreenchange", () => {
        button.hide()
        currentVideo = null
    })

    browser.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes.videoOverlayEnabled) {
            enabled = changes.videoOverlayEnabled.newValue !== false
            if (!enabled) {
                currentVideo = null
                button.hide()
            }
        }
    })
}
