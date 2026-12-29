// Stands in for Meta's idb_companion, started with the same arguments. It takes its time to end.
import {fileURLToPath} from 'node:url'
import grpc from '@grpc/grpc-js'
import loader from '@grpc/proto-loader'

const argument = name => process.argv[process.argv.indexOf(name) + 1]
const {idb} = grpc.loadPackageDefinition(loader.loadSync(
    fileURLToPath(new URL('../../lib/units/ios-device/plugins/native/idb.proto', import.meta.url)), {oneofs: true}))
const PICTURE = Buffer.from('0000000127640032ac13142404c0149e6a9a80868083c20108980000000128ee3cb00000000165888400', 'hex')
// Like idb it goes on encoding when a call is cancelled, and tells with its name for how many calls it does.
let encoding = 0
const server = new grpc.Server()
server.addService(idb.CompanionService.service, {
    describe: (call, answer) => answer(null, {
        targetDescription: {
            udid: argument('--udid'), name: String(encoding), screenDimensions: {width: 1206, height: 2622, density: 3}
        }
    }),
    videoStream: call => {
        call.on('error', () => {})
        call.on('data', ({control}) => {
            if (control === 'start') {
                encoding += 1
                call.write({payload: {data: PICTURE}})
            }
            else {
                encoding -= 1
                call.end()
            }
        })
    }
})
server.bindAsync('unix:' + argument('--grpc-domain-sock'), grpc.ServerCredentials.createInsecure(), () => {})
process.on('SIGTERM', () => setTimeout(() => process.exit(), 500))
