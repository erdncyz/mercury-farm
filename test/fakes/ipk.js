import {gzipSync} from 'node:zlib'

const tar = files => Buffer.concat([
    ...Object.entries(files).flatMap(([name, content]) => {
        const data = Buffer.from(content)
        const header = Buffer.alloc(512)
        header.write(name, 0)
        header.write('0000644\0', 100)
        header.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124)
        header.write('ustar\0', 257)
        return [header, data, Buffer.alloc((512 - data.length % 512) % 512)]
    }),
    Buffer.alloc(1024)
])

const ar = files => Buffer.concat([
    Buffer.from('!<arch>\n'),
    ...Object.entries(files).flatMap(([name, data]) => [
        Buffer.from(`${name.padEnd(16)}${'0'.padEnd(12)}${'0'.padEnd(6)}${'0'.padEnd(6)}${'100644'.padEnd(8)}${String(data.length).padEnd(10)}\`\n`),
        data,
        Buffer.alloc(data.length % 2, '\n')
    ])
])

/** An app for LG TVs, built the way LG's packager does it. */
export const ipk = (id = 'com.example.fresh', control = `Package: ${id}\nVersion: 1.2.3\nSection: misc\n`) => ar({
    'debian-binary': Buffer.from('2.0\n1'),
    'control.tar.gz': gzipSync(tar({'./': '', './control': control})),
    'data.tar.gz': gzipSync(tar({[`usr/palm/applications/${id}/appinfo.json`]: JSON.stringify({id})}))
})
