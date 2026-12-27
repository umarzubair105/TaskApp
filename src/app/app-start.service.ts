import { Injectable, inject } from '@angular/core';
import { ConfigService } from './core/config.service';
import { IdentityService } from './core/identity.service';
import { SyncService } from './core/sync.service';
import { TaskService } from './core/task.service';
import { AppUpdateService } from './core/app-update.service';

/** Loads settings and identity once, then starts sync. Route guards wait for it. */
@Injectable({ providedIn: 'root' })
export class AppStartService {
  private identity = inject(IdentityService);
  private config = inject(ConfigService);
  private sync = inject(SyncService);
  private tasks = inject(TaskService);
  private updates = inject(AppUpdateService);
  private booting?: Promise<void>;
  /** Opening the only room happens once per app start, so "All rooms" and back still work. */
  autoOpenDone = false;

  boot(): Promise<void> {
    this.booting ??= (async () => {
      this.updates.start();   // keep this device on the newest version
      // ask the browser not to clear our storage (keys live here)
      await navigator.storage?.persist?.().catch(() => false);
      await this.config.init();
      await this.identity.init();
      if (this.identity.hasIdentity()) await this.startSync();
    })();
    return this.booting;
  }

  async startSync(): Promise<void> {
    await this.sync.start();
    this.tasks.autoCleanup().catch(() => undefined);
  }
}
