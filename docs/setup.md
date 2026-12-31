# Setting up the mount

## First connection

1. **Setup, step 1**: plug the ESP32 into USB, motor power off, and press Flash over USB. This replaces whatever is on the board. For an ESP32-S3-Nano, first join its B1 and GND pins, press RST and take the wire off, which Waveshare calls download mode.
2. **Setup, step 2**: unplug the cable, power the mount and press Connect. The app learned the mount's Bluetooth code over USB, and there is nothing to pair in Windows.
3. **Setup, steps 3 to 7**: location (Windows can fill it in), mount type, motor directions, motor steps.
4. **Position**, on the Align page: stand and tilt the mount, then set home. See below.
5. **Align**: centre two or three stars or planets, picked on the map or from the list.

If flashing from the app fails, use PlatformIO: `cd firmware`, then `pio run -t upload`. Close the app first, because only one program can use the USB port.

## Tilting an equatorial mount

Axis 1 has to point at the celestial pole: true north, very close to Polaris, or true south in the southern hemisphere. That gives two angles, and which one you measure depends on where you put the level:

- Along axis 1: your latitude above level. At 40° north that is 40°.
- Flat on the plate the mount is bolted to, if axis 1 comes straight out of it: 90° minus your latitude from level. At 40° north that is 50°.

Within a few degrees is fine, because the star alignment measures and corrects the rest. A tripod tilted this far tips over more easily, so put one leg under the side it leans toward and check the balance before letting go.

## Centring the first star with the tripod

After the start position is set, the first star is often a few degrees off, because the mount stands slightly wrong. On an equatorial mount, moving the tripod is then quicker than the buttons, and it corrects what is really wrong.

1. Take the Barlow out. On the **Align** tab, slew to a bright star in the shaded parts of the map: toward the south or north, 30 to 60° up. In the east or west, tilting the tripod north or south barely moves a star, and overhead turning it barely does.
2. Turn and tilt the tripod until the star is close to the middle. Hold the scope meanwhile, because a tilted tripod tips over easily.
3. Lock the tripod, finish with the buttons and press **It is centred**.
4. Do not move the tripod after that. Centre the second and third star with the buttons only. If the tripod gets bumped, remove the stars on the Alignments tab and start again.

Do not skip the second star. With one star everything can look right while axis 1 still points the wrong way, because a start position that is slightly off looks the same as a tripod that is. If the first star is more than about 5° off, check the tilt, true north and the start position before moving the tripod.

## Hardware defaults

The motor steps and the ESP32 pins are those of the mount that this was made for. All of them can be changed on the Settings page. The Setup page works the steps out for each axis from the motor, microsteps and gears, or corrects them from a measured turn, for one axis or both.

| Signal | ESP32-WROOM | ESP32-S3-Nano |
|---|---|---|
| Axis 1 (right ascension) step | GPIO 4 | D4 (GPIO 7) |
| Axis 1 direction | GPIO 16 | D5 (GPIO 8) |
| Axis 1 enable | GPIO 17 | D6 (GPIO 9) |
| Axis 2 (declination) step | GPIO 25 | A3 (GPIO 4) |
| Axis 2 direction | GPIO 26 | A4 (GPIO 11) |
| Axis 2 enable | GPIO 27 | A5 (GPIO 12) |

The S3-Nano's D and A numbers are those of the Arduino Nano ESP32, which Waveshare says its board is compatible with. Both axes start at 1555.6 steps per degree.

Enable is active low. 1555.6 steps per degree means 200-step motors, 16 microsteps and a 175:1 gearbox. Settings that are already saved on a mount are kept when its firmware is updated.

The Setup page can set the drivers and pins together with flashing. The Settings page, under Motor drivers, changes them later. Both have presets for common drivers and wirings, the pins by the names on the board, and the signal options: enable wires and level, step polarity, pulse length, the wait after a direction change and the wait after switching on. At first, a step is a 25 µs high pulse at least 25 µs after a direction change. TB6600 modules set microstepping with switches on the case, so the switches and the steps per degree must agree. Their inputs are designed for 5 V. Both boards give 3.3 V, which often works but is worth checking if steps go missing.

## Tilt sensor and compass (optional)

An accelerometer and a magnetometer in the casing between the two axes, turning with axis 1, can do most of the setup. Both share two wires:

| Signal | ESP32-WROOM | ESP32-S3-Nano |
|---|---|---|
| SDA | GPIO 21 | D8 (GPIO 17) |
| SCL | GPIO 22 | D9 (GPIO 18) |

Power them from 3.3 V and GND, not 5 V, because some boards pull SDA and SCL up to their supply. The S3-Nano's usual I2C pins, A4 and A5, already drive axis 2 here. Fix the boards firmly, square to the casing, with the compass as far from the motors as it will go.

Supported tilt sensors: MPU6050 and MPU6500, ADXL345, LIS3DH, BMI160. Compasses: HMC5883L, QMC5883L and QMC5883P (all three are sold as GY-271), LIS3MDL. There is nothing to choose: the mount finds what is fitted when it starts, and the Position tab on the Align page shows it. If a motor uses the SDA or SCL pin, the mount leaves the pins alone and does not look. Both pins can be changed on the Settings page. The gyro in an MPU6050 is not used.

The Align page, under Position, then shows live readings and four steps:

1. **Calibrate the sensors**, once. Turn the whole mount round once, then tip it 30° or more forward and back, holding it still for a second each time. The picture shows what is still missing. Axis 1 then turns 30° and back by itself, which shows how the boards sit. The app says when the result is not sure enough.
2. **Turn axis 1 upright.** With the tripod in place, the motor turns axis 1 until the tube is straight on top of it. First bring everything within 45° of its final position: from further away the sensors take the wrong side for the top, and axis 1 turns the wrong way.
3. **Point the mount.** Live pictures show the height of axis 1 against your latitude, how far it points from true north or south, and its roll.
4. **Set home.** Move axis 2 with the buttons until the tube runs along axis 1. The sensors cannot see axis 2. The button turns axis 1 upright once more if needed, then saves this as home.

After that, centre two or three stars as usual. In simulation the height comes out good to about 1° and the direction to a few degrees, which has not been checked with real sensors yet. **Correct the sensors** on the Alignments tab takes out what error is left. Steel nearby, such as a car, bends the compass, and the app warns when the field looks wrong. The compass is only read while the motors are off. The Diagnostics page says how far it can be trusted. This needs firmware 0.5.0. The demo mount has sliders to try all this without hardware.
