export interface Tweet {
  id: string;
  handle: string;
  text: string;
  url: string;
  createdAt: string;
  isRetweet: boolean;
  isReply: boolean;
}

export interface TweetSource {
  /** Returns recent tweets for a handle, newest first or any order. */
  fetchTweets(handle: string): Promise<Tweet[]>;
}

export class AuthError extends Error {}
export class RateLimitError extends Error {
  constructor(message: string, public retryAfterMs: number) {
    super(message);
  }
}
