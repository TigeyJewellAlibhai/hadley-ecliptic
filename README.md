<img src="app/assets/icon-256.png" width="110" alt="">

# Hadley Ecliptic

Firmware and software for Windows and Android that turn a [Hadley telescope](https://www.printables.com/model/224383-astronomical-telescope-hadley-an-easy-assembly-hig) on a motorised equatorial mount into a goto telescope. Pick something on the sky map, press Go, and the mount finds it and follows it. The laptop or phone talks to the mount over Bluetooth, and the Windows app also flashes the electronics.

![The Sky page, with the telescope on the Andromeda Galaxy](docs/images/sky.png)

**[Download the latest version](../../releases/latest)**: open `Hadley-Ecliptic-setup.exe`, which installs the app with a Start menu entry and an uninstaller. It needs no administrator. If you would rather not install anything, unpack `Hadley-Ecliptic-windows.zip` and open `Hadley Ecliptic.exe` in it. Both use the same settings.

Windows may warn about an unknown publisher, because the program is not signed: choose More info, then Run anyway. To update, close the app and run the new installer. Settings and alignments are kept, also when you uninstall. They are in `%APPDATA%\Hadley Ecliptic`.

**On Android** 8 or newer, open `Hadley-Ecliptic.apk` from the same page on the phone and allow the browser to install apps. See [the Android app](docs/android.md).

No telescope yet? Press Connect, then "Try the demo mount".

## Features

- **Sky map** as it looks from where you are, or as a chart: 5,000 stars, 600 deep-sky objects, planets, satellites and meteor showers. A slider shows the sky up to 12 hours ahead.
- **Goto and tracking**, with pointing corrected from two or three stars that you centre. The mount does not have to be levelled or polar aligned exactly.
- **Moving by hand** north, south, west and east along the sky, or up, down, left and right as you see it.
- **Information on everything you click**: numbers, a short text and a picture. It works without internet.
- **Coming events** where you are: meteor showers, eclipses, close pairs, passes of the space stations.
- **Setup help**: flashing over USB, updates over Bluetooth, motor and pin settings, and pictures that show how to stand and tilt the mount.
- **Tilt sensor and compass** (optional) that show live how far the mount has to be raised or turned.
- **Keeps away from the Sun**, on the way as well as at the end, until you slide over "Sun filter".
- **Stops by itself** when the connection is lost, and warns before the tube could touch the mount.
- **Camera control over Wi-Fi**: single pictures and series at intervals from the Sky page, with shutter speed, ISO, picture quality and Bulb exposures of up to an hour. Presets for bright and faint stars, and your own. A large live view, with 5× and 10× zoom, helps with framing and focusing. Made for the Canon EOS 250D.
- **Gallery**: pictures are saved on the computer, in a folder of your choice, and labelled with the star or object that the telescope is on.
- **On a phone, the sky follows where you point it**, like a window. An arrow leads to the object you chose.
- **Night mode** in red, and layouts for laptops, tablets and phones.
- **Following satellites**, as an experiment.

| Aligning on a star | Placing the mount |
|---|---|
| ![Centring a star](docs/images/align.png) | ![Live height and direction](docs/images/position.png) |
| **With the sun filter on** | **Setting up** |
| ![The Sun, with the warning bar](docs/images/sun-filter.png) | ![The Setup page](docs/images/setup.png) |

![The Camera tab on the Sky page](docs/images/camera.png)

The screenshots show the demo mount and the demo camera.

## What you need

- A Windows 10 or 11 computer with Bluetooth. After the first setup, an Android phone will do.
- An ESP32-S3-Nano from Waveshare, or an ESP32-WROOM board.
- An equatorial mount with two stepper motors and step/direction drivers, such as the TB6600. The defaults are for a 175:1 gearbox, 200-step motors and 16 microsteps. All of this can be changed in the app.
- Optional: a Canon EOS 250D (Rebel SL3, 200D II), to take pictures from the app. The Camera setup page shows how to connect it.
- Optional: an MPU6050 tilt sensor and a GY-271 compass. Others work too.

It was made for one harmonic-drive mount. Others should work with their own settings, but nobody has tried one yet.

## Safety

- **The Sun**: a telescope pointed at the Sun blinds at once and can start a fire. The app keeps 25° away from it, but only while it is connected and home is set correctly. Never rely on that alone: cover the tube and the finder by day. Slide over "Sun filter" only with a proper solar filter over the whole front of the tube.
- **There are no limit switches.** The mount counts motor steps from its home position. If home is wrong, so are the travel limits and the warnings.
- **Past 90°** from home on axis 1, the telescope can hit the mount. The app warns, but does not stop a goto that you allow.
- **First moves**: keep a hand on the power switch, and nothing in the way.

## More

- [Setting up the mount](docs/setup.md): wiring, pins, tilting, sensors
- [How it works](docs/how-it-works.md): pointing, connection, each page of the app
- [The Android app](docs/android.md): what is different on a phone
- [Developing](docs/develop.md): building it, tests, the protocol

## License and credits

The code is under the [MIT license](LICENSE). The star data and the pictures keep their own licences: `app/data/catalog.json` and `app/data/info.json` are CC BY-SA 4.0, and [credits.json](app/data/pictures/credits.json) names the author and licence of each picture. [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt) has the licence texts. The logo in the app opens the same credits.

Stars and constellation figures: [d3-celestial](https://github.com/ofrohn/d3-celestial) by Olaf Frohn, BSD 3-Clause. Deep-sky objects: [OpenNGC](https://github.com/mattiaverga/OpenNGC) by Mattia Verga, CC-BY-SA-4.0. Planet positions: [astronomy-engine](https://github.com/cosinekitty/astronomy). Satellite orbits: [CelesTrak](https://celestrak.org), worked out with [satellite.js](https://github.com/shashwatak/satellite-js), MIT. Star facts: [HYG database](https://github.com/astronexus/HYG-Database) 4.1 by David Nash, CC-BY-SA-4.0. Pictures: each has its author and licence below it and in [credits.json](app/data/pictures/credits.json); most come with [Stellarium](https://github.com/Stellarium/stellarium), others were made from the public [Pan-STARRS1](https://outerspace.stsci.edu/display/PANSTARRS) survey. They keep their own licences. Photos fetched while online: Digitized Sky Survey through [hips2fits](https://alasky.cds.unistra.fr/hips-image-services/hips2fits), a service provided by CDS. Meteor showers: International Meteor Organization, American Meteor Society and RASC. Compass declination: [geomagnetism](https://github.com/naturalatlas/geomagnetism), Apache-2.0, with the World Magnetic Model 2025. USB flashing: [esptool-js](https://github.com/espressif/esptool-js).
