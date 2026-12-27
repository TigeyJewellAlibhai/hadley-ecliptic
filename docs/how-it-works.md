# How it works

The firmware holds one rotation between the turning Earth and the mount, plus a zero offset for axis 2. The app works these out from the stars you centre. A mount that is not quite level or polar aligned still points and tracks correctly, and the app reconnects by itself if Bluetooth drops. If nobody is connected for a while, the mount stops: after 30 seconds while tracking, 5 seconds during a goto. On the Settings page it can be told to carry on instead. The mount's angles come from counting motor steps, so after a power cut it needs its start position again, or one star if the feet have not moved.

The app sets the mount's clock from the computer. The location comes from the Windows location service if you allow it, or can be typed in, and stays on the computer.

The Sky page starts in **Real sky**: what you would see from your location right now, with solid ground, twilight and dimmer stars near the horizon. The tree line is made up and at most 1° tall. **Chart** shows every star at full strength, also those below the horizon. N, E, S, W and Up turn the view. Drag to look around, and use the wheel or two fingers to zoom. **Show** hides or shows each kind of object. The app fits a laptop and a tablet, upright or on its side.

Click a star, planet, galaxy, satellite or meteor shower, or its name under **Find**, and the **Info** tab on the right shows its numbers, a short text and a picture. All of that ships with the app and needs no internet: texts for the planets, Messier objects, well-known stars and meteor showers, about 350 pictures, and for every other object a text worked out from the catalogues. Stars are drawn next to the Sun at the same scale, with a size estimated from their type, brightness and distance. With internet there is also a photo of that spot from the Digitized Sky Survey, which is kept for later. Drag the left edge of the panel to make it wider, double-click it for the normal width. **Events** lists what is coming up at your location: meteor showers, eclipses, the Moon, planets at their best, close pairs and passes of the space stations. A shower's ring on the map is where its meteors seem to come from.

**Satellites**: the space stations and about 150 bright ones. Their orbits come from CelesTrak at most twice a day, and stay good for a few days without internet. Bright marks are in sunlight, dim ones are in the Earth's shadow.

**The Sun**: from just before sunrise to just after sunset, the app stays 25° away from the Sun. It checks the whole way of a goto, of Return home and of a satellite pass, and goes around the Sun when the direct way is too close. Moving by hand and tracking stop there. If the Sun comes to a telescope that stands still, the app warns. Sliding over **Sun filter** at the top turns all of this off, lets you go to the Sun, and shows a warning for as long as it is on. It is off again each time the app starts. The app only knows where the tube points once home is set, and it must be connected.

**Past 90°**: the telescope can only hit the mount when axis 1 is more than 90° from home. The app asks before a slew or satellite pass that goes there, and warns when tracking or moving by hand does. A move by hand is stopped at that point and can be continued. This needs the app to be connected. The travel limits on the Setup page are kept by the mount itself.

**Following a satellite** is an experiment. The app works out the next pass, says how fast the mount must turn and whether a travel limit cuts it short, drives to where the pass begins and then follows it. Earlier, Later, Left and Right correct the aim meanwhile. If the app or the link fails, the mount stops within about 3 seconds, whatever is chosen under "If the connection is lost". It refuses passes that come within 25° of the Sun by day, and ways there that do. That is off while the sun filter is on. It needs firmware 0.3.0.

With "Use the internet" off, under Show, the app contacts nobody.

The **Align** page has three tabs. **Position** shows how to stand the mount. **Align** has a map: click a star, planet or other object, slew to it, centre it and confirm. Do it again to add another. **Alignments** lists each one with its error. From there you can go back to it, centre it again, correct which object it was, or remove it. The hand controller there can also turn axis 1 and axis 2 directly.

**The hand controller** has two sets of arrows. **N / S / W / E** follow the sky, and on an equatorial mount each uses one motor. **Up / down / left / right** go the way you see it from the ground and on the map, so they mostly use both motors, in a mix that the app works out again four times a second. For that the app must know where the telescope points, so confirm the start position first. Close to the pole, where the start position is, axis 1 has to turn a long way for some directions, so those begin slowly. The Sun, the travel limits and STOP work the same with both. The arrow keys do what the arrows on the screen say.

**Start tracking**, under the hand controller, follows whatever the scope points at, with no goto needed. Moving by hand while it tracks carries on from the new spot. A goto turns tracking on by itself.

**Return home**, under the hand controller, drives the scope back to its start position and stops there. The alignment is kept.

**Camera setup** connects a Canon EOS 250D over Wi-Fi, in the mode that Canon made for its own EOS Utility. **Camera**, a tab on the Sky page, takes single pictures and series. The interval counts from the start of one picture to the start of the next, and when a picture takes longer, the next one follows at once. With the shutter speed on Bulb, the app times the exposure itself. Pictures are saved on the camera's card and, unless you turn that off, on the computer too. STOP is for the mount only and does not end a series.

**Live view** shows what the camera sees. On the Camera tab it is large, with the picture you just took small below it, and a click on the small one swaps them. On the other tabs and the Align page it lies over the map. Click a star to zoom in on it. It is a few small pictures a second, so faint objects do not show. It pauses while a picture is taken, is off during a series, and ends after two minutes on another page, because it uses the battery.

**Gallery** shows the pictures on the computer, by day. They are ordinary files in `Pictures\Hadley Ecliptic`, with a folder for each day, and Camera setup and the Gallery can change the folder. Click a picture to see it large, and click again to see it at full size. RAW files are shown by the picture that the camera puts inside them. When the mount knows its position, each picture gets a label: the object the telescope was sent to or is on, within 0.7°, or "near" the closest bright one within 3°. The label is part of the file name. You can change it in the Gallery, which leaves the file name as it is. Labels and exposures are in `gallery.json` in the same folder.

**Bluetooth** leaves room for a mouse or keyboard on the same computer. The mount talks to the computer about 20 times a second, and faster only while it is being updated.

**Battery**: the motors use most of the power, also when they hold still. Setup, step 8, can rest them after the mount has stood still for a while. They stay on while tracking or slewing, and the position is kept, because the gearbox cannot be turned from the outside.

There are no limit switches. Soft limits, set on the Setup page, step 9, stop each axis, but they are only as good as the start position. Keep a hand near the power switch for the first slews.
