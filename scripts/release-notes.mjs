#!/usr/bin/env node
// Prints the notes of a GitHub Release: the version's section of CHANGELOG.md.
//
// Usage: node scripts/release-notes.mjs <version> <owner/repo> [changelog]

import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'

export function releaseNotes(changelog, version, repository) {
    const sections = changelog.split(/^(?=## )/m).slice(1)
    const versionOf = section => /^## \[(\d+\.\d+\.\d+)\]/.exec(section)?.[1]
    const index = sections.findIndex(section => versionOf(section) === version)
    const body = sections[index]?.replace(/^## .*\n/, '').replace(/\n---\s*$/, '').trim()
    if (!body) {
        throw new Error(`CHANGELOG.md has no entries for ${version}`)
    }

    // On the release page a relative link would not lead into the repository.
    const url = `https://github.com/${repository}`
    const notes = body.replace(/\]\((?![a-z]+:|#)(?:\.\/)?([^)]+)\)/g, `](${url}/blob/v${version}/$1)`)
    const previous = sections.slice(index + 1).map(versionOf).find(Boolean)
    return previous ? `${notes}\n\n**Full Changelog**: ${url}/compare/v${previous}...v${version}\n` : `${notes}\n`
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [version, repository, file = new URL('../CHANGELOG.md', import.meta.url)] = process.argv.slice(2)
    try {
        process.stdout.write(releaseNotes(readFileSync(file, 'utf8'), version, repository))
    }
    catch (error) {
        console.error(error.message)
        process.exitCode = 1
    }
}
