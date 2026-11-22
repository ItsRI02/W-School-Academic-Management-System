import { ChildProcess, spawn } from 'child_process';
import { existsSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { Readable, Writable } from 'stream';

/**
 * A minimal Chrome DevTools Protocol client for the UI e2e specs — just enough to open the real
 * pages from backend/public in a real browser and read/drive their DOM.
 *
 * It talks to Chrome over --remote-debugging-pipe (NUL-separated JSON on two extra file
 * descriptors), so it needs no npm dependency and opens no debugging port. Specs that use it must
 * skip themselves when findChrome() returns null: a machine without Chrome still runs every other
 * suite.
 */

const CHROME_CANDIDATES = [
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

/** CHROME_BIN wins; otherwise the first well-known install path that exists. */
export function findChrome(): string | null {
  const fromEnv = process.env.CHROME_BIN?.trim();
  if (fromEnv) return existsSync(fromEnv) ? fromEnv : null;
  return CHROME_CANDIDATES.find((path) => existsSync(path)) ?? null;
}

type Pending = {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
};

export class HeadlessBrowser {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private buffer = '';

  private constructor(
    private readonly process: ChildProcess,
    private readonly input: Writable,
    private readonly profileDir: string,
  ) {}

  static async launch(chromePath: string): Promise<HeadlessBrowser> {
    const profileDir = mkdtempSync(join(tmpdir(), 'daradjat-ui-test-'));
    const child = spawn(
      chromePath,
      [
        '--headless=new',
        '--remote-debugging-pipe',
        '--no-sandbox',
        '--disable-gpu',
        '--no-first-run',
        '--disable-extensions',
        `--user-data-dir=${profileDir}`,
        'about:blank',
      ],
      { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
    );
    const browser = new HeadlessBrowser(
      child,
      child.stdio[3] as Writable,
      profileDir,
    );
    (child.stdio[4] as Readable).on('data', (chunk: Buffer) =>
      browser.onData(chunk),
    );
    child.on('exit', () => browser.failAll(new Error('Chrome exited')));
    child.on('error', (error) => browser.failAll(error));

    await browser.send('Browser.getVersion');
    return browser;
  }

  private onData(chunk: Buffer) {
    this.buffer += chunk.toString('utf8');
    let end: number;
    while ((end = this.buffer.indexOf('\0')) !== -1) {
      const message = JSON.parse(this.buffer.slice(0, end));
      this.buffer = this.buffer.slice(end + 1);
      const pending = this.pending.get(message.id);
      if (!pending) continue; // an event — nothing here subscribes to them
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result);
    }
  }

  private failAll(error: Error) {
    this.pending.forEach((pending) => pending.reject(error));
    this.pending.clear();
  }

  send(method: string, params: object = {}, sessionId?: string): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.input.write(
        JSON.stringify({ id, method, params, sessionId }) + '\0',
      );
    });
  }

  /** Opens a fresh tab: its own sessionStorage, so nothing of another tab's login leaks in. */
  async newPage(): Promise<BrowserPage> {
    const { targetId } = await this.send('Target.createTarget', {
      url: 'about:blank',
    });
    const { sessionId } = await this.send('Target.attachToTarget', {
      targetId,
      flatten: true,
    });
    const page = new BrowserPage(this, sessionId);
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    await page.send('Network.enable');
    return page;
  }

  async close(): Promise<void> {
    await this.send('Browser.close').catch(() => undefined);
    await new Promise<void>((resolve) => {
      if (this.process.exitCode !== null) return resolve();
      const timer = setTimeout(() => {
        this.process.kill('SIGKILL');
        resolve();
      }, 5000);
      this.process.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    rmSync(this.profileDir, { recursive: true, force: true });
  }
}

export class BrowserPage {
  constructor(
    private readonly browser: HeadlessBrowser,
    private readonly sessionId: string,
  ) {}

  send(method: string, params: object = {}): Promise<any> {
    return this.browser.send(method, params, this.sessionId);
  }

  /** Requests matching these URL patterns fail immediately — keeps a spec off the CDNs. */
  blockUrls(urls: string[]) {
    return this.send('Network.setBlockedURLs', { urls });
  }

  /** Runs before any script of every document this tab loads. */
  runOnNewDocument(source: string) {
    return this.send('Page.addScriptToEvaluateOnNewDocument', { source });
  }

  goto(url: string) {
    return this.send('Page.navigate', { url });
  }

  /** Evaluates a JS expression in the page (awaiting a returned promise) and returns its value. */
  async evaluate<T = unknown>(expression: string): Promise<T> {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) {
      throw new Error(
        `Page script failed: ${
          exceptionDetails.exception?.description ?? exceptionDetails.text
        }\n  in: ${expression}`,
      );
    }
    return result.value as T;
  }

  /** Polls until the expression is truthy and returns that value. */
  async waitFor<T = unknown>(
    expression: string,
    timeoutMs = 15000,
  ): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    let lastError: unknown;
    while (Date.now() < deadline) {
      try {
        const value = await this.evaluate<T>(expression);
        if (value) return value;
      } catch (error) {
        lastError = error; // e.g. the document is mid-navigation
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(
      `Timed out after ${timeoutMs}ms waiting for: ${expression}` +
        (lastError ? `\n  last error: ${String(lastError)}` : ''),
    );
  }

  async screenshot(): Promise<Buffer> {
    const { data } = await this.send('Page.captureScreenshot', {
      format: 'png',
    });
    return Buffer.from(data, 'base64');
  }
}
