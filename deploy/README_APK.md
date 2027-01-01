# PingMesh — Pure Serverless APK (Zero Backend)

This app runs **100% client-side with zero backend server**:
- Accounts, encrypted password hashes, groups, and chat history persist in `localStorage`.
- Same-device multi-tab sync uses `BroadcastChannel`.
- Cross-device sync uses free public **Gun.js P2P relay nodes** (configurable inside **Settings → P2P & APK**).
- GitHub Actions (`.github/workflows/build-apk.yml`) automatically builds `PingMesh.apk` whenever you push to `main` or `master`.

## Download your APK
1. Push to GitHub (`main` / `master`).
2. Go to **GitHub → Actions → Build Android APK** (wait for the latest green checkmark).
3. Under **Artifacts**, download **PingMesh-Android-APK** (`PingMesh.apk`).
4. Install it on Android (uninstall any older test APK first).
