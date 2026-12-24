import assert from 'node:assert/strict'
import test from 'node:test'
import {releaseNotes} from '../scripts/release-notes.mjs'

const changelog = `# Changelog

---

## [Unreleased]

### Added / Eklendi

- Not released yet.

## [1.10.0] — 2026-01-02

### Fixed / Düzeltildi

- Fixed ([setup](docs/a.md#b), [site](https://example.com)).
- Düzeltildi.

## [1.1.0] — 2026-01-01

- First.
`

test('release notes are the section of that version, with links that work on the release page', () => {
    assert.equal(releaseNotes(changelog, '1.10.0', 'o/r'), `### Fixed / Düzeltildi

- Fixed ([setup](https://github.com/o/r/blob/v1.10.0/docs/a.md#b), [site](https://example.com)).
- Düzeltildi.

**Full Changelog**: https://github.com/o/r/compare/v1.1.0...v1.10.0
`)
    assert.equal(releaseNotes(changelog, '1.1.0', 'o/r'), '- First.\n')
})

test('a version without entries is an error', () => {
    assert.throws(() => releaseNotes(changelog, '1.2.0', 'o/r'), /no entries for 1\.2\.0/)
})
