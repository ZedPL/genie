import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { WASI } from 'node:wasi';
import type { EngineRequest, EngineResponse, EngineTransport } from './protocol.js';

/**
 * Persistent stateful NDJSON transport talking to the native compiled Genie CLI (`stdin`/`stdout`).
 */
export class CliNdjsonTransport implements EngineTransport {
  private readonly child: ChildProcessWithoutNullStreams;
  private buffer = '';
  private readonly pendingQueue: Array<{
    readonly resolve: (r: EngineResponse) => void;
    readonly reject: (e: unknown) => void;
  }> = [];

  constructor(executablePath: string, extraArgs: readonly string[] = ['--ndjson']) {
    this.child = spawn(executablePath, [...extraArgs], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      let nl = this.buffer.indexOf('\n');
      while (nl >= 0) {
        const line = this.buffer.slice(0, nl).trim();
        this.buffer = this.buffer.slice(nl + 1);
        const waiter = this.pendingQueue.shift();
        if (waiter) {
          if (!line) {
            waiter.reject(new Error('Empty response line from Genie process'));
          } else {
            try {
              waiter.resolve(JSON.parse(line) as EngineResponse);
            } catch (err) {
              waiter.reject(err);
            }
          }
        }
        nl = this.buffer.indexOf('\n');
      }
    });
    this.child.on('error', (err) => {
      while (this.pendingQueue.length > 0) {
        this.pendingQueue.shift()?.reject(err);
      }
    });
  }

  send(req: EngineRequest): Promise<EngineResponse> {
    return new Promise<EngineResponse>((resolve, reject) => {
      this.pendingQueue.push({ resolve, reject });
      this.child.stdin.write(`${JSON.stringify(req)}\n`);
    });
  }

  close(): void {
    this.child.stdin.end();
    this.child.kill();
  }
}

/**
 * Deterministic WASI Preview 1 transport invoking a compiled `genie_wasi.wasm` module via `node:wasi`.
 * Intercepts WASI `fd_write(1, ...)` directly in memory to capture NDJSON output cleanly.
 */
export class WasiBatchTransport implements EngineTransport {
  private readonly wasmPath: string;
  private compiledModulePromise: Promise<WebAssembly.Module> | null = null;
  private readonly history: string[] = [];

  constructor(wasmPath: string) {
    this.wasmPath = wasmPath;
  }

  private getModule(): Promise<WebAssembly.Module> {
    if (!this.compiledModulePromise) {
      this.compiledModulePromise = readFile(this.wasmPath).then((b) =>
        WebAssembly.compile(new Uint8Array(b)),
      );
    }
    return this.compiledModulePromise;
  }

  async send(req: EngineRequest): Promise<EngineResponse> {
    this.history.push(JSON.stringify(req));
    const mod = await this.getModule();
    const wasi = new WASI({
      version: 'preview1',
      args: ['entry.wasm', ...this.history],
      returnOnExit: true,
    });
    const importObj = wasi.getImportObject() as {
      wasi_snapshot_preview1: {
        fd_write: (fd: number, iovs: number, iovsLen: number, nwritten: number) => number;
      };
    };
    const origFdWrite = importObj.wasi_snapshot_preview1.fd_write;
    const chunks: Uint8Array[] = [];
    let mem: WebAssembly.Memory | null = null;
    importObj.wasi_snapshot_preview1.fd_write = (fd, iovsPtr, iovsLen, nwrittenPtr) => {
      if (fd === 1 && mem) {
        const view = new DataView(mem.buffer);
        let written = 0;
        for (let i = 0; i < iovsLen; i += 1) {
          const ptr = view.getUint32(iovsPtr + i * 8, true);
          const len = view.getUint32(iovsPtr + i * 8 + 4, true);
          chunks.push(new Uint8Array(mem.buffer.slice(ptr, ptr + len)));
          written += len;
        }
        view.setUint32(nwrittenPtr, written, true);
        return 0;
      }
      return origFdWrite(fd, iovsPtr, iovsLen, nwrittenPtr);
    };
    const inst = await WebAssembly.instantiate(mod, importObj as WebAssembly.Imports);
    mem = inst.exports['memory'] as WebAssembly.Memory;
    wasi.start(inst);
    const outText = new TextDecoder().decode(Buffer.concat(chunks)).trim();
    const lines = outText.split('\n').filter((l) => l.length > 0);
    const last = lines.at(-1);
    if (!last) {
      throw new Error('Wasm module produced no JSON response');
    }
    return JSON.parse(last) as EngineResponse;
  }
}
