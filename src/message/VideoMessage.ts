/**
 * The message that the button over videos sends to the background.
 * It is a plain browser message (not the message bridge), because the bridge allows only one
 * content script per page and the page already has the main content script of the extension.
 */
export const VIDEO_FROM_PAGE_MESSAGE = "emoo-video-from-page"
