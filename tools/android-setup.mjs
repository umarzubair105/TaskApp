// Makes sure the Android project has the permissions the app needs.
// Safe to run any number of times; run automatically by `npm run android:add` and `npm run android:sync`.
//   CAMERA                 – scanning join codes
//   RECORD_AUDIO           – voice messages
//   MODIFY_AUDIO_SETTINGS  – voice messages
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const manifestPath = 'android/app/src/main/AndroidManifest.xml';
const permissions = [
  'android.permission.INTERNET',
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
];

if (!existsSync(manifestPath)) {
  console.error(`${manifestPath} not found. Run "npm run android:add" first.`);
  process.exit(1);
}

let xml = readFileSync(manifestPath, 'utf8');
const missing = permissions.filter(p => !xml.includes(`"${p}"`));
if (missing.length) {
  const lines = missing.map(p => `    <uses-permission android:name="${p}" />`).join('\n');
  xml = xml.replace('</manifest>', `${lines}\n</manifest>`);
  writeFileSync(manifestPath, xml);
  console.log(`Added permissions: ${missing.join(', ')}`);
} else {
  console.log('Android permissions are already in place.');
}
