import {appendFile, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

/** A program on the PATH in place of Xcode's. It notes each call and what it was given to read. */
export const useFakeXcrun = async(t, script) => {
    const bin = await mkdtemp(join(tmpdir(), 'mercury-xcrun-'))
    const {PATH} = process.env
    t.after(() => {
        process.env.PATH = PATH
        return rm(bin, {recursive: true})
    })
    process.env.PATH = `${bin}:${PATH}`
    const calls = join(bin, 'calls')
    await appendFile(calls, '')
    await writeFile(join(bin, 'xcrun'), `#!/bin/sh\ncalls='${calls}'\n${script}\n`, {mode: 0o755})
    return async() => (await readFile(calls, 'utf8')).split('\n').filter(Boolean)
}

/** For this test, the Mac has a simulator with one photo, and nothing else in its home folder. */
export const useSimulatorHome = async(t, serial) => {
    const home = await mkdtemp(join(tmpdir(), 'mercury-simulator-'))
    const {HOME} = process.env
    t.after(() => {
        process.env.HOME = HOME
        return rm(home, {recursive: true})
    })
    process.env.HOME = home
    const media = join(home, 'Library/Developer/CoreSimulator/Devices', serial, 'data/Media')
    await mkdir(media, {recursive: true})
    await writeFile(join(media, 'photo.jpg'), 'photo\n')
    return home
}
