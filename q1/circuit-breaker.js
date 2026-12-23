// CLOSED    -> interactions allowed
// OPEN      -> too many consecutive faults; nothing is clicked until heal() finishes
// HALF_OPEN -> one trial interaction decides: success closes it, a fault re-opens it
export class CircuitBreaker {
  constructor({ threshold, heal, log }) {
    this.threshold = threshold;
    this.heal = heal;
    this.log = log;
    this.state = 'CLOSED';
    this.failures = 0;
    this.history = ['CLOSED'];
  }

  moveTo(state, reason) {
    this.log(`[breaker] ${this.state} -> ${state} (${reason})`);
    this.state = state;
    this.history.push(state);
  }

  // action() must return { fault: null | 'REASON', ... }
  async run(action) {
    if (this.state === 'OPEN') await this.recover(); // the last heal() failed, so try again first
    const result = await action();

    if (!result.fault) {
      this.failures = 0;
      if (this.state === 'HALF_OPEN') this.moveTo('CLOSED', 'trial interaction landed');
      return result;
    }

    this.failures += 1;
    this.log(`[breaker] fault ${result.fault} (${this.failures} in a row)`);
    const mustOpen = this.state === 'HALF_OPEN' || this.failures >= this.threshold;
    if (mustOpen) this.moveTo('OPEN', result.fault);

    await this.recover();
    return result;
  }

  // Re-measure the grid offsets from pixels. If heal() throws, an open breaker stays open.
  async recover() {
    await this.heal();
    if (this.state === 'OPEN') this.moveTo('HALF_OPEN', 'grid offsets re-measured');
  }
}
