#import "WidgetBridge.h"
#import "shaniDms22-Swift.h"
#import <React/RCTEventEmitter.h>

static NSString *const WidgetDestinationChanged = @"widgetDestinationChanged";
static NSString *pendingDestination;

@implementation ShaniWidgetLinks

// The scheme is public. Only static navigation tokens can reach React Native.
+ (BOOL)handleURL:(NSURL *)url
{
  if (!url) return NO;
  for (NSString *destination in @[@"day-graph", @"daily-overview", @"settings", @"meals",
                                   @"meal-juice", @"meal-small", @"meal-medium", @"meal-large", @"meal-custom"]) {
    if ([url.absoluteString isEqualToString:[@"shanidms22://widget/" stringByAppendingString:destination]]) {
      @synchronized (ShaniWidgetLinks.class) {
        pendingDestination = destination;
      }
      [NSNotificationCenter.defaultCenter postNotificationName:WidgetDestinationChanged object:nil];
      return YES;
    }
  }
  return NO;
}

@end

@interface ShaniWidgets : RCTEventEmitter
@end

@implementation ShaniWidgets

RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup { return NO; }

- (instancetype)init
{
  // The product host uses the same DeviceEventEmitter event on both platforms.
  self = [super initWithDisabledObservation];
  if (self) {
    [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(destinationChanged:)
                                              name:WidgetDestinationChanged object:nil];
  }
  return self;
}

- (void)invalidate
{
  [NSNotificationCenter.defaultCenter removeObserver:self];
  [super invalidate];
}

- (NSArray<NSString *> *)supportedEvents { return @[WidgetDestinationChanged]; }

- (void)destinationChanged:(NSNotification *)notification
{
  if (self.callableJSModules) {
    [self sendEventWithName:WidgetDestinationChanged body:nil];
  }
}

RCT_EXPORT_METHOD(consumeWidgetDestination:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  NSString *destination;
  @synchronized (ShaniWidgetLinks.class) {
    destination = pendingDestination;
    pendingDestination = nil;
  }
  resolve(destination);
}

RCT_EXPORT_METHOD(hasWidgets:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
{
  [WidgetStorage hasWidgets:^(BOOL enabled) { resolve(@(enabled)); }];
}

RCT_EXPORT_METHOD(configureSource:(NSString *)baseUrl credential:(NSString *)credential
                  scope:(NSString *)scope revision:(double)revision)
{
  [WidgetStorage configure:baseUrl credential:credential scope:scope revision:revision];
}

RCT_EXPORT_METHOD(publishSnapshot:(NSString *)json revision:(double)revision)
{
  [WidgetStorage publish:json revision:revision];
}

RCT_EXPORT_METHOD(clearSnapshot:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
{
  if ([WidgetStorage clear]) {
    resolve(@YES);
  } else {
    reject(@"widget_cleanup", @"Could not clear widget storage.", nil);
  }
}

@end
