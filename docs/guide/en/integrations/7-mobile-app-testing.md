# Test mobile apps

With the Tapflow plugin, Specrails builds your iOS or Android app, opens it on a simulator in a window, and lets you or the agent try it. Nothing is published or merged.

## What you need

**A Mac with Apple Silicon.** Tapflow does not run on Windows, Linux or Intel Macs, for iOS or for Android. On those computers its card in Plugins says **not available**.

| To test on | You also need |
| --- | --- |
| **iOS Simulator** | Xcode 26 or 27 |
| **Android emulator** | The Android SDK; the setup can install it for you |

It works with native iOS and Android apps, Flutter, React Native and Expo. Apps run on simulators and emulators, not on a physical phone.

## Set it up

1. Open **Plugins** in the left sidebar and choose **Install** on the **Tapflow** card.
2. Press **Install**. The setup runs in a terminal right there. Answer its questions: it may ask for your Mac password, install the Android SDK or open System Settings.
3. When it finishes, turn Tapflow on with its switch.

Turn it on only while you test. **Set up iOS and Android** runs the setup again.

## Run your app

There are three ways:

- **After a delivery.** The mission shows a **Test in Mobile Device** card. Press **Test on the device**, or choose **iOS**, **Android** or **Both**. **Not now** hides it.
- **Any time.** Open **Loops**, find **Test in Mobile Device** and press **Run on a device…**. Choose the project, what to test (**Current code**, **A delivery on review** or **A branch**), the platform and, if you like, the device. Press **Run on device**.
- **Ask the agent.** In a mission, say "run the app on the iPhone". While you build in [Intent](../missions/6-intent-mode.md), it runs the code of that Intent.

When the app is ready, its device opens in a window. Use the mouse as your finger. **Open** on the card brings the window back. About a minute after you close it, the device shuts down to free memory.

## See your changes live

After a mission launches the app, the card shows how your edits reach it:

| Your app | What happens |
| --- | --- |
| **React Native, Expo** | **Fast Refresh**: saved files apply by themselves |
| **Flutter** | **Hot reload**: saved files apply by themselves. **Hot restart** starts the app's code again |
| **Native iOS or Android** | Press **Rebuild** to build and open it again on the same device |

## Look inside the app

The card of a running app also has:

- **App logs**: what the app writes while it runs, and its crashes.
- **Device controls**: change the location, open a link, send a push, set permissions, switch light and dark, and more. Some are for one platform only, and the app says so.
- **Debug**: the app's CPU and memory. On iOS, its network requests too.

## Run the tests

**Run tests** on the card runs the tests your project already has, and its linters. If something fails, you see which test and where.

The agent can also save **app flows**: short scripts that tap through the app and check the result. Ask it for one, for example "save a flow that signs in and opens the cart". Once there is a flow, **Flows** next to the message box runs one or **Run all**.

## If something goes wrong

- **Tapflow is off.** Turn it on in **Plugins ▸ Tapflow**.
- **Android signing is not set up on this Mac.** The build needs a signing file that is not on your Mac. Choose **Set up signing**, or **Sign with a temporary key** to try the app anyway.
- **An app on the device is in the way.** An app with another signature is already installed. Press the **Uninstall** button; that app's data on the emulator is lost.
- **The device is locked.** Open it, enter its PIN and press **Run again**.
- **The build fails.** **Open log** shows every step.
