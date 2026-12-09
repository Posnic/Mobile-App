# Development and device builds

## Run

Requires Node.js 22+, npm and, for Android, a configured Android SDK and JDK.

```sh
npm ci
npm run build:web
node scripts/serve-preview.mjs
```

The browser preview uses IndexedDB and is for UX evaluation. Native builds use
SQLCipher SQLite with a key in the OS secure store. **Expo Go is not supported**
because its SQLite build does not provide this encryption setup.

```sh
npx expo prebuild --platform android
npm run android
```

iOS uses the same source but requires macOS/Xcode and device testing. Native
project directories are generated from app.json and are not committed.
Do not uninstall or clear storage on a device with unsynced sales.


## iPhone and iPad TestFlight builds

Dispatch **iOS TestFlight** on the intended release branch. Leave **Existing uploaded build number** empty for a new build. The macOS job tests native PIN derivation, speech clips and PDF reading on an iPhone simulator, then builds and signs the app. It checks the exported IPA and uploads it directly to App Store Connect.

The Apple app is `6818860892`, bundle `com.posnic.mobile`, team `VMG89YGXKR`. The assignment job waits for Apple to process the exact build and adds it to **Posnic POS Pilot**. It checks group membership and reports Apple's internal or external testing state. A group with a public invitation link requires a separate release decision. An existing tester can open TestFlight, select **Posnic POS** and confirm the displayed build number before testing.

If Apple is still processing when the job ends, or if assignment needs a retry, dispatch the same workflow with **Existing uploaded build number** set to the number from the successful archive. This skips signing and uploading. Address any Apple-reported compliance or beta review requirement in App Store Connect. A successful upload or assignment by itself does not confirm installation on a handset.

Required repository secrets: `IOS_CERT_P12` (base64), `IOS_CERT_PASSWORD`,
`IOS_APPSTORE_PROVISIONING_PROFILE` (base64, specifically for `com.posnic.mobile`),
`ASC_API_KEY_ID`, `ASC_API_ISSUER` and `ASC_API_KEY_P8`. Signing files stay outside
the repository; the temporary Mac keychain and API-key file are cleaned after use.
The workflow uses a unique numeric build number for each run/attempt. The separate
numeric `ios.version` must be updated when releasing a new iOS marketing version.

The iOS build uses the system print dialog and configured Till printing; the direct
Bluetooth Classic/USB ESC/POS adapter is Android-only. Validate local-network
permission, camera scanning, offline catalogue/sales, PIN and receipts on an iPhone
before treating an uploaded build as production-ready.

## Checks

```sh
npm run check
npm run format:check
npm run build:web
npx playwright install chromium
npm run test:e2e
```

Tests cover transaction failure/retry, money, tax, permissions, catalogue replacement,
receipt escaping, persisted checkout, offline cash, hidden codes, hold/resume and
language changes. Native storage, printer and terminal tests must run on devices.

See the [research and roadmap](MOBILE_POS_ROADMAP.md) for the approved direction.
See [Devices](DEVICES.md) for external scanning, printer setup and Till receipt status.
See [connection and PIN unlock](CONNECTION_AND_PIN.md) for Wi-Fi discovery,
remembered credentials, supported addresses and local PIN behavior.

Licensed under [AGPL-3.0-only](../LICENSE). Inherited language strings come from Posnic
POS under the same license.

