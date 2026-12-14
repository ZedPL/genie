declare const process: {
  cwd(): string;
};

declare const Buffer: {
  concat(list: readonly Uint8Array[]): Uint8Array;
};

declare module 'node:fs' {
  export function existsSync(path: string): boolean;
}

declare module 'node:fs/promises' {
  export function readFile(path: string): Promise<Uint8Array>;
}

declare module 'node:path' {
  export function resolve(...segments: string[]): string;
}

declare module 'node:child_process' {
  export interface WritableLike {
    write(chunk: string): boolean;
    end(): void;
  }
  export interface ReadableLike {
    setEncoding(enc: string): void;
    on(event: 'data', cb: (chunk: string) => void): void;
  }
  export interface ChildProcessWithoutNullStreams {
    readonly stdin: WritableLike;
    readonly stdout: ReadableLike;
    on(event: 'error', cb: (err: unknown) => void): void;
    kill(): void;
  }
  export function spawn(
    command: string,
    args: readonly string[],
    options: { stdio: readonly ['pipe', 'pipe', 'pipe'] },
  ): ChildProcessWithoutNullStreams;
}

declare module 'node:wasi' {
  export class WASI {
    constructor(options: { version: 'preview1'; args?: string[]; returnOnExit?: boolean });
    getImportObject(): Record<string, unknown>;
    start(instance: WebAssembly.Instance): number;
  }
}

declare module 'node:test' {
  export interface TestContext {
    skip(message?: string): void;
  }
  export default function test(name: string, fn: (t: TestContext) => void | Promise<void>): void;
}

declare module 'node:assert/strict' {
  const assert: {
    ok(value: unknown, message?: string): asserts value;
    equal<T>(actual: unknown, expected: T, message?: string): asserts actual is T;
    deepEqual(actual: unknown, expected: unknown, message?: string): void;
  };
  export default assert;
}
