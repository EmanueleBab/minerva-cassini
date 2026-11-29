// Deterministic priority queue: events are ordered by (time, class rank,
// insertion sequence) so identical inputs always process in identical order.

export interface QueuedEvent<T> {
  timeMs: number;
  rank: number;
  sequence: number;
  payload: T;
}

export class EventQueue<T> {
  private heap: Array<QueuedEvent<T>> = [];
  private nextSequence = 0;

  get size(): number {
    return this.heap.length;
  }

  push(timeMs: number, rank: number, payload: T): void {
    this.heap.push({ timeMs, rank, sequence: this.nextSequence++, payload });
    this.siftUp(this.heap.length - 1);
  }

  peek(): QueuedEvent<T> | undefined {
    return this.heap[0];
  }

  pop(): QueuedEvent<T> | undefined {
    const top = this.heap[0];
    const last = this.heap.pop();
    if (top === undefined || last === undefined) return undefined;
    if (this.heap.length > 0) {
      this.heap[0] = last;
      this.siftDown(0);
    }
    return top;
  }

  /** Returns events matching the predicate without removing them (for inspection only). */
  filter(predicate: (event: QueuedEvent<T>) => boolean): Array<QueuedEvent<T>> {
    return this.heap.filter(predicate).sort((a, b) => this.compare(a, b));
  }

  private compare(a: QueuedEvent<T>, b: QueuedEvent<T>): number {
    return a.timeMs - b.timeMs || a.rank - b.rank || a.sequence - b.sequence;
  }

  private at(index: number): QueuedEvent<T> {
    const event = this.heap[index];
    if (event === undefined) throw new Error(`Event queue index ${index} out of range`);
    return event;
  }

  private swap(i: number, j: number): void {
    const a = this.at(i);
    this.heap[i] = this.at(j);
    this.heap[j] = a;
  }

  private siftUp(index: number): void {
    let child = index;
    while (child > 0) {
      const parent = (child - 1) >> 1;
      if (this.compare(this.at(child), this.at(parent)) >= 0) break;
      this.swap(child, parent);
      child = parent;
    }
  }

  private siftDown(index: number): void {
    let parent = index;
    for (;;) {
      const left = parent * 2 + 1;
      const right = left + 1;
      let smallest = parent;
      if (left < this.heap.length && this.compare(this.at(left), this.at(smallest)) < 0) smallest = left;
      if (right < this.heap.length && this.compare(this.at(right), this.at(smallest)) < 0) smallest = right;
      if (smallest === parent) return;
      this.swap(parent, smallest);
      parent = smallest;
    }
  }
}
