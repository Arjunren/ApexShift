# Apex Shift

Apex Shift 0.1.1 is the first Android race milestone. It includes the Sable R4 hot hatch, the Vela S2 lightweight coupe, and Meridian Circuit. Both cars are available immediately. The roster and circuit expansion is gated on physical-phone driving and a complete race over physical local Wi-Fi.

## Install

Use `build/ApexShift-0.1.1.apk` on an Android 11 or newer device with an updated Android System WebView and OpenGL ES 2.0 support. For USB installation, enable Developer options and USB debugging, accept the device prompt, then run the commands below. The APK contains the game and all its assets. Local rooms work without accounts or internet access.

```powershell
adb devices -l
adb install -r .\build\ApexShift-0.1.1.apk
adb shell am start -n com.meridian.apexshift/.GameActivity
```

If multiple devices are attached, pass `-s SERIAL` to ADB. The APK uses a project test key. Android requires the same signing key for updates that retain saved settings and ghosts.

## Rebuild

On Windows, install JDK 17 and use the Android SDK Manager to install Android platform 35, Android SDK Build Tools 35.0.0, and Android SDK Platform-Tools. Point `JAVA_HOME` and `ANDROID_HOME` at their installation directories. Run the following in the project folder. The SDK-only build verifies the APK signature and needs no Gradle dependency download. [Android SDK command-line tools](https://developer.android.com/tools)

```powershell
sdkmanager "platforms;android-35" "build-tools;35.0.0" "platform-tools"
.\build-android.ps1
```

Use `-Sdk` and `-Jdk` to give the script explicit installation paths. The script creates a local test signing key at `build/apex-test.jks` on its first run. Keep the key if you need to install later builds over this one. Use `-DebugWebView` to produce a separate QA APK for Chrome DevTools and the emulator test script.

## Play

- Choose a car and paint in the garage. Drag the display or tap the rotate button to inspect the car.
- Use the left steering buttons and the three right pedals. Ease off the accelerator, tap and hold **Drift** as you turn in, then release the handbrake and countersteer while adding throttle. Use **↺** to reposition at the last valid checkpoint.
- Quick Race supports one to five AI opponents and three difficulty settings. Time Trial saves the fastest completed lap and its ghost separately for each car. Drift Attack accumulates points from speed and slip angle, with a multiplier for linked checkpoint sectors.
- Select any integer lap count from one to six. The start line arms lap timing. The remaining checkpoints must be crossed in order and in the racing direction before another start-line crossing counts a lap.
- Settings include touch or tilt steering, sensitivity, steering assist, graphics, smoke, sound, vibration and an FPS display. To calibrate tilt, hold the phone in the position you want to use while driving, then tap **Calibrate**.
- Gamepad controls use the left stick or D-pad, right trigger or A for gas, left trigger or B for brake, X for drift, Y for reset, and Start for the race menu. Keyboard controls use WASD or the arrow keys, Space for drift, R for reset, and Escape for the race menu.

## Local races

1. Connect the devices to the same Wi-Fi network. On the host, enter a driver name and tap **Local Wi-Fi → Create Room**.
2. On each guest, tap **Find Rooms** and select the host, or enter the host’s displayed IPv4 address and tap **Join Room**. The game uses UDP 46239 for discovery and TCP 46238 for race traffic. If discovery fails, try the displayed IP. If a guest still cannot connect, check whether the access point isolates Wi-Fi clients.
3. Select cars and paint through **Garage**, then return to **Local Wi-Fi**. Duplicate cars are allowed. Set laps and bot slots on the host. The room supports six total drivers. Everyone marks themselves ready before the host starts the race.
4. The host runs physics, checkpoints and finish order. Guests send control inputs and render interpolated host snapshots. If a guest disconnects before finishing, the host marks that driver DNF. A guest who loses the host returns to the join screen.
5. Select **Rematch** from results. The host reopens the room with car picks and race settings retained. Drivers ready up again.

## Test

Run the deterministic race and room tests with Node.js 22 or newer.

```powershell
node --test tests/race.test.cjs
```

For basic Android testing, create a hardware-accelerated Android 14 or newer virtual phone in Device Manager. A 960 × 540 landscape display is sufficient for reproducing the basic emulator checks. Boot the virtual device completely before installing. Use ADB to install the APK and exercise the garage, Quick Race, Time Trial and Drift Attack.

For automated WebView tests, install the QA APK, launch it, and forward its DevTools socket. Start on the garage screen for the touch test. Drivers in automated completion tests are steered by a test harness.

```powershell
.\build-android.ps1 -DebugWebView
adb -s emulator-5554 install -r .\build\ApexShift-0.1.1-qa.apk
adb -s emulator-5554 shell am start -n com.meridian.apexshift/.GameActivity
$gamePid = (adb -s emulator-5554 shell pidof com.meridian.apexshift).Trim()
adb -s emulator-5554 forward tcp:19301 "localabstract:webview_devtools_remote_$gamePid"
node tests/emulator-qa.cjs touch 19301
node tests/emulator-qa.cjs solo 19301
```

Use `bench` in place of `solo` to repeat the two six-car profiles by themselves.

With a second emulator, repeat the QA installation and socket forwarding on a second port. The two-client test tries room discovery and falls back to the supplied address. Emulator builds with isolated virtual networks can use ADB port forwarding and reverse forwarding to exercise TCP across the two app instances.

```powershell
node tests/emulator-qa.cjs room 19301 19302 HOST_IPV4
```

On physical phones, first run a two-car Quick Race and try throttle, brake and handbrake combinations, tilt calibration, a controller if available, and reset after a missed checkpoint. Then host a room on one phone and join from a second on the same Wi-Fi network. Use a Wi-Fi network without internet access to verify offline play. Run a complete race with both discovery and manual IP as separate joins, compare the finish order and displayed times, and try a rematch. Disconnect a guest in a separate race to check DNF handling.

For performance, record the phone model, Android and WebView versions, graphics preset, and speed of the display mode. Profile a complete race with six cars, then repeat with smoke set to Full and several cars visible during slides. Compare sustained frame delivery to the 30 FPS Battery and 60 FPS Balanced and High targets. Record APK bytes and Android’s reported installed app size separately. Expand asset detail, the roster and the track list after the physical-device checks pass.

## Verification results

### Cars, laps and checkpoints

Both cars were available in the Android garage. The emulator test selected the Vela S2, chose paint, rotated the display and checked the six lap options. Six simulation tests passed, covering both cars finishing at each exact lap count from 1 through 6, checkpoint order and direction, wrong-way detection, checkpoint resets, scored slides and recovery in both cars, disconnected drivers and interpolation.

### Android controls

The Android 14 emulator rendered the garage and race. Synthetic multitouch exercised throttle, steering, the handbrake and checkpoint reset in both builds. The revised build also passed the race-menu regression check after leaving and reopening a race. A 0.1.0 Time Trial run saved a ghost that rendered on the following run. Physical touch feel, tilt, controller mapping and vibration still require a phone.

### Local multiplayer

Two Android 14 x86_64 emulators running 0.1.1 discovered the room over emulated Wi-Fi, raced, displayed identical finish orders and times, then rematched. The first race had two connected drivers and the second added four bots. The harness steered both test drivers and required throttle delivered by the guest’s native TCP connection. The guest also rejoined by entering the host’s IPv4 address. A separate simulation test checked matching results for six human slots without bots.

| Position | Six-driver race | Time on both emulators |
| --- | --- | --- |
| 1 | Mika · Vela S2 | 0:23.000 |
| 2 | Inez · Sable R4 | 0:23.221 |
| 3 | Meridian Guest · Sable R4 | 0:23.337 |
| 4 | Meridian Host · Vela S2 | 0:23.544 |
| 5 | Dax · Vela S2 | 0:23.619 |
| 6 | Rin · Sable R4 | 0:24.016 |

The physical LAN test and the remaining roster and circuit work are pending. ADB detected emulators only.

### Simulation update

Version 0.1.1 precomputes track-segment geometry once and calculates the lateral offset from the nearest segment. Three timed six-car, six-lap races on the development PC took a median of 158 ms for simulation alone, down from 477 ms. The finish snapshots matched exactly between builds. All six simulation tests passed on the revised build.

### Install size and frame rates

The signed 0.1.1 APK is 54,081 bytes (52.8 KiB). The dedicated Android 14 x86_64 emulator used 724 KiB after clearing the test data and launching the installable build. That includes 140 KiB for the installed package directory and 584 KiB of initialized private app data. Additional settings and ghost recordings can grow the private data.

Both virtual devices reported **Android SDK built for x86_64**, Android 14, a 960 × 540 display at 60 Hz and the OpenGL ES translator on Intel Iris Xe Graphics. The QA harness timed WebGL render callbacks during complete one-lap Quick Races with six cars and Light smoke. The initial emulator runs showed Android system responsiveness problems and lower frame rates. The resumed session profiled 0.1.1 on a single running emulator. Physical-phone performance remains unverified.

| Build | Emulator | Preset | Mean render FPS | 95th percentile frame interval | Sample |
| --- | --- | --- | ---: | ---: | --- |
| 0.1.0 | Original | Battery | 13.13 | 175.7 ms | 334 renders over 25.36 s |
| 0.1.0 | Original | Balanced | 12.83 | 173.5 ms | 333 renders over 25.89 s |
| 0.1.0 | Dedicated | Battery | 8.70 | 247.3 ms | 258 renders over 29.53 s |
| 0.1.0 | Dedicated | Balanced | 10.41 | 182.4 ms | 276 renders over 26.42 s |
| 0.1.1 | Dedicated | Battery | 29.89 | 49.6 ms | 712 renders over 23.79 s |
| 0.1.1 | Dedicated | Balanced | 56.65 | 32.3 ms | 1,350 renders over 23.81 s |

A short comparison on the resumed emulator with 0.1.0 averaged 56.6 render callbacks per second at full detail, 56.5 with the circuit draw skipped, and 59.2 with WebGL draws bypassed. The original build also ran much faster in the resumed session. The CPU benchmark isolates the track-lookup improvement from that change in conditions.

## Project structure

- `game/sim.js` defines car handling, track geometry, checkpoints, AI, drift scoring, and race results.
- `game/view.js` builds the original meshes and renders the circuit, garage, cars, smoke and ghost with WebGL. Vehicle dimensions are in meters with the front along positive X and up along positive Y. Each catalog entry references a shape separately from its handling, and mesh vertices carry a paint mask. Use those two conventions when replacing a model with a licensed asset.
- `game/room.js` manages the host-authoritative race and the guest interpolation buffer.
- `game/app.js` connects menus, settings, race HUD, audio, controls, local records and the native bridge.
- `android/` contains the platform Activity, Android controls and the LAN transport. All existing car, circuit and sound assets are generated by the source.

## License

The project is available under the MIT License. See [LICENSE](LICENSE).
