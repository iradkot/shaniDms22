#import "AppDelegate.h"
#import "WidgetBridge.h"

#import <FirebaseCore/FirebaseCore.h>
#import <React/RCTBundleURLProvider.h>
#import <React/RCTBridgeModule.h>

@interface ShaniDmsRuntimeConfig : NSObject <RCTBridgeModule>
@end

@implementation ShaniDmsRuntimeConfig

RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

- (NSDictionary *)constantsToExport
{
  NSBundle *bundle = [NSBundle mainBundle];
  NSString *backendBaseUrl = [bundle objectForInfoDictionaryKey:@"ShaniBackendBaseURL"] ?: @"";
  id rulesSchemaVersion = [bundle objectForInfoDictionaryKey:@"ShaniFirestoreRulesSchemaVersion"] ?: @0;
  NSString *releaseChannel = [bundle objectForInfoDictionaryKey:@"ShaniReleaseChannel"] ?: @"pilot";
  return @{
    @"versionName": [bundle objectForInfoDictionaryKey:@"CFBundleShortVersionString"] ?: @"",
    @"buildNumber": [bundle objectForInfoDictionaryKey:@"CFBundleVersion"] ?: @"",
    @"backendBaseUrl": backendBaseUrl,
    @"firestoreRulesSchemaVersion": rulesSchemaVersion,
    @"releaseChannel": releaseChannel,
  };
}

@end

@implementation AppDelegate

- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)launchOptions
{
  if ([FIRApp defaultApp] == nil) {
    [FIRApp configure];
  }

  self.moduleName = @"shaniDms22";
  self.initialProps = @{};

  NSURL *launchURL = launchOptions[UIApplicationLaunchOptionsURLKey];
  if (launchURL) {
    [ShaniWidgetLinks handleURL:launchURL];
  }

  return [super application:application didFinishLaunchingWithOptions:launchOptions];
}

- (BOOL)application:(UIApplication *)application
            openURL:(NSURL *)url
            options:(NSDictionary<UIApplicationOpenURLOptionsKey, id> *)options
{
  return [ShaniWidgetLinks handleURL:url];
}

- (NSURL *)sourceURLForBridge:(RCTBridge *)bridge
{
  return [self bundleURL];
}

- (NSURL *)bundleURL
{
#if DEBUG
  return [[RCTBundleURLProvider sharedSettings] jsBundleURLForBundleRoot:@"index"];
#else
  return [[NSBundle mainBundle] URLForResource:@"main" withExtension:@"jsbundle"];
#endif
}

@end
