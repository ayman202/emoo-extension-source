import browser from "webextension-polyfill";

/**
 * Applies the text direction and language of the browser UI locale to the current page
 * (options page and browser action popup), so right-to-left languages such as Arabic render correctly.
 * `@@bidi_dir` is a predefined i18n message that resolves to "ltr" or "rtl".
 */
export function applyLocaleDirection() {
    const dir = browser.i18n.getMessage("@@bidi_dir") === "rtl" ? "rtl" : "ltr"
    document.documentElement.dir = dir
    document.documentElement.lang = browser.i18n.getUILanguage()
}
