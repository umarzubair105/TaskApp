import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Capacitor wraps the same web build (dist/taskapp/browser) into the Android app.
 * See README, "Android app".
 */
const config: CapacitorConfig = {
  appId: 'com.umarzubair.familytasks',
  appName: 'Family Tasks',
  webDir: 'dist/taskapp/browser',
  plugins: {
    // Draw edge-to-edge and let Ionic keep content clear of the status and navigation bars.
    SystemBars: {
      insetsHandling: 'native',
      initialViewportFitValueHint: 'cover',
    },
  },
};

export default config;
