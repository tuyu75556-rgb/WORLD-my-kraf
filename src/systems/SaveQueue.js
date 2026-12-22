export class SaveQueue {
  #tail = Promise.resolve();
  #pending = 0;

  get pending() {
    return this.#pending > 0;
  }

  enqueue(operation) {
    this.#pending += 1;
    const result = this.#tail.then(operation);
    this.#tail = result.catch(() => {}).finally(() => {
      this.#pending -= 1;
    });
    return result;
  }

  idle() {
    return this.#tail;
  }
}
