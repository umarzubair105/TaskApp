import { Injectable, inject } from '@angular/core';
import { AlertController, ToastController } from '@ionic/angular';

/** Small helpers for toasts, confirmations and error messages. */
@Injectable({ providedIn: 'root' })
export class UiService {
  private toasts = inject(ToastController);
  private alerts = inject(AlertController);

  async toast(message: string, color: 'success' | 'danger' | 'medium' = 'medium') {
    const t = await this.toasts.create({ message, duration: 2500, color, position: 'bottom' });
    await t.present();
  }

  async error(e: unknown) {
    await this.toast(e instanceof Error ? e.message : String(e), 'danger');
  }

  async confirm(header: string, message: string, okText = 'OK', destructive = false): Promise<boolean> {
    const a = await this.alerts.create({
      header, message,
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: okText, role: destructive ? 'destructive' : 'confirm' },
      ],
    });
    await a.present();
    const { role } = await a.onDidDismiss();
    return role === 'confirm' || role === 'destructive';
  }

  async prompt(header: string, placeholder: string, value = ''): Promise<string | null> {
    const a = await this.alerts.create({
      header,
      inputs: [{ name: 'v', type: 'text', placeholder, value }],
      buttons: [{ text: 'Cancel', role: 'cancel' }, { text: 'OK', role: 'confirm' }],
    });
    await a.present();
    const { role, data } = await a.onDidDismiss();
    const v = (data?.values?.v ?? '').trim();
    return role === 'confirm' && v ? v : null;
  }

  /** Run an action and show any error as a toast. */
  async run<T>(fn: () => Promise<T>, success?: string): Promise<T | undefined> {
    try {
      const r = await fn();
      if (success) await this.toast(success, 'success');
      return r;
    } catch (e) {
      await this.error(e);
      return undefined;
    }
  }
}
