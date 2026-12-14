import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

const read = path => readFile(new URL(`../../${path}`, import.meta.url), 'utf8');

test('iOS app and test targets use the React Native minimum deployment target', async () => {
  const project = await read('ios/shaniDms22.xcodeproj/project.pbxproj');

  assert.doesNotMatch(project, /IPHONEOS_DEPLOYMENT_TARGET = 12\.4;/);
  assert.equal(
    project.match(/IPHONEOS_DEPLOYMENT_TARGET = 15\.1;/g)?.length,
    4,
  );
});

test('debug and release builds request the correct APNs environment', async () => {
  const [project, debugEntitlements, releaseEntitlements] = await Promise.all([
    read('ios/shaniDms22.xcodeproj/project.pbxproj'),
    read('ios/shaniDms22/shaniDms22Debug.entitlements'),
    read('ios/shaniDms22/shaniDms22Release.entitlements'),
  ]);

  assert.match(
    project,
    /CODE_SIGN_ENTITLEMENTS = shaniDms22\/shaniDms22Debug\.entitlements;/,
  );
  assert.match(
    project,
    /CODE_SIGN_ENTITLEMENTS = shaniDms22\/shaniDms22Release\.entitlements;/,
  );
  assert.match(debugEntitlements, /<string>development<\/string>/);
  assert.match(releaseEntitlements, /<string>production<\/string>/);
});

test('iOS embeds the WidgetKit extension and shares storage and snapshot types', async () => {
  const [project, appInfo, widgetInfo, ...entitlements] = await Promise.all([
    read('ios/shaniDms22.xcodeproj/project.pbxproj'),
    read('ios/shaniDms22/Info.plist'),
    read('ios/ShaniWidgets/Info.plist'),
    read('ios/shaniDms22/shaniDms22Debug.entitlements'),
    read('ios/shaniDms22/shaniDms22Release.entitlements'),
    read('ios/ShaniWidgets/ShaniWidgets.entitlements'),
  ]);

  assert.match(appInfo, /<string>shanidms22<\/string>/);
  assert.match(widgetInfo, /<string>com\.apple\.widgetkit-extension<\/string>/);
  for (const info of [appInfo, widgetInfo]) {
    assert.match(
      info,
      /<key>ShaniWidgetKeychainGroup<\/key>\s*<string>\$\(AppIdentifierPrefix\)com\.shanidms22\.widgetdata<\/string>/,
    );
  }
  for (const file of entitlements) {
    assert.match(
      file,
      /<key>keychain-access-groups<\/key>\s*<array>\s*<string>\$\(AppIdentifierPrefix\)\$\(PRODUCT_BUNDLE_IDENTIFIER\)<\/string>\s*<string>\$\(AppIdentifierPrefix\)com\.shanidms22\.widgetdata<\/string>\s*<\/array>/,
    );
  }
  assert.doesNotMatch(entitlements.at(-1), /aps-environment/);
  assert.equal(
    project.match(/IPHONEOS_DEPLOYMENT_TARGET = 17\.0;/g)?.length,
    2,
  );
  assert.equal(
    project.match(/PRODUCT_BUNDLE_IDENTIFIER = com\.shanidms22\.widgets;/g)
      ?.length,
    2,
  );
  assert.match(project, /ShaniWidgets\.appex in Embed App Extensions \*\//);
  assert.match(project, /target = \w+ \/\* ShaniWidgets \*\/;/);

  const sources = Array.from(
    project.matchAll(/isa = PBXSourcesBuildPhase;[^}]*files = \(([^)]*)\);/g),
    match => match[1],
  );
  const app = sources.find(files => files.includes('AppDelegate.mm'));
  const extension = sources.find(files => files.includes('ShaniWidgets.swift'));
  assert.match(app, /WidgetBridge\.m in Sources/);
  for (const target of [app, extension]) {
    assert.match(target, /WidgetStorage\.swift in Sources/);
    assert.match(target, /WidgetData\.swift in Sources/);
  }
  assert.doesNotMatch(extension, /WidgetBridge\.m|AppDelegate\.mm/);
  for (const file of ['GraphWidget', 'SummaryWidget', 'MealWidget']) {
    assert.ok(extension.includes(`${file}.swift in Sources`));
  }
});

test('iOS requires independent app and widget distribution profiles', async () => {
  const workflow = await read('.github/workflows/ios-beta.yml');
  const fastfile = await read('ios/fastlane/Fastfile');

  for (const name of [
    'APPLE_PROVISIONING_PROFILE',
    'APPLE_WIDGET_PROVISIONING_PROFILE',
  ]) {
    assert.ok(workflow.includes(`${name}: \${{ secrets.${name} }}`));
    assert.ok(fastfile.includes(`"${name}"`));
  }
  const required = workflow.split('required=(')[1].split(')')[0];
  assert.match(required, /\bAPPLE_PROVISIONING_PROFILE\b/);
  assert.doesNotMatch(required, /APPLE_WIDGET_PROVISIONING_PROFILE/);
  assert.match(fastfile, /target_name == "ShaniWidgets" && ENV\[secret\]\.to_s\.strip\.empty\?\s+WidgetProfile\.install!/);
  const helper = await read('ios/fastlane/widget_profile.rb');
  assert.match(helper, /matching_profile\(bundle, certificate\) \|\| create_profile/);
  assert.doesNotMatch(helper, /Net::HTTP::(?:Delete|Patch|Put)/);
  assert.match(fastfile, /profiles\[bundle_id\] = profile\["Name"\]/);
  assert.match(fastfile, /provisioningProfiles: profiles/);
  assert.doesNotMatch(fastfile, /FL_EXPECTED_PROFILE_NAME|sh\("security cms/);
});

test('the beta lane checks the exported app and widget before uploading that IPA', async () => {
  const fastfile = await read('ios/fastlane/Fastfile');
  assert.match(fastfile, /File\.join\(app, "PlugIns", "ShaniWidgets\.appex"\)/);
  assert.match(fastfile, /entitlements\["keychain-access-groups"\]/);
  assert.match(fastfile, /grants\.first == identifier && grants\.include\?\(group\)/);
  assert.match(fastfile, /declared\.strip == group/);
  assert.match(fastfile, /signed_groups\.uniq\.length == 1/);
  assert.match(fastfile, /entitlements\["aps-environment"\] != "production"/);
  assert.match(
    fastfile,
    /ipa_path = build_app\([\s\S]*verify_signed_ipa!\(ipa_path\)[\s\S]*upload_to_testflight\(\s*ipa: ipa_path,/,
  );
});

test('iOS CI verifies cheaply first, uses a fixed lane, and preserves build output', async () => {
  const workflow = await read('.github/workflows/ios-beta.yml');

  assert.match(workflow, /verify:\s*\n\s+runs-on: ubuntu-latest/);
  assert.match(workflow, /needs: verify/);
  assert.match(workflow, /bundle exec fastlane ios beta/);
  assert.doesNotMatch(workflow, /github\.event\.inputs\.lane/);
  assert.match(workflow, /uses: actions\/upload-artifact@v4/);
  assert.match(workflow, /if: always\(\)/);
  assert.match(workflow, /Missing required GitHub Secret/);
  assert.match(workflow, /bundle exec pod install --deployment/);
  assert.match(
    workflow,
    /FIRESTORE_RULES_SCHEMA_VERSION: \$\{\{ vars\.FIRESTORE_RULES_SCHEMA_VERSION \|\| '0' \}\}/,
  );
});

test('App Store preflight normalizes and exports keys before generating its token', async t => {
  const workflow = (await read('.github/workflows/ios-beta.yml')).replace(
    /\r\n/g,
    '\n',
  );
  const preflight = workflow
    .split('      - name: Preflight App Store Connect token\n')[1]
    .split('\n      - name:')[0]
    .split('        run: |\n')[1]
    .replace(/^ {10}/gm, '');
  const directory = await mkdtemp(join(tmpdir(), 'ios-preflight-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const gitBash = join(
    process.env.ProgramFiles ?? 'C:\\Program Files',
    'Git',
    'bin',
    'bash.exe',
  );
  const bash = process.platform === 'win32' && existsSync(gitBash) ? gitBash : 'bash';
  // Run the actual workflow Bash, replacing only the Ruby/API boundary. A child
  // process verifies that Ruby would receive the normalized exported value.
  const script = `
bundle() {
  bash -c '[[ "$APP_STORE_CONNECT_PRIVATE_KEY" == "$EXPECTED_PRIVATE_KEY" ]] || { echo "Token process received the wrong private key" >&2; exit 45; }; printf "test-jwt"'
}
curl() {
  [[ "$*" == *"Authorization: Bearer test-jwt"* ]] || return 46
  printf '200'
}
${preflight}`;
  const pem = `-----BEGIN PRIVATE KEY-----\n${'A'.repeat(200)}\n-----END PRIVATE KEY-----\n`;
  const encoded = Buffer.from(pem).toString('base64');
  const cases = [
    {name: 'PEM fallback', base64: '', pem},
    {
      name: 'wrapped base64',
      base64: ` \t${encoded.slice(0, 80)}\r\n${encoded.slice(80)}\n`,
      pem: '',
    },
    {name: 'base64 takes precedence', base64: encoded, pem: 'unused PEM input'},
  ];
  for (const [index, entry] of cases.entries()) {
    await t.test(entry.name, async () => {
      const environmentFile = join(directory, `env-${index}`);
      const result = spawnSync(bash, ['-c', script], {
        encoding: 'utf8',
        env: {
          ...process.env,
          TMPDIR: directory.replace(/\\/g, '/'),
          GITHUB_ENV: environmentFile.replace(/\\/g, '/'),
          APP_STORE_CONNECT_PRIVATE_KEY: entry.base64,
          APP_STORE_CONNECT_PRIVATE_NOT_ENCODED_TO_64: entry.pem,
          EXPECTED_PRIVATE_KEY: encoded,
        },
      });
      assert.equal(result.status, 0, result.error?.message ?? result.stderr);
      assert.ok(
        result.stdout.includes(`::add-mask::${encoded}\nGenerating JWT`),
        'Mask the normalized value before token generation',
      );
      assert.match(result.stdout, /ASC token OK/);
      assert.equal(
        await readFile(environmentFile, 'utf8'),
        `APP_STORE_CONNECT_PRIVATE_KEY=${encoded}\n`,
        'Later steps must receive exactly one environment-file line',
      );
    });
  }
  await t.test('missing keys fail before token generation', async () => {
    const environmentFile = join(directory, 'missing-env');
    const result = spawnSync(bash, ['-c', script], {
      encoding: 'utf8',
      env: {
        ...process.env,
        GITHUB_ENV: environmentFile.replace(/\\/g, '/'),
        APP_STORE_CONNECT_PRIVATE_KEY: '',
        APP_STORE_CONNECT_PRIVATE_NOT_ENCODED_TO_64: '',
      },
    });
    assert.equal(result.status, 1, result.error?.message ?? result.stderr);
    assert.match(result.stdout, /::error::Missing App Store Connect private key/);
    assert.doesNotMatch(result.stdout, /Generating JWT/);
    await assert.rejects(readFile(environmentFile), {code: 'ENOENT'});
  });
});
