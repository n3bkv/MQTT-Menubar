#import <Cocoa/Cocoa.h>
#import <JavaScriptCore/JavaScriptCore.h>
#import <WebKit/WebKit.h>
#import <Network/Network.h>
#import <Security/Security.h>
#import <CommonCrypto/CommonDigest.h>
#include <stdbool.h>
#include <math.h>
#include <stdio.h>
#include "mqtt.h"

static double millis(void) { return NSDate.date.timeIntervalSince1970*1000.0; }
static NSString *resource(NSString *name,NSString *ext) {
    NSURL *url=[[NSBundle mainBundle] URLForResource:name withExtension:ext];
    return url?[NSString stringWithContentsOfURL:url encoding:NSUTF8StringEncoding error:NULL]:nil;
}
static JSContext *engine(void) {
    JSContext *js=[JSContext new];
    NSString *src=resource(@"model",@"js");
    if (!src) return nil;
    [js evaluateScript:src];
    if (js.exception || js[@"viewJSON"].isUndefined) return nil;
    return js;
}
static NSDictionary *credentials(NSString *account) {
    return @{(__bridge id)kSecClass:(__bridge id)kSecClassGenericPassword,
             (__bridge id)kSecAttrService:@"io.github.n3bkv.mqttmenubar.mqtt",
             (__bridge id)kSecAttrAccount:account};
}
static NSString *readSecret(NSString *account) {
    if (!account.length) return @"";
    NSMutableDictionary *q=[credentials(account) mutableCopy];
    q[(__bridge id)kSecReturnData]=@YES;
    CFTypeRef out=NULL;
    if (SecItemCopyMatching((__bridge CFDictionaryRef)q,&out)!=errSecSuccess) return nil;
    return [[NSString alloc] initWithData:CFBridgingRelease(out) encoding:NSUTF8StringEncoding];
}
static BOOL addSecret(NSString *account,NSString *secret) {
    NSMutableDictionary *q=[credentials(account) mutableCopy];
    q[(__bridge id)kSecValueData]=[secret dataUsingEncoding:NSUTF8StringEncoding];
    q[(__bridge id)kSecAttrLabel]=@"MQTT Menubar password";
    return SecItemAdd((__bridge CFDictionaryRef)q,NULL)==errSecSuccess;
}
static NSString *textValue(id v) { return [v isKindOfClass:NSString.class]?v:@""; }
static BOOL clean(NSString *s,NSUInteger limit) {
    return [s lengthOfBytesUsingEncoding:NSUTF8StringEncoding]<=limit &&
        [s rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location==NSNotFound;
}
static NSString *networkError(nw_error_t e) {
    if (!e) return @"Connection closed";
    int code=nw_error_get_error_code(e);
    if (nw_error_get_error_domain(e)==nw_error_domain_posix)
        return [NSString stringWithUTF8String:strerror(code)] ?: @"Network unavailable";
    if (nw_error_get_error_domain(e)==nw_error_domain_tls)
        return [NSString stringWithFormat:@"TLS failed (%d). Check certificate and broker name.",code];
    return [NSString stringWithFormat:@"Network error %d. Check host and port.",code];
}
static NSArray<NSString *> *brokerIDs(void) { return @[@"A",@"B",@"C",@"D"]; }
static NSString *brokerPref(NSString *source) {
    return [source isEqual:@"A"] ? @"broker" : [@"broker" stringByAppendingString:source];
}
static NSString *brokerName(NSString *source) {
    return [@"Broker " stringByAppendingString:source];
}
// All sessions run on the main queue and feed one ordered dashboard.
// Transport state, credentials, discovery and reconnect timers belong to a single broker.
@interface BrokerSession : NSObject
@property(strong) JSContext *js;
@property(copy) NSString *source,*secretID,*phase,*issue,*scan,*cacheFile,*storageError;
@property(copy) NSDictionary *config;
@property(copy) NSArray *filters,*denied;
@property(copy) void (^changed)(void);
@property(strong) nw_connection_t link;
@property(strong) NSMutableData *buffer;
@property NSInteger generation,stage,failures;
@property NSUInteger accepted,rejected;
@property double retryAt,deadline,lastPing,pingAt,scanUntil,subscribedAt;
@property BOOL seen,unreadable;
- (void)restart:(id)sender;
- (void)disconnect;
- (void)parseFrames;
- (void)tick:(NSTimer *)timer;
- (NSArray *)selectedTopics;
- (NSDictionary *)network;
- (BOOL)enabled;
@end

@implementation BrokerSession
- (BOOL)enabled { return textValue(self.config[@"host"]).length>0 && [self.config[@"enabled"] boolValue]; }
- (NSDictionary *)network {
    NSMutableDictionary *n=[self.config mutableCopy];
    [n removeObjectForKey:@"secret"]; n[@"enabled"]=@(self.enabled); n[@"source"]=self.source;
    [n addEntriesFromDictionary:@{@"connected":@(self.stage==3),@"phase":self.phase?:@"Starting",
        @"issue":self.issue?:@"",@"disk":self.storageError?:@"",@"denied":self.denied?:@[],
        @"accepted":@(self.accepted),@"rejected":@(self.rejected),@"hasPassword":@(self.secretID.length>0),
        @"retry":@(MAX(0,ceil((self.retryAt-millis())/1000))),@"scan":self.scan?:@"",
        @"remaining":@(MAX(0,ceil((self.scanUntil-millis())/1000)))}];
    return n;
}
- (NSArray *)selectedTopics {
    return [[self.js[@"topics"] callWithArguments:@[self.source]] toArray]?:@[];
}
- (void)disconnect {
    [self.js[@"disconnected"] callWithArguments:@[self.source]];
    self.generation++;
    if (self.link) nw_connection_cancel(self.link);
    self.link=nil; self.stage=0; self.seen=NO; self.pingAt=0; self.deadline=0;
    self.buffer=[NSMutableData data];
}
- (void)fail:(NSString *)reason {
    [self disconnect];
    self.phase=reason;
    self.retryAt=millis()+1000*MIN(60,2<<MIN(5,self.failures));
    self.failures++;
    if (self.changed) self.changed();
}
- (void)restart:(id)sender {
    self.failures=0;
    [self connectBroker];
}
- (void)connectBroker {
    [self disconnect];
    self.denied=@[]; self.retryAt=0; self.issue=@"";
    if (!self.enabled) {
        self.phase=@"Disabled";
        if (self.changed) self.changed();
        return;
    }
    NSMutableArray *subs=[self.selectedTopics mutableCopy];
    if (self.scan.length) [subs addObject:self.scan];
    self.filters=subs;
    self.phase=@"Connecting…";
    self.deadline=millis()+15000;
    NSInteger gen=self.generation;
    NSString *host=self.config[@"host"],*port=[self.config[@"port"] stringValue];
    nw_endpoint_t end=nw_endpoint_create_host(host.UTF8String,port.UTF8String);
    nw_parameters_t params;
    if ([self.config[@"tls"] boolValue])
        params=nw_parameters_create_secure_tcp(NW_PARAMETERS_DEFAULT_CONFIGURATION,NW_PARAMETERS_DEFAULT_CONFIGURATION);
    else params=nw_parameters_create_secure_tcp(NW_PARAMETERS_DISABLE_PROTOCOL,NW_PARAMETERS_DEFAULT_CONFIGURATION);
    if (!end || !params) { [self fail:@"Invalid endpoint"]; return; }
    self.link=nw_connection_create(end,params);
    if (!self.link) { [self fail:@"Could not open connection"]; return; }
    nw_connection_set_queue(self.link,dispatch_get_main_queue());
    __weak BrokerSession *weakSelf=self;
    nw_connection_set_state_changed_handler(self.link,^(nw_connection_state_t state,nw_error_t err) {
        BrokerSession *app=weakSelf;
        if (!app || gen!=app.generation) return;
        if (state==nw_connection_state_ready) {
            [app sendConnect];
            if (app.generation==gen) [app receiveMore];
        } else if (state==nw_connection_state_failed || state==nw_connection_state_waiting) {
            [app fail:networkError(err)];
        }
    });
    nw_connection_start(self.link);
    if (self.changed) self.changed();
}
- (void)sendBytes:(const void *)bytes size:(size_t)size {
    if (!self.link) return;
    NSInteger gen=self.generation;
    dispatch_data_t content=dispatch_data_create(bytes,size,dispatch_get_main_queue(),DISPATCH_DATA_DESTRUCTOR_DEFAULT);
    nw_connection_send(self.link,content,NW_CONNECTION_DEFAULT_MESSAGE_CONTEXT,true,^(nw_error_t err){
        if (err && self.generation==gen) [self fail:networkError(err)];
    });
}
- (void)sendConnect {
    NSInteger gen=self.generation;
    self.deadline=0;
    NSString *pass=readSecret(self.secretID);
    if (gen!=self.generation) return;
    if (!pass) {
        [self disconnect]; self.retryAt=0; self.phase=@"Keychain unavailable. Reconnect or reenter password.";
        if (self.changed) self.changed(); return;
    }
    MQPacket frame;
    NSString *randomID=[NSUUID.UUID.UUIDString stringByReplacingOccurrencesOfString:@"-" withString:@""];
    NSString *client=[@"MQTTMenu" stringByAppendingString:[randomID substringToIndex:12]];
    if (!mq_connect(&frame,client.UTF8String,[self.config[@"user"] UTF8String],pass.UTF8String)) {
        [self fail:@"Invalid credentials"]; return;
    }
    self.stage=1; self.phase=@"Signing in…"; self.deadline=millis()+12000;
    [self sendBytes:frame.bytes size:frame.size];
}
- (void)receiveMore {
    NSInteger gen=self.generation;
    nw_connection_receive(self.link,1,65536,^(dispatch_data_t content,nw_content_context_t context,bool done,nw_error_t error) {
        if (gen!=self.generation) return;
        if (content) {
            dispatch_data_apply(content,^bool(dispatch_data_t region,size_t offset,const void *bytes,size_t size){
                [self.buffer appendBytes:bytes length:size]; return true;
            });
            [self parseFrames];
        }
        if (gen!=self.generation) return;
        if (done || error) [self fail:networkError(error)];
        else [self receiveMore];
    });
}
- (void)parseFrames {
    MQEvent event;
    NSUInteger offset=0;
    while (offset<self.buffer.length) {
        int result=mq_read((const uint8_t *)self.buffer.bytes+offset,self.buffer.length-offset,&event);
        if (result<0) { [self fail:@"Unexpected MQTT frame. Check port, TLS and topic."]; return; }
        if (!result) break;
        if (event.type==2 && self.stage==1) {
            if (event.code) {
                NSArray *reasons=@[@"",@"Unsupported MQTT version",@"Client ID rejected",@"Broker unavailable",
                                  @"Incorrect username or password",@"Access denied"];
                [self fail:event.code<reasons.count?reasons[event.code]:@"Broker rejected connection"]; return;
            }
            if (self.filters.count) {
                MQPacket frame;
                const char *names[13]={0};
                if (self.filters.count>13) { [self fail:@"Too many topics"]; return; }
                for (NSUInteger i=0;i<self.filters.count;i++) names[i]=[self.filters[i] UTF8String];
                if (!mq_subscribe(&frame,names,self.filters.count)) { [self fail:@"Invalid topic or filter"]; return; }
                self.stage=2; self.phase=@"Subscribing…"; self.deadline=millis()+12000;
                [self sendBytes:frame.bytes size:frame.size];
            } else {
                self.stage=3; self.phase=@"Connected"; self.deadline=0; self.failures=0; self.lastPing=millis();
            }
        } else if (event.type==9 && self.stage==2) {
            if (event.length!=self.filters.count) { [self fail:@"Wrong subscription response count"]; return; }
            NSMutableArray *blocked=[NSMutableArray array];
            for (NSUInteger i=0;i<event.length;i++) if (event.payload[i]) [blocked addObject:self.filters[i]];
            self.denied=blocked;
            self.issue=blocked.count?@"Some subscriptions were denied. Check Diagnostics.":@"";
            self.stage=3; self.phase=@"Subscribed"; self.deadline=0; self.failures=0;
            self.lastPing=self.subscribedAt=millis();
        } else if (event.type==3 && self.stage>=2) {
            if (event.id) {
                uint8_t ack[]={0x40,2,(uint8_t)(event.id>>8),(uint8_t)event.id};
                [self sendBytes:ack size:sizeof ack];
            }
            NSString *topic=[[NSString alloc] initWithBytes:event.topic length:event.topic_len encoding:NSUTF8StringEncoding];
            NSString *payload=[[NSString alloc] initWithBytes:event.payload length:event.length encoding:NSUTF8StringEncoding];
            if (topic && payload && [[self.js[@"ingest"] callWithArguments:@[topic,payload,@(millis()),
                    @(event.retained!=0),self.scan?:@"",self.source]] toBool]) self.accepted++;
            else self.rejected++;
        } else if (event.type==13 && self.stage==3) self.pingAt=0;
        else { [self fail:@"Unexpected MQTT response"]; return; }
        offset+=event.consumed;
    }
    if (offset) [self.buffer replaceBytesInRange:NSMakeRange(0,offset) withBytes:NULL length:0];
}
- (void)tick:(NSTimer *)timer {
    double now=millis();
    if (self.scan.length && now>=self.scanUntil) {
        self.scan=nil; self.scanUntil=0; [self restart:nil];
    }
    if (self.retryAt && now>=self.retryAt) [self connectBroker];
    if ((self.deadline && now>self.deadline) || (self.pingAt && now-self.pingAt>14000)) {
        [self fail:@"Broker timed out"]; return;
    }
    if (self.stage==3 && !self.pingAt && now-self.lastPing>20000) {
        uint8_t ping[]={192,0}; [self sendBytes:ping size:2]; self.lastPing=self.pingAt=now;
    }


}
@end

@interface MQTTMenubarApp : NSObject <NSApplicationDelegate,WKNavigationDelegate,WKScriptMessageHandler,NSPopoverDelegate>
@property(strong) NSStatusItem *item;
@property(strong) NSPopover *popover;
@property(strong) WKWebView *web;
@property(strong) JSContext *js;
@property(strong) NSUserDefaults *prefs;
@property(strong) NSImage *logo;
@property(copy) NSString *notice,*pendingPage;
@property(copy) NSDictionary<NSString *,BrokerSession *> *sessions;
@property NSInteger active,hours;
@property double lastDraw,lastSave;
@property BOOL webReady;
- (void)refresh:(BOOL)force;
@end

@implementation MQTTMenubarApp
- (NSDictionary *)network {
    NSMutableDictionary *servers=[NSMutableDictionary dictionary];
    for (NSString *source in brokerIDs()) servers[source]=self.sessions[source].network;
    return @{@"servers":servers};
}
- (void)restart:(id)sender {
    for (BrokerSession *b in self.sessions.allValues) [b restart:nil];
}
- (void)tick:(NSTimer *)timer {
    for (BrokerSession *b in self.sessions.allValues) [b tick:timer];
    if (millis()-self.lastSave>30000) [self saveHistory];
    [self refresh:NO];
}
- (void)applicationDidFinishLaunching:(NSNotification *)note {
    self.js=engine();
    if (!self.js) {
        NSAlert *a=[NSAlert new]; a.messageText=@"MQTT Menubar could not load its resources. Run Install.command again.";
        [a runModal]; [NSApp terminate:nil]; return;
    }
    self.prefs=NSUserDefaults.standardUserDefaults;
    [self.prefs registerDefaults:@{@"hours":@6}];
    self.active=-1;
    self.hours=[self.prefs integerForKey:@"hours"];
    __weak MQTTMenubarApp *weakSelf=self;
    NSMutableDictionary *sessions=[NSMutableDictionary dictionary];
    for (NSString *source in brokerIDs()) {
        BrokerSession *b=[BrokerSession new];
        b.source=source; b.js=self.js;
        b.config=[self.prefs dictionaryForKey:brokerPref(source)] ?:
            @{@"host":@"",@"port":@1883,@"user":@"",@"tls":@NO,@"stale":@15,
              @"enabled":@NO,@"name":brokerName(source)};
        b.secretID=b.config[@"secret"]?:@"";
        b.changed=^{ [weakSelf refresh:YES]; };
        sessions[source]=b;
    }
    self.sessions=sessions;
    for (NSString *source in brokerIDs()) {
        BrokerSession *b=self.sessions[source];
        if (!textValue(b.config[@"host"]).length) continue;
        NSString *error=[self loadBroker:b config:b.config];
        if (error.length) { b.unreadable=YES; b.storageError=error; }
    }
    self.item=[NSStatusBar.systemStatusBar statusItemWithLength:NSVariableStatusItemLength];
    self.logo=[NSImage imageWithSystemSymbolName:@"waveform.path.ecg" accessibilityDescription:@"MQTT Menubar"];
    NSStatusBarButton *b=self.item.button;
    b.font=[NSFont monospacedDigitSystemFontOfSize:13 weight:NSFontWeightMedium];
    b.target=self; b.action=@selector(statusClick:);
    [b sendActionOn:NSEventMaskLeftMouseUp|NSEventMaskRightMouseUp];
    // An accessory app needs an Edit menu for keyboard shortcuts in the WebKit settings fields.
    NSMenu *mainMenu=[NSMenu new];
    NSMenuItem *edit=[mainMenu addItemWithTitle:@"Edit" action:NULL keyEquivalent:@""];
    NSMenu *commands=[[NSMenu alloc] initWithTitle:@"Edit"];
    [commands addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
    [commands addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
    [commands addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
    [commands addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];
    edit.submenu=commands;
    NSApp.mainMenu=mainMenu;
    [self preparePanel];
    [self restart:nil];
    NSTimer *timer=[NSTimer timerWithTimeInterval:1 target:self selector:@selector(tick:) userInfo:nil repeats:YES];
    timer.tolerance=0.15;
    [NSRunLoop.mainRunLoop addTimer:timer forMode:NSRunLoopCommonModes];
    [NSWorkspace.sharedWorkspace.notificationCenter addObserver:self selector:@selector(restart:)
        name:NSWorkspaceDidWakeNotification object:nil];
}
- (void)applicationWillTerminate:(NSNotification *)note {
    for (BrokerSession *b in self.sessions.allValues) [b disconnect];
    [self saveHistory]; [NSWorkspace.sharedWorkspace.notificationCenter removeObserver:self];
}
- (NSString *)loadBroker:(BrokerSession *)b config:(NSDictionary *)config {
    NSString *folder=[NSHomeDirectory() stringByAppendingPathComponent:@"Library/Application Support/MQTTMenubar"];
    [NSFileManager.defaultManager createDirectoryAtPath:folder withIntermediateDirectories:YES attributes:nil error:NULL];
    NSData *key=[NSJSONSerialization dataWithJSONObject:@[config[@"host"],config[@"port"],config[@"tls"],
        config[@"user"]] options:0 error:NULL];
    unsigned char hash[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(key.bytes,(CC_LONG)key.length,hash);
    NSMutableString *name=[NSMutableString stringWithString:([b.source isEqual:@"A"]?@"readings-":[NSString stringWithFormat:@"readings-%@-",b.source])];
    for (int i=0;i<16;i++) [name appendFormat:@"%02x",hash[i]];
    NSString *path=[folder stringByAppendingPathComponent:[name stringByAppendingString:@".json"]];
    NSString *raw=@"";
    if ([NSFileManager.defaultManager fileExistsAtPath:path]) {
        raw=[NSString stringWithContentsOfFile:path encoding:NSUTF8StringEncoding error:NULL];
        if (!raw.length) return @"Unable to read this broker’s saved data.";
    }
    NSString *error=[[self.js[@"loadProfile"] callWithArguments:@[b.source,raw,@(millis())]] toString];
    if (![error isEqual:@""]) return error?:@"Failed to load profile.";
    b.cacheFile=path; b.unreadable=NO; b.storageError=@"";
    return @"";
}
- (void)saveHistory {
    if (![self.js[@"historyDirty"] toBool]) return;
    self.lastSave=millis();
    BOOL success=YES;
    for (BrokerSession *b in self.sessions.allValues) {
        if (b.unreadable || !b.cacheFile.length) continue;
        NSString *json=[[self.js[@"archive"] callWithArguments:@[b.source]] toString];
        if ([json hasPrefix:@"{"] && [json writeToFile:b.cacheFile atomically:YES encoding:NSUTF8StringEncoding error:NULL]) {
            b.storageError=@"";
        } else {
            success=NO; b.storageError=@"Unable to save history on this Mac.";
        }
    }
    if (success) self.js[@"historyDirty"]=@NO;
}
- (void)refresh:(BOOL)force {
    double now=millis();
    NSDictionary *data=[[self.js[@"summary"] callWithArguments:@[@(now),self.network]] toDictionary];
    NSStatusBarButton *b=self.item.button;
    NSImage *logo=[data[@"icon"] boolValue]?self.logo:nil;
    b.image=logo; b.imagePosition=logo?NSImageLeft:NSNoImage;
    NSString *title=data[@"title"]?:@"MQTT";
    if (![title isEqualToString:b.title]) b.title=title.length?title:@"MQTT";
    NSMutableArray *lines=[NSMutableArray array];
    for (NSString *source in brokerIDs()) {
        BrokerSession *session=self.sessions[source];
        if (session.enabled) [lines addObject:[NSString stringWithFormat:@"%@ · %@ · %@",source,session.config[@"name"],session.phase?:@"Starting"]];
    }
    if (!lines.count) [lines addObject:@"MQTT Menubar · Click to set up a broker"];
    [lines addObject:data[@"info"]?:@""];
    b.toolTip=[lines componentsJoinedByString:@"\n"];
    if (force || now-self.lastDraw>1900) [self drawPanel];
}
- (void)preparePanel {
    WKWebViewConfiguration *cfg=[WKWebViewConfiguration new];
    cfg.websiteDataStore=WKWebsiteDataStore.nonPersistentDataStore;
    [cfg.userContentController addScriptMessageHandler:self name:@"mqttmenubar"];
    self.web=[[WKWebView alloc] initWithFrame:NSMakeRect(0,0,432,724) configuration:cfg];
    self.web.navigationDelegate=self;
    NSViewController *vc=[NSViewController new]; vc.view=self.web;
    self.popover=[NSPopover new]; self.popover.delegate=self;
    self.popover.behavior=NSPopoverBehaviorTransient; self.popover.animates=NO;
    self.popover.contentViewController=vc;
    self.popover.appearance=[NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
    [self loadPanel];
}
- (void)loadPanel {
    self.webReady=NO;
    NSString *html=resource(@"dashboard",@"html");
    html=[html stringByReplacingOccurrencesOfString:@"/*CORE*/" withString:resource(@"model",@"js")?:@""];
    html=[html stringByReplacingOccurrencesOfString:@"/*UI*/" withString:resource(@"ui",@"js")?:@""];
    [self.web loadHTMLString:html?:@"Could not load MQTT Menubar" baseURL:nil];
}
- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    self.webReady=YES; [self drawPanel];
}
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)webView { [self loadPanel]; }
- (void)drawPanel {
    if (!self.webReady || !self.popover.isShown) return;
    self.lastDraw=millis();
    NSString *json=[[self.js[@"viewJSON"] callWithArguments:@[@(self.lastDraw),self.network,@(self.hours),@(self.active)]] toString];
    if (![json hasPrefix:@"{"]) return;
    [self.web callAsyncJavaScript:@"window.paint(payload, page, notice)" arguments:@{@"payload":json,
        @"page":self.pendingPage?:@"",@"notice":self.notice?:@""} inFrame:nil inContentWorld:WKContentWorld.pageWorld
        completionHandler:nil];
    self.pendingPage=nil; self.notice=nil;
}
- (void)openPage:(NSString *)page {
    self.pendingPage=page; self.active=-1;
    if (!self.popover.isShown) {
        NSStatusBarButton *b=self.item.button;
        NSScreen *screen=b.window.screen?:NSScreen.mainScreen;
        self.popover.contentSize=NSMakeSize(432,MIN(724,MAX(380,screen.visibleFrame.size.height-54)));
        [NSApp activateIgnoringOtherApps:YES];
        [self.popover showRelativeToRect:b.bounds ofView:b preferredEdge:NSMinYEdge];
        [self.popover.contentViewController.view.window makeKeyWindow];
    }
    [self drawPanel];
}
- (void)popoverDidClose:(NSNotification *)notification {
    [self.js[@"forgetDiscovery"] callWithArguments:@[]];
    for (BrokerSession *b in self.sessions.allValues) {
        if (b.scan.length) { b.scan=nil; b.scanUntil=0; [b restart:nil]; }
    }
    self.active=-1;
    if (self.webReady) [self.web evaluateJavaScript:@"closeEditor()" completionHandler:nil];
}
- (void)showChoice:(NSMenuItem *)item {
    [self performSelector:@selector(openPage:) withObject:item.representedObject afterDelay:0.1];
}
- (void)statusClick:(id)sender {
    NSEvent *event=NSApp.currentEvent;
    if (event.type==NSEventTypeRightMouseUp || (event.modifierFlags&NSEventModifierFlagControl)) {
        [self.popover close];
        NSMenu *menu=[[NSMenu alloc] initWithTitle:@"MQTT Menubar"];
        for (NSArray *choice in @[@[@"Dashboard",@"home"],@[@"Browse Topics…",@"browse"],@[@"Edit Dashboard and Menu Bar…",@"layout"],
                                  @[@"MQTT Settings…",@"mqtt"],@[@"Diagnostics…",@"diag"]]) {
            NSMenuItem *entry=[menu addItemWithTitle:choice[0] action:@selector(showChoice:) keyEquivalent:@""];
            entry.target=self; entry.representedObject=choice[1];
        }
        [menu addItemWithTitle:@"Reconnect" action:@selector(restart:) keyEquivalent:@""].target=self;
        [menu addItem:NSMenuItem.separatorItem];
        [menu addItemWithTitle:@"Quit MQTT Menubar" action:@selector(terminate:) keyEquivalent:@"q"].target=NSApp;
        NSStatusBarButton *b=self.item.button;
        [menu popUpMenuPositioningItem:nil atLocation:NSMakePoint(0,NSMaxY(b.bounds)+3) inView:b];
    } else if (self.popover.isShown) [self.popover close];
    else [self openPage:@"home"];
}
- (NSString *)applyBroker:(NSDictionary *)m session:(BrokerSession *)b {
    NSString *host=textValue(m[@"host"]),*user=textValue(m[@"user"]);
    NSString *password=textValue(m[@"pass"]),*name=textValue(m[@"name"]);
    NSInteger port=[m[@"port"] integerValue],stale=[m[@"stale"] integerValue];
    BOOL tls=[m[@"tls"] boolValue];
    if (!host.length || !clean(host,255) || [host rangeOfCharacterFromSet:
        [NSCharacterSet characterSetWithCharactersInString:@" /?#@"]].location!=NSNotFound || port<1 || port>65535)
        return @"Enter a host and a port from 1 to 65535.";
    if (!clean(user,1024)||!clean(password,2048)||!clean(name,100)||stale<0||stale>1440) return @"Check settings and stale interval.";
    if (password.length && !user.length) return @"Enter a username for this password.";
    BOOL changed=![host isEqual:b.config[@"host"]]||port!=[b.config[@"port"] integerValue]||
        tls!=[b.config[@"tls"] boolValue]||![user isEqual:b.config[@"user"]];
    NSString *old=b.secretID;
    NSString *secret=([m[@"clear"] boolValue]||changed)?@"":old;
    if (password.length) {
        secret=NSUUID.UUID.UUIDString;
        if (!addSecret(secret,password)) return @"Could not save the password to Keychain.";
    }
    [self saveHistory];
    if ([self.js[@"historyDirty"] toBool]) {
        if (password.length) SecItemDelete((__bridge CFDictionaryRef)credentials(secret));
        return @"Could not save current history. Check available disk space.";
    }
    NSDictionary *updated=@{@"host":host,@"port":@(port),@"user":user,@"tls":@(tls),
        @"stale":@(stale),@"name":name.length?name:brokerName(b.source),@"secret":secret,
        @"enabled":@([m[@"enabled"] boolValue])};
    if (changed || b.unreadable) {
        NSString *error=[self loadBroker:b config:updated];
        if (error.length) {
            if (password.length) SecItemDelete((__bridge CFDictionaryRef)credentials(secret));
            return error;
        }
    }
    [b disconnect];
    [self.js[@"forgetDiscovery"] callWithArguments:@[b.source]];
    b.scan=nil; b.scanUntil=0; self.active=-1;
    b.secretID=secret; b.config=updated;
    [self.prefs setObject:updated forKey:brokerPref(b.source)];
    if (old.length && ![old isEqual:secret]) SecItemDelete((__bridge CFDictionaryRef)credentials(old));
    b.accepted=b.rejected=0;
    self.pendingPage=@"home";
    [b restart:nil];
    return @"";
}
- (void)userContentController:(WKUserContentController *)ctrl didReceiveScriptMessage:(WKScriptMessage *)msg {
    if (!msg.frameInfo.isMainFrame || msg.webView!=self.web || ![msg.body isKindOfClass:NSDictionary.class]) return;
    NSDictionary *m=msg.body;
    NSString *cmd=textValue(m[@"cmd"]);
    BrokerSession *b=self.sessions[textValue(m[@"source"])];
    if (([cmd isEqual:@"mqtt"] || [cmd isEqual:@"scan"] || [cmd isEqual:@"sample"]) && !b) return;
    if ([cmd isEqual:@"graph"]) {
        self.active=[m[@"index"] integerValue];
        if ([@[@1,@6,@24,@168] containsObject:m[@"hours"]]) {
            self.hours=[m[@"hours"] integerValue]; [self.prefs setInteger:self.hours forKey:@"hours"];
        }
    } else if ([cmd isEqual:@"scan"]) {
        if (!b.enabled) return;
        NSString *filter=textValue(m[@"filter"]);
        if (filter.length && (!clean(filter,2048) || ![filter hasSuffix:@"#"] ||
            (filter.length>1 && ![filter hasSuffix:@"/#"]) || [filter containsString:@"+"] ||
            [filter rangeOfString:@"#"].location!=filter.length-1)) {
            self.notice=@"Use # or a prefix such as home/#.";
        } else if (filter.length || b.scan.length) {
            if (filter.length) [self.js[@"forgetDiscovery"] callWithArguments:@[b.source]];
            b.scan=filter; b.scanUntil=filter.length?millis()+60000:0;
            [b restart:nil];
        }
    } else if ([cmd isEqual:@"sample"]) {
        NSString *str=[[self.js[@"sampleJSON"] callWithArguments:@[textValue(m[@"topic"]),b.source]] toString];
        [self.web callAsyncJavaScript:@"window.showSample(data)" arguments:@{@"data":str}
            inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
        return;
    } else if ([cmd isEqual:@"layout"]) {
        NSMutableDictionary *before=[NSMutableDictionary dictionary];
        for (BrokerSession *session in self.sessions.allValues) {
            if (session.unreadable) { self.notice=@"Resolve the saved profile error in Diagnostics first."; [self drawPanel]; return; }
            before[session.source]=[NSSet setWithArray:session.selectedTopics];
        }
        NSString *error=[[self.js[@"configure"] callWithArguments:@[m[@"config"]?:@{}]] toString];
        if (error.length) { self.notice=error; }
        else {
            self.active=-1;
            self.pendingPage=[m[@"back"] isEqual:@"layout"]?@"layout":@"home";
            [self saveHistory];
            for (BrokerSession *session in self.sessions.allValues) {
                BOOL needs=session.scan.length || ![before[session.source] isEqualToSet:[NSSet setWithArray:session.selectedTopics]];
                session.scan=nil; session.scanUntil=0;
                if (needs) [session restart:nil];
            }
        }
    } else if ([cmd isEqual:@"mqtt"]) {
        self.notice=[self applyBroker:m session:b];
    } else if ([cmd isEqual:@"restart"]) {
        if (b) [b restart:nil]; else [self restart:nil];
    }
    else if ([cmd isEqual:@"quit"]) { [NSApp terminate:nil]; return; }
    [self refresh:YES];
}
@end

// Exercise the native receive path without opening sockets or touching preferences.
static BOOL testFourSessions(JSContext *js) {
    NSMutableDictionary *brokers=[NSMutableDictionary dictionary];
    NSMutableArray *items=[NSMutableArray array];
    for (NSString *key in brokerIDs()) {
        BrokerSession *session=[BrokerSession new];
        session.js=js; session.source=key;
        session.config=@{@"host":@"test.example",@"enabled":@YES,@"stale":@15,@"secret":@"test-reference"};
        session.stage=3; session.phase=@"Test";
        session.buffer=[NSMutableData data];
        brokers[key]=session;
        [items addObject:@{@"source":key,@"topic":@"volts",@"path":@"",@"pin":@YES,
            @"label":key,@"short":key,@"unit":@"V",@"precision":@0}];
    }
    NSDictionary *layout=@{@"items":items,@"labels":@YES,@"icon":@YES};
    if (![[[js[@"configure"] callWithArguments:@[layout]] toString] isEqual:@""]) return NO;
    // Deliver the first part of every frame before completing any session.
    const uint8_t prefix[]={0x30,9,0,5};
    for (BrokerSession *session in brokers.allValues) {
        [session.buffer appendBytes:prefix length:sizeof prefix];
        [session parseFrames];
        if (session.accepted) return NO;
    }
    NSMutableDictionary *servers=[NSMutableDictionary dictionary];
    uint8_t digit='1';
    for (NSString *key in brokerIDs()) {
        BrokerSession *session=brokers[key];
        const uint8_t tail[]={'v','o','l','t','s',digit++,'2'};
        [session.buffer appendBytes:tail length:sizeof tail];
        [session parseFrames];
        if (session.accepted!=1 || session.network[@"secret"] ||
            ![session.selectedTopics isEqual:@[@"volts"]]) return NO;
        servers[key]=session.network;
    }
    NSDictionary *net=@{@"servers":servers};
    NSDictionary *bar=[[js[@"summary"] callWithArguments:@[@(millis()),net]] toDictionary];
    if (![bar[@"title"] isEqual:@"A 12V  B 22V  C 32V  D 42V"]) return NO;
    BrokerSession *c=brokers[@"C"];
    [c disconnect];
    servers[@"C"]=c.network;
    bar=[[js[@"summary"] callWithArguments:@[@(millis()),net]] toDictionary];
    return !js.exception && [bar[@"title"] isEqual:@"A 12V  B 22V  !C 32V  D 42V"];
}

int main(int argc,const char **argv) {
    @autoreleasepool {
        if (argc==3 && !strcmp(argv[1],"--self-test")) {
            JSContext *js=engine();
            NSString *test=[NSString stringWithContentsOfFile:[NSString stringWithUTF8String:argv[2]] encoding:NSUTF8StringEncoding error:NULL];
            if (!js || !test || !resource(@"ui",@"js") || !resource(@"dashboard",@"html")) return 1;
            JSValue *result=[js evaluateScript:test];
            if (js.exception || ![[result toString] isEqual:@"OK"]) { NSLog(@"Tests failed: %@",js.exception?:result); return 1; }
            MQPacket p; MQEvent e; uint8_t ok[]={32,2,0,0};
            const char *testFilters[]={"site/a","site/b"};
            if (!mq_connect(&p,"MQTTMenu","","") || !mq_subscribe(&p,testFilters,2) ||
                mq_read(ok,sizeof ok,&e)!=1 || e.type!=2) return 1;
            NSDictionary *row=@{@"topic":@"demo/test", @"path":@"/reading", @"label":@"Air",
                @"pin":@YES, @"unit":@"°F", @"short":@"", @"precision":@1};
            NSDictionary *layout=@{@"items":@[row],@"labels":@YES,@"icon":@YES};
            NSString *problem=[[js[@"configure"] callWithArguments:@[layout]] toString];
            if (problem.length || ![[js[@"ingest"] callWithArguments:@[@"demo/test",@"{\"reading\":72.4}",
                @1800000000000,@NO,@""]] toBool]) return 1;
            NSDictionary *net=@{@"connected":@YES, @"stale":@15, @"denied":@[]};
            NSDictionary *bar=[[js[@"summary"] callWithArguments:@[@1800000000000,net]] toDictionary];
            if (![bar[@"title"] isEqual:@"Air 72.4°F"]) { NSLog(@"Menu test failed: %@",bar); return 1; }
            if (!testFourSessions(js)) { NSLog(@"Four-broker MQTT test failed: %@",js.exception); return 1; }
            puts("MQTT Menubar four-broker self-test passed.");
            return 0;
        }
        NSApplication *app=NSApplication.sharedApplication;
        __attribute__((objc_precise_lifetime)) MQTTMenubarApp *delegate=[MQTTMenubarApp new];
        app.delegate=delegate;
        [app setActivationPolicy:NSApplicationActivationPolicyAccessory];
        [app run];
    }
    return 0;
}
