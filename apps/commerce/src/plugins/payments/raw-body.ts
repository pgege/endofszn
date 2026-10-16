import type { NextFunction, Request, Response } from 'express';

const MAX_BYTES = 1_000_000;

export function rawBody(req: Request, res: Response, next: NextFunction) {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size <= MAX_BYTES) chunks.push(chunk);
    });
    req.on('end', () => {
        if (size > MAX_BYTES) {
            res.status(413).end();
            return;
        }
        req.body = Buffer.concat(chunks);
        (req as Request & { _body?: boolean })._body = true;
        next();
    });
    req.on('error', next);
}
