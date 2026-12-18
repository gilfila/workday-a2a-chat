export interface Worker {
  name: string;
  title: string | null;
  location: string | null;
  manager: string | null;
  workEmail: string | null;
  workPhone: string | null;
  homeEmail: string | null;
  homePhone: string | null;
  workAddress: string | null;
}

export interface Reply {
  answer: string;
  workers: Worker[];
  contextId: string | null;
}

export class ChatError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export async function ask(message: string, contextId: string | null, signal: AbortSignal): Promise<Reply> {
  let res: Response;
  let body;
  try {
    res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, contextId }),
      signal,
    });
    body = await res.json();
  } catch (e) {
    if (signal.aborted) throw e;
    throw new ChatError('offline', "The app's local server isn't running. Start it with npm run dev, then try again.");
  }
  if (!res.ok) throw new ChatError(body.code, body.error);
  return body;
}
