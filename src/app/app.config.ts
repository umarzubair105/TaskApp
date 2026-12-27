import { ApplicationConfig, inject, isDevMode, provideBrowserGlobalErrorListeners, provideZoneChangeDetection } from '@angular/core';
import { RouteReuseStrategy, provideRouter, withComponentInputBinding, withHashLocation, withNavigationErrorHandler } from '@angular/router';
import { provideServiceWorker } from '@angular/service-worker';
import { IonicRouteStrategy, provideIonicAngular } from '@ionic/angular';
import { routes } from './app.routes';
import { isNativeApp } from './core/platform';
import { AppUpdateService } from './core/app-update.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZoneChangeDetection({ eventCoalescing: true }),
    { provide: RouteReuseStrategy, useClass: IonicRouteStrategy },
    provideIonicAngular({}),
    // Hash URLs (#/rooms) work on any static host without server rewrite rules.
    provideRouter(routes, withHashLocation(), withComponentInputBinding(),
      // a screen's code can't be loaded: this is an out-of-date copy, so reload into the new version
      withNavigationErrorHandler(e => inject(AppUpdateService).onLoadError(e.error))),
    provideServiceWorker('ngsw-worker.js', {
      // offline cache for the web version only; the Android app already has its files on the phone
      enabled: !isDevMode() && !isNativeApp(),
      registrationStrategy: 'registerWhenStable:5000',
    }),
  ],
};
