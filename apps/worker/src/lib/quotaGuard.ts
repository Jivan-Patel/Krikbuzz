export class DailyQuotaGuard {
  private dateKey = new Date().toISOString().slice(0, 10);
  private count = 0;

  constructor(private readonly maxDailyRequests: number) {}

  canMakeRequest(): boolean {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== this.dateKey) {
      this.dateKey = today;
      this.count = 0;
    }
    return this.count < this.maxDailyRequests;
  }

  recordRequest(): void {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== this.dateKey) {
      this.dateKey = today;
      this.count = 0;
    }
    this.count += 1;
  }

  getRemaining(): number {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== this.dateKey) {
      return this.maxDailyRequests;
    }
    return Math.max(0, this.maxDailyRequests - this.count);
  }
}
