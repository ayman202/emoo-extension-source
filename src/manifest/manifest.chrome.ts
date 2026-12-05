import {
    getBackgroundScript,
    getBaseManifest,
    getBrowserActionInfo,
    getCommonPermissions,
    getHostPermissions
} from "./shared";
import ManifestV3 = chrome.runtime.ManifestV3;
// import ManifestV2 = chrome.runtime.ManifestV2;

/**
 * Public key that pins the extension id for Chrome-based browsers (Chrome, Edge, Opera, ...).
 * Without it, an unpacked/sideloaded extension gets a random id and the app can't allow it in
 * the native messaging manifest. The id derived from this key is:
 *   bmbgaoiopidkepdnonaialipbchlodai
 * The app must allow exactly this origin: chrome-extension://bmbgaoiopidkepdnonaialipbchlodai/
 * (see INTEGRATION_CHROME_EXTENSION_ID in shared/app/build.gradle.kts of the app)
 *
 * Only the PUBLIC key lives here. If you publish to the Chrome Web Store, the store assigns its
 * own id: copy the public key from the developer dashboard (Package tab) over this value and
 * update the app, or keep both ids in the app's allowed origins.
 */
export const CHROME_EXTENSION_PUBLIC_KEY =
    "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAsIGsJRmZAo17OiEfCRlemtwQD2XwQavzrM4Vzc/hwOCVkJFJjk4MrismqLp3QQcSfN2z1/xaJQbhdHTOekKMFUcpdoaEdK/on571StH9pCfQ+dSo9ZiJC7o5Z8FiJtwnza+/3zWZoDgS62d0dyowr2Faa8/SeeFQmxCFXs7/JH4KrTcruRy2l6N0L9tpk89J+y42DEBvBVL9eh+RjstmcVMZFA3muH2cEa8OlhovIjl6yZaf/BWx+9NSERK80D4YZ31PTYnGjw4V/BO69w9R78xlI/jqlqQPnNqkW/u4+cK1n1RvUqHV5WrPoJwWPtn3Bkto4h/zwxph45geAJH9HQIDAQAB"

export function getManifestForChrome(): ManifestV3 {
    return {
        key: CHROME_EXTENSION_PUBLIC_KEY,
        // as far as I know manifest version 3 does not allow request blocking
        manifest_version: 3,
        ...getBaseManifest(),
        background: {
            service_worker: getBackgroundScript(),
        },
        action: getBrowserActionInfo(),
        host_permissions: getHostPermissions(),
        permissions: getCommonPermissions(),
    }
    /*return {
        manifest_version: 2,
        ...getBaseManifest(),
        background: {
            scripts: [getBackgroundScript()],
        },
        browser_action: getBrowserActionInfo(),
        permissions: [
            ...getHostPermissions(),
            ...getCommonPermissions(),
        ],
    }*/
}