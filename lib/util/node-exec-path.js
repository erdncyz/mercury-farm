import fs from 'fs'
import path from 'path'

function isExecutable(file) {
    try {
        fs.accessSync(file, fs.constants.X_OK)
        return fs.statSync(file).isFile()
    }
    catch {
        return false
    }
}

// process.execPath is the resolved binary of the running Node. Package managers
// such as Homebrew delete that versioned directory on upgrade, so long-running
// providers must fall back to the node currently on PATH to keep forking workers.
export function resolveNodeExecPath({
    execPath = process.execPath,
    envPath = process.env.PATH || '',
    exists = isExecutable
} = {}) {
    if (exists(execPath)) {
        return execPath
    }

    const name = path.basename(execPath) || 'node'
    for (const dir of envPath.split(path.delimiter)) {
        if (!dir) {
            continue
        }
        const candidate = path.join(dir, name)
        if (exists(candidate)) {
            return candidate
        }
    }

    return execPath
}
