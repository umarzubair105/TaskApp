import { Injectable } from '@angular/core';

/**
 * Notifications.
 * - While the app is running (also in a background tab), new tasks and messages
 *   show a system notification through the service worker.
 * - Waking a closed app needs a push service (see README, "Push notifications").
 *   Notifications never contain the message text, only who sent something.
 */
@Injectable({ providedIn: 'root' })
export class NotifyService {
  get permission(): NotificationPermission | 'unsupported' {
    return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
  }

  async requestPermission(): Promise<boolean> {
    if (typeof Notification === 'undefined') return false;
    return (await Notification.requestPermission()) === 'granted';
  }

  async show(title: string, body: string, tag: string): Promise<void> {
    if (this.permission !== 'granted' || document.visibilityState === 'visible') return;
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification(title, { body, tag, icon: 'icons/icon-192x192.png' });
    else new Notification(title, { body, tag });
  }
}
