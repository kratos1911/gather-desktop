import { invoke, isTauri } from "@tauri-apps/api/core";
import { LibraryClient, LibraryClientError, type SourcePage } from "./libraryClient";
import { refreshRenewable, type RenewableSession } from "./publicAuth";

export function supportsRememberedSession(): boolean {
  return isTauri() && /Windows/i.test(navigator.userAgent);
}

async function credential<T>(
  command: string,
  args?: { expected: string | null; token: string | null },
): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch {
    throw new LibraryClientError("remembered_session_storage");
  }
}

function write(token: string | null, expected: string | null = null) {
  return credential<boolean>("write_remembered_session", { expected, token });
}

export async function forgetSession(): Promise<void> {
  await write(null);
}

async function rotate(
  token: string,
  key: string,
  publicTrial: boolean,
  signal: AbortSignal,
  owner?: string,
): Promise<RenewableSession> {
  try {
    const session = await refreshRenewable(token, key, signal, publicTrial);
    if (signal.aborted) throw new LibraryClientError("cancelled");
    if (owner !== undefined && session.userId !== owner)
      throw new LibraryClientError("invalid_session");
    if (!(await write(session.refreshToken, token)))
      throw new LibraryClientError("session_changed");
    return session;
  } catch (error) {
    if (
      !signal.aborted &&
      error instanceof LibraryClientError &&
      error.code === "remembered_session_expired"
    )
      await write(null, token);
    throw error;
  }
}

export class RememberedSession {
  private readonly lifetime = new AbortController();
  private renewing?: Promise<string>;
  private cacheWrites = Promise.resolve();

  private constructor(
    private session: RenewableSession,
    private readonly key: string,
    private readonly publicTrial: boolean,
  ) {}

  static async save(
    session: RenewableSession,
    key: string,
    publicTrial: boolean,
  ): Promise<RememberedSession> {
    await write(session.refreshToken);
    return new RememberedSession(session, key, publicTrial);
  }

  static async restore(
    key: string,
    publicTrial: boolean,
    signal: AbortSignal,
  ): Promise<RememberedSession | null> {
    const token = await credential<string | null>("read_remembered_session");
    if (!token || signal.aborted) return null;
    const session = await rotate(token, key, publicTrial, signal);
    return new RememberedSession(session, key, publicTrial);
  }

  get email() {
    return this.session.email;
  }

  stop() {
    this.lifetime.abort();
  }

  readLibraryCache = async (): Promise<SourcePage | null> => {
    if (this.lifetime.signal.aborted) return null;
    try {
      const page = await invoke<string | null>("library_cache", {
        account: this.session.userId, expected: this.session.refreshToken, operation: { action: "read" },
      });
      return page && !this.lifetime.signal.aborted
        ? LibraryClient.parseSourcePage(JSON.parse(page)) : null;
    } catch {
      return null;
    }
  };

  updateLibraryCache = (page: SourcePage | null): void => {
    this.cacheWrites = this.cacheWrites.then(async () => {
      if (this.lifetime.signal.aborted) return;
      const operation = page ? { action: "write", page: JSON.stringify({ ...page, cleanup_source_ids: undefined }) }
        : { action: "clear" };
      await invoke("library_cache", {
        account: this.session.userId, expected: this.session.refreshToken, operation,
      });
    }).catch(() => undefined);
  };

  accessToken = async (): Promise<string> => {
    if (this.lifetime.signal.aborted)
      throw new LibraryClientError("session_changed");
    if (this.session.expiresAt - Date.now() > 60_000)
      return this.session.accessToken;
    this.renewing ??= this.renew();
    return this.renewing;
  };

  private async renew(): Promise<string> {
    const { signal } = this.lifetime;
    try {
      const token = await credential<string | null>("read_remembered_session");
      if (signal.aborted || token !== this.session.refreshToken)
        throw new LibraryClientError("session_changed");
      this.session = await rotate(
        token,
        this.key,
        this.publicTrial,
        signal,
        this.session.userId,
      );
      if (signal.aborted) throw new LibraryClientError("session_changed");
      return this.session.accessToken;
    } finally {
      this.renewing = undefined;
    }
  }
}
