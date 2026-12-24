import {execFile} from 'node:child_process'
import EventEmitter from 'node:events'
import {createHash} from 'node:crypto'
import {access, mkdir, rename, rm, writeFile} from 'node:fs/promises'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {AxeClient, findAxe} from './axe.js'

// iOS Simulator helpers shared by the iOS provider and its device workers.

const run = promisify(execFile)

async function xcrun(args, timeout = 120000) {
    try {
        return (await run('xcrun', args, {timeout, maxBuffer: 32 * 1024 * 1024})).stdout
    }
    catch (error) {
        const detail = [error.stderr, error.stdout].filter(Boolean).join('\n').trim()
        throw new Error(`xcrun ${args.slice(0, 2).join(' ')} failed: ${detail || error.message}`, {cause: error})
    }
}

// The first start of a new simulator takes minutes.
const BOOT_MS = 5 * 60 * 1000

/** simctl calls a simulator booted as soon as its system starts; there is a picture up to a minute later. */
export async function waitForBoot(udid) {
    const waiting = run('xcrun', ['simctl', 'bootstatus', udid], {timeout: BOOT_MS})
    // Without its worker it would go on waiting for a simulator that was switched off meanwhile.
    const end = () => waiting.child.kill()
    process.once('exit', end)
    try {
        await waiting
    }
    finally {
        process.removeListener('exit', end)
    }
}

// com.apple.CoreSimulator.SimRuntime.iOS-27-2 -> {platform: 'iOS', version: '27.2'}. Device-specific
// runtimes carry a suffix: the iPhone Duo's is SimRuntime.iOS-27-2-iPhone19-4.
export function parseRuntime(runtime) {
    const match = /SimRuntime\.([A-Za-z]+)-(\d+(?:-\d+)*)(?:-[A-Za-z][\w-]*)?$/.exec(String(runtime || ''))
    return match ? {platform: match[1], version: match[2].replace(/-/g, '.')} : null
}

// The iPhone Duo folds; others may follow under the same device type naming.
export const isFoldableDeviceType = deviceType => /iPhone-Duo/i.test(String(deviceType || ''))

/** Available iOS and tvOS simulators from `simctl list devices -j`: udid, name, platform, version, state, foldable. */
export function parseSimulatorList(json) {
    const devices = JSON.parse(json)?.devices || {}
    return Object.entries(devices).flatMap(([runtime, sims]) => {
        const parsed = parseRuntime(runtime)
        if (!parsed || !['iOS', 'tvOS'].includes(parsed.platform)) {
            return []
        }
        return sims
            .filter(sim => sim.isAvailable !== false && sim.udid)
            .map(sim => ({
                udid: sim.udid,
                name: sim.name,
                platform: parsed.platform,
                version: parsed.version,
                state: sim.state,
                deviceType: sim.deviceTypeIdentifier || '',
                foldable: isFoldableDeviceType(sim.deviceTypeIdentifier)
            }))
    })
}

/** What simctl says about one simulator. A busy Mac takes its time for that. */
export async function findSimulator(udid) {
    const simulators = parseSimulatorList(await xcrun(['simctl', 'list', 'devices', '-j']))
    return simulators.find(simulator => simulator.udid === udid)
}

// Poses as hinge angles: DeviceHub's Closed, Partially Open (about 128 degrees) and Open.
export const POSE_ANGLES = Object.freeze({closed: 0, partial: 128, open: 180})

// Xcode 27 has no simctl command for the iPhone Duo's poses; DeviceHub sets them
// with buttons. SpringBoard's display tool service (SBSDisplayToolServiceConnection)
// moves the hinge the same way from inside the simulator, for a process that has
// the com.apple.springboard.sbdisplay.service entitlement. This helper is built for
// the simulator with that entitlement and run with `simctl spawn`, so it needs no
// window or accessibility access. Approach from devicehubctl (MIT,
// https://github.com/ChrisThoma/devicehubctl).
const HINGE_HELPER_SOURCE = `#import <Foundation/Foundation.h>
#import <dlfcn.h>
typedef struct { long long w[8]; } Swap;
@interface SBSDisplayToolServiceConnection : NSObject
- (void)swapDisplayWithSettings:(Swap)s completionHandler:(void (^)(NSError *))c;
- (void)unlockForTestingWithCompletion:(void (^)(void))c;
@end
int main(int argc, char **argv) { @autoreleasepool {
  if (argc != 3) { fprintf(stderr, "usage: hinge <degrees> <seconds>\\n"); return 2; }
  dlopen("/System/Library/PrivateFrameworks/SpringBoardServices.framework/SpringBoardServices", RTLD_NOW);
  void *sbf = dlopen("/System/Library/PrivateFrameworks/SpringBoardFoundation.framework/SpringBoardFoundation", RTLD_NOW);
  BOOL (*parse)(NSArray *, Swap *, NSError **) = dlsym(sbf, "SBFDisplayToolSwapSettingsFromArguments");
  Class cls = NSClassFromString(@"SBSDisplayToolServiceConnection");
  if (!parse || !cls) { fprintf(stderr, "This simulator runtime has no hinge service\\n"); return 3; }
  NSArray *args = @[[NSString stringWithFormat:@"-position=%.6f", atof(argv[1]) / 180],
                    [NSString stringWithFormat:@"-duration=%g", atof(argv[2])], @"-wait"];
  Swap s = {0}; NSError *e = nil;
  if (!parse(args, &s, &e)) { fprintf(stderr, "%s\\n", e.localizedDescription.UTF8String); return 2; }
  SBSDisplayToolServiceConnection *c = [cls new];
  __block NSError *result = nil;
  for (int tries = 0; tries < 20; tries++) {
    dispatch_semaphore_t done = dispatch_semaphore_create(0);
    [c swapDisplayWithSettings:s completionHandler:^(NSError *err) { result = err; dispatch_semaphore_signal(done); }];
    if (dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 60 * NSEC_PER_SEC))) {
      fprintf(stderr, "SpringBoard did not answer\\n"); return 1;
    }
    if (!result || ![result.localizedDescription containsString:@"in flight"]) break;
    usleep(500000);
  }
  if (result) { fprintf(stderr, "%s\\n", result.localizedDescription.UTF8String); return 1; }
  dispatch_semaphore_t unlocked = dispatch_semaphore_create(0);
  [c unlockForTestingWithCompletion:^{ dispatch_semaphore_signal(unlocked); }];
  dispatch_semaphore_wait(unlocked, dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC));
  return 0;
} }
`
const HINGE_ENTITLEMENTS = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>com.apple.springboard.sbdisplay.service</key><true/></dict></plist>
`

let hingeHelperBuild = null

/** Builds the hinge helper once per source version into the user's cache. */
export function hingeHelper(cacheDir = join(homedir(), 'Library/Caches/mercury-farm/simulator')) {
    hingeHelperBuild ??= (async() => {
        const hash = createHash('sha256').update(HINGE_HELPER_SOURCE).digest('hex').slice(0, 12)
        const path = join(cacheDir, `hinge-${hash}`)
        if (await access(path).then(() => true, () => false)) {
            return path
        }
        await mkdir(cacheDir, {recursive: true})
        const building = `${path}.${process.pid}`
        const source = `${building}.m`
        const entitlements = `${building}.plist`
        try {
            await writeFile(source, HINGE_HELPER_SOURCE)
            await writeFile(entitlements, HINGE_ENTITLEMENTS)
            await xcrun(['--sdk', 'iphonesimulator', 'clang', '-fobjc-arc', '-arch', 'arm64',
                '-mios-simulator-version-min=27.1', '-framework', 'Foundation',
                `-Wl,-sectcreate,__TEXT,__entitlements,${entitlements}`, source, '-o', building])
            await run('/usr/bin/codesign', ['-s', '-', '-f', building])
            await rename(building, path)
            return path
        }
        finally {
            await Promise.all([source, entitlements, building].map(file => rm(file, {force: true})))
        }
    })()
    // A failed build is retried on the next call
    hingeHelperBuild.catch(() => {
        hingeHelperBuild = null
    })
    return hingeHelperBuild
}

/** Folds or unfolds a foldable simulator: pose is closed, partial or open. */
export async function setPose(udid, pose, seconds = 1) {
    if (!Object.hasOwn(POSE_ANGLES, pose)) {
        throw new Error(`Unknown pose "${pose}" (closed, partial or open)`)
    }
    const axe = await findAxe()
    if (axe) {
        // Waits until the screens have switched, unlike the helper.
        await new AxeClient(axe, udid).hinge(pose)
    }
    else {
        const helper = await hingeHelper()
        await xcrun(['simctl', 'spawn', udid, helper, String(POSE_ANGLES[pose]), String(seconds)], 90000)
    }
    simulatorEvents.emit('screen', udid)
}

/** Emits 'screen' (udid) after the active screen of a foldable simulator changed: its pose or rotation. */
export const simulatorEvents = new EventEmitter()
