import {execFileSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

// The library with which node-saml checks signatures makes them, too.
const {SignedXml} = createRequire(createRequire(import.meta.url).resolve('@node-saml/node-saml'))('xml-crypto')

const CANONICAL = 'http://www.w3.org/2001/10/xml-exc-c14n#'

const makeKeys = () => {
    const folder = mkdtempSync(join(tmpdir(), 'saml-provider-'))
    const [key, cert] = ['key.pem', 'cert.pem'].map(name => join(folder, name))
    try {
        execFileSync('openssl', [
            'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', '/CN=Identity provider', '-keyout', key, '-out', cert
        ], {stdio: 'ignore'})
        return {privateKey: readFileSync(key, 'utf8'), cert: readFileSync(cert, 'utf8')}
    }
    finally {
        rmSync(folder, {recursive: true, force: true})
    }
}

/** An identity provider for SAML: its certificate (PEM), and the answers with which people come back from it. */
export const makeSamlProvider = () => {
    const {privateKey, cert} = makeKeys()

    const sign = (xml, id) => {
        const signer = new SignedXml({
            privateKey, canonicalizationAlgorithm: CANONICAL, signatureAlgorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256'
        })
        signer.addReference({
            xpath: `//*[@ID="${id}"]`,
            digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256',
            transforms: ['http://www.w3.org/2000/09/xmldsig#enveloped-signature', CANONICAL]
        })
        signer.computeSignature(xml, {location: {reference: `//*[@ID="${id}"]/*[local-name()="Issuer"]`, action: 'after'}})
        return signer.getSignedXml()
    }

    return {
        cert,
        /** The form that the browser of the person posts to Mercury. */
        answer: ({
            attributes = {},
            nameId = 'x-42',
            nameIdFormat = 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent',
            // What it signs: the assertion, the response around it, both or nothing.
            signs = ['assertion'],
            audience = 'mercury',
            // How many seconds from now the answer is good for.
            lasts = 300
        } = {}) => {
            const at = seconds => new Date(Date.now() + seconds * 1000).toISOString()
            const head = id => `ID="${id}" Version="2.0" IssueInstant="${at(0)}"><saml:Issuer>http://idp.example/</saml:Issuer>`
            const values = Object.entries(attributes).map(([name, value]) =>
                `<saml:Attribute Name="${name}"><saml:AttributeValue>${value}</saml:AttributeValue></saml:Attribute>`)
            const xml = '<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ' +
                `xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ${head('response')}` +
                '<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>' +
                `<saml:Assertion ${head('assertion')}` +
                `<saml:Subject><saml:NameID Format="${nameIdFormat}">${nameId}</saml:NameID>` +
                '<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">' +
                `<saml:SubjectConfirmationData NotOnOrAfter="${at(lasts)}"/></saml:SubjectConfirmation></saml:Subject>` +
                `<saml:Conditions NotBefore="${at(-600)}" NotOnOrAfter="${at(lasts)}">` +
                `<saml:AudienceRestriction><saml:Audience>${audience}</saml:Audience></saml:AudienceRestriction></saml:Conditions>` +
                (values.length ? `<saml:AttributeStatement>${values.join('')}</saml:AttributeStatement>` : '') +
                '</saml:Assertion></samlp:Response>'
            return new URLSearchParams({SAMLResponse: Buffer.from(signs.reduce(sign, xml)).toString('base64')})
        }
    }
}
