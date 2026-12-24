// Stands in for Meta's idb_companion, started with the same arguments. It takes its time to end.
import {fileURLToPath} from 'node:url'
import grpc from '@grpc/grpc-js'
import loader from '@grpc/proto-loader'

const argument = name => process.argv[process.argv.indexOf(name) + 1]
const {idb} = grpc.loadPackageDefinition(loader.loadSync(
    fileURLToPath(new URL('../../lib/units/ios-device/plugins/native/idb.proto', import.meta.url))))
const server = new grpc.Server()
server.addService(idb.CompanionService.service, {
    describe: (call, answer) => answer(null, {
        targetDescription: {udid: argument('--udid'), screenDimensions: {width: 1206, height: 2622, density: 3}}
    })
})
server.bindAsync('unix:' + argument('--grpc-domain-sock'), grpc.ServerCredentials.createInsecure(), () => {})
process.on('SIGTERM', () => setTimeout(() => process.exit(), 500))
