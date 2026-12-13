import {randomUUID} from "crypto";
import {pinoHttp} from "pino-http";
import {logger} from "../lib/logger.js";


export const requestLogger = pinoHttp({
    logger,
    genReqId: (req, res) => {
        const incoming = req.headers["x-request-id"];
        const id = typeof incoming === "string" ? incoming : randomUUID(); //validation and pattern matching left out
        res.setHeader("X-Request-Id", id);
        return id;
    },
    customLogLevel: (_req, res, err) =>
        err || res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info",
    serializers: {
        req: (req) => ({id: req.id, method: req.method, url: req.url}),
        res: (res) => ({statusCode: res.statusCode}),
    },
});