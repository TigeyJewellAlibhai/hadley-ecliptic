# Developing

```
cd app
npm install
npm start          # run the app
npm run demo       # run it with the demo mount connected
npm test           # pointing, alignment and firmware logic
npm run package:win
```

Firmware: `cd firmware && pio run` builds both boards, then `cd ../app && node scripts/copy-firmware.js` to bundle the new build with the app. After changing `mount_core` or `protocol`, also run `app/scripts/build-sim.sh` so the demo mount matches.

Host test for the motion code: `cd firmware && g++ -std=c++17 -Isrc test/test_core.cpp src/mount_core.cpp -o t && ./t`

`pio run -e emulator` and `-e emulator_s3` build versions without the radio for Espressif's QEMU.

### Protocol

Lines of text on USB serial (115200) or Bluetooth LE: `<id> <command> key=value ...`, answered with one line of JSON that has the same id. Commands: `hello auth status get set time model goto axis home jog track stop estop setpos motors ota sense reboot factory`.

Bluetooth uses the Nordic UART service layout. One computer can be connected at a time. A Bluetooth link is locked until the computer proves that it knows the mount's code: `hello` returns a nonce, and `auth proof=` takes the SHA-256 of `<nonce>:<code>`. The link itself is not encrypted.

### Cameras

`app/camera` runs in the main process. `ptpip.js` is the connection (PTP/IP, TCP port 15740), `canon-eos.js` drives Canon EOS cameras in their "Remote control (EOS Utility)" mode, `find.js` looks for them on the network, `gallery.js` keeps the pictures on this computer, and `index.js` does series and copies. To add a camera, write a driver with the same methods and give it a line in `CAMERAS`. Another EOS with that Wi-Fi mode may only need the line. `app/sim/camera.js` is the demo camera, which the tests use too.

`%APPDATA%\Hadley Ecliptic\camera.log` has what was said to the camera since the last time of connecting.

### The Android app

```
cd app && npm install && npm run android     # makes the pages, in android/app/src/main/assets/www
cd ../android && ./gradlew assembleDebug     # needs the Android SDK and Java 17 or newer
node ../app/scripts/try-android.mjs app/build/outputs/apk/debug/app-debug.apk    # tries it on a phone or emulator over adb
```

It shows the same pages as the Windows app. `app/android` has what is different: `native.js` and `bridge.js` provide `window.ecliptic`, `bluetooth.js` is the connection to the mount, and `shims` replaces the Node modules that the camera code uses, so `app/camera` and `app/sim` run unchanged. The Java in `android/app` has only what a page can't do: Bluetooth, sockets on the camera's Wi-Fi, files, sensors, and `KeepService`, which keeps everything going with the screen off.

`node app/scripts/build-android.js` also changes some words, such as "this computer", and stops if one of them is no longer there.

## Releases

GitHub Actions runs the tests and builds both firmwares, the demo mount, the Windows folder and the installer on every push, then installs, starts, updates and uninstalls the app on Windows. Publishing a release with a new tag, such as `v1.0.1`, adds the installer and the zip to it after about 15 minutes. `npm run installer` builds the installer from the Windows folder and needs [NSIS](https://nsis.sourceforge.io). The Android workflow builds the APK, tries it on two emulated phones and adds it to the release as well.

Android only installs an update that is signed with the same key as the version before. The key is not in the repository. The workflow takes it from two repository secrets: `ANDROID_KEYSTORE`, the keystore file in base64, and `ANDROID_KEYSTORE_PASSWORD`. Its alias is `hadley-ecliptic`. Without them the release gets no APK.

The version is in `app/package.json`, and that of the firmware in `firmware/src/protocol.h`.

The star catalogue and the info texts are rebuilt with `node scripts/build-catalog.js` and `node scripts/build-info.js`. How the pictures were made is in [app/scripts/pictures](../app/scripts/pictures/README.md).
