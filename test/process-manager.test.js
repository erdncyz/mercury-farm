import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import test from 'node:test'
import {ProcessManager, ResourcePool} from '../lib/util/ProcessManager.js'

class FakeChild extends EventEmitter {
    exitCode = null
    signalCode = null
    killed = false

    kill(signal) {
        this.killed = true
        this.signalCode = signal
        setImmediate(() => this.emit('exit', null, signal))
        return true
    }
}

test('kills a child whose process was removed while spawn() was pending', async() => {
    const child = new FakeChild()
    let finishSpawn
    const manager = new ProcessManager({
        spawn: () => new Promise(resolve => {
            finishSpawn = () => resolve(child)
        })
    }, {killTimeout: 100})

    await manager.create('dev', {})
    const started = manager.start('dev')
    await new Promise(r => setImmediate(r))

    await manager.remove('dev')
    finishSpawn()

    assert.equal(await started, false)
    assert.equal(child.killed, true)
})

test('kills the previous live child before spawning a replacement', async() => {
    const children = []
    const manager = new ProcessManager({
        spawn: () => {
            const child = new FakeChild()
            children.push(child)
            setImmediate(() => child.emit('message', 'ready'))
            return child
        }
    }, {killTimeout: 100})

    await manager.create('dev', {})
    assert.equal(await manager.start('dev'), true)
    assert.equal(await manager.start('dev', true), true)

    assert.equal(children.length, 2)
    assert.equal(children[0].killed, true)
    assert.equal(children[1].killed, false)
    await manager.cleanup()
})

test('a worker that takes its time to stop does not count as running, and the next one waits for its end', async() => {
    const turn = () => new Promise(resolve => setImmediate(resolve))
    const children = []
    const manager = new ProcessManager({
        spawn: () => {
            const child = new FakeChild()
            child.kill = () => (child.killed = true)
            children.push(child)
            setImmediate(() => child.emit('message', 'ready'))
            return child
        }
    }, {killTimeout: 60000})

    await manager.create('phone', {})
    await manager.start('phone')
    const stopped = manager.stop('phone')
    assert.equal(manager.get('phone').state, 'waiting')

    const started = manager.start('phone')
    await turn()
    assert.equal(children[0].killed, true)
    assert.equal(children.length, 1)

    children[0].exitCode = 0
    children[0].emit('exit', 0, null)
    await stopped
    assert.equal(await started, true)
    assert.equal(children.length, 2)
    assert.equal(manager.get('phone').state, 'running')
})

test('a worker that gets ready while it is being stopped does not count as running', async() => {
    const {promise: cleanedUp, resolve: cleanUp} = Promise.withResolvers()
    const child = new FakeChild()
    const manager = new ProcessManager({spawn: () => child, onCleanup: () => cleanedUp}, {killTimeout: 1000})

    await manager.create('phone', {})
    const started = manager.start('phone')
    await new Promise(setImmediate)
    const stopped = manager.stop('phone')
    child.emit('message', 'ready')
    cleanUp()
    await stopped
    assert.equal(await started, false)
    assert.equal(manager.get('phone').state, 'waiting')
})

test('a stop that is still tidying up leaves the next worker alone', async() => {
    const {promise: cleanedUp, resolve: cleanUp} = Promise.withResolvers()
    const children = []
    const manager = new ProcessManager({
        spawn: () => {
            const child = new FakeChild()
            children.push(child)
            setImmediate(() => child.emit('message', 'ready'))
            return child
        },
        onCleanup: () => cleanedUp
    }, {killTimeout: 1000})

    await manager.create('phone', {})
    await manager.start('phone')
    const stopped = manager.stop('phone')
    assert.equal(await manager.start('phone'), true)
    cleanUp()
    await stopped
    assert.deepEqual(children.map(({killed}) => killed), [true, false])
    assert.equal(manager.get('phone').state, 'running')
})

test('restarts a signalled worker instead of leaving a dead process marked running', async(t) => {
    t.mock.timers.enable({apis: ['setTimeout']})
    const children = []
    const errors = []
    const manager = new ProcessManager({
        spawn: () => {
            const child = new FakeChild()
            children.push(child)
            setImmediate(() => child.emit('message', 'ready'))
            return child
        },
        onError: (id, context, error) => errors.push(error)
    }, {killTimeout: 100})

    await manager.create('iphone', {})
    await manager.start('iphone')
    children[0].signalCode = 'SIGKILL'
    children[0].emit('exit', null, 'SIGKILL')
    await new Promise(resolve => setImmediate(resolve))

    assert.equal(manager.get('iphone').state, 'waiting')
    assert.equal(errors.length, 1)
    t.mock.timers.tick(2000)
    await new Promise(resolve => setImmediate(resolve))
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(children.length, 2)
    assert.equal(manager.get('iphone').state, 'running')
    await manager.cleanup()
})

test('a worker that cannot be started after a crash is tried again until it can', async(t) => {
    t.mock.timers.enable({apis: ['setTimeout']})
    const pass = async() => {
        for (let turn = 0; turn < 3; turn++) {
            await new Promise(resolve => setImmediate(resolve))
        }
        t.mock.timers.tick(2000)
    }
    const children = []
    // What the system says when it has no process or port left, once before and once after the start of a child.
    const failures = [undefined, () => Promise.reject(new Error('listen EADDRINUSE')), child => {
        child.exitCode = -35
        setImmediate(() => child.emit('error', new Error('spawn EAGAIN')))
        return child
    }]
    const manager = new ProcessManager({
        spawn: () => {
            const child = new FakeChild()
            children.push(child)
            const fail = failures[children.length - 1]
            if (fail) {
                return fail(child)
            }
            setImmediate(() => child.emit('message', 'ready'))
            return child
        }
    }, {killTimeout: 100})

    await manager.create('phone', {})
    assert.equal(await manager.start('phone'), true)
    children[0].exitCode = 1
    children[0].emit('exit', 1, null)
    for (let attempt = 0; attempt < 5; attempt++) {
        await pass()
    }
    assert.equal(children.length, 4)
    assert.equal(manager.get('phone').state, 'running')
    await manager.cleanup()
})

test('passes on what a worker says, and waits as long as it asks for before the next start', async(t) => {
    t.mock.timers.enable({apis: ['setTimeout']})
    const turn = () => new Promise(resolve => setImmediate(resolve))
    const children = []
    const manager = new ProcessManager({
        spawn: () => {
            children.push(new FakeChild())
            return children.at(-1)
        },
        onMessage: (id, context, message) => {
            context.heard = message
        },
        restartDelay: (id, context) => context.heard?.wait
    }, {killTimeout: 100})
    const fail = async message => {
        const child = children.at(-1)
        if (message) {
            child.emit('message', message)
        }
        child.exitCode = 1
        child.emit('exit', 1, null)
        await turn()
    }

    await manager.create('iphone', {})
    manager.start('iphone')
    await turn()
    await fail()
    t.mock.timers.tick(2000)
    await turn()
    assert.equal(children.length, 2)

    await fail({wait: 60000})
    assert.deepEqual(manager.get('iphone').context.heard, {wait: 60000})
    t.mock.timers.tick(59999)
    await turn()
    assert.equal(children.length, 2)
    assert.deepEqual(manager.idsWithoutWorker, ['iphone'])
    t.mock.timers.tick(1)
    await turn()
    assert.equal(children.length, 3)
    children.at(-1).exitCode = 0
    await manager.cleanup()
})

test('does not restart a removed device when its delayed crash retry expires', async(t) => {
    t.mock.timers.enable({apis: ['setTimeout']})
    let starts = 0
    const child = new FakeChild()
    const manager = new ProcessManager({
        spawn: () => {
            starts += 1
            setImmediate(() => child.emit('message', 'ready'))
            return child
        }
    }, {killTimeout: 100})

    await manager.create('iphone', {})
    await manager.start('iphone')
    child.signalCode = 'SIGKILL'
    child.emit('exit', null, 'SIGKILL')
    await new Promise(resolve => setImmediate(resolve))
    await manager.remove('iphone')
    await manager.create('iphone', {})
    t.mock.timers.tick(2000)
    await new Promise(resolve => setImmediate(resolve))

    assert.equal(starts, 1)
    assert.equal(manager.get('iphone').state, 'waiting')
    await manager.cleanup()
})

test('waits for a worker to exit before releasing its resources', async() => {
    const child = new FakeChild()
    let finishExit
    child.kill = signal => {
        child.killed = true
        finishExit = () => {
            child.signalCode = signal
            child.emit('exit', null, signal)
        }
        return true
    }
    const manager = new ProcessManager({
        spawn: () => {
            setImmediate(() => child.emit('message', 'ready'))
            return child
        }
    }, {killTimeout: 1000})

    await manager.create('iphone', {})
    await manager.start('iphone')
    const removal = manager.remove('iphone')
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(manager.has('iphone'), true)
    finishExit()
    await removal
    assert.equal(manager.has('iphone'), false)
})

test('concurrent detach and shutdown release a worker port exactly once', async() => {
    const pool = new ResourcePool([8101])
    const child = new FakeChild()
    let finishExit
    let cleanups = 0
    child.kill = signal => {
        finishExit = () => {
            child.signalCode = signal
            child.emit('exit', null, signal)
        }
        return true
    }
    const manager = new ProcessManager({
        spawn: () => {
            setImmediate(() => child.emit('message', 'ready'))
            return child
        },
        onCleanup: () => { cleanups += 1 }
    }, {killTimeout: 1000, resourcePool: pool})

    await manager.create('iphone', {}, {resourceCount: 1})
    await manager.start('iphone')
    const first = manager.remove('iphone')
    const second = manager.remove('iphone')
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(pool.availableCount, 0)
    assert.equal(cleanups, 1)
    finishExit()
    await Promise.all([first, second])
    assert.equal(pool.availableCount, 1)
    assert.equal(manager.has('iphone'), false)
})
