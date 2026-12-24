import path from 'path'
import {initialize} from 'express-openapi'

/** Answers the requests of the API's description, after checking them against it. */
export const openApi = (app, log) => initialize({
    app,
    promiseMode: true,
    exposeApiDocs: true,
    apiDoc: path.resolve(import.meta.dirname, '../swagger/api_v1.yaml'),
    paths: path.resolve(import.meta.dirname, '../paths'),
    docsPath: '/scheme',
    errorMiddleware(err, req, res, next) {
        if (res.headersSent || !(err instanceof Object)) {
            return next(err)
        }
        const status = err.status || 500
        // What is wrong with the request may be said, such as a body that is too long. What went wrong here may not.
        const reason = err.errors || err.description || {message: err.expose ? err.message : 'Unhandled server error'}
        const cause = err.stack || JSON.stringify(reason)

        // This is the answer. Passed on, the error would cut the connection and leave an empty line in the log.
        log[status < 500 ? 'warn' : 'error']('%s %s ended with %s: %s', req.method, req.baseUrl + req.path, status, cause)
        res.status(status).json(reason)
    }
})
