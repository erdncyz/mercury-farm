// ============================================================================
// PASSING EXAMPLE TEST — opens a page in Chrome on the reserved device, presses its
// button, verifies the heading, exits 0. The run ends as "Passed" on Builds.
//
// Usage:
//   npm install
//   export MERCURY_BASE_URL=... MERCURY_TOKEN=...
//   node web-test-pass.mjs
//
// ============================================================================
// BAŞARILI ÖRNEK TEST — ayrılan cihazda Chrome'da bir sayfa açar, düğmesine basar,
// başlığı doğrular, exit 0 ile biter. Koşum Builds'de "Passed" olur.
import {withAndroidPage} from './android-session.mjs'

const runName = process.env.MERCURY_RUN ||
    `web-pass-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`

await withAndroidPage(runName, async ({page}) => {
    // Step 1: open a page. For your own app: await page.goto('https://YOUR_APP')
    // Adım 1: bir sayfa aç. Kendi uygulaman için: await page.goto('https://YOUR_APP')
    await page.setContent(`
        <h1>Mercury</h1>
        <button onclick="document.querySelector('h1').textContent = 'Pressed / Basıldı'">Press / Bas</button>
    `)
    console.log('Page opened / Sayfa açıldı')

    // Step 2: press the button, verify the heading / Adım 2: düğmeye bas, başlığı doğrula
    await page.click('button')
    const heading = await page.textContent('h1')
    if (heading !== 'Pressed / Basıldı') {
        throw new Error(`Unexpected heading / Beklenmeyen başlık: ${heading}`)
    }
    console.log(`Heading verified / Başlık doğrulandı: "${heading}"`)

    console.log('')
    console.log('✅ TEST PASSED / TEST BAŞARILI')
})
