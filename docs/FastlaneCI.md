# Fastlane CI Deployment

The repository ships with a Fastlane lane (`ios beta`) that can now be triggered from GitHub
Actions to build and ship the iOS app to TestFlight. This document explains the configuration
that is required to run the pipeline successfully and how to execute it.

## Required GitHub Secrets

Create the following encrypted repository Secrets before running the workflow. Signing keys,
certificates, profiles, and passwords must never be stored as repository Variables. Values that
contain binary content must be Base64 encoded before they are saved as Secrets.

| Secret | Description |
| --- | --- |
| `APPLE_CERTIFICATE_P12` | Base64 encoded distribution certificate exported as a `.p12` file. Generate the value with `base64 < certificate.p12 | pbcopy`. |
| `APPLE_CERTIFICATE_PASSWORD` | Password used when exporting the distribution certificate above. |
| `APPLE_PROVISIONING_PROFILE` | Base64 encoded App Store profile for `com.shanidms22` with production Push Notifications. |
| `APPLE_WIDGET_PROVISIONING_PROFILE` | Optional Base64 encoded App Store profile for `com.shanidms22.widgets`. |
| `CI_KEYCHAIN_PASSWORD` | Password used to secure the temporary signing keychain that Fastlane creates on the GitHub runner. |
| `APP_STORE_CONNECT_KEY_ID` | The Key ID of an App Store Connect API key that has access to the app (App Manager role or higher). |
| `APP_STORE_CONNECT_ISSUER_ID` | Issuer ID for the App Store Connect API key. |
| `APP_STORE_CONNECT_PRIVATE_KEY` | Base64 encoded contents of the `.p8` private key associated with the App Store Connect API key. Use `base64 < AuthKey_XXXXXX.p8 | pbcopy`. |

> **Note:** The workflow requires **all** of the values above. Double-check that `APPLE_CERTIFICATE_P12`
> and `APP_STORE_CONNECT_KEY_ID` are present—without them the job will fail before the build starts.

`APP_STORE_CONNECT_PRIVATE_NOT_ENCODED_TO_64` may replace the Base64 private key, but do not
configure both forms. If signing material was ever stored as a repository Variable, rotate or
reissue it, save the replacement as an encrypted Secret, and then delete the old Variable. Merely
copying an already exposed value into Secrets does not rotate it.

The two non-secret runtime values below remain repository Variables. Keep the schema version at
`0` until the matching Firebase rules have been deployed and verified.

| Variable | Description |
| --- | --- |
| `SHANI_BACKEND_BASE_URL` | Optional HTTPS backend URL. The native app can derive the default Firebase Functions URL when omitted. |
| `FIRESTORE_RULES_SCHEMA_VERSION` | Set to `1` only after the matching production rules are deployed. `0` keeps remote writes disabled. |

> **Tip:** you can create the App Store Connect API key in **App Store Connect → Users and Access → Keys**.
Make sure the key has the **App Manager** role so it can upload builds to TestFlight.

## Widget signing

Both targets keep their own default Keychain group and share one additional group
for widget data, `$(AppIdentifierPrefix)com.shanidms22.widgetdata`. No App Group container is required.
Preserve production Push Notifications on the app.

CI uses the existing app profile. If `APPLE_WIDGET_PROVISIONING_PROFILE` is absent,
the App Store Connect API key needs access to Certificates, Identifiers & Profiles.
Fastlane looks up the app's active distribution certificate and reuses a matching widget profile.
It creates only a missing widget ID or profile. It never revokes certificates or changes an existing
App ID. If the key lacks access, set the optional secret with an App Store profile for
`com.shanidms22.widgets` using the same team, prefix and certificate as the app.

Fastlane validates each profile before building and checks the shared Keychain access group,
default groups, runtime group names and production APNs in the exported IPA.

## Optional Local Credentials

Local Fastlane runs continue to rely on your interactive Apple ID authentication. The new
CI-specific environment variables are only required when `CI=true` (e.g. on GitHub Actions).
If you want the GitHub workflow to use Apple ID credentials instead of an API key you can add
`FASTLANE_USER`, `FASTLANE_PASSWORD` (app-specific password) and `FASTLANE_SESSION` secrets and
Fastlane will pick them up automatically.

## Running the Workflow

1. Push the latest code (including this workflow) to GitHub and ensure the secrets are configured.
2. Navigate to **Actions → iOS Beta Deployment** in GitHub.
3. Click **Run workflow**. The workflow always runs the reviewed `beta` lane.
4. Monitor the job. The workflow will:
   - Run the full quality gate on a lower-cost Ubuntu runner.
   - Fail early on macOS when a required encrypted Secret is missing.
   - Install Node.js dependencies with Yarn.
   - Install Ruby gems (CocoaPods and Fastlane).
   - Decode and install the signing assets into a temporary keychain.
   - Build the `shaniDms22` scheme with the `Release` configuration.
   - Verify production APNs on the app and the shared Keychain group on both signed bundles.
   - Preserve the IPA and Xcode archive as a GitHub Actions artifact, even when upload fails later.
   - Upload the generated build to TestFlight via the App Store Connect API key.

Successful runs will appear under TestFlight builds in App Store Connect.

## Native dependency lock

The macOS job uses `pod install --deployment`. Whenever a React Native package adds or changes an
iOS pod, refresh and commit the lockfile before triggering a beta build. Without a local Mac,
run **Actions → Refresh iOS Pods Lockfile**, download its `ios-podfile-lock` artifact, review the
changes, and commit the resulting `ios/Podfile.lock`. This maintenance workflow checks that the
new lockfile installs in deployment mode. It does not sign or upload an app.

On a Mac, the equivalent commands are:

```sh
cd ios
bundle install
bundle exec pod update --repo-update
git add Podfile.lock shaniDms22.xcworkspace
```

Review native dependency updates before committing them; the beta workflow keeps using the
checked-in versions and fails if its lockfile is out of date.
