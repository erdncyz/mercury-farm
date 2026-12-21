import assert from 'node:assert/strict'
import test from 'node:test'
import {execFileSync} from 'node:child_process'
import {quoteShellArg} from '../lib/util/shell-quote.js'

// printf only prints its argument: if quoting failed, the output would differ.
const echo = value => execFileSync('/bin/sh', ['-c', 'printf %s ' + quoteShellArg(value)]).toString()

test('passes text through the shell unchanged', () => {
    for (const value of ['cihantest36+1012@gmail.com', "it's", 'a b  c', '$(echo injected)', '`echo injected`; echo x', 'çğüşİ 漢字', '']) {
        assert.equal(echo(value), value)
    }
})

test('turns a quote into a closed, escaped and reopened quote', () => {
    assert.equal(quoteShellArg("it's"), "'it'\\''s'")
})
