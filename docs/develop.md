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

## Releases

GitHub Actions runs the tests and builds both firmwares, the demo mount, the Windows folder and the installer on every push, then installs, starts, updates and uninstalls the app on Windows. Publishing a release with a new tag, such as `v1.0.1`, adds the installer and the zip to it after about 15 minutes. `npm run installer` builds the installer from the Windows folder and needs [NSIS](https://nsis.sourceforge.io). The version is in `app/package.json`, and that of the firmware in `firmware/src/protocol.h`.

The star catalogue and the info texts are rebuilt with `node scripts/build-catalog.js` and `node scripts/build-info.js`. How the pictures were made is in [app/scripts/pictures](../app/scripts/pictures/README.md).
