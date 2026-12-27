import { Injectable, inject } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';
import { ToastController } from '@ionic/angular';

const RELOAD_GUARD = 'app.reloadedForUpdateAt';

/**
 * Keeps every device on the newest version of the web app.
 *
 * Installed apps on phones are mostly resumed from the background, not restarted,
 * so without this they can run an old version (with old bugs) for days.
 *  - Checks for a new version on start, when the app comes back to the screen, and every 30 minutes.
 *  - When a new version is downloaded, reloads into it. Nothing is lost: all data is saved
 *    on the device and unsent changes wait in the outbox.
 *  - If an old copy asks for a file that no longer exists on the server (after a deploy),
 *    reloads instead of getting stuck.
 */
@Injectable({ providedIn: 'root' })
export class AppUpdateService {
  private sw = inject(SwUpdate);
  private toasts = inject(ToastController);
  private started = false;

  /** Short id of the running version (from the build's file name), shown in Settings. */
  static version(): string {
    const src = [...document.scripts].map(s => s.src).find(s => /main-[\w-]+\.js/.test(s)) ?? '';
    return src.match(/main-([\w-]+)\.js/)?.[1] ?? 'dev';
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    window.addEventListener('unhandledrejection', e => this.onLoadError(e.reason));
    window.addEventListener('error', e => this.onLoadError(e.error ?? e.message));

    if (!this.sw.isEnabled) return;   // development, or the Android app (files are on the phone)
    this.sw.versionUpdates.subscribe(ev => {
      if (ev.type === 'VERSION_READY') this.reloadIntoNewVersion();
    });
    this.sw.unrecoverable.subscribe(() => this.reload());
    const check = () => this.sw.checkForUpdate().catch(() => false);
    check();
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
    setInterval(check, 30 * 60_000);
  }

  /** "Failed to fetch dynamically imported module" & co.: the running copy is out of date. */
  isStaleCopyError(err: unknown): boolean {
    const msg = String((err as Error)?.message ?? err ?? '');
    return /dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk .* failed/i.test(msg);
  }

  onLoadError(err: unknown): void {
    if (this.isStaleCopyError(err)) this.reload();
  }

  private async reloadIntoNewVersion() {
    if (document.visibilityState === 'hidden') { await this.activateAndReload(); return; }
    const t = await this.toasts.create({ message: 'Updating to the latest version…', duration: 1500, position: 'top' });
    await t.present();
    setTimeout(() => this.activateAndReload(), 1200);
  }

  private async activateAndReload() {
    try { await this.sw.activateUpdate(); } catch { /* reload anyway */ }
    this.reload();
  }

  /** Reload, but never more than once every 30 seconds (prevents a reload loop if the server is broken). */
  private reload() {
    let last = 0;
    try { last = Number(sessionStorage.getItem(RELOAD_GUARD) ?? 0); } catch { /* storage unavailable */ }
    if (Date.now() - last < 30_000) return;
    try { sessionStorage.setItem(RELOAD_GUARD, String(Date.now())); } catch { /* storage unavailable */ }
    location.reload();
  }
}
