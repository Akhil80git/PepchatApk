# PingMesh — Auto GitHub Actions APK Build

This repo includes `.github/workflows/build-apk.yml` so pushing to GitHub **automatically builds an Android APK** for ₹0.

## How to download your APK after pushing to GitHub
1. Push this code to your GitHub repo (`main` or `master` branch).
2. Open your repo on GitHub → click the **Actions** tab.
3. Click the running/completed **Build Android APK** workflow.
4. Scroll to **Artifacts** → click **PingMesh-Android-APK** to download `PingMesh.apk`.
5. Share `PingMesh.apk` with anyone to install on Android!

## Optional: Connect your APK to a free live server
1. Deploy this repo on **Render / Railway / Koyeb** free tier (`npm run build && NODE_ENV=production npm start`).
2. Copy the live URL (e.g. `https://your-pingmesh.onrender.com`).
3. On GitHub → **Settings → Secrets and variables → Actions → Variables** → add:
   - Name: `RELAY_URL`
   - Value: `https://your-pingmesh.onrender.com`
4. Re-run the **Build Android APK** workflow (or push a new commit). Your APK will connect to your live server automatically!
