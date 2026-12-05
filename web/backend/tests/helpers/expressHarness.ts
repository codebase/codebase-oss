import { EventEmitter } from 'node:events';
import type { Express } from 'express';

type RequestOptions = {
  body?: unknown;
  headers?: Record<string, string>;
};

type HarnessResponse = {
  status: number;
  headers: Record<string, string>;
  json: unknown;
  text: string;
};

export async function invokeJson(
  app: Express,
  method: string,
  url: string,
  options: RequestOptions = {},
): Promise<HarnessResponse> {
  return new Promise((resolve, reject) => {
    const headers = Object.fromEntries(
      Object.entries(options.headers ?? {}).map(([key, value]) => [key.toLowerCase(), value]),
    );

    if (options.body !== undefined && headers['content-type'] === undefined) {
      headers['content-type'] = 'application/json';
    }

    const req = {
      method,
      url,
      originalUrl: url,
      headers,
      body: options.body,
      socket: { remoteAddress: '127.0.0.1' },
      connection: { remoteAddress: '127.0.0.1' },
    };

    const chunks: Buffer[] = [];
    const res = new EventEmitter() as EventEmitter & {
      finished: boolean;
      headersSent: boolean;
      locals: Record<string, unknown>;
      statusCode: number;
      writableEnded: boolean;
      _headers: Record<string, string>;
      setHeader: (name: string, value: string | number | readonly string[]) => void;
      getHeader: (name: string) => string | undefined;
      removeHeader: (name: string) => void;
      writeHead: (statusCode: number, headers?: Record<string, string | number | readonly string[]>) => typeof res;
      write: (chunk: string | Buffer) => boolean;
      end: (chunk?: string | Buffer) => typeof res;
    };

    res.statusCode = 200;
    res.headersSent = false;
    res.finished = false;
    res.writableEnded = false;
    res.locals = {};
    res._headers = {};
    res.setHeader = (name, value) => {
      res._headers[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
    };
    res.getHeader = (name) => res._headers[name.toLowerCase()];
    res.removeHeader = (name) => {
      delete res._headers[name.toLowerCase()];
    };
    res.writeHead = (statusCode, nextHeaders) => {
      res.statusCode = statusCode;
      if (nextHeaders) {
        for (const [name, value] of Object.entries(nextHeaders)) {
          res.setHeader(name, value);
        }
      }
      return res;
    };
    res.write = (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return true;
    };
    res.end = (chunk) => {
      if (chunk) res.write(chunk);
      res.headersSent = true;
      res.finished = true;
      res.writableEnded = true;
      const text = Buffer.concat(chunks).toString('utf8');
      let json: unknown = { text };
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = { text };
      }
      resolve({
        status: res.statusCode,
        headers: { ...res._headers },
        json,
        text,
      });
      return res;
    };

    try {
      app.handle(req as any, res as any, reject);
    } catch (error) {
      reject(error);
    }
  });
}
