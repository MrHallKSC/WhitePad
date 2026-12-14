import { StrokeBatch, StrokePoint } from '../types/messages';

export class StrokeBatcher {
  private points: StrokePoint[] = [];
  private batchInterval = 50;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private hasFlushed = false;
  private completed = false;

  constructor(
    private strokeId: string,
    private onBatch: (batch: Partial<StrokeBatch>) => void
  ) {}

  addPoint(point: StrokePoint) {
    this.points.push(point);

    if (!this.timer) {
      this.timer = setTimeout(() => this.flush(), this.batchInterval);
    }
  }

  flush(isComplete = false) {
    if (this.points.length > 0) {
      this.hasFlushed = true;
      if (isComplete) this.completed = true;
      this.onBatch({
        strokeId: this.strokeId,
        points: [...this.points],
        isComplete,
        // color and lineWidth will be added by the caller
      });
      this.points = [];
    } else if (isComplete && this.hasFlushed && !this.completed) {
      // The timer already flushed the final points before pointer-up: send an
      // empty completion marker so teacher tiles draw the last segment / tap dot.
      this.completed = true;
      this.onBatch({
        strokeId: this.strokeId,
        points: [],
        isComplete: true,
      });
    }

    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
