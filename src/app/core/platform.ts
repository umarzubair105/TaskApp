import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

/**
 * The only place where the web app (PWA) and the Android app behave differently.
 * Everything else is the same code on both.
 */

/** True inside the Android app (Capacitor), false in a browser / installed PWA. */
export const isNativeApp = (): boolean => Capacitor.isNativePlatform();

/**
 * The public web address of the app. Links that other people open (join links)
 * must point here, not at the Android app's internal address.
 */
export const PUBLIC_APP_URL = 'https://umarzubair105.github.io/TaskApp/';

/** Base address for links shared with other people. */
export function shareBaseUrl(): string {
  if (isNativeApp()) return PUBLIC_APP_URL;
  return location.origin + location.pathname.replace(/index\.html$/, '');
}

/**
 * Save a file for the user.
 * Browser: a normal download. Android app: save to the app's cache and open the
 * share sheet, so it can be saved to Files/Drive or opened in another app.
 */
export async function saveFile(blob: Blob, fileName: string): Promise<void> {
  if (!isNativeApp()) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    return;
  }
  const uri = await writeToCache(blob, fileName);
  await Share.share({ title: fileName, files: [uri] });
}

/**
 * Share text, optionally with a file (e.g. the join-code picture).
 * Returns false when sharing isn't available, so the caller can copy instead.
 */
export async function shareContent(text: string, file?: { blob: Blob; name: string }): Promise<boolean> {
  if (isNativeApp()) {
    const files = file ? [await writeToCache(file.blob, file.name)] : undefined;
    await Share.share({ text, files });
    return true;
  }
  if (file) {
    const f = new File([file.blob], file.name, { type: file.blob.type });
    if (navigator.canShare?.({ files: [f] })) { await navigator.share({ files: [f], text }); return true; }
  }
  if (navigator.share) { await navigator.share({ text }); return true; }
  return false;
}

async function writeToCache(blob: Blob, fileName: string): Promise<string> {
  const safeName = fileName.replace(/[^\w.\- ]+/g, '_') || 'file';
  const { uri } = await Filesystem.writeFile({
    path: `share/${Date.now()}-${safeName}`,
    data: await blobToBase64(blob),
    directory: Directory.Cache,
    recursive: true,
  });
  return uri;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
