// A queue for slow work, such as questions to the text model: a few jobs run at a time, in the order they came.
// The scans of a page put jobs in and never wait for them, so what the word lists decide is applied at once.

export class JobQueue {
  /** @param {number} atOnce @param {(job) => Promise} run */
  constructor(atOnce, run) {
    this.atOnce = atOnce;
    this.run = run;
    this.jobs = [];
    this.workers = 0;
  }

  push(job) {
    this.jobs.push(job);
    if (this.workers < this.atOnce) this.work();
  }

  /** Forgets the jobs that have not started. */
  clear() { this.jobs = []; }

  async work() {
    this.workers++;
    while (this.jobs.length) {
      try { await this.run(this.jobs.shift()); } catch (e) { console.warn('[vianney] a check failed', e); }
    }
    this.workers--;
  }
}
