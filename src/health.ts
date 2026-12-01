/**
 * Decides when to alert about repeated failures. Pure and clock-injectable.
 * - auth failures alert immediately; other failures after `threshold` in a row
 * - while still failing, re-alert every `repeatMs`
 * - the first success after an alert reports recovery
 */
export class Health {
  private failures = 0;
  private alertedAt: number | undefined;

  constructor(
    private threshold: number,
    private repeatMs = 6 * 60 * 60_000,
    private now: () => number = Date.now,
  ) {}

  get consecutiveFailures() {
    return this.failures;
  }

  /** Returns true if a "recovered" notice should be sent. */
  success(): boolean {
    const recovered = this.alertedAt !== undefined;
    this.failures = 0;
    this.alertedAt = undefined;
    return recovered;
  }

  /** Returns true if an alert should be sent now. */
  failure(isAuth: boolean): boolean {
    this.failures++;
    const due = this.alertedAt === undefined || this.now() - this.alertedAt >= this.repeatMs;
    if (!due) return false;
    if (isAuth || this.failures >= this.threshold) {
      this.alertedAt = this.now();
      return true;
    }
    return false;
  }
}
