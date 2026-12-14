# iPhone home screen widgets

Add ShaniDMS from the widget gallery on iOS 17 or later. Sign in, choose the correct Nightscout profile and open the app once after adding the first widget. The app itself still supports iOS 15.1 and later.

| Widget | Size | Tap |
| --- | --- | --- |
| Glucose summary | Small, medium, large | The compact card opens Daily Overview. In larger sizes the current reading and Loop forecast open today's Day Graph. Time in range and insulin open Daily Overview. |
| Glucose graph | Medium | The chart opens today's Day Graph. The three buttons select 1, 2 or 3 hours on the home screen. The selection is shared across copies on this device. |
| Recent meals | Medium | The list opens Meals. Juice, Small, Medium, Large and Other open an editable draft. Review and save inside the app. |

The meal widget reads the active app journal. It shows up to three entries with recorded carbohydrate amounts from the last 24 hours. Saving requires confirmation and follows the app journal's existing sync settings. It does not create a Nightscout treatment or send a Loop command. Android's separate widget queue and absorption reports are device-specific.

## Refresh and privacy

- The app supplies the daily values through the same Daily Overview calculations as Home. Read the cutoff above the range bar. The app refreshes this summary and the journal while active. The summary is hidden after local midnight until the app supplies the new day's data.
- The graph uses measured samples with their actual timestamps. The only forecasts displayed are two future points published by Loop and aligned to the latest CGM reading. The timeline drops both at the first target time. IOB and COB have their own clocks. A reading 15 minutes old is marked stale.
- The extension can refresh glucose and device status from the selected HTTPS Nightscout site using read-only requests. [WidgetKit decides when to reload](https://developer.apple.com/documentation/widgetkit/keeping-a-widget-up-to-date). Check timestamps. A requested five-minute reload is not a guaranteed interval. Open the app for a new foreground read.
- The app and extension share one compressed snapshot and its credential in a device-only Keychain item accessible only while unlocked. The Keychain item does not sync across devices. The app provisions widget access after detecting an installed widget and clears it on disconnect, profile replacement, sign-out, account deletion and when it detects removal of all widgets. A delayed network response cannot restore a superseded session.
- The gallery uses a neutral placeholder. The widgets mark their content as sensitive. Home screen information is visible to anyone who can see the unlocked screen.

## Verification

Run `bash scripts/ios-widgets/check.sh` on macOS with Xcode and an available iPhone simulator. It checks the actual Swift views with synthetic data and writes images to `build/widget-previews`. The simulator harness never connects to Nightscout. React Native tests under `__tests__/platform/native/product` exercise the publisher and destination handling.

For signing, see [Fastlane CI](FastlaneCI.md). Before distribution, test a signed installation with a synthetic account. Add all three widgets, switch ranges, verify cold and warm taps, cancel a meal draft, remove the last journal entry, switch profiles, and sign out. Check the home screen on the device after each change.
