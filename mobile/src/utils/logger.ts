export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  id: string;
  timestamp: string;
  level: LogLevel;
  tag: string;
  message: string;
  data?: Record<string, unknown>;
}

export const MAX_LOG_ENTRIES = 200;

type LogListener = () => void;

/**
 * Client-side structured logger with an in-memory ring buffer.
 * Keeps up to `maxEntries` (default 200) most recent records for in-app inspection or export.
 */
export class Logger {
  private entries: LogEntry[] = [];
  private listeners = new Set<LogListener>();
  private counter = 0;
  private readonly maxEntries: number;

  constructor(maxEntries: number = MAX_LOG_ENTRIES) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  private log(
    level: LogLevel,
    tag: string,
    message: string,
    data?: Record<string, unknown>,
  ): LogEntry {
    this.counter += 1;
    const entry: LogEntry = {
      id: `${Date.now()}-${this.counter}`,
      timestamp: new Date().toISOString(),
      level,
      tag,
      message,
      ...(data !== undefined ? { data } : {}),
    };

    if (this.entries.length >= this.maxEntries) {
      this.entries.shift();
    }
    this.entries.push(entry);
    this.notify();
    return entry;
  }

  debug(tag: string, message: string, data?: Record<string, unknown>): LogEntry {
    return this.log('debug', tag, message, data);
  }

  info(tag: string, message: string, data?: Record<string, unknown>): LogEntry {
    return this.log('info', tag, message, data);
  }

  warn(tag: string, message: string, data?: Record<string, unknown>): LogEntry {
    return this.log('warn', tag, message, data);
  }

  error(tag: string, message: string, data?: Record<string, unknown>): LogEntry {
    return this.log('error', tag, message, data);
  }

  getEntries(): LogEntry[] {
    return [...this.entries];
  }

  clear(): void {
    this.entries = [];
    this.notify();
  }

  exportAsText(): string {
    return this.entries
      .map((entry) => {
        const payload = entry.data ? ` ${JSON.stringify(entry.data)}` : '';
        return `[${entry.timestamp}] [${entry.level.toUpperCase()}] [${entry.tag}] ${entry.message}${payload}`;
      })
      .join('\n');
  }

  subscribe(listener: LogListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export const logger = new Logger(MAX_LOG_ENTRIES);
